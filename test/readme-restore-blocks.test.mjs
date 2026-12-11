// The restore rehearsal of the backup README runs when its blocks are pasted as written (priitkustala/ai-news#241
// AC-2, settlement 198). README.md is read as text, in the form of backup-workflow.test.mjs: the section
// Restore rehearsal holds the seven steps 1 to 7, and a line that reads standard input stands alone in its block,
// so a paste never feeds the lines after it to that line as its input.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lines = fs.readFileSync(path.join(root, 'README.md'), 'utf8').split(/\r?\n/);

// The lines of the section, from its heading to the next heading of the same level or the end of the file.
function section() {
  const start = lines.indexOf('## Restore rehearsal');
  assert.ok(start >= 0, 'README.md has the section ## Restore rehearsal');
  const end = lines.findIndex((line, i) => i > start && line.startsWith('## '));
  return lines.slice(start + 1, end < 0 ? lines.length : end);
}

// The numbered steps of the section, each with its blocks; a block is the list of lines between two fence lines.
function restoreSteps() {
  const steps = [];
  let block = null;
  for (const line of section()) {
    if (/^\s*```$/.test(line)) {
      if (block === null) {
        assert.ok(steps.length > 0, 'a block belongs to a numbered step');
        block = [];
      } else {
        steps[steps.length - 1].blocks.push(block);
        block = null;
      }
      continue;
    }
    if (block !== null) {
      block.push(line);
      continue;
    }
    const number = line.match(/^(\d+)\. /);
    if (number) steps.push({ number: Number(number[1]), blocks: [] });
  }
  assert.equal(block, null, 'every block of the section is closed');
  return steps;
}

// A line that reads standard input: read, a gpg import, or docker exec -i fed by no redirection and no pipe.
function readsInput(line) {
  const text = line.trim();
  const words = text.split(/\s+/);
  if (words[0] === 'read') return true;
  if (words[0] === 'gpg' && words[words.length - 1] === '--import') return true;
  return text.includes('docker exec -i') && !text.includes('<') && !text.includes('|');
}

test('the section Restore rehearsal holds the seven steps 1 to 7', () => {
  const numbers = restoreSteps().map((step) => step.number);
  assert.equal(numbers.length, 7, `steps found: ${numbers.join(', ')}`);
  assert.deepEqual(numbers, [1, 2, 3, 4, 5, 6, 7]);
});

for (const n of [1, 2, 3, 4, 5, 6, 7]) {
  test(`step ${n}: a line that reads standard input stands alone in its block`, () => {
    const steps = restoreSteps().filter((step) => step.number === n);
    assert.equal(steps.length, 1, `the section has one step ${n}`);
    const blocks = steps[0].blocks;
    assert.ok(blocks.length > 0, `step ${n} holds a block`);
    for (const block of blocks.filter((lines) => lines.some(readsInput))) {
      const text = block.join('\n');
      assert.equal(block.filter((line) => line.trim() !== '').length, 1, text);
    }
  });
}
