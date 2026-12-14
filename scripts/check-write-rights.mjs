// The write-rights check of a database login (priitkustala/ai-news#246, settlement 210): it runs
// check-write-rights.sql beside this file as the login it connects with and prints exactly one line,
// `write rights: N`, the count of rights that login holds to change the stored data of public and
// app_private. It prints no name, no address and no data.
// Input: the environment variable DATABASE_URL only, the address of the login to check; connect timeout
// 10 seconds. CHECK_WRITE_RIGHTS_SQL, the path of another SQL file to run, is a seam for the test of a
// failed query only (finding F-246-1 of round 1); unset, the file beside this one is run.
// Exit codes: 0 when N is 0; 1 when N is above 0; 2 when nothing could be read (DATABASE_URL unset or
// empty, the address unreadable, the connect, the sign-in or the query failed, no row, a value not a whole
// number, or no relation seen): then no write rights line is printed and standard error names the cause in
// the words of this check, with the code of the error when it has one, never the text of the error: a
// message of the driver or the server can hold a name, an address or data (finding F-246-1).
import fs from 'node:fs';
import pg from 'pg';

// The causes this check words itself, one per kind of failure.
const causes = {
  unset: 'DATABASE_URL is not set',
  statement: 'the SQL file cannot be read',
  address: 'the address cannot be read as an address',
  connect: 'the connection failed',
  signIn: 'the sign-in was refused',
  query: 'the query failed',
  rows: 'the row of the statement is missing or not one',
  value: 'a value is not a whole number',
  relations: 'no table or view of public or app_private was seen',
  unexpected: 'an unexpected error',
};

// A failure of one kind; the error behind it is kept as its cause and only its code is ever printed.
class Failure extends Error {
  constructor(kind, cause) {
    super(causes[kind], { cause });
    this.kind = kind;
  }
}

// The code of an error as it may be printed: a SQLSTATE of the server, or a short code of the driver or
// of node (letters, digits and underscores); null for anything else.
function codeOf(error) {
  const code = error?.code;
  if (typeof code !== 'string') return null;
  if (error instanceof pg.DatabaseError && /^[0-9A-Z]{5}$/.test(code)) return `SQLSTATE ${code}`;
  if (/^[A-Za-z0-9_]{1,40}$/.test(code)) return `code ${code}`;
  return null;
}

// The cause printed for a failure: the words of its kind and the code of the error behind it, never the
// message of that error.
function causeOf(error) {
  const failure = error instanceof Failure ? error : new Failure('unexpected', error);
  const code = codeOf(failure.cause);
  return code ? `${failure.message} (${code})` : failure.message;
}

// A refused connect is a refused sign-in when the server answers with a SQLSTATE of class 28.
const isSignInRefused = (error) => error instanceof pg.DatabaseError && /^28/.test(error.code);

function readStatement() {
  const file = process.env.CHECK_WRITE_RIGHTS_SQL || new URL('./check-write-rights.sql', import.meta.url);
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    throw new Failure('statement', error);
  }
}

// Runs the statement over one client and closes it; each step that fails is thrown as a Failure of its kind.
async function readRows(address, statement) {
  let client;
  try {
    client = new pg.Client({ connectionString: address, connectionTimeoutMillis: 10_000 });
  } catch (error) {
    throw new Failure('address', error);
  }
  try {
    await client.connect();
  } catch (error) {
    throw new Failure(isSignInRefused(error) ? 'signIn' : 'connect', error);
  }
  try {
    return (await client.query(statement)).rows;
  } catch (error) {
    throw new Failure('query', error);
  } finally {
    await client.end();
  }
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

function refuse(error) {
  console.error(`check-write-rights: nothing read: ${causeOf(error)}`);
  process.exitCode = 2;
}

async function main() {
  const address = process.env.DATABASE_URL;
  if (!address) {
    refuse(new Failure('unset'));
    return;
  }
  let writeRights;
  try {
    writeRights = writeRightsOf(await readRows(address, readStatement()));
  } catch (error) {
    // The design: the error is printed as its kind and code only (causeOf), never with its message.
    refuse(error);
    return;
  }
  console.log(`write rights: ${writeRights}`);
  process.exitCode = writeRights === 0 ? 0 : 1;
}

await main();
