// The apply-migrations row and the rollback rule in AGENTS.md, read as text, the case of
// deploy-database-workflow.test.mjs (priitkustala/ai-news-backend#80): the case stays here while the workflow
// moved to the private job repository (priitkustala/ai-news#277).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const agents = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8').split(/\r?\n/);

test('AGENTS.md carries the apply-migrations row and the rollback rule', () => {
  assert.equal(agents.filter((line) => line === '## Rollback').length, 1);
  assert.ok(agents.some((line) => line.startsWith('| Apply only the pending migrations') && line.includes('`node dist/cli.js apply-migrations [--dry-run]`')));
  const start = agents.indexOf('## Rollback');
  const end = agents.findIndex((line, i) => i > start && line.startsWith('## '));
  assert.ok(agents.slice(start, end).some((line) => line.includes('never by an agent')));
});
