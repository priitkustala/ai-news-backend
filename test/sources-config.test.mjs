// The committed source list config/sources.json (priitkustala/ai-news#108; approved settlement
// 47 of 2026-11-09): its shape, the six changed or new rows, the two laptop rows (priitkustala/ai-news-backend#86),
// the one Anthropic mirror row, and
// draw-sample's own parse of it through the built command (a refusal before any fetch, so no
// feed is requested). Runs after npm run build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSources } from '../dist/measure/draw.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'config', 'sources.json');
const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const CATEGORIES = new Set(['releases', 'research', 'policy', 'business', 'other']);

// The rule of one row by its own fields (priitkustala/ai-news-backend#67): any id may be any of the
// four kinds (hackernews since priitkustala/ai-news-backend#70) and either display value, so a second page row
// or any feed is one more row.
function rowRule(s) {
  assert.ok(['feed', 'page', 'reddit', 'hackernews'].includes(s.source_type), `${s.id}: source_type ${s.source_type}`);
  assert.ok(['title-link', 'feed-summary'].includes(s.display_policy), `${s.id}: display_policy ${s.display_policy}`);
  assert.ok(!('ai_only' in s) || typeof s.ai_only === 'boolean', `${s.id}: ai_only ${s.ai_only}`);
}

test('config/sources.json parses and holds a list under the key sources', () => {
  const config = read();
  assert.ok(Array.isArray(config.sources) && config.sources.length > 0);
});

test('every row is well formed and the ids are unique', () => {
  const { sources } = read();
  assert.equal(new Set(sources.map((s) => s.id)).size, sources.length, 'ids are unique');
  for (const s of sources) {
    rowRule(s);
    assert.ok(Array.isArray(s.default_categories) && s.default_categories.every((c) => CATEGORIES.has(c)), `${s.id}: categories`);
    assert.ok(typeof s.source_weight === 'number' && s.source_weight > 0, `${s.id}: source_weight`);
  }
});

const CHANGED = {
  'techpolicy-press': ['https://www.techpolicy.press/rss/feed.xml', ['policy']],
  'simon-willison': ['https://simonwillison.net/tags/ai.atom', ['releases', 'business']],
  'google-ai-blog': ['https://blog.google/innovation-and-ai/technology/ai/rss/', ['releases', 'research']],
  'nvidia-blog': ['https://blogs.nvidia.com/feed/', ['releases', 'business']],
  'mit-technology-review-ai': ['https://www.technologyreview.com/topic/artificial-intelligence/feed', ['research', 'business']],
  'import-ai': ['https://importai.substack.com/feed', ['research', 'policy']],
};

for (const [id, [feedUrl, categories]] of Object.entries(CHANGED)) {
  test(`the row ${id} has its approved address and categories`, () => {
    const row = read().sources.find((s) => s.id === id);
    assert.ok(row, `${id} is listed`);
    assert.equal(row.feed_url, feedUrl);
    assert.deepEqual(row.default_categories, categories);
  });
}

// priitkustala/ai-news-backend#86: both feeds answer HTTP 403 to the production runner (#75), so their rows come
// back marked for the laptop runner; no other row carries a runner (absent means cloud).
const LAPTOP = ['eu-ai-act-newsletter', 'import-ai'];

test('eu-ai-act-newsletter and import-ai are rows marked laptop, the other 15 carry no runner (priitkustala/ai-news-backend#86)', () => {
  const { sources } = read();
  assert.equal(sources.length, 17);
  for (const id of LAPTOP) assert.equal(sources.find((s) => s.id === id)?.runner, 'laptop', `${id} is a row marked laptop`);
  const others = sources.filter((s) => !LAPTOP.includes(s.id));
  assert.equal(others.length, 15);
  for (const s of others) assert.ok(!('runner' in s), `${s.id} carries no runner`);
});

test('the row eu-ai-act-newsletter is as before priitkustala/ai-news-backend#75, plus its runner', () => {
  assert.deepEqual(read().sources.find((s) => s.id === 'eu-ai-act-newsletter'), {
    id: 'eu-ai-act-newsletter',
    name: 'EU AI Act Newsletter',
    feed_url: 'https://artificialintelligenceact.substack.com/feed',
    source_type: 'feed',
    ai_only: true,
    default_categories: ['policy'],
    display_policy: 'feed-summary',
    source_weight: 1,
    runner: 'laptop',
  });
});

test('exactly one anthropic-news-mirror row', () => {
  assert.equal(read().sources.filter((s) => s.id === 'anthropic-news-mirror').length, 1);
});

test('the anthropic-news-mirror row reads the vendor\'s own news page (priitkustala/ai-news-backend#41)', () => {
  const row = read().sources.find((s) => s.id === 'anthropic-news-mirror');
  assert.equal(row.name, 'Anthropic News');
  assert.equal(row.source_type, 'page');
  assert.equal(row.feed_url, 'https://www.anthropic.com/news');
  assert.deepEqual(row.default_categories, ['releases', 'research']);
  assert.equal(row.display_policy, 'title-link');
  assert.equal(row.source_weight, 1);
});

function drawSample(sourcesFile) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-news-108-'));
  fs.writeFileSync(path.join(out, 'sample.json'), '');
  const result = spawnSync(process.execPath, [path.join(root, 'dist', 'cli.js'), 'draw-sample', '--sources', sourcesFile, '--out', out],
    { cwd: root, encoding: 'utf8' });
  fs.rmSync(out, { recursive: true, force: true });
  return result;
}

test('draw-sample parses config/sources.json and then refuses a folder that already holds sample.json', () => {
  const result = drawSample(file);
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /already holds sample\.json/);
});

test('draw-sample refuses a copy of config/sources.json whose second row repeats the first id', () => {
  const config = read();
  config.sources[1] = { ...config.sources[1], id: config.sources[0].id };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-news-108-'));
  const copy = path.join(dir, 'sources.json');
  fs.writeFileSync(copy, JSON.stringify(config));
  const result = drawSample(copy);
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /a source id appears twice/);
});

// seed-sources on a list of one row, with a database address on a closed port: a refusal of the
// file exits 2 before any connection, a connection attempt exits 1.
function seedSourcesOne(row) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-news-67-'));
  try {
    const sourcesFile = path.join(dir, 'sources.json');
    fs.writeFileSync(sourcesFile, JSON.stringify({ sources: [row] }));
    return spawnSync(process.execPath, [path.join(root, 'dist', 'cli.js'), 'seed-sources', sourcesFile], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, MIGRATION_DATABASE_URL: 'postgres://unit@127.0.0.1:9/none' },
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('backend#67 AC-1: seed-sources refuses a row of source_type rss naming its id, before any connection', () => {
  const result = seedSourcesOne({
    id: 'typo-feed',
    name: 'Typo feed',
    feed_url: 'http://example.invalid/typo-feed.xml',
    source_type: 'rss',
    default_categories: ['releases'],
    display_policy: 'feed-summary',
    source_weight: 1,
  });
  assert.equal(result.status, 2, result.stderr);
  assert.ok(result.stderr.includes('--sources <file>: source typo-feed: source_type must be feed, page, reddit or hackernews'), result.stderr);
});

test('backend#67 AC-2: seed-sources refuses a row of display_policy full-text naming its id', () => {
  const result = seedSourcesOne({
    id: 'typo-display',
    name: 'Typo display',
    feed_url: 'http://example.invalid/typo-display.xml',
    source_type: 'feed',
    default_categories: ['releases'],
    display_policy: 'full-text',
    source_weight: 1,
  });
  assert.equal(result.status, 2, result.stderr);
  assert.ok(result.stderr.includes('--sources <file>: source typo-display: display_policy must be title-link or feed-summary'), result.stderr);
});

test('backend#67 AC-3: a copy of the list with a second page row passes the per-row rule', () => {
  const committed = read();
  const config = read();
  config.sources.push({
    id: 'second-page-row',
    name: 'Second page row',
    feed_url: 'http://example.invalid/news',
    source_type: 'page',
    default_categories: ['releases'],
    display_policy: 'title-link',
    source_weight: 1,
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-news-67-'));
  let copy;
  try {
    const copyFile = path.join(dir, 'sources.json');
    fs.writeFileSync(copyFile, JSON.stringify(config));
    copy = JSON.parse(fs.readFileSync(copyFile, 'utf8'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(copy.sources.length, committed.sources.length + 1);
  for (const s of copy.sources) rowRule(s);
  for (const s of committed.sources) rowRule(s);
});

test('backend#70 AC-5 (@CS-9): a row of kind hackernews loads, a row of kind hn is refused naming typo-hn before any connection', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-news-70-'));
  try {
    const hackerNewsFile = path.join(dir, 'hackernews.json');
    fs.writeFileSync(hackerNewsFile, JSON.stringify({
      sources: [{
        id: 'hacker-news',
        name: 'Hacker News',
        feed_url: 'https://hacker-news.firebaseio.com/v0/topstories.json',
        source_type: 'hackernews',
        default_categories: ['other'],
        display_policy: 'feed-summary',
        source_weight: 1,
      }],
    }));
    const loaded = readSources(hackerNewsFile).sources;
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].source_type, 'hackernews');
    const typoFile = path.join(dir, 'typo-hn.json');
    fs.writeFileSync(typoFile, JSON.stringify({
      sources: [{
        id: 'typo-hn',
        name: 'Typo HN',
        feed_url: 'http://example.invalid/typo.json',
        source_type: 'hn',
        default_categories: ['other'],
        display_policy: 'feed-summary',
        source_weight: 1,
      }],
    }));
    const result = spawnSync(process.execPath, [path.join(root, 'dist', 'cli.js'), 'seed-sources', typoFile], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, MIGRATION_DATABASE_URL: 'postgres://unit@127.0.0.1:9/none' },
    });
    assert.equal(result.status, 2, result.stderr);
    assert.ok(result.stderr.includes('--sources <file>: source typo-hn: source_type must be feed, page, reddit or hackernews'), result.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
