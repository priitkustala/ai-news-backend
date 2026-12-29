// The Daily debrief draft's pure rules (priitkustala/ai-news#302, DDB-2; the approved settlement 267 of
// 2026-12-21): the one decoder of the model reply refuses a reply that is not the asked JSON and names the
// field; the word rule of DDB-1 (a word is a run of characters between white space); the reading minutes
// (the words over the reading rate rounded up, at least 1); the next date of a run date. The ticker range and the
// reading rate are parameters of the settings row (priitkustala/ai-news#304, cfg round 2); the test gives made-up
// ones and computes its expectations from them. Runs on the built module after npm run build; synthetic texts only,
// no request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as r from '../dist/draft/reply.js';

// A made-up ticker range and reading rate of the settings row (synthetic test data).
const RANGE = { ticker_lines_min: 1, ticker_lines_max: 2 };
const RATE = 7;

const story = (n) => ({
  n,
  title: `Synthetic headline ${n}`,
  category: 'research',
  what_happened: 'A synthetic account of what happened.',
  why_it_matters: 'A synthetic reason why it matters.',
  your_move: 'A synthetic next step.',
});
const good = () => ({ ticker_lines: ['A synthetic ticker line.'], stories: [story(1), story(2)] });
const refuses = (value, sent, pattern) => assert.throws(() => r.decodeReply(JSON.stringify(value), sent, RANGE), pattern);

test('the decoder accepts a good reply and returns its ticker lines and stories', () => {
  const reply = r.decodeReply(JSON.stringify(good()), 3, RANGE);
  assert.deepEqual(reply.ticker_lines, ['A synthetic ticker line.']);
  assert.deepEqual(reply.stories.map((s) => s.n), [1, 2]);
  assert.equal(reply.stories[0].title, 'Synthetic headline 1');
});

test('the decoder refuses a text that is not JSON', () => {
  assert.throws(() => r.decodeReply('Here is your draft: {', 3, RANGE), /JSON/);
});

test('the decoder refuses a reply with a missing field and names it', () => {
  const missing = good();
  delete missing.stories[1].why_it_matters;
  refuses(missing, 3, /why_it_matters/);
  const noTicker = good();
  delete noTicker.ticker_lines;
  refuses(noTicker, 3, /ticker_lines/);
});

test('the decoder refuses a category outside the five', () => {
  const reply = good();
  reply.stories[0].category = 'sport';
  refuses(reply, 3, /category/);
});

test('the decoder refuses an n out of range and an n twice', () => {
  const high = good();
  high.stories[1].n = 4;
  refuses(high, 3, /\bn\b/);
  const zero = good();
  zero.stories[0].n = 0;
  refuses(zero, 3, /\bn\b/);
  const twice = good();
  twice.stories[1].n = 1;
  refuses(twice, 3, /\bn\b/);
});

test('the decoder refuses fewer ticker lines than ticker_lines_min and more than ticker_lines_max', () => {
  const lines = (count) => Array.from({ length: count }, (_, index) => `Line ${index + 1}.`);
  const fewer = good();
  fewer.ticker_lines = lines(RANGE.ticker_lines_min - 1);
  refuses(fewer, 3, /ticker_lines/);
  const more = good();
  more.ticker_lines = lines(RANGE.ticker_lines_max + 1);
  refuses(more, 3, /ticker_lines/);
});

test('the decoder refuses a reply without a story', () => {
  const reply = good();
  reply.stories = [];
  refuses(reply, 3, /stories/);
});

test('the decoder refuses a text that is empty after trim', () => {
  const title = good();
  title.stories[0].title = '   ';
  refuses(title, 3, /title/);
  const ticker = good();
  ticker.ticker_lines = [' \n '];
  refuses(ticker, 3, /ticker_lines/);
});

test('the word count follows the word rule: a run of characters between white space', () => {
  assert.equal(r.wordCount('one two  three\nfour\tfive'), 5);
  assert.equal(r.wordCount('  '), 0);
  assert.equal(r.wordCount('state-of-the-art, AI.'), 2);
});

test('the reading minutes are the words over the reading rate rounded up, at least 1', () => {
  assert.equal(r.readingMinutes('word', RATE), 1);
  assert.equal(r.readingMinutes(Array.from({ length: RATE }, () => 'word').join(' '), RATE), 1);
  assert.equal(r.readingMinutes(Array.from({ length: RATE + 1 }, () => 'word').join(' '), RATE), 2);
});

test('the next date of a run date, over a month end and a year end', () => {
  assert.equal(r.nextDate('2026-12-22'), '2026-12-23');
  assert.equal(r.nextDate('2027-02-28'), '2027-03-01');
  assert.equal(r.nextDate('2026-12-31'), '2027-01-01');
});
