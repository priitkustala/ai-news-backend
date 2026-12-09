// 224-AC-1a (@surface-data, project api): priitkustala/ai-news#224 (FEEDSRC-1), criteria AC-1 and AC-2.
// Approved settlement 171 of 2026-12-07: the served feed shows an item only while its source is still
// configured; the feed joins the display columns of the sources with an inner join, so an item whose
// source has no row is not served, and nothing else of the view changes.
// Given seeded news (fixture set AC-20a, two items of openai-news marked with this run), the second
// bookmarked by the owner, and openai-news removed from the configured sources by seed-sources (the
// items stay until the next ingest's retention), when the guest reads the feed, then the feed keeps the
// columns of 0017, serves neither item of the removed source, serves every row with a source type and
// name, still serves an item of a configured source, and the owner's bookmark row is unchanged.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { requireEnv, runMarker } from '../../support/env';
import { seed } from '../../support/job';
import { lastJsonObject, runBackend } from '../../support/backend';
import { bookmarkFor, expectRows, readRelation, signIn, titleOf, writeRelation } from '../../support/data';

// The columns of public.feed as db/migrations/0017_item_digest.sql defines them, in order.
const FEED_COLUMNS = [
  'id', 'title', 'summary', 'source_id', 'source_type', 'source_name', 'canonical_url', 'image_url', 'category',
  'importance', 'published_at', 'image_policy', 'community', 'post_url', 'external_url', 'author_handle', 'digest',
];

test(
  '224-AC-1a: the feed serves no item of a removed source, bookmarked or not, and keeps the items of configured sources',
  { tag: ['@journey-access', '@surface-data', '@bug-224'] },
  async ({ request }) => {
    // The seed, the sign-in and seed-sources run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: seeded news (fixture set AC-20a, <run>-a and <run>-b of openai-news) that the owner reads
    const run = runMarker();
    seed('AC-20a', run);
    const owner = signIn('owner');
    const ownerFeed = expectRows(await readRelation(request, 'feed', owner), 'prerequisite: the owner reads feed');
    expect(ownerFeed.length, 'prerequisite: feed holds rows for the owner').toBeGreaterThan(0);
    const orphan = ownerFeed.find((row) => titleOf(row).startsWith(`${run}-a `));
    const kept = ownerFeed.find((row) => titleOf(row).startsWith(`${run}-b `));
    expect(orphan, `prerequisite: the feed serves ${run}-a`).toBeDefined();
    expect(kept, `prerequisite: the feed serves ${run}-b`).toBeDefined();
    if (!orphan || !kept) throw new Error('prerequisite: the two seeded items are served');
    expect(orphan.source_id, `prerequisite: ${run}-a is an item of openai-news`).toBe('openai-news');
    expect(kept.source_id, `prerequisite: ${run}-b is an item of openai-news`).toBe('openai-news');
    const control = ownerFeed.find(
      (row) => row.source_id !== 'openai-news' && typeof row.source_name === 'string' && row.source_name !== '',
    );
    expect(control, 'prerequisite: the feed serves an item of another configured source').toBeDefined();
    if (!control) throw new Error('prerequisite: an item of another configured source is served');
    const controlSource = String(control.source_id);

    // and <run>-b bookmarked by the owner through the data-interface write the client makes, read back
    const insert = await writeRelation(request, 'bookmarks', 'POST', bookmarkFor(kept), owner);
    expect(insert.status, `prerequisite: the owner's bookmark insert succeeds (${insert.body.slice(0, 200)})`).toBe(201);
    const bookmarkFilter = `item_id=eq.${encodeURIComponent(String(kept.id))}`;
    const bookmarksBefore = expectRows(await readRelation(request, 'bookmarks', owner, bookmarkFilter), 'prerequisite: the owner reads bookmarks');
    expect(bookmarksBefore, `prerequisite: the owner reads one bookmark of ${run}-b`).toHaveLength(1);
    const bookmarkBefore = bookmarksBefore[0];

    // and openai-news removed from the configured sources: seed-sources with a list of the control source only
    const fixtures = new URL(requireEnv('E2E_FIXTURE_FEED_URL', 'a canned feed on the fixture feed server')).origin;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ai-news-224-${run}-`));
    try {
      const file = path.join(dir, 'sources.json');
      fs.writeFileSync(file, `${JSON.stringify({ sources: [
        { id: controlSource, name: `${controlSource} (fixture)`, feed_url: `${fixtures}/feeds/ok.xml?run=${run}`,
          source_type: 'feed', default_categories: ['releases'], display_policy: 'feed-summary', source_weight: 1 },
      ] }, null, 2)}\n`);
      const result = runBackend(['seed-sources', file]);
      expect(result.exitCode, `prerequisite: seed-sources exits 0: ${result.stderr}`).toBe(0);
      const report = lastJsonObject(result.stdout);
      expect(report, 'prerequisite: seed-sources prints its report').toBeDefined();
      expect(report?.sources, 'prerequisite: the configured sources are the control source only').toEqual([controlSource]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }

    // and the item of the removed source still exists in items, processed (retention has not run)
    const orphanItems = expectRows(
      await readRelation(request, 'items', owner, `id=eq.${encodeURIComponent(String(orphan.id))}`),
      'prerequisite: the owner reads items',
    );
    expect(orphanItems, `prerequisite: items holds ${run}-a`).toHaveLength(1);
    expect(orphanItems[0].source_id, `prerequisite: ${run}-a in items is of openai-news`).toBe('openai-news');
    expect(orphanItems[0].status, `prerequisite: ${run}-a in items is processed`).toBe('processed');

    // When: the guest reads the feed with the publishable key and no session
    const rows = expectRows(await readRelation(request, 'feed'), 'the guest reads feed');
    expect(rows.length, 'the guest reads more than 0 feed rows').toBeGreaterThan(0);

    // Then (1): the feed keeps the columns of 0017, in their order
    expect(Object.keys(rows[0]), 'the feed columns are those of 0017, in order').toEqual(FEED_COLUMNS);
    // Then (2): the item of the removed source is not served
    expect(rows.filter((row) => row.id === orphan.id), `the feed does not serve ${run}-a of the removed source`).toEqual([]);
    // Then (3): the bookmarked item of the removed source is not served
    expect(rows.filter((row) => row.id === kept.id), `the feed does not serve the bookmarked ${run}-b of the removed source`).toEqual([]);
    // Then (4): every served row has a source type and a source name
    const withoutSource = rows.filter(
      (row) => typeof row.source_type !== 'string' || row.source_type === '' || typeof row.source_name !== 'string' || row.source_name === '',
    );
    expect(withoutSource, 'every feed row has a source type and a source name').toEqual([]);
    // Then (5): the item of the configured control source is still served
    expect(rows.filter((row) => row.id === control.id), 'the feed still serves the item of the configured source').toHaveLength(1);
    // Then (6): the owner's bookmark row of the item of the removed source is unchanged
    const bookmarksAfter = expectRows(await readRelation(request, 'bookmarks', owner, bookmarkFilter), 'the owner reads bookmarks again');
    expect(bookmarksAfter, `the bookmark of ${run}-b is unchanged`).toEqual([bookmarkBefore]);
  },
);
