// 213-AC-3a (@surface-api, project api): priitkustala/ai-news#213 (ED-1), criterion AC-3.
// The approved settlement 159 of 2026-11-24: only an approved edition is ever published; the guest reads
// no draft. Changed by priitkustala/ai-news#301 and the approved settlement 261 of 2026-12-21 (ruling of
// 2026-12-21): the signed-in owner selects every edition and story, drafts included, outside the view.
// Changed by priitkustala/ai-news#304 added scope, Decisions row 2125, point 1: a draft still a draft at
// the draft hour of the settings, in their zone, on its date is published with its drafted content, so the seeded draft of the day
// before yesterday is now published; a draft before its draft hour stays hidden.
// Given the seed radarnik-edition with a draft edition for the day before yesterday (the date in the settings zone) and
// a complete draft the job role adds for ten days ahead, when the guest and the signed-in owner read
// edition_published, editions and edition_stories, then yesterday's edition and the draft of the day
// before yesterday (its one row in editions, its two stories) are there for each; no row of the draft of
// ten days ahead is in edition_published for either or in editions for the guest; the owner reads its one
// row in editions; no story of the draft of ten days ahead is in edition_stories for the guest, while the owner
// reads as many as the job role wrote (the owner's count is the prerequisite of the guest's absence).
// Changed by priitkustala/ai-news#304, the added scope of 2026-12-25 on no hardcoded values (Decisions row
// 2321): every date, hour, zone and limit is read from the settings row (e2e/support/edition-settings.ts).
import { test, expect } from '@playwright/test';
import { runMarker } from '../../support/env';
import { seed } from '../../support/job';
import { editionSettings, hourOf, zoneDay } from '../../support/edition-settings';
import { jobSql } from '../../support/job-sql';
import { expectRows, readRelation, signIn, titleOf } from '../../support/data';

// The positions of the stories of the draft ahead (synthetic fixture data).
const AHEAD_POSITIONS = [1, 2];

// A complete draft added as the job role: one ticker line and stories at AHEAD_POSITIONS.
async function jobDraft(run: string, date: string): Promise<void> {
  const edition = await jobSql(
    'insert into public.editions (edition_date, status, ticker_lines) values ($1, $2, $3) returning id',
    [date, 'draft', [`${run} ahead synthetic ticker line`]],
  );
  expect(edition.error, 'the job role adds a draft edition').toBeUndefined();
  expect(edition.rows.length, 'the job role reads back the id of its draft').toBe(1);
  const id = String(edition.rows[0].id);
  for (const position of AHEAD_POSITIONS) {
    const story = await jobSql(
      'insert into public.edition_stories (edition_id, position, title, category, what_happened, why_it_matters, your_move, ' +
        'source_name, original_url, published_on, reading_minutes) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
      [id, position, `${run} ahead story ${position}: synthetic headline`, 'research', 'Synthetic account of what happened.',
        'Synthetic reason why it matters.', 'Synthetic next step.', 'Fixture Edition Source',
        `https://edition.example.test/${run}/ahead-${position}`, date, 2],
    );
    expect(story.error, `the job role adds story ${position} to its draft`).toBeUndefined();
  }
}

test(
  '213-AC-3a: a draft past its draft hour is published to the guest and the owner; a draft before its draft hour is hidden from the guest in the view and editions, and from the owner in the view; the owner reads it in editions (#301, #304)',
  { tag: ['@journey-edition', '@surface-api', '@story-213'] },
  async ({ request }) => {
    // The seed and the sign-in run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, marked with this run, a draft the job role adds ten days ahead, and the owner's session
    const run = runMarker();
    seed('radarnik-edition', run);
    const settings = editionSettings();
    const draftHour = hourOf(settings.draft_time);
    const yesterday = zoneDay(settings, -1);
    const draft = zoneDay(settings, -2);
    const ahead = zoneDay(settings, 10);
    await jobDraft(run, ahead);
    const owner = signIn('owner');

    // The owner reads first: the owner's count of the stories ahead is the prerequisite of the guest's absence (rule 4)
    let ownerAhead: number | undefined;
    for (const [who, token] of [['the owner', owner], ['the guest', undefined]] as const) {
      // When: the persona reads edition_published
      const published = expectRows(await readRelation(request, 'edition_published', token), `${who} reads edition_published`);
      // Then: yesterday's edition and the draft past its draft hour are present; no row of the draft ahead (#304)
      expect(published.filter((row) => row.edition_date === yesterday).length, `${who}: yesterday's edition is in edition_published`).toBeGreaterThan(0);
      expect(published.filter((row) => row.edition_date === draft).length, `${who}: the two stories of the draft past its draft hour ${draftHour} are in edition_published`).toBe(2);
      expect(published.filter((row) => row.edition_date === ahead), `${who}: no row of the draft before its draft hour ${draftHour} in edition_published`).toEqual([]);

      // When: the persona reads editions
      const editions = expectRows(await readRelation(request, 'editions', token), `${who} reads editions`);
      // Then: yesterday's edition and the draft past its draft hour are there; the draft ahead only for the owner (#301, #304)
      expect(editions.filter((row) => row.edition_date === yesterday).length, `${who}: yesterday's edition is in editions`).toBe(1);
      expect(editions.filter((row) => row.edition_date === draft).length, `${who}: the one row of the draft past its draft hour ${draftHour} in editions`).toBe(1);
      if (token === undefined) {
        expect(editions.filter((row) => row.edition_date === ahead), `${who}: no row of the draft before its draft hour ${draftHour} in editions`).toEqual([]);
      } else {
        expect(editions.filter((row) => row.edition_date === ahead).length, `${who}: the one row of the draft before its draft hour ${draftHour} in editions`).toBe(1);
      }

      // When: the persona reads edition_stories
      const stories = expectRows(await readRelation(request, 'edition_stories', token), `${who} reads edition_stories`);
      // Then: yesterday's stories and the two of the draft past its draft hour are present (#304)
      expect(stories.filter((row) => titleOf(row).startsWith(`${run} yesterday `)).length, `${who}: yesterday's stories are in edition_stories`).toBe(6);
      expect(stories.filter((row) => titleOf(row).startsWith(`${run} draft `)).length, `${who}: the two stories of the draft past its draft hour ${draftHour} in edition_stories`).toBe(2);
      // Then: the stories of the draft ahead, as many as the job role wrote, only for the owner (F-304-CFG-6)
      const aheadStories = stories.filter((row) => titleOf(row).startsWith(`${run} ahead story `));
      if (token === undefined) {
        expect(ownerAhead, 'prerequisite: the owner read every story of the draft ahead').toBe(AHEAD_POSITIONS.length);
        expect(aheadStories.map(titleOf), `${who}: no story of the draft before its draft hour ${draftHour} in edition_stories`).toEqual([]);
      } else {
        ownerAhead = aheadStories.length;
        expect(aheadStories.length, `${who}: the ${AHEAD_POSITIONS.length} stories of the draft before its draft hour ${draftHour} in edition_stories`).toBe(AHEAD_POSITIONS.length);
      }
    }
  },
);
