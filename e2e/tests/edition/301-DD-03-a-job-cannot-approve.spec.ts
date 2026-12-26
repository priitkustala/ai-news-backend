// 301-DD-03a (@surface-api, project api): priitkustala/ai-news#301 (DDB-1), criterion DD-03.
// The approved settlement 261 of 2026-12-21: the edition store has two writers, the signed-in owner and
// the job role; the job adds draft editions and their stories and nothing else, so it cannot approve.
// Given the seed radarnik-edition and a draft the job role adds for ten days ahead (the date in the settings zone),
// when the job role sets the draft's status to approved, then the database refuses the change and the
// owner reads the edition with status draft.
// Changed by priitkustala/ai-news#304, the added scope of 2026-12-25 on no hardcoded values (Decisions row
// 2321): every date, hour, zone and limit is read from the settings row (e2e/support/edition-settings.ts).
import { test, expect } from '@playwright/test';
import { runMarker } from '../../support/env';
import { seed } from '../../support/job';
import { editionSettings, zoneDay } from '../../support/edition-settings';
import { jobSql } from '../../support/job-sql';
import { expectRows, readRelation, signIn } from '../../support/data';

// A complete draft added as the job role: one ticker line and a lead story; returns the edition id.
async function jobDraft(run: string, date: string): Promise<string> {
  const edition = await jobSql(
    'insert into public.editions (edition_date, status, ticker_lines) values ($1, $2, $3) returning id',
    [date, 'draft', [`${run} synthetic ticker line`]],
  );
  expect(edition.error, 'the job role adds a draft edition').toBeUndefined();
  expect(edition.rows.length, 'the job role reads back the id of its draft').toBe(1);
  const id = String(edition.rows[0].id);
  const story = await jobSql(
    'insert into public.edition_stories (edition_id, position, title, category, what_happened, why_it_matters, your_move, ' +
      'source_name, original_url, published_on, reading_minutes) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
    [id, 1, `${run} lead story: synthetic headline`, 'research', 'Synthetic account of what happened.',
      'Synthetic reason why it matters.', 'Synthetic next step.', 'Fixture Edition Source',
      `https://edition.example.test/${run}/lead`, date, 2],
  );
  expect(story.error, 'the job role adds the lead story to its draft').toBeUndefined();
  return id;
}

test(
  '301-DD-03a: the job role cannot approve a draft; the edition stays a draft',
  { tag: ['@journey-edition', '@surface-api', '@story-301'] },
  async ({ request }) => {
    // The seed and the sign-in run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, marked with this run, and a draft the job role adds
    const run = runMarker();
    seed('radarnik-edition', run);
    const settings = editionSettings();
    const owner = signIn('owner');
    const id = await jobDraft(run, zoneDay(settings, 10));
    const before = expectRows(await readRelation(request, 'editions', owner, `id=eq.${id}`), 'the owner reads the draft');
    expect(before.map((row) => row.status), 'the owner reads the job\'s draft with status draft').toEqual(['draft']);

    // When: the job role sets the status to approved
    const approve = await jobSql('update public.editions set status = $1 where id = $2', ['approved', id]);

    // Then: the database refuses the change
    expect(approve.error, 'the job role\'s update of status to approved is refused with an error').toBeDefined();
    // Then: the owner still reads the edition as a draft
    const after = expectRows(await readRelation(request, 'editions', owner, `id=eq.${id}`), 'the owner reads the edition after');
    expect(after.map((row) => row.status), 'the edition stays a draft').toEqual(['draft']);
  },
);
