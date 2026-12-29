// The draft reads its parameters from the settings row of the debrief day (priitkustala/ai-news#304, cfg round 2,
// finding F-304-CFG-1; workspace Decisions row 2321; db/migrations/0028_draft_settings.sql): the first start window,
// the story maximum, the completion token allowance, the range of ticker lines, the feed lookback and the reading
// rate. Each test gives made-up parameters (never the defaults) and computes its expectation from them, so a changed
// parameter changes what the draft does. The client is a stand-in that records each query; nothing connects.
// Runs after npm run build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as d from '../dist/draft/draft.js';
import * as r from '../dist/draft/reply.js';

// Made-up parameters of a settings row (synthetic test data, none of them a default).
const SETTINGS = {
  time_zone: 'Etc/GMT-3',
  word_limit: 321,
  first_start_minutes: 45,
  draft_max_stories: 5,
  completion_token_limit: 1234,
  ticker_lines_min: 2,
  ticker_lines_max: 5,
  feed_lookback_hours: 7,
  reading_words_per_minute: 150,
};
const FIELDS = Object.keys(SETTINGS);

// A stand-in client: records every query and answers with the given rows.
function client(rows = []) {
  const calls = [];
  return { calls, query: async (text, values) => { calls.push({ text, values }); return { rows }; } };
}

const exported = (name) => assert.equal(typeof d[name], 'function', `src/draft/draft.ts exports ${name}`);

const story = (n) => ({
  n,
  title: `Synthetic headline ${n}`,
  category: 'research',
  what_happened: 'A synthetic account of what happened.',
  why_it_matters: 'A synthetic reason why it matters.',
  your_move: 'A synthetic next step.',
});
const lines = (count) => Array.from({ length: count }, (_, index) => `Synthetic ticker line ${index + 1}.`);
const reply = (count) => JSON.stringify({ ticker_lines: lines(count), stories: [story(1)] });

test('the settings row is read once, through one schema, with every parameter of the draft', async () => {
  exported('readDraftSettings');
  const fake = client([SETTINGS]);
  assert.deepEqual(await d.readDraftSettings(fake), SETTINGS);
  assert.equal(fake.calls.length, 1, 'one query');
  assert.match(fake.calls[0].text, /app_private\.debrief_settings\(\)/);
  for (const field of FIELDS) assert.match(fake.calls[0].text, new RegExp(`\\b${field}\\b`), `the query reads ${field}`);
});

test('a missing or malformed parameter is refused by its name', () => {
  exported('parseDraftSettings');
  assert.throws(() => d.parseDraftSettings(undefined), /settings/);
  for (const field of FIELDS) {
    const missing = { ...SETTINGS };
    delete missing[field];
    assert.throws(() => d.parseDraftSettings(missing), new RegExp(field), `missing ${field}`);
  }
  for (const field of FIELDS.filter((name) => name !== 'time_zone')) {
    for (const bad of [0, -1, 1.5, String(SETTINGS[field]), null]) {
      assert.throws(() => d.parseDraftSettings({ ...SETTINGS, [field]: bad }), new RegExp(field), `${field} ${JSON.stringify(bad)}`);
    }
  }
  assert.throws(() => d.parseDraftSettings({ ...SETTINGS, time_zone: '' }), /time_zone/);
  assert.throws(() => d.parseDraftSettings({ ...SETTINGS, ticker_lines_min: SETTINGS.ticker_lines_max + 1 }), /ticker_lines_min/);
});

test('the first start claim is given first_start_minutes', async () => {
  exported('claimFirstStart');
  const fake = client([{ id: 'synthetic' }]);
  assert.equal(await d.claimFirstStart(fake, '2026-12-28', SETTINGS), true);
  assert.deepEqual(fake.calls[0].values, ['2026-12-28', SETTINGS.first_start_minutes]);
});

test('the feed query is given feed_lookback_hours, draft_max_stories and time_zone, and holds no window of its own', async () => {
  exported('feedStories');
  const fake = client([]);
  await d.feedStories(fake, SETTINGS);
  assert.deepEqual(fake.calls[0].values, [SETTINGS.feed_lookback_hours, SETTINGS.draft_max_stories, SETTINGS.time_zone]);
  assert.doesNotMatch(fake.calls[0].text, /interval '/, 'no interval written in the query');
  const changed = client([]);
  await d.feedStories(changed, { ...SETTINGS, feed_lookback_hours: SETTINGS.feed_lookback_hours + 2, draft_max_stories: SETTINGS.draft_max_stories + 3 });
  assert.deepEqual(changed.calls[0].values.slice(0, 2), [SETTINGS.feed_lookback_hours + 2, SETTINGS.draft_max_stories + 3]);
});

test('the request body carries completion_token_limit and a prompt built from the ticker range and word_limit', () => {
  exported('requestBody');
  const body = d.requestBody([], SETTINGS);
  assert.equal(body.max_completion_tokens, SETTINGS.completion_token_limit);
  const system = body.messages.find((message) => message.role === 'system');
  assert.ok(system, 'a system message');
  assert.match(system.content, new RegExp(`a list of ${SETTINGS.ticker_lines_min} to ${SETTINGS.ticker_lines_max} short lines`));
  assert.match(system.content, new RegExp(`within ${SETTINGS.word_limit} words`));
  const changed = d.requestBody([], { ...SETTINGS, completion_token_limit: SETTINGS.completion_token_limit + 1 });
  assert.equal(changed.max_completion_tokens, SETTINGS.completion_token_limit + 1);
});

test('the prompt text names the ticker range of the settings', () => {
  const prompt = d.draftPrompt(SETTINGS);
  assert.match(prompt, new RegExp(`a list of ${SETTINGS.ticker_lines_min} to ${SETTINGS.ticker_lines_max} short lines`));
  assert.match(prompt, new RegExp(`within ${SETTINGS.word_limit} words`));
});

test('the decoder takes the ticker range of the settings', () => {
  assert.doesNotThrow(() => r.decodeReply(reply(SETTINGS.ticker_lines_max), 1, SETTINGS), 'ticker_lines_max lines are accepted');
  assert.throws(() => r.decodeReply(reply(SETTINGS.ticker_lines_max + 1), 1, SETTINGS), new RegExp(`${SETTINGS.ticker_lines_min} to ${SETTINGS.ticker_lines_max}`));
  assert.throws(() => r.decodeReply(reply(SETTINGS.ticker_lines_min - 1), 1, SETTINGS), /ticker_lines/);
});

test('the reading minutes follow reading_words_per_minute', () => {
  const rate = SETTINGS.reading_words_per_minute;
  const words = (count) => Array.from({ length: count }, () => 'word').join(' ');
  assert.equal(r.readingMinutes(words(rate), rate), 1);
  assert.equal(r.readingMinutes(words(rate + 1), rate), 2);
  assert.equal(r.readingMinutes(words(2 * rate + 1), rate), 3);
});
