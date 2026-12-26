// 301-AC-8a (@surface-api, project api): priitkustala/ai-news#301 (DDB-1), criterion 8 (spec behaviour
// step 3: an approved edition is read only).
// The approved settlement 261 of 2026-12-21: the owner writes the stories and the ticker lines of a draft
// only; while an edition is approved every write of the owner to it is refused and nothing changes.
// Changed by priitkustala/ai-news#304 added scope, Decisions row 2125, point 3: the owner changes the
// debrief of any date, an approved edition included, so each write of the owner to an approved edition
// now succeeds and the edition stays approved.
// Given the seed radarnik-edition and a complete draft the job role adds for ten days ahead (the date in
// the settings zone), which the owner approves, when the owner updates a story, inserts a story, deletes that story and
// updates ticker_lines through the REST interface, then each write changes one row, the owner reads the
// change back after each, and the edition stays approved.
// Changed by priitkustala/ai-news#304, the added scope of 2026-12-25 on no hardcoded values (Decisions row
// 2321): every date, hour, zone and limit is read from the settings row (e2e/support/edition-settings.ts).
import { test, expect } from '@playwright/test';
import { runMarker } from '../../support/env';
import { seed } from '../../support/job';
import { editionSettings, zoneDay } from '../../support/edition-settings';
import { jobSql } from '../../support/job-sql';
import { expectRows, readRelation, signIn, titleOf, writeRelation, type Row, type WriteResult } from '../../support/data';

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

// A write that changed exactly one row: 200, or 201 for an insert, with that row in the answer.
function changedOneRow(result: WriteResult): boolean {
  return (result.status === 200 || result.status === 201) && result.rows?.length === 1;
}

test(
  '301-AC-8a: the owner writes the stories and ticker lines of an approved edition, and it stays approved (#304)',
  { tag: ['@journey-edition', '@surface-api', '@story-301'] },
  async ({ request }) => {
    // The seed and the sign-in run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, marked with this run, and a draft the job role adds, approved by the owner
    const run = runMarker();
    seed('radarnik-edition', run);
    const settings = editionSettings();
    const owner = signIn('owner');
    const date = zoneDay(settings, 10);
    const id = await jobDraft(run, date);
    const approve = await writeRelation(request, 'rpc/approve_edition', 'POST', { edition_id: id }, owner);
    expect([200, 204], `the owner approves the draft (got ${approve.status}: ${approve.body.slice(0, 200)})`).toContain(approve.status);
    const ownerRead = async (): Promise<{ editions: Row[]; stories: Row[] }> => ({
      editions: expectRows(await readRelation(request, 'editions', owner, `id=eq.${id}`), 'the owner reads the edition'),
      stories: expectRows(await readRelation(request, 'edition_stories', owner, `edition_id=eq.${id}&order=position`), 'the owner reads the edition\'s stories'),
    });
    const before = await ownerRead();
    // Given: the owner reads the approved edition and its two stories
    expect(before.editions.map((row) => row.status), 'the owner reads the edition as approved').toEqual(['approved']);
    expect(before.stories.length, 'the owner reads the two stories of the edition').toBe(2);
    const storyFilter = `id=eq.${String(before.stories[0].id)}`;
    const insertedFilter = `edition_id=eq.${id}&position=eq.9`;

    // When: the owner sends each write; Then: each changes one row and the owner reads the change back
    const attempts: [string, () => Promise<WriteResult>, (after: { editions: Row[]; stories: Row[] }) => boolean][] = [
      ['update a story', () => writeRelation(request, 'edition_stories', 'PATCH', { title: `${run} owner change` }, owner, storyFilter),
        (after) => titleOf(after.stories[0]) === `${run} owner change`],
      ['insert a story', () => writeRelation(request, 'edition_stories', 'POST', {
        edition_id: id, position: 9, title: `${run} owner write`, category: 'other', what_happened: 'Synthetic write.',
        why_it_matters: 'Synthetic write.', your_move: 'Synthetic write.', source_name: 'Fixture Edition Source',
        original_url: `https://edition.example.test/${run}/owner`, published_on: date, reading_minutes: 1,
      }, owner), (after) => after.stories.length === 3 && titleOf(after.stories[2]) === `${run} owner write`],
      ['delete a story', () => writeRelation(request, 'edition_stories', 'DELETE', {}, owner, insertedFilter),
        (after) => after.stories.length === 2 && after.stories.every((row) => row.position !== 9)],
      ['update ticker_lines', () => writeRelation(request, 'editions', 'PATCH', { ticker_lines: [`${run} owner change`] }, owner, `id=eq.${id}`),
        (after) => JSON.stringify(after.editions[0]?.ticker_lines) === JSON.stringify([`${run} owner change`])],
    ];
    for (const [name, attempt, changed] of attempts) {
      const result = await attempt();
      expect(changedOneRow(result), `the owner's ${name} on the approved edition changes one row (got ${result.status}: ${result.body.slice(0, 200)})`).toBe(true);
      const after = await ownerRead();
      expect(changed(after), `the owner reads the change back after the ${name}`).toBe(true);
      expect(after.editions.map((row) => row.status), `the edition stays approved after the ${name}`).toEqual(['approved']);
    }
  },
);
