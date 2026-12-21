// 301-DD-10b (@surface-api, project api): priitkustala/ai-news#301 (DDB-1), criterion DD-10 (an edition
// with no story, spec behaviour step 3).
// The approved settlement 261 of 2026-12-21: the approval is checked in the database; an edition with no
// story has no lead story and is refused with the lead message, and nothing changes.
// Given the seed radarnik-edition and a draft the job role adds for ten days ahead (the Tallinn date) with
// a ticker line and no story, when the owner approves it through the REST interface, then the approval is
// refused with the message A lead story is missing. Make one story the lead before approving. and the
// owner reads the edition with status draft.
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
  '301-DD-10b: an approval of an edition with no story is refused with the lead message; the edition stays a draft',
  { tag: ['@journey-edition', '@surface-api', '@story-301'] },
  async ({ request }) => {
    // The seed and the sign-in run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, marked with this run, and a draft with no story, added as the job role
    const run = runMarker();
    seed('radarnik-edition', run);
    const owner = signIn('owner');
    const edition = await jobSql(
      'insert into public.editions (edition_date, status, ticker_lines) values ($1, $2, $3) returning id',
      [tallinnDay(10), 'draft', [`${run} synthetic ticker line`]],
    );
    expect(edition.error, 'the job role adds a draft edition').toBeUndefined();
    expect(edition.rows.length, 'the job role reads back the id of its draft').toBe(1);
    const id = String(edition.rows[0].id);
    const before = expectRows(await readRelation(request, 'editions', owner, `id=eq.${id}`), 'the owner reads the draft');
    expect(before.map((row) => row.status), 'the owner reads the draft').toEqual(['draft']);
    const stories = expectRows(await readRelation(request, 'edition_stories', owner, `edition_id=eq.${id}`), 'the owner reads the draft\'s stories');
    expect(stories, 'the draft has no story').toEqual([]);

    // When: the owner approves the draft
    const approve = await writeRelation(request, 'rpc/approve_edition', 'POST', { edition_id: id }, owner);

    // Then: the approval is refused with the lead message
    expect(messageOf(approve.body), `the approval is refused with the lead message (status ${approve.status})`)
      .toBe('A lead story is missing. Make one story the lead before approving.');
    expect(approve.status, 'the refusal is an error answer').toBeGreaterThanOrEqual(400);
    // Then: the edition stays a draft
    const after = expectRows(await readRelation(request, 'editions', owner, `id=eq.${id}`), 'the owner reads the edition after');
    expect(after.map((row) => row.status), 'the edition stays a draft').toEqual(['draft']);
  },
);
