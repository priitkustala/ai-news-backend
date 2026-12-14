// The restore rehearsal of the backup README runs when its blocks are pasted as written (priitkustala/ai-news#241
// AC-2, settlement 198). README.md is read as text, in the form of backup-workflow.test.mjs: the section
// Restore rehearsal holds the seven steps 1 to 7, and a line that reads standard input stands alone in its block,
// so a paste never feeds the lines after it to that line as its input.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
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

// The proof script on a failed Docker inspection or cleanup (priitkustala/ai-news#241, round 2, finding F-241-1): it
// runs on a README of the section form below with stubs of docker, gpg and gpgconf on PATH, all in a temporary folder
// of the test that is removed after it. No container, no database and no real key is used.
const script = path.join(root, 'scripts', 'restore-rehearsal-proof.sh');

const stubReadme = `# Stub

## Restore rehearsal

1. Read this.

2. Import the key, then decrypt.

   \`\`\`
   gpg --homedir ./gnupg --import
   \`\`\`

   \`\`\`
   gpg --homedir ./gnupg --output database-dump.sql --decrypt database-dump-<run id>.gpg
   \`\`\`

3. Start the container.

   \`\`\`
   read -rs -p 'Password: ' REHEARSAL_PASSWORD
   \`\`\`

   \`\`\`
   docker run -d --name restore-rehearsal stub-image
   docker exec restore-rehearsal pg_isready -U stub_admin
   \`\`\`

4. Check it.

   \`\`\`
   docker exec restore-rehearsal psql -U stub_admin -c 'select 1'
   \`\`\`

5. Restore.

   \`\`\`
   docker exec -i restore-rehearsal psql -U stub_admin < database-dump.sql
   \`\`\`

6. Count.

   \`\`\`
   docker exec restore-rehearsal psql -U stub_admin -tAc 'select count(*) from public.items'
   docker exec restore-rehearsal psql -U stub_admin -tAc 'select count(*) from app_private.sources'
   \`\`\`

7. Remove it.
`;

// The docker stub keeps the container as a file; STUB_PS_FAIL_AT names the call of docker ps that fails, and
// STUB_RM_FAIL makes the removal fail, with the container kept (kept) or gone (gone).
const stubs = {
  docker: `#!/usr/bin/env bash
state="$STUB_DIR/state"
case $1 in
  inspect) echo true ;;
  ps)
    calls=$(( $(cat "$state/ps-calls") + 1 ))
    echo "$calls" > "$state/ps-calls"
    if [ "$calls" = "$STUB_PS_FAIL_AT" ]; then echo 'Cannot connect to the Docker daemon' >&2; exit 1; fi
    if [ -e "$state/container" ]; then echo 0123456789ab; fi ;;
  run) touch "$state/container"; echo 0123456789ab ;;
  rm)
    if [ "$STUB_RM_FAIL" = gone ]; then rm -f "$state/container"; fi
    if [ -n "$STUB_RM_FAIL" ]; then echo 'Error response from daemon: removal refused' >&2; exit 1; fi
    rm -f "$state/container" ;;
  exec)
    case "$*" in
      *pg_dump*) echo 'CREATE TABLE stub (id int);' ;;
      *public.items*) echo 6 ;;
      *app_private.sources*) echo 5 ;;
      *' -i '*) cat > /dev/null ;;
    esac ;;
  *) echo "stub docker: unexpected $1" >&2; exit 1 ;;
esac
`,
  gpg: `#!/usr/bin/env bash
out=
prev=
for a in "$@"; do
  if [ "$prev" = --output ]; then out=$a; fi
  prev=$a
done
case " $* " in
  *' --export-secret-keys '*) echo 'stub secret key' ;;
  *' --export '*) echo 'stub public key' ;;
  *' --import '*) cat > /dev/null ;;
  *' --decrypt '*) echo 'CREATE TABLE stub (id int);' > "$out" ;;
  *' --encrypt '*) echo 'stub encrypted dump' > "$out" ;;
esac
`,
  gpgconf: '#!/usr/bin/env bash\nexit 0\n',
};

// Runs the proof script with the stubs; returns its exit code and the lines of its log.
function runProof(t, { existing = false, psFailAt = 'none', rmFail = '' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-proof-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(dir, 'state'));
  fs.writeFileSync(path.join(dir, 'state', 'ps-calls'), '0\n');
  if (existing) fs.writeFileSync(path.join(dir, 'state', 'container'), '');
  for (const [name, text] of Object.entries(stubs)) fs.writeFileSync(path.join(bin, name), text, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'README.md'), stubReadme);
  const log = path.join(dir, 'proof.log');
  const result = spawnSync('bash', [script, path.join(dir, 'README.md'), 'stub-source', log], {
    encoding: 'utf8',
    timeout: 60000,
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      TMPDIR: dir,
      STUB_DIR: dir,
      STUB_PS_FAIL_AT: psFailAt,
      STUB_RM_FAIL: rmFail,
    },
  });
  const lines = fs.readFileSync(log, 'utf8').split('\n').filter((line) => line !== '');
  return { status: result.status, lines, text: lines.join('\n') };
}

test('proof script: with working stubs the proof passes and ends 0', (t) => {
  const { status, lines, text } = runProof(t);
  assert.ok(lines.includes('PROOF PASSED items 6 sources 5'), text);
  assert.ok(lines.includes('LEFTOVERS container 0 folder absent'), text);
  assert.equal(lines.at(-1), 'PROOF END 0', text);
  assert.equal(status, 0, text);
});

test('proof script: an existing container restore-rehearsal is refused', (t) => {
  const { status, lines, text } = runProof(t, { existing: true });
  assert.ok(lines.includes('REFUSED: a container named restore-rehearsal exists'), text);
  assert.equal(lines.at(-1), 'PROOF END 2', text);
  assert.equal(status, 2, text);
});

test('proof script: a failed docker listing at preflight is refused, never read as no container', (t) => {
  const { status, lines, text } = runProof(t, { psFailAt: '1' });
  assert.ok(
    lines.some((line) => /^REFUSED: the inspection of containers named restore-rehearsal failed: .*Cannot connect to the Docker daemon/.test(line)),
    text,
  );
  assert.ok(!lines.some((line) => line.startsWith('PROOF PASSED')), text);
  assert.equal(lines.at(-1), 'PROOF END 2', text);
  assert.equal(status, 2, text);
});

test('proof script: a failed docker listing in the final check is named and ends nonzero', (t) => {
  const { status, lines, text } = runProof(t, { psFailAt: '2' });
  assert.ok(
    lines.some((line) => /^CHECK FAILED: the inspection of containers named restore-rehearsal: .*Cannot connect to the Docker daemon/.test(line)),
    text,
  );
  const leftovers = lines.filter((line) => line.startsWith('LEFTOVERS '));
  assert.equal(leftovers.length, 1, text);
  assert.ok(!leftovers[0].startsWith('LEFTOVERS container 0 '), text);
  assert.equal(lines.at(-1), 'PROOF END 1', text);
  assert.equal(status, 1, text);
});

for (const rmFail of ['kept', 'gone']) {
  test(`proof script: a failed removal of the container (container ${rmFail}) is named and ends nonzero`, (t) => {
    const { status, lines, text } = runProof(t, { rmFail });
    assert.ok(
      lines.some((line) => /^CLEANUP FAILED: the removal of the container restore-rehearsal: .*removal refused/.test(line)),
      text,
    );
    assert.equal(lines.at(-1), 'PROOF END 1', text);
    assert.equal(status, 1, text);
  });
}
