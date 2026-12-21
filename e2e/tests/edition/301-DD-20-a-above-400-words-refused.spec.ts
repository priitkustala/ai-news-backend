// 301-DD-20a (@surface-api, project api): priitkustala/ai-news#301 (DDB-1), criterion DD-20.
// The approved settlement 261 of 2026-12-21: the approval is checked in the database; the text a reader
// sees (every ticker line, each story title and What happened) counts at most 400 words, a word being a run
// of characters between white space (assumption A-2); Why it matters and Your move are not counted.
// Given the seed radarnik-edition and a draft the job role adds for ten days ahead (the Tallinn date) whose
// ticker lines, titles and What happened count 452 words, when the owner approves it through the REST
// interface, then the approval is refused with the message This edition has 452 words; the limit is 400.
// Shorten or remove a story before approving. and the edition stays a draft; a draft of exactly 400 words
// for eleven days ahead is approved.
import { test, expect } from '@playwright/test';
import { runMarker } from '../../support/env';
import { seed } from '../../support/job';
import { jobSql } from '../../support/job-sql';
import { expectRows, readRelation, signIn, writeRelation } from '../../support/data';

// The Tallinn date offset by whole days from today's, computed as the seed computes it.
function tallinnDay(offset: number): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Tallinn' }).format(new Date());
  return new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
}

// count words, each a run of characters without white space.
function words(prefix: string, count: number): string {
  return Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`).join(' ');
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

type Draft = { tickerLines: string[]; stories: { title: string; what_happened: string }[] };

// Two ticker lines of 20 words and four stories, each a 10-word title and a What happened of the given
// length; Why it matters and Your move carry 25 words each, which the limit does not count.
function draftText(run: string, whatHappenedWords: number): Draft {
  return {
    tickerLines: [words('ticker-a', 20), words('ticker-b', 20)],
    stories: [1, 2, 3, 4].map((position) => ({
      title: `${run} ${words(`title${position}-`, 9)}`,
      what_happened: words(`happened${position}-`, whatHappenedWords),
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
  '301-DD-20a: an approval of 452 words is refused with the word message; a draft of exactly 400 words is approved',
  { tag: ['@journey-edition', '@surface-api', '@story-301'] },
  async ({ request }) => {
    // The seed and the sign-in run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, marked with this run, and a draft of 452 counted words
    const run = runMarker();
    seed('radarnik-edition', run);
    const owner = signIn('owner');
    const long = draftText(run, 93);
    expect(countedWords(long), 'the long fixture counts 452 words').toBe(452);
    const longId = await jobDraft(run, tallinnDay(10), long);
    const stories = expectRows(await readRelation(request, 'edition_stories', owner, `edition_id=eq.${longId}&order=position`), 'the owner reads the draft\'s stories');
    expect(stories.map((row) => row.position), 'the owner reads the four stories of the long draft').toEqual([1, 2, 3, 4]);

    // When: the owner approves the long draft
    const refused = await writeRelation(request, 'rpc/approve_edition', 'POST', { edition_id: longId }, owner);

    // Then: the approval is refused with the word message and the edition stays a draft
    expect(messageOf(refused.body), `the approval is refused with the word message (status ${refused.status})`)
      .toBe('This edition has 452 words; the limit is 400. Shorten or remove a story before approving.');
    expect(refused.status, 'the refusal is an error answer').toBeGreaterThanOrEqual(400);
    const longAfter = expectRows(await readRelation(request, 'editions', owner, `id=eq.${longId}`), 'the owner reads the long draft after');
    expect(longAfter.map((row) => row.status), 'the long edition stays a draft').toEqual(['draft']);

    // When: the owner approves a draft of exactly 400 counted words
    const exact = draftText(run, 80);
    expect(countedWords(exact), 'the exact fixture counts 400 words').toBe(400);
    const exactId = await jobDraft(run, tallinnDay(11), exact);
    const approved = await writeRelation(request, 'rpc/approve_edition', 'POST', { edition_id: exactId }, owner);

    // Then: it is approved
    expect([200, 204], `the approval of 400 words succeeds (got ${approved.status}: ${approved.body.slice(0, 200)})`).toContain(approved.status);
    const exactAfter = expectRows(await readRelation(request, 'editions', owner, `id=eq.${exactId}`), 'the owner reads the 400-word edition after');
    expect(exactAfter.map((row) => row.status), 'the 400-word edition is approved').toEqual(['approved']);
  },
);
