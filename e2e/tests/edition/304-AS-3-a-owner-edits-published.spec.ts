// 304-AS-3a (@surface-api, project api): priitkustala/ai-news#304 (DDB-4), the section Added scope, point 3
// (workspace Decisions row 2125): the owner changes the debrief of any date, a past date and a published
// edition included, and readers read the change from then on.
// Given the seed radarnik-edition (yesterday's edition approved and published, the Tallinn date) and the
// owner's session, when the owner updates the title of story 1 and the ticker_lines of yesterday's edition
// through the REST interface, then each write changes one row, the guest reads both changes in
// edition_published, and the owner reads the edition still approved.
import { test, expect } from '@playwright/test';
import { runMarker } from '../../support/env';
import { seed } from '../../support/job';
import { expectRows, readRelation, signIn, titleOf, writeRelation, type WriteResult } from '../../support/data';

// The Tallinn date offset by whole days from today's, computed as the seed computes it.
function tallinnDay(offset: number): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Tallinn' }).format(new Date());
  return new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
}

// A write that changed exactly one row: 200 with that row in the answer.
function expectOneRow(result: WriteResult, why: string): void {
  expect(result.status, `${why} answers 200 (got ${result.status}: ${result.body.slice(0, 200)})`).toBe(200);
  expect(result.rows?.length, `${why} changes one row`).toBe(1);
}

test(
  '304-AS-3a: the owner changes a story title and the ticker lines of a published approved edition, and the guest reads the change',
  { tag: ['@journey-edition', '@surface-api', '@story-304', '@AS-3'] },
  async ({ request }) => {
    // The seed and the sign-in run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, marked with this run, and the owner's session
    const run = runMarker();
    seed('radarnik-edition', run);
    const owner = signIn('owner');
    const yesterday = tallinnDay(-1);
    const editions = expectRows(await readRelation(request, 'editions', owner, `edition_date=eq.${yesterday}`), 'the owner reads yesterday\'s edition');
    expect(editions.map((row) => row.status), 'the owner reads yesterday\'s edition as approved').toEqual(['approved']);
    const id = String(editions[0].id);
    const lead = expectRows(await readRelation(request, 'edition_stories', owner, `edition_id=eq.${id}&position=eq.1`), 'the owner reads story 1');
    expect(lead.length, 'the owner reads story 1 of yesterday\'s edition').toBe(1);
    const title = `${run} owner changed story 1`;
    const tickerLines = [`${run} owner changed ticker line`];

    // When: the owner updates the title of story 1 and the ticker lines
    expectOneRow(await writeRelation(request, 'edition_stories', 'PATCH', { title }, owner, `id=eq.${String(lead[0].id)}`),
      'the owner\'s update of the title of story 1');
    expectOneRow(await writeRelation(request, 'editions', 'PATCH', { ticker_lines: tickerLines }, owner, `id=eq.${id}`),
      'the owner\'s update of ticker_lines');

    // Then: the guest reads both changes in edition_published
    const published = expectRows(await readRelation(request, 'edition_published', undefined, `edition_date=eq.${yesterday}&order=position`),
      'the guest reads yesterday\'s edition in edition_published');
    expect(published.length, 'the guest reads the stories of yesterday\'s edition').toBe(6);
    expect(titleOf(published[0]), 'the guest reads the changed title as story 1').toBe(title);
    expect(published.map((row) => row.ticker_lines), 'the guest reads the changed ticker lines').toEqual(published.map(() => tickerLines));
    // Then: the edition stays approved
    const after = expectRows(await readRelation(request, 'editions', owner, `id=eq.${id}`), 'the owner reads the edition after the writes');
    expect(after.map((row) => row.status), 'the edition stays approved').toEqual(['approved']);
  },
);
