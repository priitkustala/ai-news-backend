// The write-rights check of a database login (priitkustala/ai-news#246, settlement 210): it runs
// check-write-rights.sql beside this file as the login it connects with and prints exactly one line,
// `write rights: N`, the count of rights that login holds to change the stored data of public and
// app_private. It prints no name, no address and no data.
// Input: the environment variable DATABASE_URL only, the address of the login to check; connect timeout
// 10 seconds. The statement is always the file beside this one: no variable, argument or file of the caller
// can change what the check asks the database (finding F-246-5 of round 2). Before the statement the check
// sets the search_path of its session to pg_catalog alone and reads it back, so that no schema of the login
// stands ahead of the catalog for the unqualified names of the statement, whatever the options of the
// address or PGOPTIONS say (finding F-246-5 of round 3). Then it reads its acting role, its login and the
// role setting of the session, and refuses unless the acting role is the login it connected as, so that a
// role set by the options of the address or PGOPTIONS cannot have the rights of another role counted
// (finding F-246-5 of round 4).
// Exit codes: 0 when N is 0; 1 when N is above 0; 2 when nothing could be read (DATABASE_URL unset or
// empty, the address unreadable, the connect, the sign-in, the search_path or the query failed, the acting
// role is not the login, no row, a value not a whole number, no relation seen, the client reported an error
// or could not be closed, or the check failed uncaught): then no write rights line is printed and standard
// error names the cause in the words of this check, with the code of the error when it has one, never the
// text of the error: a message of the driver or the server can hold a name, an address or data (finding
// F-246-1).
// The work is the exported function checkWriteRights, which is given the address and the function that
// makes the client; run as a file, this module always hands it the client of the driver.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// The causes this check words itself, one per kind of failure.
const causes = {
  unset: 'DATABASE_URL is not set',
  statement: 'the SQL file cannot be read',
  address: 'the address cannot be read as an address',
  connect: 'the connection failed',
  searchPath: 'the search_path could not be set to pg_catalog alone',
  identity: 'the acting role is not the login the check connected as',
  signIn: 'the sign-in was refused',
  query: 'the query failed',
  client: 'the connection reported an error',
  end: 'the connection could not be closed',
  rows: 'the row of the statement is missing or not one',
  value: 'a value is not a whole number',
  relations: 'no table or view of public or app_private was seen',
  unexpected: 'an unexpected error',
  uncaughtException: 'the check failed with an uncaught exception',
  unhandledRejection: 'the check failed with an unhandled rejection',
};

// A failure of one kind; the error behind it is kept as its cause and only its code is ever printed.
class Failure extends Error {
  constructor(kind, cause) {
    super(causes[kind], { cause });
    this.kind = kind;
  }
}

// The codes of the driver and of node this check prints; any other code is not printed.
const printedCodes = [
  'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ECONNRESET', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH',
  'ENOENT', 'ERR_INVALID_URL',
];

// The code of an error as it may be printed: a SQLSTATE of the server, or a code of printedCodes; null for
// anything else, and for any thrown value whose code cannot be read (finding F-246-1 of round 3).
function codeOf(error) {
  try {
    const code = error?.code;
    if (typeof code !== 'string') return null;
    if (error instanceof pg.DatabaseError && /^[0-9A-Z]{5}$/.test(code)) return `SQLSTATE ${code}`;
    return printedCodes.includes(code) ? `code ${code}` : null;
  } catch {
    // The design: a code that cannot be read (a getter that throws) is no code; the cause stays the words.
    return null;
  }
}

// The cause printed for a failure: the words of its kind and the code of the error behind it, never the
// message of that error.
function causeOf(error) {
  try {
    const failure = error instanceof Failure ? error : new Failure('unexpected', error);
    const code = codeOf(failure.cause);
    return code ? `${failure.message} (${code})` : failure.message;
  } catch {
    // The design: a thrown value that cannot even be told apart from a Failure gets the fixed words alone.
    return causes.unexpected;
  }
}

// A refused connect is a refused sign-in when the server answers with a SQLSTATE of class 28.
const isSignInRefused = (error) => error instanceof pg.DatabaseError && /^28/.test(error.code);
const connectKind = (error) => (isSignInRefused(error) ? 'signIn' : 'connect');

function readStatement() {
  try {
    return fs.readFileSync(new URL('./check-write-rights.sql', import.meta.url), 'utf8');
  } catch (error) {
    throw new Failure('statement', error);
  }
}

function makeClientFor(makeClient, address) {
  try {
    return makeClient(address);
  } catch (error) {
    throw new Failure('address', error);
  }
}

// Listens to the error events of the client from the moment it is made, for as long as the process runs:
// the first error is kept, and the promise failed rejects with it as a Failure, so that a step waiting on
// the client ends at once.
function watchErrors(client) {
  const watch = { error: null };
  watch.failed = new Promise((resolve, reject) => {
    client.on('error', (error) => {
      watch.error ??= error;
      reject(new Failure('client', error));
    });
  });
  // The design: the rejection is read by every step that races it and through watch.error, never lost.
  watch.failed.catch(() => {});
  return watch;
}

// One step of the client: its promise or the first error event of the client, whichever comes first; a
// rejection of the step is thrown as a Failure of the kind kindOf names for its error.
async function step(promise, watch, kindOf) {
  try {
    return await Promise.race([promise, watch.failed]);
  } catch (error) {
    throw error instanceof Failure ? error : new Failure(kindOf(error), error);
  }
}

// Sets the search_path of the session to pg_catalog alone and reads it back; a failed setting or another
// value read back is thrown as a Failure of kind searchPath.
async function resolveInCatalog(client, watch) {
  await step(client.query('set search_path = pg_catalog'), watch, () => 'searchPath');
  const { rows } = await step(client.query('show search_path'), watch, () => 'searchPath');
  if (rows.length !== 1 || rows[0].search_path !== 'pg_catalog') throw new Failure('searchPath');
}

// Reads the acting role, the login and the role setting of the session; anything but one row in which the
// acting role is the login, with a role setting read, is thrown as a Failure of kind identity, naming no role.
async function actAsLogin(client, watch) {
  const sql = "select current_user as acting_role, session_user as login_role, current_setting('role') as role_setting";
  const { rows } = await step(client.query(sql), watch, () => 'identity');
  const row = rows.length === 1 ? rows[0] : {};
  const read = ['acting_role', 'login_role', 'role_setting'].every((field) => typeof row[field] === 'string');
  if (!read || row.acting_role !== row.login_role) throw new Failure('identity');
}

// Runs the statement over one client and ends it. The first failure is thrown as a Failure of its kind: a
// failed connect (nothing to end then), a failed query, an error event of the client until it has ended
// (also after the query answered), or a failed end after a good query; a failed end after a failure keeps
// the first failure.
async function readRows(makeClient, address, statement) {
  const client = makeClientFor(makeClient, address);
  const watch = watchErrors(client);
  await step(client.connect(), watch, connectKind);
  let failure = null;
  let rows;
  try {
    await resolveInCatalog(client, watch);
    await actAsLogin(client, watch);
    rows = (await step(client.query(statement), watch, () => 'query')).rows;
  } catch (error) {
    failure = error;
  }
  try {
    await step(client.end(), watch, () => 'end');
  } catch (error) {
    failure ??= error;
  }
  if (!failure && watch.error) failure = new Failure('client', watch.error);
  if (failure) throw failure;
  return rows;
}

// The one row of the statement, read through one schema: both values whole numbers and at least one
// relation seen; anything else is thrown as a Failure of its kind.
function writeRightsOf(rows) {
  if (rows.length !== 1) throw new Failure('rows');
  const row = rows[0];
  for (const field of ['write_rights', 'relations_seen']) {
    if (!Number.isInteger(row[field]) || row[field] < 0) throw new Failure('value');
  }
  if (row.relations_seen === 0) throw new Failure('relations');
  return row.write_rights;
}

// The outcome of a refusal: exit code 2, no write rights line, the cause in the words of the check.
function refused(error) {
  return { status: 2, stdout: '', stderr: `check-write-rights: nothing read: ${causeOf(error)}\n` };
}

// The check of the login at the address over the client makeClient makes, as the outcome of a run: the exit
// code (status) and the text of each output (stdout, stderr).
export async function checkWriteRights(address, makeClient) {
  if (!address) return refused(new Failure('unset'));
  try {
    const writeRights = writeRightsOf(await readRows(makeClient, address, readStatement()));
    return { status: writeRights === 0 ? 0 : 1, stdout: `write rights: ${writeRights}\n`, stderr: '' };
  } catch (error) {
    // The design: the error is printed as its kind and code only (causeOf), never with its message.
    return refused(error);
  }
}

// The last line of defence for a failure no step sees: the cause in the words of the check with its code,
// never the text or the stack of the error, and exit code 2 at once: the check does not go on after it.
function endOnUncaught(kind) {
  return (error) => {
    process.stderr.write(refused(new Failure(kind, error)).stderr);
    process.exit(2);
  };
}

const makeDriverClient = (address) => new pg.Client({ connectionString: address, connectionTimeoutMillis: 10_000 });

async function main() {
  const run = await checkWriteRights(process.env.DATABASE_URL, makeDriverClient);
  process.stdout.write(run.stdout);
  process.stderr.write(run.stderr);
  process.exitCode = run.status;
}

// Run as a file (node scripts/check-write-rights.mjs); an import, as by the tests, runs no check.
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.on('uncaughtException', endOnUncaught('uncaughtException'));
  process.on('unhandledRejection', endOnUncaught('unhandledRejection'));
  main().catch(endOnUncaught('unexpected'));
}
