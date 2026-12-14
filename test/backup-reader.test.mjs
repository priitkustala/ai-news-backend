// The backup reading role and its write-rights check (priitkustala/ai-news#246 AC-1 to AC-3, settlement
// 210): the check scripts/check-write-rights.mjs run as the job role finds write rights and exits 1 (AC-2);
// run with no address it reads nothing and exits 2; run as the backup reading role, given a throwaway login
// for the run, it prints write rights: 0 and exits 0 (AC-1); that login is refused an insert, an update and
// a delete on public.items (AC-3); and the login is taken away again at the end. The tests F-246-1 (finding
// F-246-1 of round 1) run the check on a malformed address, an unreachable host, a refused sign-in and a
// failed query, each with invented values, and find none of them in its standard error.
// This file changes the login of one role of the stack database for its run (and takes it back, in its last
// test and in its after hook): it runs alone, never in the same node --test call as other files. Runs after
// npm run build against the box stack migrated with `node dist/cli.js migrate`; the addresses are loaded from
// the stack's local.env as the commands load them and never printed, and the throwaway password lives only in
// a variable of this file.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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

test('F-246-1: a failed query is refused with no value of its error in the standard error', () => {
  const value = 'invented_value_f2461d';
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'check-write-rights-'));
  try {
    const statementFile = path.join(folder, 'failing.sql');
    fs.writeFileSync(statementFile, `select '${value}'::integer as write_rights, 1 as relations_seen`);
    const env = { PATH: process.env.PATH, DATABASE_URL: process.env.DATABASE_URL, CHECK_WRITE_RIGHTS_SQL: statementFile };
    assertRefusedWithout(env, [value], 'the query failed', /\(SQLSTATE 22P02\)/);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
