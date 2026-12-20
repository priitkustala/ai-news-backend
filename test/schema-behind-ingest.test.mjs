// The ingest job on a database behind its code (priitkustala/ai-news#239 AC-1 and AC-3, settlement
// 194): the column ai_only of app_private.sources is renamed to ai_only_t239 for the run, so the
// job's first read names a column the database lacks (SQLSTATE 42703); the spawned command must end
// with exit code 4 and the line of a database behind the code, print no report and write no row.
// This file changes the stack database for its run (the rename and its rename back): it runs alone,
// never in the same node --test call as other files. Runs after npm run build against the box stack
// migrated with `node dist/cli.js migrate`; the address is loaded from the stack's local.env as the
// command loads it and never printed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadLocalEnv } from '../dist/env.js';
import { withClient } from '../dist/db.js';

loadLocalEnv();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const query = (sql, params = []) => withClient('MIGRATION_DATABASE_URL', async (client) => (await client.query(sql, params)).rows);

async function hasColumn(name) {
  const [row] = await query(
    `select count(*)::int as n from information_schema.columns
      where table_schema = 'app_private' and table_name = 'sources' and column_name = $1`, [name]);
  return row.n === 1;
}

async function renameBack() {
  if (await hasColumn('ai_only_t239')) await query('alter table app_private.sources rename column ai_only_t239 to ai_only');
}

async function counts() {
  const [row] = await query('select (select count(*) from public.items)::int as items, (select count(*) from public.ingestion_runs)::int as runs');
  assert.ok(Number.isInteger(row.items) && Number.isInteger(row.runs), 'both counts read from the database');
  return row;
}

let before239;

before(async () => {
  if (!process.env.MIGRATION_DATABASE_URL) {
    throw new Error('Set-up: MIGRATION_DATABASE_URL is not set; run `node dist/cli.js keys` and start the stack, or set it.');
  }
  // A run cut short may have left the column renamed.
  await renameBack();
  assert.ok(await hasColumn('ai_only'), 'Set-up: app_private.sources has the column ai_only');
  before239 = await counts();
  await query('alter table app_private.sources rename column ai_only to ai_only_t239');
});

after(async () => {
  await renameBack();
  assert.ok(await hasColumn('ai_only'), 'the column ai_only is back');
});

test('ingest on a database without the column ai_only exits 4 with the line of a database behind the code and writes nothing', async (t) => {
  const run = spawnSync(process.execPath, ['dist/cli.js', 'ingest', '2026-11-20'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 120_000,
  });
  const after239 = await counts();
  t.diagnostic(`counts items ${before239.items} ${after239.items} runs ${before239.runs} ${after239.runs}`);

  assert.equal(run.status, 4, run.stderr);
  assert.notEqual(run.stderr, '', 'the standard error is not empty');
  const lines = run.stderr.split('\n').filter((line) => line.trim() !== '');
  assert.ok(lines.length > 0, 'the standard error has a non-empty line');
  const last = lines[lines.length - 1];
  for (const part of ['database is behind the code', 'ai_only', '42703', 'probably', 'deploy database', 'ai-news-laptop-ingest']) {
    assert.ok(last.includes(part), `the last line holds ${part}: ${last}`);
  }
  assert.equal(run.stdout, '', 'the standard output is empty');
  assert.equal(after239.items, before239.items, 'no item written');
  assert.equal(after239.runs, before239.runs, 'no ingestion run written');
});
