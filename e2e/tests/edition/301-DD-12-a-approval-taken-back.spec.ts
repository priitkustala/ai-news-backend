// 301-DD-12a (@surface-api, project api): priitkustala/ai-news#301 (DDB-1), criterion DD-12.
// The approved settlement 261 of 2026-12-21: the owner may take an approved edition back to draft before
// the publish hour of the settings, in their zone, on its date; until that time it is never published.
// Given the seed radarnik-edition with an approved edition for tomorrow (the date in the settings zone), when the owner
// takes it back to draft through the REST interface before the publish hour of its date, then it is a draft again and
// the guest reads no row of it in edition_published, while yesterday's edition is there.
// Changed by priitkustala/ai-news#304, the added scope of 2026-12-25 on no hardcoded values (Decisions row
// 2321): every date, hour, zone and limit is read from the settings row (e2e/support/edition-settings.ts).
import { test, expect } from '@playwright/test';
import { runMarker } from '../../support/env';
import { seed } from '../../support/job';
import { editionSettings, zoneDay } from '../../support/edition-settings';
import { expectRows, readRelation, signIn, writeRelation } from '../../support/data';

test(
  '301-DD-12a: the owner takes the approved edition of the next date back to draft; the guest never reads it',
  { tag: ['@journey-edition', '@surface-api', '@story-301'] },
  async ({ request }) => {
    // The seed and the sign-in run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, marked with this run, and the owner's session
    const run = runMarker();
    seed('radarnik-edition', run);
    const settings = editionSettings();
    const owner = signIn('owner');
    const tomorrow = zoneDay(settings, 1);
    const seeded = expectRows(await readRelation(request, 'editions', owner, `edition_date=eq.${tomorrow}`), 'the owner reads tomorrow\'s edition');
    expect(seeded.map((row) => row.status), 'the owner reads the seeded approved edition of tomorrow').toEqual(['approved']);
    const id = String(seeded[0].id);

    // When: the owner takes it back to draft
    const back = await writeRelation(request, 'rpc/edition_back_to_draft', 'POST', { edition_id: id }, owner);

    // Then: the take-back succeeds and the edition is a draft again
    expect([200, 204], `the owner's take-back succeeds (got ${back.status}: ${back.body.slice(0, 200)})`).toContain(back.status);
    const after = expectRows(await readRelation(request, 'editions', owner, `id=eq.${id}`), 'the owner reads the edition after');
    expect(after.map((row) => row.status), 'the edition is a draft again').toEqual(['draft']);
    // Then: the guest reads yesterday's edition, so an absence is evidence, and no row of tomorrow's
    const published = expectRows(await readRelation(request, 'edition_published'), 'the guest reads edition_published');
    expect(published.filter((row) => row.edition_date === zoneDay(settings, -1)).length, 'yesterday\'s edition is in edition_published').toBeGreaterThan(0);
    expect(published.filter((row) => row.edition_id === id || row.edition_date === tomorrow), 'no row of the edition taken back').toEqual([]);
  },
);
