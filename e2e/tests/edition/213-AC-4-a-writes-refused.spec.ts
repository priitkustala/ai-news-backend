// 213-AC-4a (@surface-api, project api): priitkustala/ai-news#213 (ED-1), criterion AC-4.
// The approved settlement 159 of 2026-11-24: the guest role reads published editions only and writes
// none. Changed by priitkustala/ai-news#301 and the approved settlement 261 of 2026-12-21 (ruling of
// 2026-12-21): the signed-in owner writes the stories and ticker lines of a draft only, so an approved
// edition is read only for the owner as well.
// Changed by priitkustala/ai-news#304 added scope, Decisions rows 2125 (point 3: the owner changes the
// debrief of any date, an approved edition included) and 2169: the owner's insert, update and delete of a
// story of an approved edition now succeed; every other refusal stays.
// Given the seed radarnik-edition, the guest (no sign-in) and the signed-in owner, when each tries an
// insert, an update and a delete on editions and on edition_stories of yesterday's approved edition
// through the REST interface, then every write of the guest is refused with an authorization error
// (401 or 403) and a read after shows every relation unchanged in count and content; for the owner, a
// write on editions is refused with 403 (no grant, or the grant covers ticker_lines only, not status),
// and the insert, the update and the delete of a story each change one row; a read after shows the
// editions unchanged in count and content, and exactly those three changes in edition_stories for the
// owner and in edition_published for the owner and the guest.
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

// What the design gives each owner write on an approved edition since #304: 'refused' is an
// authorization refusal (no grant, or a failed policy check), 'one row' an answer that changed one row.
const OWNER_EXPECTED: Record<string, 'refused' | 'one row'> = {
  'insert editions': 'refused', // no insert grant on editions for the signed-in role
  'insert edition_stories': 'one row', // the insert policy checks the owner only (#304, point 3)
  'update editions': 'refused', // the update grant covers ticker_lines only, not status
  'update edition_stories': 'one row', // the update policy matches every story for the owner (#304, point 3)
  'delete editions': 'refused', // no delete grant on editions for the signed-in role
  'delete edition_stories': 'one row', // the delete policy matches every story for the owner (#304, point 3)
};

function ownerOutcome(result: WriteResult): string {
  if (result.status === 403) return 'refused';
  if ((result.status === 200 || result.status === 201) && result.rows?.length === 1) return 'one row';
  return `status ${result.status}`;
}

// The rows of a relation in one order, so a read is compared row for row: a story by its id, a row of
// edition_published by its edition and position.
function inOrder(relation: string, rows: Row[]): Row[] {
  const key = (row: Row): string =>
    relation === 'edition_published' ? `${String(row.edition_id)}/${String(row.position).padStart(4, '0')}` : String(row.id);
  return [...rows].sort((a, b) => key(a).localeCompare(key(b)));
}

// The three changes of the owner's story writes, applied to the rows read before them.
type StoryChanges = { inserted: Row; updatedId: unknown; title: string; deletedId: unknown; edition: Row };

function storiesAfter(before: Row[], changes: StoryChanges): Row[] {
  return [
    ...before
      .filter((row) => row.id !== changes.deletedId)
      .map((row) => (row.id === changes.updatedId ? { ...row, title: changes.title } : row)),
    changes.inserted,
  ];
}

function publishedAfter(before: Row[], stories: Row[], changes: StoryChanges): Row[] {
  const positionOf = (id: unknown): unknown => stories.find((row) => row.id === id)?.position;
  const isEdition = (row: Row, position: unknown): boolean => row.edition_id === changes.edition.id && row.position === position;
  const { id: _storyId, edition_id: editionId, ...fields } = changes.inserted;
  return [
    ...before
      .filter((row) => !isEdition(row, positionOf(changes.deletedId)))
      .map((row) => (isEdition(row, positionOf(changes.updatedId)) ? { ...row, title: changes.title } : row)),
    { edition_id: editionId, edition_date: changes.edition.edition_date, ticker_lines: changes.edition.ticker_lines, ...fields },
  ];
}

test(
  '213-AC-4a: every write of the guest on editions and edition_stories is refused; on an approved edition the owner\'s writes on editions are refused and its story writes succeed (#301, #304)',
  { tag: ['@journey-edition', '@surface-api', '@story-213'] },
  async ({ request }) => {
    // The seed and the sign-in run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, marked with this run, and the owner's session
    const run = runMarker();
    seed('radarnik-edition', run);
    const owner = signIn('owner');
    const yesterday = tallinnDay(-1);
    const guestPublished: Row[] = [];

    for (const [who, token] of [['the guest', undefined], ['the owner', owner]] as const) {
      // Given: the rows the persona reads, so a read after is compared with them
      const before: Record<string, Row[]> = {};
      for (const relation of RELATIONS) {
        before[relation] = expectRows(await readRelation(request, relation, token), `${who} reads ${relation} before the writes`);
        expect(before[relation].length, `${who}: ${relation} holds rows before the writes`).toBeGreaterThan(0);
      }
      if (token === undefined) guestPublished.push(...before.edition_published);
      const edition = before.editions.find((row) => row.edition_date === yesterday);
      expect(edition, `${who}: yesterday's edition is in editions`).toBeDefined();
      const stories = before.edition_stories
        .filter((row) => row.edition_id === edition?.id)
        .sort((a, b) => Number(a.position) - Number(b.position));
      expect(stories.length, `${who}: two or more stories of yesterday's edition are in edition_stories`).toBeGreaterThan(1);
      const [updated, deleted] = [stories[0], stories[stories.length - 1]];
      const editionFilter = `id=eq.${String(edition?.id)}`;
      const title = `${run} changed`;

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
        'update edition_stories': await writeRelation(request, 'edition_stories', 'PATCH', { title }, token, `id=eq.${String(updated.id)}`),
        'delete editions': await writeRelation(request, 'editions', 'DELETE', {}, token, editionFilter),
        'delete edition_stories': await writeRelation(request, 'edition_stories', 'DELETE', {}, token, `id=eq.${String(deleted.id)}`),
      };

      for (const [name, result] of Object.entries(attempts)) {
        if (token === undefined) {
          // Then: each write of the guest is refused with an authorization error
          expect(isAuthorizationRefusal(result), `${who}: ${name} is refused with 401 or 403 (got ${result.status}: ${result.body.slice(0, 200)})`).toBe(true);
        } else {
          // Then: each write of the owner gives what the design since #304 gives it
          expect(ownerOutcome(result), `${who}: ${name} on the approved edition (got ${result.status}: ${result.body.slice(0, 200)})`).toBe(OWNER_EXPECTED[name]);
        }
      }

      // Then: for the guest every relation reads unchanged; for the owner editions reads unchanged and the
      // stories and the published rows read exactly the three story changes
      const expected: Record<string, Row[]> = { ...before };
      let changes: StoryChanges | undefined;
      if (token !== undefined) {
        const inserted = attempts['insert edition_stories'].rows?.[0] ?? {};
        expect(inserted, `${who}: the inserted story is answered with its values`)
          .toMatchObject({ edition_id: edition?.id, position: 99, title: `${run} write` });
        changes = { inserted, updatedId: updated.id, title, deletedId: deleted.id, edition: edition ?? {} };
        expected.edition_stories = storiesAfter(before.edition_stories, changes);
        expected.edition_published = publishedAfter(before.edition_published, before.edition_stories, changes);
      }
      for (const relation of RELATIONS) {
        const after = expectRows(await readRelation(request, relation, token), `${who} reads ${relation} after the writes`);
        expect(after.length, `${who}: ${relation} holds rows after the writes`).toBeGreaterThan(0);
        expect(inOrder(relation, after), `${who}: ${relation} after the writes`).toEqual(inOrder(relation, expected[relation]));
      }

      // Then: the guest reads the same three changes in edition_published after the owner's writes
      if (changes !== undefined) {
        expect(guestPublished.length, 'the guest read edition_published before the writes').toBeGreaterThan(0);
        const reader = expectRows(await readRelation(request, 'edition_published'), 'the guest reads edition_published after the owner\'s writes');
        expect(reader.length, 'the guest: edition_published holds rows after the owner\'s writes').toBeGreaterThan(0);
        expect(inOrder('edition_published', reader), 'the guest: edition_published after the owner\'s writes')
          .toEqual(inOrder('edition_published', publishedAfter(guestPublished, before.edition_stories, changes)));
      }
    }
  },
);
