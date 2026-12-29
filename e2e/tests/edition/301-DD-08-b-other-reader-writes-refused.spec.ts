// 301-DD-08b (@surface-api, project api): priitkustala/ai-news#301 (DDB-1), criterion DD-08 (data side).
// The approved settlement 261 of 2026-12-21: only the signed-in owner reads drafts and writes an edition,
// its stories and its ticker lines, and only the owner may approve or take back.
// Given the seed radarnik-edition and a complete draft the job role adds for ten days ahead (the date in
// the settings zone), which the owner reads with its stories, when a reader signed in with the seeded second user (not
// the owner) reads the draft and sends an insert, an update and a delete of a story, an update of
// ticker_lines, an approval and a take-back, then no draft row is returned, each change is refused, and
// the owner reads the edition and its stories unchanged after each.
// Changed by priitkustala/ai-news#304, the added scope of 2026-12-25 on no hardcoded values (Decisions row
// 2321): every date, hour, zone and limit is read from the settings row (e2e/support/edition-settings.ts).
import { test, expect } from '@playwright/test';
import { runMarker } from '../../support/env';
import { seed } from '../../support/job';
import { editionSettings, zoneDay } from '../../support/edition-settings';
import { jobSql } from '../../support/job-sql';
import {
  affectedNoRow,
  expectRows,
  isAuthorizationRefusal,
  isRefusedOrEmpty,
  readRelation,
  signIn,
  writeRelation,
  type Row,
  type WriteResult,
} from '../../support/data';

// A complete draft added as the job role: one ticker line and stories at positions 1 and 2.
async function jobDraft(run: string, date: string): Promise<string> {
  const edition = await jobSql(
    'insert into public.editions (edition_date, status, ticker_lines) values ($1, $2, $3) returning id',
    [date, 'draft', [`${run} synthetic ticker line`]],
  );
  expect(edition.error, 'the job role adds a draft edition').toBeUndefined();
  expect(edition.rows.length, 'the job role reads back the id of its draft').toBe(1);
  const id = String(edition.rows[0].id);
  for (const position of [1, 2]) {
    const story = await jobSql(
      'insert into public.edition_stories (edition_id, position, title, category, what_happened, why_it_matters, your_move, ' +
        'source_name, original_url, published_on, reading_minutes) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
      [id, position, `${run} draft story ${position}: synthetic headline`, 'research', 'Synthetic account of what happened.',
        'Synthetic reason why it matters.', 'Synthetic next step.', 'Fixture Edition Source',
        `https://edition.example.test/${run}/draft-${position}`, date, 2],
    );
    expect(story.error, `the job role adds story ${position} to its draft`).toBeUndefined();
  }
  return id;
}

test(
  '301-DD-08b: a signed-in reader who is not the owner reads no draft and every change is refused',
  { tag: ['@journey-edition', '@surface-api', '@story-301'] },
  async ({ request }) => {
    // The seed and the sign-ins run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, marked with this run, and a draft the job role adds
    const run = runMarker();
    seed('radarnik-edition', run);
    const settings = editionSettings();
    const owner = signIn('owner');
    const other = signIn('second-user');
    const date = zoneDay(settings, 10);
    const id = await jobDraft(run, date);
    const ownerRead = async (): Promise<{ editions: Row[]; stories: Row[] }> => ({
      editions: expectRows(await readRelation(request, 'editions', owner, `id=eq.${id}`), 'the owner reads the draft'),
      stories: expectRows(await readRelation(request, 'edition_stories', owner, `edition_id=eq.${id}&order=position`), 'the owner reads the draft\'s stories'),
    });
    const before = await ownerRead();
    // Given: the owner reads the draft and its two stories, so an absence below is evidence
    expect(before.editions.map((row) => row.status), 'the owner reads the draft').toEqual(['draft']);
    expect(before.stories.length, 'the owner reads the two stories of the draft').toBe(2);
    const storyFilter = `id=eq.${String(before.stories[0].id)}`;

    // When: the other reader reads the draft and its stories
    const editions = await readRelation(request, 'editions', other, `id=eq.${id}`);
    const stories = await readRelation(request, 'edition_stories', other, `edition_id=eq.${id}`);
    // Then: no draft row is returned
    expect(isRefusedOrEmpty(editions), `the other reader reads no row of the draft (got ${editions.status}, ${editions.rows.length} rows)`).toBe(true);
    expect(isRefusedOrEmpty(stories), `the other reader reads no story of the draft (got ${stories.status}, ${stories.rows.length} rows)`).toBe(true);

    // When: the other reader sends each change; Then: each is refused and the owner reads the rows unchanged
    const attempts: [string, () => Promise<WriteResult>, (result: WriteResult) => boolean][] = [
      ['insert a story', () => writeRelation(request, 'edition_stories', 'POST', {
        edition_id: id, position: 9, title: `${run} other write`, category: 'other', what_happened: 'Synthetic write.',
        why_it_matters: 'Synthetic write.', your_move: 'Synthetic write.', source_name: 'Fixture Edition Source',
        original_url: `https://edition.example.test/${run}/other`, published_on: date, reading_minutes: 1,
      }, other), isAuthorizationRefusal],
      ['update a story', () => writeRelation(request, 'edition_stories', 'PATCH', { title: `${run} other change` }, other, storyFilter), affectedNoRow],
      ['delete a story', () => writeRelation(request, 'edition_stories', 'DELETE', {}, other, storyFilter), affectedNoRow],
      ['update ticker_lines', () => writeRelation(request, 'editions', 'PATCH', { ticker_lines: [`${run} other change`] }, other, `id=eq.${id}`), affectedNoRow],
      ['approve', () => writeRelation(request, 'rpc/approve_edition', 'POST', { edition_id: id }, other), isAuthorizationRefusal],
      ['take back to draft', () => writeRelation(request, 'rpc/edition_back_to_draft', 'POST', { edition_id: id }, other), isAuthorizationRefusal],
    ];
    for (const [name, attempt, refused] of attempts) {
      const result = await attempt();
      expect(refused(result), `the other reader's ${name} is refused (got ${result.status}: ${result.body.slice(0, 200)})`).toBe(true);
      expect(await ownerRead(), `the owner reads the draft and its stories unchanged after the other reader's ${name}`).toEqual(before);
    }
  },
);
