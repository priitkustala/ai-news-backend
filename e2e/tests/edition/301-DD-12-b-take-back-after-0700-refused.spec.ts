// 301-DD-12b (@surface-api, project api): priitkustala/ai-news#301 (DDB-1), criterion DD-12 (failure
// behaviour: a take-back at or after 07:00 of the date).
// The approved settlement 261 of 2026-12-21: an approved edition goes back to draft only before 07:00
// Europe/Tallinn of its date; later the take-back is refused with its message and nothing changes.
// Given the seed radarnik-edition with an approved edition for yesterday (the Tallinn date; 07:00 of its
// date has passed), when the owner takes it back to draft through the REST interface, then the take-back is
// refused with the message An approved edition can go back to draft only before 07:00 of its date. and the
// owner reads the edition with status approved.
import { test, expect } from '@playwright/test';
import { runMarker } from '../../support/env';
import { seed } from '../../support/job';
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
  '301-DD-12b: a take-back after 07:00 of the edition\'s date is refused with its message; the edition stays approved',
  { tag: ['@journey-edition', '@surface-api', '@story-301'] },
  async ({ request }) => {
    // The seed and the sign-in run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, marked with this run, and the owner's session
    const run = runMarker();
    seed('radarnik-edition', run);
    const owner = signIn('owner');
    const yesterday = tallinnDay(-1);
    const seeded = expectRows(await readRelation(request, 'editions', owner, `edition_date=eq.${yesterday}`), 'the owner reads yesterday\'s edition');
    expect(seeded.map((row) => row.status), 'the owner reads the seeded approved edition of yesterday').toEqual(['approved']);
    const id = String(seeded[0].id);

    // When: the owner takes it back to draft
    const back = await writeRelation(request, 'rpc/edition_back_to_draft', 'POST', { edition_id: id }, owner);

    // Then: the take-back is refused with its message
    expect(messageOf(back.body), `the take-back is refused with the 07:00 message (status ${back.status})`)
      .toBe('An approved edition can go back to draft only before 07:00 of its date.');
    expect(back.status, 'the refusal is an error answer').toBeGreaterThanOrEqual(400);
    // Then: the edition stays approved
    const after = expectRows(await readRelation(request, 'editions', owner, `id=eq.${id}`), 'the owner reads the edition after');
    expect(after.map((row) => row.status), 'the edition stays approved').toEqual(['approved']);
  },
);
