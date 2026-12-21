// 213-AC-4a (@surface-api, project api): priitkustala/ai-news#213 (ED-1), criterion AC-4.
// The approved settlement 159 of 2026-11-24: the guest role reads published editions only and writes
// none. Changed by priitkustala/ai-news#301 and the approved settlement 261 of 2026-12-21 (ruling of
// 2026-12-21): the signed-in owner writes the stories and ticker lines of a draft only, so an approved
// edition is read only for the owner as well.
// Given the seed radarnik-edition, the guest (no sign-in) and the signed-in owner, when each tries an
// insert, an update and a delete on editions and on edition_stories of yesterday's approved edition
// through the REST interface, then every write of the guest is refused with an authorization error
// (401 or 403); for the owner, a write it has no grant for or whose policy check fails is refused
// with 403, and an update or a delete of a story matches no row (200 with an empty array); a read
// after shows the published rows, the editions and the stories unchanged in count and content.
import { test, expect } from '@playwright/test';
import { runMarker } from '../../support/env';
import { seed } from '../../support/job';
import { expectRows, isAuthorizationRefusal, readRelation, signIn, writeRelation, type Row, type WriteResult } from '../../support/data';

// The Tallinn date offset by whole days from today's, computed as the seed computes it.
function tallinnDay(offset: number): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Tallinn' }).format(new Date());
  return new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
}

const RELATIONS = ['edition_published', 'editions', 'edition_stories'];

// What the settled design of #301 gives each owner write on an approved edition: 'refused' is an
// authorization refusal (no grant, or a failed policy check), 'no row' an answer 200 with an empty array.
const OWNER_EXPECTED: Record<string, 'refused' | 'no row'> = {
  'insert editions': 'refused', // no insert grant on editions for the signed-in role
  'insert edition_stories': 'refused', // the insert policy checks that the edition is a draft
  'update editions': 'refused', // the update grant covers ticker_lines only, not status
  'update edition_stories': 'no row', // the update policy matches no story of an approved edition
  'delete editions': 'refused', // no delete grant on editions for the signed-in role
  'delete edition_stories': 'no row', // the delete policy matches no story of an approved edition
};

function ownerOutcome(result: WriteResult): string {
  if (result.status === 403) return 'refused';
  if (result.status === 200 && Array.isArray(result.rows) && result.rows.length === 0) return 'no row';
  return `status ${result.status}`;
}

test(
  '213-AC-4a: every write of the guest on editions and edition_stories is refused; every write of the owner on an approved edition is refused or matches no row (#301)',
  { tag: ['@journey-edition', '@surface-api', '@story-213'] },
  async ({ request }) => {
    // The seed and the sign-in run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, marked with this run, and the owner's session
    const run = runMarker();
    seed('radarnik-edition', run);
    const owner = signIn('owner');
    const yesterday = tallinnDay(-1);

    for (const [who, token] of [['the guest', undefined], ['the owner', owner]] as const) {
      // Given: the rows the persona reads, so an unchanged read after is evidence
      const before: Record<string, Row[]> = {};
      for (const relation of RELATIONS) {
        before[relation] = expectRows(await readRelation(request, relation, token), `${who} reads ${relation} before the writes`);
        expect(before[relation].length, `${who}: ${relation} holds rows before the writes`).toBeGreaterThan(0);
      }
      const edition = before.editions.find((row) => row.edition_date === yesterday);
      expect(edition, `${who}: yesterday's edition is in editions`).toBeDefined();
      const story = before.edition_stories.find((row) => row.edition_id === edition?.id);
      expect(story, `${who}: a story of yesterday's edition is in edition_stories`).toBeDefined();
      const editionFilter = `id=eq.${String(edition?.id)}`;
      const storyFilter = `id=eq.${String(story?.id)}`;

      // When: the persona inserts, updates and deletes on editions and on edition_stories
      const attempts = {
        'insert editions': await writeRelation(request, 'editions', 'POST',
          { edition_date: '2099-12-31', status: 'approved', ticker_lines: [`${run} write`] }, token),
        'insert edition_stories': await writeRelation(request, 'edition_stories', 'POST', {
          edition_id: edition?.id, position: 99, title: `${run} write`, category: 'other',
          what_happened: 'Synthetic write.', why_it_matters: 'Synthetic write.', your_move: 'Synthetic write.',
          source_name: 'Fixture Edition Source', original_url: `https://edition.example.test/${run}/write`,
          published_on: yesterday, reading_minutes: 1,
        }, token),
        'update editions': await writeRelation(request, 'editions', 'PATCH', { status: 'draft' }, token, editionFilter),
        'update edition_stories': await writeRelation(request, 'edition_stories', 'PATCH', { title: `${run} changed` }, token, storyFilter),
        'delete editions': await writeRelation(request, 'editions', 'DELETE', {}, token, editionFilter),
        'delete edition_stories': await writeRelation(request, 'edition_stories', 'DELETE', {}, token, storyFilter),
      };

      for (const [name, result] of Object.entries(attempts)) {
        if (token === undefined) {
          // Then: each write of the guest is refused with an authorization error
          expect(isAuthorizationRefusal(result), `${who}: ${name} is refused with 401 or 403 (got ${result.status}: ${result.body.slice(0, 200)})`).toBe(true);
        } else {
          // Then: each write of the owner gives what the settled design of #301 gives it
          expect(ownerOutcome(result), `${who}: ${name} on the approved edition (got ${result.status}: ${result.body.slice(0, 200)})`).toBe(OWNER_EXPECTED[name]);
        }
      }

      // Then: a read after shows every relation unchanged in count and content
      for (const relation of RELATIONS) {
        const after = expectRows(await readRelation(request, relation, token), `${who} reads ${relation} after the writes`);
        expect(after, `${who}: ${relation} is unchanged after the writes`).toEqual(before[relation]);
      }
    }
  },
);
