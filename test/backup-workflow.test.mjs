// The weekly encrypted backup of the production database (priitkustala/ai-news-backend#72, WB-1). Both
// workflows, backup-database.yml and deploy-database.yml, are read as text (no YAML package), in the form of
// deploy-database-workflow.test.mjs: started only by the weekly schedule or by hand; one job in production;
// its three steps equal, line for line, to the checkout, dump and upload steps of deploy-database.yml, so the
// two cannot drift; none of the migration steps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => fs.readFileSync(path.join(root, '.github', 'workflows', name), 'utf8');
const text = read('backup-database.yml');
const lines = text.split(/\r?\n/);
const deployLines = read('deploy-database.yml').split(/\r?\n/);

// A workflow's job steps, each a list of its lines, from its `      - ` line to the next one.
function steps(lines) {
  const start = lines.indexOf('    steps:');
  assert.ok(start >= 0, 'the job has steps');
  const result = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('      - ')) result.push([line]);
    else if (line.startsWith('       ') || line === '') result[result.length - 1]?.push(line);
    else break;
  }
  return result.map((step) => step.filter((line) => line !== ''));
}

const nameOf = (step) => step.map((line) => line.match(/^      [- ] name: (.+)$/)?.[1]).find(Boolean);

// The three steps of deploy-database.yml the backup copies: the checkout, the step dump and the upload right after it.
function deploySource() {
  const all = steps(deployLines);
  const checkout = all.filter((step) => step[0].startsWith('      - uses: actions/checkout@'));
  assert.equal(checkout.length, 1, 'deploy-database.yml has one checkout step');
  const dump = all.flatMap((step, i) => (nameOf(step) === 'dump' ? [i] : []));
  assert.equal(dump.length, 1, 'deploy-database.yml has one step dump');
  assert.ok(dump[0] + 1 < all.length, 'deploy-database.yml has a step after dump');
  return [checkout[0], all[dump[0]], all[dump[0] + 1]];
}

// The non-empty lines of a top-level section, from its key line to the next top-level key.
function section(key) {
  const start = lines.indexOf(key);
  assert.ok(start >= 0, `the file has ${key}`);
  const end = lines.findIndex((line, i) => i > start && /^[a-z]/.test(line));
  assert.ok(end > start, `${key} is followed by another key`);
  return lines.slice(start + 1, end).filter((line) => line !== '');
}

test('the only triggers are the weekly schedule and the start by hand', () => {
  const on = lines.indexOf('on:');
  const end = lines.indexOf('permissions:');
  assert.ok(on >= 0 && end > on, 'on: comes before permissions:');
  const triggers = lines.slice(on + 1, end).filter((line) => line !== '');
  assert.equal(triggers.length, 3);
  assert.deepEqual(triggers, ['  schedule:', "    - cron: '0 3 * * 1'", '  workflow_dispatch:']);
  assert.ok(lines.length > triggers.length, 'the file is read');
  assert.equal(lines.filter((line) => /^\s*(push:|pull_request|paths:)/.test(line)).length, 0);
});

test('one job in production, read-only, never two at once, with the secret line of deploy-database.yml', () => {
  const permissions = section('permissions:');
  assert.equal(permissions.length, 1);
  assert.deepEqual(permissions, ['  contents: read']);
  const concurrency = section('concurrency:');
  assert.equal(concurrency.length, 2);
  assert.deepEqual(concurrency, ['  group: backup-database-production', '  cancel-in-progress: false']);
  for (const line of ['    environment: production', '    timeout-minutes: 10', '    runs-on: ubuntu-24.04']) {
    assert.ok(lines.includes(line), line);
  }
  assert.equal(text.split('${{ secrets').length - 1, 1, 'one secret reference');
  const secret = lines.filter((line) => line.includes('${{ secrets.'));
  const deploySecret = deployLines.filter((line) => line.includes('${{ secrets.'));
  assert.equal(secret.length, 1);
  assert.equal(deploySecret.length, 1, 'deploy-database.yml has one secret reference');
  assert.equal(secret[0], deploySecret[0]);
  const env = lines.slice(lines.indexOf('    env:') + 1, lines.indexOf('    steps:'));
  assert.equal(env.length, 1, 'the job env holds one line');
  assert.deepEqual(env, [deploySecret[0]]);
  assert.equal(text.split('${{ vars.').length - 1, 1, 'one variable reference');
  const variable = lines.filter((line) => line.includes('${{ vars.'));
  assert.equal(variable.length, 1);
  const dump = steps(lines).filter((step) => nameOf(step) === 'dump');
  assert.equal(dump.length, 1, 'the file has one step dump');
  assert.ok(dump[0].includes(variable[0]), 'the variable is on the step dump');
  const dryRun = lines.filter((line) => line.includes('DRY_RUN') && !line.startsWith('#'));
  assert.equal(dryRun.length, 2, 'DRY_RUN stands only in the two copied if lines');
  assert.deepEqual(dryRun, ["        if: env.DRY_RUN != 'true'", "      - if: env.DRY_RUN != 'true'"]);
});

test('the three steps equal the checkout, dump and upload steps of deploy-database.yml, line for line', () => {
  const own = steps(lines);
  assert.equal(own.length, 3);
  const source = deploySource();
  assert.equal(source.length, 3);
  for (const [i, step] of source.entries()) {
    assert.ok(step.length > 0, `source step ${i + 1} has lines`);
    assert.equal(own[i].length, step.length, `step ${i + 1} has the line count of its source`);
    assert.deepEqual(own[i], step, `step ${i + 1} equals its source`);
  }
  assert.equal(nameOf(own[1]), 'dump');
  assert.match(own[2].join('\n'), /uses: actions\/upload-artifact@[0-9a-f]{40} # v\d/);
  assert.ok(own[2].includes('          retention-days: 30'));
});

test('no migration step: no dry run, apply, after or sources; no continue-on-error, no always()', () => {
  const own = steps(lines);
  assert.equal(own.length, 3);
  const names = own.map(nameOf).filter(Boolean);
  assert.equal(names.length, 1);
  assert.deepEqual(names, ['dump']);
  const named = lines.filter((line) => /^\s*-?\s*name: /.test(line));
  assert.ok(named.length > 0, 'the file has named lines');
  for (const name of ['dry run', 'apply', 'after', 'sources']) {
    assert.equal(named.filter((line) => line.trim().replace(/^- /, '') === `name: ${name}`).length, 0, `no step ${name}`);
  }
  assert.ok(text.length > 0, 'the file is read');
  assert.equal(text.includes('continue-on-error'), false);
  assert.equal(text.includes('always()'), false);
});
