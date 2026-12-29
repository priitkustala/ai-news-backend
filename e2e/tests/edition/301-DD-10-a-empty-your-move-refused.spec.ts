// 301-DD-10a (@surface-api, project api): priitkustala/ai-news#301 (DDB-1), criterion DD-10.
// The approved settlement 261 of 2026-12-21: the approval is checked in the database; a story with an empty
// text is refused with a message naming the story and the field, and nothing changes.
// Given the seed radarnik-edition and a draft the job role adds for ten days ahead (the date in the settings zone) with
// three stories whose third has an empty Your move, when the owner approves it through the REST interface,
// then the approval is refused with a message holding 3 and Your move, and the owner reads the edition
// with status draft.
// Changed by priitkustala/ai-news#304, the added scope of 2026-12-25 on no hardcoded values (Decisions row
// 2321): every date, hour, zone and limit is read from the settings row (e2e/support/edition-settings.ts).
import { test, expect } from '@playwright/test';
import { runMarker } from '../../support/env';
import { seed } from '../../support/job';
import { editionSettings, zoneDay } from '../../support/edition-settings';
import { jobSql } from '../../support/job-sql';
import { expectRows, readRelation, signIn, writeRelation } from '../../support/data';

// A draft added as the job role with one ticker line and stories at positions 1 to 3; the third story's
// Your move is empty.
async function jobDraft(run: string, date: string): Promise<string> {
  const edition = await jobSql(
    'insert into public.editions (edition_date, status, ticker_lines) values ($1, $2, $3) returning id',
    [date, 'draft', [`${run} synthetic ticker line`]],
  );
  expect(edition.error, 'the job role adds a draft edition').toBeUndefined();
  expect(edition.rows.length, 'the job role reads back the id of its draft').toBe(1);
  const id = String(edition.rows[0].id);
  for (const position of [1, 2, 3]) {
    const story = await jobSql(
      'insert into public.edition_stories (edition_id, position, title, category, what_happened, why_it_matters, your_move, ' +
        'source_name, original_url, published_on, reading_minutes) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
      [id, position, `${run} draft story ${position}: synthetic headline`, 'research', 'Synthetic account of what happened.',
        'Synthetic reason why it matters.', position === 3 ? '' : 'Synthetic next step.', 'Fixture Edition Source',
        `https://edition.example.test/${run}/draft-${position}`, date, 2],
    );
    expect(story.error, `the job role adds story ${position} to its draft`).toBeUndefined();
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
  '301-DD-10a: an approval with an empty Your move in the third story is refused naming it; the edition stays a draft',
  { tag: ['@journey-edition', '@surface-api', '@story-301'] },
  async ({ request }) => {
    // The seed and the sign-in run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, marked with this run, and a draft whose third Your move is empty
    const run = runMarker();
    seed('radarnik-edition', run);
    const settings = editionSettings();
    const owner = signIn('owner');
    const id = await jobDraft(run, zoneDay(settings, 10));
    const stories = expectRows(await readRelation(request, 'edition_stories', owner, `edition_id=eq.${id}&order=position`), 'the owner reads the draft\'s stories');
    expect(stories.map((row) => [row.position, row.your_move]), 'the owner reads three stories, the third with an empty Your move')
      .toEqual([[1, 'Synthetic next step.'], [2, 'Synthetic next step.'], [3, '']]);

    // When: the owner approves the draft
    const approve = await writeRelation(request, 'rpc/approve_edition', 'POST', { edition_id: id }, owner);

    // Then: the approval is refused with a message naming the third story and Your move
    const message = messageOf(approve.body);
    expect(message, `the refusal names Your move (status ${approve.status})`).toContain('Your move');
    expect(message, 'the refusal names the third story').toContain('3');
    expect(approve.status, 'the refusal is an error answer').toBeGreaterThanOrEqual(400);
    // Then: the edition stays a draft
    const after = expectRows(await readRelation(request, 'editions', owner, `id=eq.${id}`), 'the owner reads the edition after');
    expect(after.map((row) => row.status), 'the edition stays a draft').toEqual(['draft']);
  },
);
