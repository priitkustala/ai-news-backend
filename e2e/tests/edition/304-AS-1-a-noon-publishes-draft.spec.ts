// 304-AS-1a (@surface-api, project api): priitkustala/ai-news#304 (DDB-4), the section Added scope, point 1
// (workspace Decisions row 2125): an edition still a draft at 12:00 Europe/Tallinn of its date is published
// with its drafted content; before that 12:00 it is not.
// Given the seed radarnik-edition (it clears the editions of earlier runs), a complete draft the job role
// adds for ten days before today (the Tallinn date), its stories added in the order 3, 2, 1, and a
// complete draft the job role adds for ten days ahead, when the guest reads
// edition_published and editions, then the draft of ten days before is in edition_published with its stories
// in position order and its ticker line; no row of the draft of ten days ahead is in edition_published or in
// editions for the guest.
import { test, expect } from '@playwright/test';
import { runMarker } from '../../support/env';
import { seed } from '../../support/job';
import { jobSql } from '../../support/job-sql';
import { expectRows, readRelation, titleOf } from '../../support/data';

// The Tallinn date offset by whole days from today's, computed as the seed computes it.
function tallinnDay(offset: number): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Tallinn' }).format(new Date());
  return new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
}

// A complete draft added as the job role: one ticker line and stories at positions 1 to 3, added last first.
async function jobDraft(run: string, label: string, date: string): Promise<void> {
  const edition = await jobSql(
    'insert into public.editions (edition_date, status, ticker_lines) values ($1, $2, $3) returning id',
    [date, 'draft', [`${run} ${label} synthetic ticker line`]],
  );
  expect(edition.error, `the job role adds the draft of ${label}`).toBeUndefined();
  expect(edition.rows.length, `the job role reads back the id of the draft of ${label}`).toBe(1);
  const id = String(edition.rows[0].id);
  for (const position of [3, 2, 1]) {
    const story = await jobSql(
      'insert into public.edition_stories (edition_id, position, title, category, what_happened, why_it_matters, your_move, ' +
        'source_name, original_url, published_on, reading_minutes) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
      [id, position, `${run} ${label} story ${position}: synthetic headline`, 'research', 'Synthetic account of what happened.',
        'Synthetic reason why it matters.', 'Synthetic next step.', 'Fixture Edition Source',
        `https://edition.example.test/${run}/${label}-${position}`, date, 2],
    );
    expect(story.error, `the job role adds story ${position} to the draft of ${label}`).toBeUndefined();
  }
}

test(
  '304-AS-1a: a draft past 12:00 Europe/Tallinn of its date is published with its stories in order; a draft before its 12:00 is not',
  { tag: ['@journey-edition', '@surface-api', '@story-304', '@AS-1'] },
  async ({ request }) => {
    // The seed runs as a command and takes tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, marked with this run, and two complete drafts the job role adds, ten days
    // before today and ten days ahead
    const run = runMarker();
    seed('radarnik-edition', run);
    const past = tallinnDay(-10);
    const ahead = tallinnDay(10);
    await jobDraft(run, 'past', past);
    await jobDraft(run, 'ahead', ahead);

    // When: the guest reads edition_published
    const published = expectRows(await readRelation(request, 'edition_published'), 'the guest reads edition_published');
    // Then: the draft of ten days before is there, its stories in position order, with its ticker line
    const pastRows = published.filter((row) => row.edition_date === past);
    expect(pastRows.map(titleOf), 'the guest reads the stories of the draft past its 12:00 in position order').toEqual(
      [1, 2, 3].map((position) => `${run} past story ${position}: synthetic headline`),
    );
    expect(pastRows.map((row) => row.ticker_lines), 'the guest reads the ticker line of the draft past its 12:00').toEqual(
      [1, 2, 3].map(() => [`${run} past synthetic ticker line`]),
    );
    // Then: no row of the draft of ten days ahead
    expect(published.filter((row) => row.edition_date === ahead), 'no row of the draft before its 12:00 in edition_published').toEqual([]);

    // When: the guest reads editions
    const editions = expectRows(await readRelation(request, 'editions'), 'the guest reads editions');
    // Then: the draft of ten days before is there, so the absence of the draft ahead is evidence
    expect(editions.filter((row) => row.edition_date === past).length, 'the draft past its 12:00 is in editions for the guest').toBe(1);
    expect(editions.filter((row) => row.edition_date === ahead), 'no row of the draft before its 12:00 in editions for the guest').toEqual([]);
  },
);
