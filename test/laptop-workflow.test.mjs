// The laptop ingest workflow (priitkustala/ai-news-backend#87), read as text (no YAML package): a copy of
// the cloud ingest workflow ingest.yml that differs only in its header comment and five places, so the
// sources marked runner laptop run by the same steps. A change of ingest.yml must be made in the copy
// ingest-laptop.yml too, or this test fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cloudPath = path.join(root, '.github', 'workflows', 'ingest.yml');
const laptopPath = path.join(root, '.github', 'workflows', 'ingest-laptop.yml');

function assertLaptopExists() {
  assert.ok(fs.existsSync(laptopPath), 'the file .github/workflows/ingest-laptop.yml exists');
}

const read = (file) => fs.readFileSync(file, 'utf8').split('\n');

// The index of the line name:, the first line below the header comment.
function nameAt(lines, file) {
  const at = lines.findIndex((line) => line.startsWith('name:'));
  assert.ok(at >= 0, `${file} has a line name:`);
  return at;
}

// The five places: each old block of lines and the lines that replace it in the copy.
const PLACES = [
  { what: 'the workflow name', from: ['name: ingest'], to: ['name: ingest-laptop'] },
  {
    what: 'the three schedule entries',
    from: ['    - cron: \'17 4 * * *\'', '    - cron: \'17 10 * * *\'', '    - cron: \'17 16 * * *\''],
    to: ['    - cron: \'17 5 * * *\''],
  },
  { what: 'the concurrency group', from: ['  group: ingest-production'], to: ['  group: ingest-laptop'] },
  { what: 'the runner', from: ['    runs-on: ubuntu-24.04'], to: ['    runs-on: [self-hosted, laptop-ingest]'] },
  {
    what: 'the ingest command',
    from: ['          node dist/cli.js ingest "$run_date" $dry_run_flag | tee "$RUNNER_TEMP/ingest-report.json"'],
    to: ['          node dist/cli.js ingest "$run_date" --runner laptop $dry_run_flag | tee "$RUNNER_TEMP/ingest-report.json"'],
  },
];

// The start of every place where the block occurs in the lines.
function occurrences(lines, block) {
  const result = [];
  for (let at = 0; at + block.length <= lines.length; at += 1) {
    if (block.every((line, offset) => lines[at + offset] === line)) result.push(at);
  }
  return result;
}

test('ingest-laptop.yml equals ingest.yml but for its header and five places', () => {
  assertLaptopExists();
  const cloud = read(cloudPath);
  let expected = cloud.slice(nameAt(cloud, 'ingest.yml'));
  for (const place of PLACES) {
    const found = occurrences(expected, place.from);
    assert.equal(found.length, 1, `${place.what} is found exactly once in ingest.yml`);
    expected = [...expected.slice(0, found[0]), ...place.to, ...expected.slice(found[0] + place.from.length)];
  }
  const laptop = read(laptopPath);
  assert.deepEqual(laptop.slice(nameAt(laptop, 'ingest-laptop.yml')), expected);
});

test('the header of ingest-laptop.yml holds only comments and names its item', () => {
  assertLaptopExists();
  const laptop = read(laptopPath);
  const header = laptop.slice(0, nameAt(laptop, 'ingest-laptop.yml'));
  assert.ok(header.length >= 1, 'the file has header comments');
  assert.ok(header.every((line) => line.startsWith('#')), 'only comments above name:');
  assert.ok(header.some((line) => line.includes('priitkustala/ai-news-backend#87')), 'a header line names priitkustala/ai-news-backend#87');
});
