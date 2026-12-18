// The content review of community stories (priitkustala/ai-news#249, CR-1): exactly the rows hacker-news
// and lobsters-ai of config/sources.json are marked content_review, a present value that is not true or
// false is refused before any connection, the system message of a marked source's request carries the
// note that asks the model to refuse a page that is not AI news, and an unmarked copy represents its
// duplicate group before a marked one. Runs on the built modules after npm run build; no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSources } from '../dist/measure/draw.js';
import * as digestModule from '../dist/digest/digest.js';
import { clusterItems } from '../dist/process/dedupe.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MARKED = ['hacker-news', 'lobsters-ai'];

test('exactly hacker-news and lobsters-ai of config/sources.json read with content_review true', () => {
  const { sources } = readSources(path.join(root, 'config', 'sources.json'));
  assert.equal(sources.length, 18);
  for (const source of sources) {
    assert.equal(source.content_review, MARKED.includes(source.id), `${source.id}: content_review ${source.content_review}`);
  }
  assert.deepEqual(sources.filter((s) => s.content_review === true).map((s) => s.id).sort(), MARKED);
});

test('seed-sources refuses content_review yes naming the source, before any connection', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-news-249-'));
  let result;
  try {
    const sourcesFile = path.join(dir, 'sources.json');
    fs.writeFileSync(sourcesFile, JSON.stringify({
      sources: [{
        id: 'typo-content-review',
        name: 'Typo content review',
        feed_url: 'http://example.invalid/typo.xml',
        source_type: 'feed',
        content_review: 'yes',
        default_categories: ['other'],
        display_policy: 'feed-summary',
        source_weight: 1,
      }],
    }));
    result = spawnSync(process.execPath, [path.join(root, 'dist', 'cli.js'), 'seed-sources', sourcesFile], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, MIGRATION_DATABASE_URL: 'postgres://unit@127.0.0.1:9/none' },
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(result.status, 2, result.stderr);
  assert.ok(result.stderr.includes('--sources <file>: source typo-content-review: content_review must be true or false'), result.stderr);
});

test('digestPrompt adds the content review note for a marked source only', () => {
  const { digestPrompt, DIGEST_PROMPT } = digestModule;
  assert.equal(typeof digestPrompt, 'function');
  assert.equal(typeof DIGEST_PROMPT, 'string');
  assert.equal(digestPrompt(false), DIGEST_PROMPT);
  assert.equal(digestPrompt(false, 'A note.'), `${DIGEST_PROMPT} A note.`);
  const marked = digestPrompt(true);
  assert.ok(marked.startsWith(DIGEST_PROMPT), marked);
  const rest = marked.slice(DIGEST_PROMPT.length);
  assert.ok(rest.includes('This story comes from a community site'), rest);
  assert.ok(rest.includes('NONE'), rest);
});

test('clusterItems: an unmarked copy represents its group before a marked one; equal marks keep the present order', () => {
  const url = 'https://example.org/story';
  const copy = (id, sourceWeight, time, contentReview) =>
    ({ id, canonical_url: url, title: `${id} story`, source_weight: sourceWeight, time, content_review: contentReview });
  // An unmarked later copy of lower weight represents the group before a marked earlier one.
  const mixed = clusterItems([copy('marked', 2, 1_000, true), copy('plain', 1, 2_000, false)]);
  assert.equal(mixed.get('plain')?.is_representative, true);
  assert.equal(mixed.get('marked')?.is_representative, false);
  assert.equal(mixed.get('marked')?.cluster_id, 'plain');
  // Two marked copies and two unmarked copies: the higher weight, then the earlier, as today.
  for (const mark of [true, false]) {
    const byWeight = clusterItems([copy('light', 1, 1_000, mark), copy('heavy', 2, 2_000, mark)]);
    assert.equal(byWeight.get('heavy')?.is_representative, true, `content_review ${mark}: the higher weight`);
    const byTime = clusterItems([copy('late', 1, 2_000, mark), copy('early', 1, 1_000, mark)]);
    assert.equal(byTime.get('early')?.is_representative, true, `content_review ${mark}: the earlier`);
  }
});

test('retryPage tries the page of a marked source again until DIGEST_MAX_ATTEMPTS (priitkustala/ai-news#266)', () => {
  const { retryPage } = digestModule;
  assert.equal(typeof retryPage, 'function');
  assert.equal(retryPage(true, 0), true);
  assert.equal(retryPage(true, 1), true);
  assert.equal(retryPage(true, 2), false);
  assert.equal(retryPage(true, 3), false);
  assert.equal(retryPage(false, 0), false);
});
