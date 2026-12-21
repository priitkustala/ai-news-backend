// 301-AC-8a (@surface-api, project api): priitkustala/ai-news#301 (DDB-1), criterion 8 (spec behaviour
// step 3: an approved edition is read only).
// The approved settlement 261 of 2026-12-21: the owner writes the stories and the ticker lines of a draft
// only; while an edition is approved every write of the owner to it is refused and nothing changes.
// Given the seed radarnik-edition and a complete draft the job role adds for ten days ahead (the Tallinn
// date), which the owner approves, when the owner inserts, updates and deletes a story and updates
// ticker_lines through the REST interface, then each write is refused and the owner reads the edition and
// its stories unchanged after each.
import { test, expect } from '@playwright/test';
import { runMarker } from '../../support/env';
import { seed } from '../../support/job';
import { jobSql } from '../../support/job-sql';
import {
  affectedNoRow,
  expectRows,
  isAuthorizationRefusal,
  readRelation,
  signIn,
  writeRelation,
  type Row,
  type WriteResult,
} from '../../support/data';

// The Tallinn date offset by whole days from today's, computed as the seed computes it.
function tallinnDay(offset: number): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Tallinn' }).format(new Date());
  return new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
}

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
  '301-AC-8a: while an edition is approved, every write of the owner to its stories or ticker lines is refused',
  { tag: ['@journey-edition', '@surface-api', '@story-301'] },
  async ({ request }) => {
    // The seed and the sign-in run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, marked with this run, and a draft the job role adds, approved by the owner
    const run = runMarker();
    seed('radarnik-edition', run);
    const owner = signIn('owner');
    const date = tallinnDay(10);
    const id = await jobDraft(run, date);
    const approve = await writeRelation(request, 'rpc/approve_edition', 'POST', { edition_id: id }, owner);
    expect([200, 204], `the owner approves the draft (got ${approve.status}: ${approve.body.slice(0, 200)})`).toContain(approve.status);
    const ownerRead = async (): Promise<{ editions: Row[]; stories: Row[] }> => ({
      editions: expectRows(await readRelation(request, 'editions', owner, `id=eq.${id}`), 'the owner reads the edition'),
      stories: expectRows(await readRelation(request, 'edition_stories', owner, `edition_id=eq.${id}&order=position`), 'the owner reads the edition\'s stories'),
    });
    const before = await ownerRead();
    // Given: the owner reads the approved edition and its two stories, so an unchanged read after is evidence
    expect(before.editions.map((row) => row.status), 'the owner reads the edition as approved').toEqual(['approved']);
    expect(before.stories.length, 'the owner reads the two stories of the edition').toBe(2);
    const storyFilter = `id=eq.${String(before.stories[0].id)}`;

    // When: the owner sends each write; Then: each is refused and the owner reads the rows unchanged
    const attempts: [string, () => Promise<WriteResult>, (result: WriteResult) => boolean][] = [
      ['insert a story', () => writeRelation(request, 'edition_stories', 'POST', {
        edition_id: id, position: 9, title: `${run} owner write`, category: 'other', what_happened: 'Synthetic write.',
        why_it_matters: 'Synthetic write.', your_move: 'Synthetic write.', source_name: 'Fixture Edition Source',
        original_url: `https://edition.example.test/${run}/owner`, published_on: date, reading_minutes: 1,
      }, owner), isAuthorizationRefusal],
      ['update a story', () => writeRelation(request, 'edition_stories', 'PATCH', { title: `${run} owner change` }, owner, storyFilter), affectedNoRow],
      ['delete a story', () => writeRelation(request, 'edition_stories', 'DELETE', {}, owner, storyFilter), affectedNoRow],
      ['update ticker_lines', () => writeRelation(request, 'editions', 'PATCH', { ticker_lines: [`${run} owner change`] }, owner, `id=eq.${id}`), affectedNoRow],
    ];
    for (const [name, attempt, refused] of attempts) {
      const result = await attempt();
      expect(refused(result), `the owner's ${name} on the approved edition is refused (got ${result.status}: ${result.body.slice(0, 200)})`).toBe(true);
      expect(await ownerRead(), `the owner reads the edition and its stories unchanged after the ${name}`).toEqual(before);
    }
  },
);
