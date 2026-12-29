// 301-DD-11a (@surface-api, project api): priitkustala/ai-news#301 (DDB-1), criterion DD-11.
// The approved settlement 261 of 2026-12-21: the owner approves a complete draft before the publish hour of its date;
// an approved edition is published only from the publish hour of the settings, in their zone, on its date (the time rule of 0019).
// Given the seed radarnik-edition, whose approved edition for tomorrow (the date in the settings zone) the owner takes
// back to draft and uses as a complete draft (a ticker line and three complete stories), when the owner
// approves it through the REST interface before the publish hour of its date, then its status is approved and the
// guest reads no row of that date in edition_published, while yesterday's edition is there.
// Changed by priitkustala/ai-news#304, the added scope of 2026-12-25 on no hardcoded values (Decisions row
// 2321): every date, hour, zone and limit is read from the settings row (e2e/support/edition-settings.ts).
import { test, expect } from '@playwright/test';
import { runMarker } from '../../support/env';
import { seed } from '../../support/job';
import { editionSettings, zoneDay } from '../../support/edition-settings';
import { expectRows, readRelation, signIn, writeRelation } from '../../support/data';

test(
  '301-DD-11a: the owner approves a complete draft for the next date; the guest reads none of it yet',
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
    // Given: the owner takes it back to draft, so it is a complete draft for the next date
    const back = await writeRelation(request, 'rpc/edition_back_to_draft', 'POST', { edition_id: id }, owner);
    expect([200, 204], `the owner takes tomorrow's edition back to draft (got ${back.status}: ${back.body.slice(0, 200)})`).toContain(back.status);
    const draft = expectRows(await readRelation(request, 'editions', owner, `id=eq.${id}`), 'the owner reads the draft');
    expect(draft.map((row) => row.status), 'tomorrow\'s edition is a draft').toEqual(['draft']);
    const stories = expectRows(await readRelation(request, 'edition_stories', owner, `edition_id=eq.${id}&order=position`), 'the owner reads the draft\'s stories');
    expect(stories.map((row) => row.position), 'the draft holds three stories, the lead at position 1').toEqual([1, 2, 3]);

    // When: the owner approves the draft
    const approve = await writeRelation(request, 'rpc/approve_edition', 'POST', { edition_id: id }, owner);

    // Then: the approval succeeds and the status is approved
    expect([200, 204], `the owner's approval succeeds (got ${approve.status}: ${approve.body.slice(0, 200)})`).toContain(approve.status);
    const after = expectRows(await readRelation(request, 'editions', owner, `id=eq.${id}`), 'the owner reads the edition after');
    expect(after.map((row) => row.status), 'the edition is approved').toEqual(['approved']);
    // Then: the guest reads yesterday's edition, so an absence is evidence, and no row of tomorrow's
    const published = expectRows(await readRelation(request, 'edition_published'), 'the guest reads edition_published');
    expect(published.filter((row) => row.edition_date === zoneDay(settings, -1)).length, 'yesterday\'s edition is in edition_published').toBeGreaterThan(0);
    expect(published.filter((row) => row.edition_date === tomorrow), 'no row of the approved edition of tomorrow in edition_published').toEqual([]);
  },
);
