// 70-AC-4a (scenario, @surface-job, project api): priitkustala/ai-news-backend#70, criterion AC-4 (@CS-8).
// One canonical link carried by a Hacker News story, a Lobsters-shaped feed entry and a Reddit post is
// one item: B-07 picks its representative (src/process/dedupe.ts, representativeOrder: the highest source
// weight, then the earliest; the job stores in that order, src/ingest/ingest.ts), and OD-41 drops the
// Reddit post of a feed item's address.
// Given set 70-AC-4: the source fixture-hacker-news whose item 1001 links to the external address of the
// fixture Reddit post, three hours before the other copies; the Lobsters-shaped feed carrying the same
// address at the seed time; the Reddit source and listing of the OD-41 sets, whose admitted post links
// there too; all of weight 1. When one ingest run completes, then the feed returns one item for the link,
// its source Hacker News (equal weights: the earliest copy), and no Reddit post is stored.
import { test, expect } from '@playwright/test';
import { runDateToday, runMarker } from '../../support/env';
import { ingest, seed } from '../../support/job';
import { expectRows, readRelation, signIn } from '../../support/data';

test(
  '70-AC-4a: a link carried by Hacker News, a Lobsters-shaped feed and Reddit is one item of the earliest copy',
  { tag: ['@journey-ingest', '@surface-job', '@story-70', '@CS-8'] },
  async ({ request }) => {
    // An ingest of 31 API reads beside a feed and a Reddit listing.
    test.setTimeout(60_000);
    // Given: one link in the three sources, the Hacker News copy the earliest
    const run = runMarker();
    const manifest = seed('70-AC-4', run);
    const shared = `https://external.example.com/ai-news-fixture/${run}-reddit-admitted`;
    expect(manifest.shared_url, 'prerequisite: the manifest names the shared link').toBe(shared);
    expect(manifest.hn_source_id, 'prerequisite: the manifest names the Hacker News source').toBe('fixture-hacker-news');
    expect(manifest.lobsters_source_id, 'prerequisite: the manifest names the Lobsters-shaped source').toBe('fixture-lobsters-shaped');
    const owner = signIn('owner');

    // When: one ingest run completes
    const result = ingest(runDateToday());
    expect(result.report?.status, 'prerequisite (1, the run report): the run completes').toBe('completed');
    const requests = result.report?.requests;
    expect(Array.isArray(requests), 'prerequisite: the report lists its requests').toBe(true);
    expect((requests as { source_type: string }[]).some((r) => r.source_type === 'reddit'), 'prerequisite: the Reddit listing was read')
      .toBe(true);

    // Then: the feed returns one item for the link, its source Hacker News
    const feed = expectRows(await readRelation(request, 'feed', owner), 'Then');
    const copies = feed.filter((row) => row.canonical_url === shared);
    expect(copies.length, 'one item for the link').toBe(1);
    expect(copies[0].source_id, 'the representative of B-07 at equal weights: the earliest copy').toBe('fixture-hacker-news');
    expect(copies[0].source_name).toBe('Hacker News');

    // And: the Reddit post is not stored
    const items = expectRows(await readRelation(request, 'items', owner), 'Then (items)');
    expect(items.length, 'prerequisite: the owner reads items').toBeGreaterThan(0);
    expect(items.filter((row) => row.source_id === 'reddit-artificial'), 'no Reddit post is stored').toEqual([]);
  },
);
