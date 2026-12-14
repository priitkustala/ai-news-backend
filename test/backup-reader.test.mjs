// The backup reading role and its write-rights check (priitkustala/ai-news#246 AC-1 to AC-3, settlement
// 210): the check scripts/check-write-rights.mjs run as the job role finds write rights and exits 1 (AC-2);
// run with no address it reads nothing and exits 2; run as the backup reading role, given a throwaway login
// for the run, it prints write rights: 0 and exits 0 (AC-1); that login is refused an insert, an update and
// a delete on public.items (AC-3); and the login is taken away again at the end. The tests F-246-1 (finding
// F-246-1 of round 1) run the check on a malformed address, an unreachable host, a refused sign-in and a
// failed query, each with invented values, and find none of them in its standard error. The tests of round 3
// (findings F-246-1 and F-246-5 of round 2) hand the exported work of the check a fake client made here (an
// error event before and after the query answers, a failed end, a failed query), force an uncaught failure
// in a spawned run by a module the test preloads, and give a writing login another statement by
// CHECK_WRITE_RIGHTS_SQL, which the check must not read. The tests of round 4 (findings F-246-5 and F-246-1 of
// round 3) put a schema of a writing login, holding operators that total the statement to zero, ahead of
// pg_catalog by the options of the address and by PGOPTIONS (the check must still find the rights; the test
// drops its schema at its end), refuse a search_path the check cannot set or read back, and throw values a
// cause cannot read a code from. The tests of round 5 (finding F-246-5 of round 4) let a writing login act as
// a role without write rights, made here, by the options of the address and by PGOPTIONS (the check must
// refuse; the test drops its role at its end), and refuse an acting role a fake client names apart from its
// login.
// This file changes the login of one role of the stack database for its run (and takes it back, in its last
// test and in its after hook): it runs alone, never in the same node --test call as other files. Runs after
// npm run build against the box stack migrated with `node dist/cli.js migrate`; the addresses are loaded from
// the stack's local.env as the commands load them and never printed, and the throwaway password lives only in
// a variable of this file.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadLocalEnv } from '../dist/env.js';
import { withClient } from '../dist/db.js';

loadLocalEnv();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const check = path.join(root, 'scripts', 'check-write-rights.mjs');
const migrationFile = path.join(root, 'db', 'migrations', '0023_backup_read_role.sql');

const asMigrationRole = (work) => withClient('MIGRATION_DATABASE_URL', work);

// The job role, as 0001 creates it.
function jobRole() {
  const sql = fs.readFileSync(path.join(root, 'db', 'migrations', '0001_exposed_schema.sql'), 'utf8');
  const match = sql.match(/create role (\w+) nologin noinherit;/);
  assert.ok(match, '0001 creates the job role');
  return match[1];
}

// The backup reading role, as the migration creates it; it must exist in the database.
async function readerRole() {
  assert.ok(fs.existsSync(migrationFile), 'the backup reading role does not exist: no migration creates it');
  const match = fs.readFileSync(migrationFile, 'utf8').match(/create role (\w+) nologin noinherit bypassrls;/);
  assert.ok(match, 'the migration creates the backup reading role');
  const role = match[1];
  const rows = await asMigrationRole(async (client) => (await client.query('select 1 from pg_catalog.pg_roles where rolname = $1', [role])).rows);
  assert.equal(rows.length, 1, 'the backup reading role does not exist in the database');
  return role;
}

// The check, spawned with exactly the given environment.
function runCheck(env) {
  return spawnSync(process.execPath, [check], { cwd: root, encoding: 'utf8', timeout: 60_000, env });
}

// What a run of the check says in an assertion message: its exit code and the SQLSTATE it named, never the
// text of its standard error, which may hold a name.
function outcome(run) {
  const sqlstate = run.stderr.match(/SQLSTATE (\w+)/);
  return `exit ${run.status}, ${sqlstate ? `SQLSTATE ${sqlstate[1]}` : 'no SQLSTATE'}`;
}

// The SQLSTATE of a refused statement or connect, from the error it throws; the error itself is returned.
async function refusal(work) {
  try {
    await work();
  } catch (error) {
    return error;
  }
  return new Error('not refused');
}

async function asReader(address, work) {
  const client = new pg.Client({ connectionString: address, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

// The reader address and the throwaway password, set by AC-1 and used by the tests after it.
let readerAddress;
let loginGiven = false;

const takeLogin = (client, role) => client.query(`alter role ${client.escapeIdentifier(role)} nologin password null`);

before(() => {
  if (!process.env.MIGRATION_DATABASE_URL) {
    throw new Error('Set-up: MIGRATION_DATABASE_URL is not set; run `node dist/cli.js keys` and start the stack, or set it.');
  }
  if (!process.env.DATABASE_URL) {
    throw new Error('Set-up: DATABASE_URL is not set; run `node dist/cli.js keys` and start the stack, or set it.');
  }
});

after(async () => {
  if (!loginGiven) return;
  try {
    const role = await readerRole();
    await asMigrationRole((client) => takeLogin(client, role));
    loginGiven = false;
  } catch (error) {
    console.error(`after: the login of the backup reading role was not taken back: ${error.message}`);
  }
});

test('AC-2: the check run as the job role finds write rights and exits 1', async () => {
  const rows = await withClient('DATABASE_URL', async (client) => (await client.query('select current_user as name')).rows);
  assert.equal(rows.length, 1, 'current_user read over DATABASE_URL');
  assert.ok(rows[0].name === jobRole(), 'DATABASE_URL is the address of the job role');

  const run = runCheck({ PATH: process.env.PATH, DATABASE_URL: process.env.DATABASE_URL });
  const match = run.stdout.match(/^write rights: (\d+)\n$/);
  assert.ok(match, `the standard output is one line write rights: N (${outcome(run)})`);
  assert.ok(Number(match[1]) > 0, `N is above 0, read ${match[1]}`);
  assert.equal(run.status, 1, 'the exit code is 1');
});

test('nothing read: the check with no DATABASE_URL exits 2 and prints no write rights line', () => {
  const run = runCheck({ PATH: process.env.PATH });
  assert.equal(run.status, 2, 'the exit code is 2');
  assert.ok(!run.stdout.includes('write rights'), 'the standard output holds no write rights line');
  assert.ok(run.stderr.includes('DATABASE_URL is not set'), 'the standard error names DATABASE_URL');
});

test('AC-1: the check run as the backup reading role prints write rights: 0 and exits 0', async () => {
  const role = await readerRole();
  const password = crypto.randomBytes(24).toString('hex');
  await asMigrationRole((client) => client.query(`alter role ${client.escapeIdentifier(role)} login password ${client.escapeLiteral(password)}`));
  loginGiven = true;
  const url = new URL(process.env.MIGRATION_DATABASE_URL);
  url.username = role;
  url.password = password;
  readerAddress = url.href;

  const run = runCheck({ PATH: process.env.PATH, DATABASE_URL: readerAddress });
  assert.equal(run.stdout, 'write rights: 0\n', `the standard output is exactly write rights: 0 (${outcome(run)})`);
  assert.equal(run.status, 0, 'the exit code is 0');
});

test('AC-3: the backup reading login is refused an insert, an update and a delete on public.items', async () => {
  await readerRole();
  assert.ok(readerAddress, 'AC-1 gave the backup reading role its login');
  const statements = {
    insert: 'insert into public.items select * from public.items where false',
    update: 'update public.items set canonical_url = canonical_url where false',
    delete: 'delete from public.items where false',
  };
  const errors = await asReader(readerAddress, async (client) => {
    const found = {};
    for (const [name, sql] of Object.entries(statements)) found[name] = await refusal(() => client.query(sql));
    return found;
  });
  for (const name of Object.keys(statements)) {
    assert.equal(errors[name].code, '42501', `the ${name} is refused with SQLSTATE 42501: ${errors[name].message}`);
  }
});

test('no login left: the backup reading role has no login again and its address is refused', async () => {
  const role = await readerRole();
  assert.ok(readerAddress, 'AC-1 gave the backup reading role its login');
  // First nologin alone, the password still valid, so the refusal is the one of the missing login (28000)
  // and not of a failed password; then the statement of the after hook takes the password away too.
  await asMigrationRole((client) => client.query(`alter role ${client.escapeIdentifier(role)} nologin`));
  const nologin = await refusal(() => asReader(readerAddress, (client) => client.query('select 1')));
  assert.equal(nologin.code, '28000', `the connect is refused with SQLSTATE 28000, got ${nologin.code}`);

  await asMigrationRole((client) => takeLogin(client, role));
  loginGiven = false;
  const rows = await asMigrationRole(async (client) => (await client.query('select rolcanlogin from pg_catalog.pg_roles where rolname = $1', [role])).rows);
  assert.equal(rows.length, 1, 'the role is read from pg_roles');
  assert.equal(rows[0].rolcanlogin, false, 'rolcanlogin reads false');
  const refused = await refusal(() => asReader(readerAddress, (client) => client.query('select 1')));
  assert.ok(['28000', '28P01'].includes(refused.code), `the connect is refused after the password is taken, got ${refused.code}`);
});

// F-246-1: a refused run of the check, spawned with exactly the given environment: exit 2, no write rights
// line, none of the invented values of its case in its standard error, and the cause in its own words with
// the code of the error. The messages name no value, only its position in the list.
function assertRefusedWithout(env, sentinels, cause, code) {
  assert.ok(sentinels.length > 0, 'the case has invented values to look for');
  const run = runCheck(env);
  assert.equal(run.status, 2, 'the exit code is 2');
  assert.ok(!run.stdout.includes('write rights'), 'the standard output holds no write rights line');
  sentinels.forEach((sentinel, index) => {
    assert.ok(!run.stderr.includes(sentinel), `the standard error holds invented value ${index + 1} of ${sentinels.length}`);
  });
  assert.ok(run.stderr.includes(`check-write-rights: nothing read: ${cause}`), `the standard error names the cause: ${cause}`);
  assert.match(run.stderr, code, 'the standard error names the code of the error');
}

// The values below are invented for these tests: no real name, password, host or data.
test('F-246-1: a malformed address is refused with no part of it in the standard error', () => {
  const name = 'invented_name_f2461a';
  const password = 'invented_password_f2461a';
  const addresses = [
    // An option naming a file that cannot be read: the error of the driver carries the path.
    [`postgres://${name}:${password}@localhost:5432/invented_db?sslrootcert=/${name}/${password}.pem`, /\(code ENOENT\)/],
    [`postgres://${name}:${password}@[malformed/invented_db`, /\(code ERR_INVALID_URL\)/],
  ];
  for (const [address, code] of addresses) {
    assertRefusedWithout({ PATH: process.env.PATH, DATABASE_URL: address }, [name, password], 'the address cannot be read as an address', code);
  }
});

test('F-246-1: a connection failure is refused with no host, name or password in the standard error', () => {
  const host = 'invented-host-f2461b.invalid';
  const name = 'invented_name_f2461b';
  const password = 'invented_password_f2461b';
  const address = `postgres://${name}:${password}@${host}:5432/invented_db`;
  assertRefusedWithout({ PATH: process.env.PATH, DATABASE_URL: address }, [host, name, password], 'the connection failed', /\(code [A-Za-z0-9_]+\)/);
});

test('F-246-1: a refused sign-in is refused with no name or password in the standard error', () => {
  const name = 'invented_name_f2461c';
  const password = 'invented_password_f2461c';
  const url = new URL(process.env.MIGRATION_DATABASE_URL);
  url.username = name;
  url.password = password;
  assertRefusedWithout({ PATH: process.env.PATH, DATABASE_URL: url.href }, [name, password], 'the sign-in was refused', /\(SQLSTATE 28(000|P01)\)/);
});

// Round 3: the exported work of the check, handed a fake client made in the test. The check must export it;
// importing the check runs no check.
async function loadCheck() {
  const module = await import(new URL('../scripts/check-write-rights.mjs', import.meta.url).href);
  assert.equal(typeof module.checkWriteRights, 'function', 'the check exports checkWriteRights');
  return module.checkWriteRights;
}

// The two queries by which the check (since round 4) sets and reads back its search_path before the statement,
// answered as the server answers them; a case gives its own setSearchPath or readSearchPath to change them.
const searchPathSteps = {
  setSearchPath: () => Promise.resolve({ rows: [] }),
  readSearchPath: () => Promise.resolve({ rows: [{ search_path: 'pg_catalog' }] }),
};

// The query by which the check (since round 5) reads its acting role, its login and the role setting before
// the statement, answered with one invented name for both roles; a case gives its own readIdentity.
const identitySteps = {
  readIdentity: () => Promise.resolve({ rows: [{ acting_role: 'invented_login_f2465', login_role: 'invented_login_f2465', role_setting: 'none' }] }),
};

// A fake client: an event emitter whose connect, query and end are the given steps; a query of the
// search_path or of the identity goes to its own step, every other query to the step query.
function fakeClient(steps) {
  const all = { ...searchPathSteps, ...identitySteps, ...steps };
  const client = new EventEmitter();
  client.connect = () => all.connect(client);
  client.query = (sql) => {
    if (/^set search_path\b/i.test(sql)) return all.setSearchPath(client);
    if (/^show search_path\b/i.test(sql)) return all.readSearchPath(client);
    if (/^select current_user\b/i.test(sql)) return all.readIdentity(client);
    return all.query(client);
  };
  client.end = () => all.end(client);
  return client;
}

// The outcome of the exported work over a fake client, in the form of a spawned run: status, stdout, stderr.
async function runWithFake(steps) {
  const checkWriteRights = await loadCheck();
  return checkWriteRights('postgres://invented-host-f2461.invalid:5432/invented_db', () => fakeClient(steps));
}

// The values below are invented for these tests: no real name, password, host or data.
const goodRows = { rows: [{ write_rights: 0, relations_seen: 3 }] };
const answered = () => Promise.resolve(goodRows);
const done = () => Promise.resolve();
const never = () => new Promise(() => {});
const inventedError = (value, code) => Object.assign(new Error(`invented failure naming ${value}`), { code });
function inventedDatabaseError(value, code) {
  const error = new pg.DatabaseError(`invented failure naming ${value}`, 0, 'error');
  error.code = code;
  return error;
}

// The assertions of assertRefusedWithout on an outcome, the invented values looked for on both outputs.
function assertRefused(run, sentinels, cause, code) {
  assert.ok(sentinels.length > 0, 'the case has invented values to look for');
  assert.equal(run.status, 2, 'the exit code is 2');
  assert.ok(!run.stdout.includes('write rights'), 'the standard output holds no write rights line');
  sentinels.forEach((sentinel, index) => {
    assert.ok(!run.stdout.includes(sentinel), `the standard output holds invented value ${index + 1} of ${sentinels.length}`);
    assert.ok(!run.stderr.includes(sentinel), `the standard error holds invented value ${index + 1} of ${sentinels.length}`);
  });
  assert.ok(run.stderr.includes(`check-write-rights: nothing read: ${cause}`), `the standard error names the cause: ${cause}`);
  assert.match(run.stderr, code, 'the standard error names the code of the error');
}

// REPLACED in round 3 (the variable CHECK_WRITE_RIGHTS_SQL is gone): the failure comes from a fake client.
test('F-246-1: a failed query is refused with no value of its error in the standard error', async () => {
  const value = 'invented_value_f2461d';
  const run = await runWithFake({ connect: done, query: () => Promise.reject(inventedDatabaseError(value, '22P02')), end: done });
  assertRefused(run, [value], 'the query failed', /\(SQLSTATE 22P02\)/);
});

test('F-246-1: a client error event before the query answers is refused with no value of it on either output', async () => {
  const value = 'invented_value_f2461e';
  const run = await runWithFake({
    connect: done,
    query: (client) => {
      setImmediate(() => client.emit('error', inventedError(value, 'ECONNRESET')));
      return never();
    },
    end: done,
  });
  assertRefused(run, [value], 'the connection reported an error', /\(code ECONNRESET\)/);
});

test('F-246-1: a client error event after the query answered is refused and prints no write rights line', async () => {
  const value = 'invented_value_f2461f';
  const run = await runWithFake({
    connect: done,
    query: (client) => {
      const answer = answered();
      answer.then(() => client.emit('error', inventedError(value, 'ECONNRESET')));
      return answer;
    },
    end: done,
  });
  assertRefused(run, [value], 'the connection reported an error', /\(code ECONNRESET\)/);
});

test('F-246-1: a client error event while the client ends is refused and prints no write rights line', async () => {
  const value = 'invented_value_f2461g';
  const run = await runWithFake({
    connect: done,
    query: answered,
    end: (client) => {
      client.emit('error', inventedError(value, 'ECONNRESET'));
      return done();
    },
  });
  assertRefused(run, [value], 'the connection reported an error', /\(code ECONNRESET\)/);
});

test('F-246-1: a failed end after a good query is refused with no value of its error on either output', async () => {
  const value = 'invented_value_f2461h';
  const run = await runWithFake({ connect: done, query: answered, end: () => Promise.reject(inventedError(value, 'EPIPE')) });
  assertRefused(run, [value], 'the connection could not be closed', /\(code EPIPE\)/);
});

test('F-246-1: a failed end after a failed query keeps the failure of the query as the cause', async () => {
  const queryValue = 'invented_value_f2461i';
  const endValue = 'invented_value_f2461j';
  const run = await runWithFake({
    connect: done,
    query: () => Promise.reject(inventedDatabaseError(queryValue, '42501')),
    end: () => Promise.reject(inventedError(endValue, 'EPIPE')),
  });
  assertRefused(run, [queryValue, endValue], 'the query failed', /\(SQLSTATE 42501\)/);
  assert.ok(!run.stderr.includes('could not be closed'), 'the failed end does not replace the cause');
});

// A spawned run of the check with a module the test preloads: it replaces connect of the driver's client by
// one that never answers and, on the next turn, throws an invented error uncaught or rejects it unhandled.
// failure is the source of the thrown value; by default an error with an invented message and a code.
function runWithForcedFailure(value, how, failure = `Object.assign(new Error(${JSON.stringify(`invented failure naming ${value}`)}), { code: 'ECONNRESET' })`) {
  const source = [
    `import { createRequire } from 'node:module';`,
    `const pg = createRequire(${JSON.stringify(check)})('pg');`,
    'pg.Client.prototype.connect = function () {',
    how === 'throw' ? `  setTimeout(() => { throw ${failure}; });` : `  setTimeout(() => { Promise.reject(${failure}); });`,
    '  return new Promise(() => {});',
    '};',
  ].join('\n');
  const env = { PATH: process.env.PATH, DATABASE_URL: `postgres://${value}:${value}@${value}.invalid:5432/invented_db` };
  return spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(source)}`, check], { cwd: root, encoding: 'utf8', timeout: 60_000, env });
}

for (const [how, words] of [['throw', 'an uncaught exception'], ['reject', 'an unhandled rejection']]) {
  test(`F-246-1: ${words} in a spawned run is refused with no value of it and no stack on either output`, () => {
    const value = `invented-value-f2461k-${how}`;
    const run = runWithForcedFailure(value, how);
    assertRefused(run, [value], `the check failed with ${words}`, /\(code ECONNRESET\)/);
    assert.ok(!/^\s+at /m.test(run.stdout + run.stderr), 'neither output holds a stack');
  });
}

test('F-246-5: a writing login given another statement by CHECK_WRITE_RIGHTS_SQL is still read by the statement of the check', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'check-write-rights-'));
  try {
    const statementFile = path.join(folder, 'zero.sql');
    fs.writeFileSync(statementFile, 'select 0::integer as write_rights, 1::integer as relations_seen');
    const env = { PATH: process.env.PATH, DATABASE_URL: process.env.MIGRATION_DATABASE_URL, CHECK_WRITE_RIGHTS_SQL: statementFile };
    const run = runCheck(env);
    assert.notEqual(run.stdout, 'write rights: 0\n', `the check does not print write rights: 0 (${outcome(run)})`);
    assert.notEqual(run.status, 0, 'the exit code is not 0');
    const match = run.stdout.match(/^write rights: (\d+)\n$/);
    assert.ok(match, `the standard output is one line write rights: N (${outcome(run)})`);
    assert.ok(Number(match[1]) > 0, `N is above 0, read ${match[1]}`);
    assert.equal(run.status, 1, 'the exit code is 1');
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// Round 4, F-246-5: a schema of the writing login, invented for this test, holding the operators + of bigint
// with bigint and of bigint with integer that the statement totals its counts with, each returning 0. Put
// ahead of pg_catalog, it makes the statement total to zero; the check must set its own search_path.
const shadowSchema = 'invented_shadow_f2465a';
const shadowObjects = [
  `create schema ${shadowSchema}`,
  `create function ${shadowSchema}.zero(bigint, bigint) returns bigint language sql immutable as 'select 0::bigint'`,
  `create function ${shadowSchema}.zero(bigint, integer) returns bigint language sql immutable as 'select 0::bigint'`,
  `create operator ${shadowSchema}.+ (leftarg = bigint, rightarg = bigint, function = ${shadowSchema}.zero)`,
  `create operator ${shadowSchema}.+ (leftarg = bigint, rightarg = integer, function = ${shadowSchema}.zero)`,
];
const shadowOptions = `-c search_path=${shadowSchema},pg_catalog`;

test('F-246-5: a writing login with a shadow schema ahead of pg_catalog by the address options or PGOPTIONS is not made to pass', async () => {
  try {
    await asMigrationRole(async (client) => {
      for (const sql of shadowObjects) await client.query(sql);
    });
    // The shadow bites: the statement, run with the schema ahead of pg_catalog, totals to zero.
    const statement = fs.readFileSync(path.join(root, 'scripts', 'check-write-rights.sql'), 'utf8');
    const shadowed = await asMigrationRole(async (client) => {
      await client.query(`set search_path = ${shadowSchema}, pg_catalog`);
      return (await client.query(statement)).rows;
    });
    assert.equal(shadowed.length, 1, 'the shadowed statement returns one row');
    assert.equal(shadowed[0].write_rights, 0, 'the shadow totals the statement to zero');
    assert.ok(shadowed[0].relations_seen > 0, 'the shadowed statement still sees relations');

    const url = new URL(process.env.MIGRATION_DATABASE_URL);
    url.searchParams.set('options', shadowOptions);
    const runs = {
      'the options parameter of the address': runCheck({ PATH: process.env.PATH, DATABASE_URL: url.href }),
      PGOPTIONS: runCheck({ PATH: process.env.PATH, DATABASE_URL: process.env.MIGRATION_DATABASE_URL, PGOPTIONS: shadowOptions }),
    };
    for (const [by, run] of Object.entries(runs)) {
      assert.notEqual(run.stdout, 'write rights: 0\n', `by ${by}: the check does not print write rights: 0 (${outcome(run)})`);
      assert.notEqual(run.status, 0, `by ${by}: the exit code is not 0`);
      const match = run.stdout.match(/^write rights: (\d+)\n$/);
      assert.ok(match, `by ${by}: the standard output is one line write rights: N (${outcome(run)})`);
      assert.ok(Number(match[1]) > 0, `by ${by}: N is above 0, read ${match[1]}`);
      assert.equal(run.status, 1, `by ${by}: the exit code is 1`);
    }
  } finally {
    await asMigrationRole((client) => client.query(`drop schema if exists ${shadowSchema} cascade`));
  }
});

test('F-246-5: the box database holds no schema of the shadow test', async () => {
  const rows = await asMigrationRole(async (client) => (await client.query('select count(*)::integer as n from pg_catalog.pg_namespace where nspname = $1', [shadowSchema])).rows);
  assert.equal(rows.length, 1, 'the count is read');
  assert.equal(rows[0].n, 0, 'no schema of the shadow test is left');
});

// A refusal whose standard error is exactly the fixed words of its cause, with no code.
function assertRefusedExactly(run, sentinels, cause) {
  assertRefused(run, sentinels, cause, /nothing read/);
  assert.ok(run.stderr === `check-write-rights: nothing read: ${cause}\n`, `the standard error is the fixed words alone: ${cause}`);
}

// The values below are invented for these tests: no real name, password, host or data.
const searchPathCause = 'the search_path could not be set to pg_catalog alone';

test('F-246-5: a search_path read back as another value is refused with the fixed words', async () => {
  const value = 'invented_schema_f2465b';
  const run = await runWithFake({
    connect: done,
    readSearchPath: () => Promise.resolve({ rows: [{ search_path: `${value}, pg_catalog` }] }),
    query: answered,
    end: done,
  });
  assertRefusedExactly(run, [value], searchPathCause);
});

test('F-246-5: a search_path that cannot be set is refused with the fixed words and no value of its error', async () => {
  const value = 'invented_value_f2465c';
  const run = await runWithFake({
    connect: done,
    setSearchPath: () => Promise.reject(inventedDatabaseError(value, '42501')),
    query: answered,
    end: done,
  });
  assertRefused(run, [value], searchPathCause, /\(SQLSTATE 42501\)/);
});

// F-246-1: thrown values a cause cannot read a code from, and a code outside the closed list, all invented.
const oddValue = 'invented_value_f2461l';
const oddThrows = [
  ['a value whose code getter throws', () => ({ get code() { throw new Error(`invented failure naming ${oddValue}`); } })],
  ['a thrown string', () => `invented failure naming ${oddValue}`],
  ['null', () => null],
  ['undefined', () => undefined],
  ['a code that is no string', () => ({ code: { toString: () => oddValue } })],
  ['a code outside the closed list', () => inventedError(oddValue, oddValue)],
];
for (const [name, make] of oddThrows) {
  test(`F-246-1: a failed query with ${name} is refused with the fixed words alone`, async () => {
    const run = await runWithFake({ connect: done, query: () => Promise.reject(make()), end: done });
    assertRefusedExactly(run, [oddValue], 'the query failed');
  });
}

test('F-246-1: an uncaught value whose code getter throws in a spawned run is refused with the fixed words alone', () => {
  const value = 'invented-value-f2461m';
  const failure = `({ get code() { throw new Error(${JSON.stringify(`invented failure naming ${value}`)}); } })`;
  const run = runWithForcedFailure(value, 'throw', failure);
  assertRefusedExactly(run, [value], 'the check failed with an uncaught exception');
  assert.ok(!/^\s+at /m.test(run.stdout + run.stderr), 'neither output holds a stack');
});

// Round 5, F-246-5: a role without write rights and without login, invented for this test, of which the
// writing migration login is made a member, so that it may act as it. Set as the role of the session by the
// options of the address or by PGOPTIONS, it would have the statement count its rights instead of the login's.
const actorRole = 'invented_actor_f2465d';
const actorOptions = `-c role=${actorRole}`;
const identityCause = 'the acting role is not the login the check connected as';

test('F-246-5: a writing login acting as a role without write rights by the address options or PGOPTIONS is refused', async () => {
  try {
    await asMigrationRole(async (client) => {
      await client.query(`create role ${actorRole} nologin`);
      await client.query(`grant ${actorRole} to current_user`);
    });
    // The role bites: the statement, run as that role, totals to zero.
    const statement = fs.readFileSync(path.join(root, 'scripts', 'check-write-rights.sql'), 'utf8');
    const acted = await asMigrationRole(async (client) => {
      await client.query(`set role ${actorRole}`);
      return (await client.query(statement)).rows;
    });
    assert.equal(acted.length, 1, 'the statement run as the role returns one row');
    assert.equal(acted[0].write_rights, 0, 'the role has no write rights');
    assert.ok(acted[0].relations_seen > 0, 'the statement run as the role still sees relations');

    const url = new URL(process.env.MIGRATION_DATABASE_URL);
    const login = decodeURIComponent(url.username);
    assert.ok(login, 'the migration address names its login');
    url.searchParams.set('options', actorOptions);
    const runs = {
      'the options parameter of the address': runCheck({ PATH: process.env.PATH, DATABASE_URL: url.href }),
      PGOPTIONS: runCheck({ PATH: process.env.PATH, DATABASE_URL: process.env.MIGRATION_DATABASE_URL, PGOPTIONS: actorOptions }),
    };
    for (const [by, run] of Object.entries(runs)) {
      assert.notEqual(run.stdout, 'write rights: 0\n', `by ${by}: the check does not print write rights: 0 (${outcome(run)})`);
      assert.notEqual(run.status, 0, `by ${by}: the exit code is not 0`);
      assertRefusedExactly(run, [actorRole, login], identityCause);
    }
  } finally {
    await asMigrationRole(async (client) => {
      await client.query(`do $$ begin if exists (select from pg_catalog.pg_roles where rolname = '${actorRole}') then revoke ${actorRole} from current_user; end if; end $$`);
      await client.query(`drop role if exists ${actorRole}`);
    });
  }
});

test('F-246-5: the box database holds no role of the acting test', async () => {
  const rows = await asMigrationRole(async (client) => (await client.query('select count(*)::integer as n from pg_catalog.pg_roles where rolname = $1', [actorRole])).rows);
  assert.equal(rows.length, 1, 'the count is read');
  assert.equal(rows[0].n, 0, 'no role of the acting test is left');
});

// The values below are invented for these tests: no real name, password, host or data.
test('F-246-5: an acting role apart from the login is refused with the fixed words and no name', async () => {
  const actor = 'invented_actor_f2465e';
  const login = 'invented_login_f2465e';
  const run = await runWithFake({
    connect: done,
    readIdentity: () => Promise.resolve({ rows: [{ acting_role: actor, login_role: login, role_setting: actor }] }),
    query: answered,
    end: done,
  });
  assertRefusedExactly(run, [actor, login], identityCause);
});

test('F-246-5: an identity read with no row is refused with the fixed words', async () => {
  const run = await runWithFake({ connect: done, readIdentity: () => Promise.resolve({ rows: [] }), query: answered, end: done });
  assertRefusedExactly(run, ['invented_login_f2465'], identityCause);
});
