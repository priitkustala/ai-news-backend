// 301-DD-20a (@surface-api, project api): priitkustala/ai-news#301 (DDB-1), criterion DD-20.
// The approved settlement 261 of 2026-12-21: the approval is checked in the database; the text a reader
// sees (every ticker line, each story title and What happened) counts at most the word limit of the settings
// (word_limit), a word being a run
// of characters between white space (assumption A-2); Why it matters and Your move are not counted.
// Given the seed radarnik-edition and a draft the job role adds for ten days ahead (the date in the settings zone) whose
// ticker lines, titles and What happened count the word limit plus OVER_LIMIT words, when the owner approves it
// through the REST interface, then the approval is refused with the message This edition has <n> words; the limit
// is <word limit>. Shorten or remove a story before approving. and the edition stays a draft; a draft of exactly
// the word limit for eleven days ahead is approved.
// Changed by priitkustala/ai-news#304, the added scope of 2026-12-25 on no hardcoded values (Decisions row
// 2321): every date, hour, zone and limit is read from the settings row (e2e/support/edition-settings.ts).
import { test, expect } from '@playwright/test';
import { runMarker } from '../../support/env';
import { seed } from '../../support/job';
import { editionSettings, zoneDay } from '../../support/edition-settings';
import { jobSql } from '../../support/job-sql';
import { expectRows, readRelation, signIn, writeRelation } from '../../support/data';

// count words, each a run of characters without white space.
function words(prefix: string, count: number): string {
  return Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`).join(' ');
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

type Draft = { tickerLines: string[]; stories: { title: string; what_happened: string }[] };

// The words the long draft carries above the word limit (synthetic fixture data).
const OVER_LIMIT = 52;

// Two ticker lines of 20 words and four stories, each a 10-word title and a What happened, counting `total`
// words in all: the What happened texts share the rest, story 1 taking what does not divide by four. Why it
// matters and Your move carry 25 words each, which the limit does not count.
function draftText(run: string, total: number): Draft {
  const fixed = 2 * 20 + 4 * 10;
  const rest = total - fixed;
  if (rest < 4) throw new Error(`draftText: ${total} words leave no word for each What happened after the ${fixed} fixed words.`);
  const share = Math.floor(rest / 4);
  return {
    tickerLines: [words('ticker-a', 20), words('ticker-b', 20)],
    stories: [1, 2, 3, 4].map((position) => ({
      title: `${run} ${words(`title${position}-`, 9)}`,
      what_happened: words(`happened${position}-`, position === 1 ? share + (rest % 4) : share),
    })),
  };
}

function countedWords(draft: Draft): number {
  return [...draft.tickerLines, ...draft.stories.flatMap((story) => [story.title, story.what_happened])]
    .reduce((sum, text) => sum + wordCount(text), 0);
}

// The draft added as the job role; returns the edition id.
async function jobDraft(run: string, date: string, draft: Draft): Promise<string> {
  const edition = await jobSql(
    'insert into public.editions (edition_date, status, ticker_lines) values ($1, $2, $3) returning id',
    [date, 'draft', draft.tickerLines],
  );
  expect(edition.error, 'the job role adds a draft edition').toBeUndefined();
  expect(edition.rows.length, 'the job role reads back the id of its draft').toBe(1);
  const id = String(edition.rows[0].id);
  for (const [index, story] of draft.stories.entries()) {
    const added = await jobSql(
      'insert into public.edition_stories (edition_id, position, title, category, what_happened, why_it_matters, your_move, ' +
        'source_name, original_url, published_on, reading_minutes) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
      [id, index + 1, story.title, 'research', story.what_happened, words('why', 25), words('move', 25),
        'Fixture Edition Source', `https://edition.example.test/${run}/${date}-${index + 1}`, date, 2],
    );
    expect(added.error, `the job role adds story ${index + 1} to its draft`).toBeUndefined();
  }
  return id;
}

// The message of a refusal the REST interface answers (its JSON field message), else the body itself.
function messageOf(body: string): string {
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed !== null && typeof parsed === 'object' && typeof (parsed as { message?: unknown }).message === 'string') {
      return (parsed as { message: string }).message;
    }
  } catch {
    // not JSON: the body itself is the message
  }
  return body;
}

test(
  '301-DD-20a: an approval above the word limit is refused with the word message; a draft of exactly the word limit is approved',
  { tag: ['@journey-edition', '@surface-api', '@story-301'] },
  async ({ request }) => {
    // The seed and the sign-in run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, marked with this run, and a draft of the word limit plus OVER_LIMIT words
    const run = runMarker();
    seed('radarnik-edition', run);
    const settings = editionSettings();
    const limit = settings.word_limit;
    const owner = signIn('owner');
    const longWords = limit + OVER_LIMIT;
    const long = draftText(run, longWords);
    expect(countedWords(long), `the long fixture counts ${longWords} words`).toBe(longWords);
    const longId = await jobDraft(run, zoneDay(settings, 10), long);
    const stories = expectRows(await readRelation(request, 'edition_stories', owner, `edition_id=eq.${longId}&order=position`), 'the owner reads the draft\'s stories');
    expect(stories.map((row) => row.position), 'the owner reads the four stories of the long draft').toEqual([1, 2, 3, 4]);

    // When: the owner approves the long draft
    const refused = await writeRelation(request, 'rpc/approve_edition', 'POST', { edition_id: longId }, owner);

    // Then: the approval is refused with the word message and the edition stays a draft
    expect(messageOf(refused.body), `the approval is refused with the word message (status ${refused.status})`)
      .toBe(`This edition has ${longWords} words; the limit is ${limit}. Shorten or remove a story before approving.`);
    expect(refused.status, 'the refusal is an error answer').toBeGreaterThanOrEqual(400);
    const longAfter = expectRows(await readRelation(request, 'editions', owner, `id=eq.${longId}`), 'the owner reads the long draft after');
    expect(longAfter.map((row) => row.status), 'the long edition stays a draft').toEqual(['draft']);

    // When: the owner approves a draft of exactly the word limit
    const exact = draftText(run, limit);
    expect(countedWords(exact), `the exact fixture counts the word limit, ${limit} words`).toBe(limit);
    const exactId = await jobDraft(run, zoneDay(settings, 11), exact);
    const approved = await writeRelation(request, 'rpc/approve_edition', 'POST', { edition_id: exactId }, owner);

    // Then: it is approved
    expect([200, 204], `the approval of ${limit} words succeeds (got ${approved.status}: ${approved.body.slice(0, 200)})`).toContain(approved.status);
    const exactAfter = expectRows(await readRelation(request, 'editions', owner, `id=eq.${exactId}`), `the owner reads the ${limit}-word edition after`);
    expect(exactAfter.map((row) => row.status), `the ${limit}-word edition is approved`).toEqual(['approved']);
  },
);
