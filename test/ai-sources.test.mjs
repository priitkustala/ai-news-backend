// The AI-specific sources (priitkustala/ai-news#108; approved settlement 47 of 2026-11-09,
// B-04): the five ids of config/sources.json whose whole feed is AI-specific pass every item;
// nvidia-blog stays a general source. Since priitkustala/ai-news-backend#68 the property is the
// field ai_only of the source's row, read here from the rows of config/sources.json. Runs on the
// built modules after npm run build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { relevance } from '../dist/process/relevance.js';
import { readSources } from '../dist/measure/draw.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'config', 'sources.json');
const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const rowOf = (id) => read().sources.find((s) => s.id === id);

const FIVE = ['google-ai-blog', 'google-research-blog', 'import-ai', 'mit-technology-review-ai', 'simon-willison'];
const NO_KEYWORD = 'Notes on a quiet week in the garden';

test('the five ids are AI-specific and nvidia-blog is not', () => {
  for (const id of FIVE) {
    const row = rowOf(id);
    assert.ok(row, `${id} is listed`);
    assert.equal(row.ai_only, true, `${id} has ai_only true`);
  }
  const nvidia = rowOf('nvidia-blog');
  assert.ok(nvidia, 'nvidia-blog is listed');
  assert.notEqual(nvidia.ai_only, true, 'nvidia-blog has no ai_only true');
});

// priitkustala/ai-news-backend#86: the two laptop sources are rows again, so their ids are AI-specific again.
test('the two laptop sources are AI-specific ids again (priitkustala/ai-news-backend#86)', () => {
  for (const id of ['eu-ai-act-newsletter', 'import-ai']) {
    const row = rowOf(id);
    assert.ok(row, `${id} is listed`);
    assert.equal(row.ai_only, true, `${id} has ai_only true`);
  }
});

test('a title with no keyword passes for simon-willison by its source', () => {
  const row = rowOf('simon-willison');
  assert.ok(row, 'simon-willison is listed');
  assert.equal(relevance(row, NO_KEYWORD), 'source');
});

test('the same title is not kept for nvidia-blog', () => {
  const row = rowOf('nvidia-blog');
  assert.ok(row, 'nvidia-blog is listed');
  assert.equal(relevance(row, NO_KEYWORD), null);
});

const AI_ONLY = [
  'anthropic-news-mirror',
  'deepmind-blog',
  'eu-ai-act-newsletter',
  'federal-register-ai',
  'google-ai-blog',
  'google-research-blog',
  'huggingface-blog',
  'import-ai',
  'lobsters-ai',
  'mit-news-ai',
  'mit-technology-review-ai',
  'openai-news',
  'simon-willison',
  'techcrunch-ai',
];

test('backend#68 AC-1: the 17 rows give source for exactly the 14 AI-only ids and null for the 3 general ones', () => {
  const { sources } = read();
  assert.equal(sources.length, 17);
  let bySource = 0;
  for (const row of sources) {
    const method = relevance(row, NO_KEYWORD);
    assert.equal(method, AI_ONLY.includes(row.id) ? 'source' : null, `${row.id}: ${method}`);
    if (method === 'source') bySource += 1;
  }
  assert.equal(bySource, 14);
});

test('backend#68 AC-2: one more row with ai_only true is AI-only with no code change', () => {
  const config = read();
  config.sources.push({
    id: 'example-ai-feed',
    name: 'Example AI Feed',
    feed_url: 'https://example.com/feed.xml',
    source_type: 'feed',
    ai_only: true,
    default_categories: ['research'],
    display_policy: 'title-link',
    source_weight: 1,
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-news-68-'));
  let sources;
  try {
    const copy = path.join(dir, 'sources.json');
    fs.writeFileSync(copy, JSON.stringify(config));
    sources = readSources(copy).sources;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(sources.length, 18);
  const example = sources.find((s) => s.id === 'example-ai-feed');
  assert.ok(example, 'example-ai-feed is read');
  assert.equal(example.ai_only, true);
  assert.equal(relevance(example, NO_KEYWORD), 'source');
});

test('backend#68 AC-3: seed-sources refuses ai_only yes naming the source, before any connection', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-news-68-'));
  let result;
  try {
    const sourcesFile = path.join(dir, 'sources.json');
    fs.writeFileSync(sourcesFile, JSON.stringify({
      sources: [{
        id: 'typo-ai-only',
        name: 'Typo AI only',
        feed_url: 'http://example.invalid/typo.xml',
        source_type: 'feed',
        ai_only: 'yes',
        default_categories: ['research'],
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
  assert.ok(result.stderr.includes('--sources <file>: source typo-ai-only: ai_only must be true or false'), result.stderr);
});
