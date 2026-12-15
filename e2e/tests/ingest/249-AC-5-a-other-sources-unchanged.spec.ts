// 249-AC-5a (scenario, @surface-job, project api): priitkustala/ai-news#249 (CR-1), criterion AC-5.
// Given set 249-AC-1: the unmarked source fixture-plain has a story with no summary (bare), and four stories
// that share a duplicate group with a story of the marked source fixture-community: shared (the same link in
// both feeds), twin (the same title at two links), later (stored as a story of fixture-community, its copy
// delivered by fixture-plain) and kept (stored as a story of fixture-plain, an earlier copy delivered by
// fixture-community). When one ingest of today runs, and again after the digest in mode none, then bare is
// served with no summary, and shared, twin, later and kept are each served exactly once as stories of
// fixture-plain: an unmarked copy always represents its group before a marked one.
import { test, expect, type APIRequestContext } from '@playwright/test';
import { requireEnv, runDateToday, runMarker } from '../../support/env';
import { digest, ingest, seed } from '../../support/job';
import { expectRows, readRelation, signIn, type Row } from '../../support/data';

// The stories of set 249-AC-1 by slug: the page kind and the file name of each link (fixtures/feeds/community-*.xml).
const PAGES: Record<string, [string, string]> = {
  good: ['long', 'good'], missing: ['missing', 'missing'], short: ['short', 'short'], comments: ['blocked', 'comments'],
  offtopic: ['long', 'offtopic'], shared: ['long', 'shared'], 'twin-a': ['long', 'twin-a'], 'twin-b': ['long', 'twin-b'],
  kept: ['long', 'kept'], bare: ['missing', 'bare'], later: ['long', 'later'],
};
const SOURCES = 'source_id=in.(fixture-community,fixture-plain)';

// Set 249-AC-1 under a fresh run marker, one ingest of today, and the reads of the scenario.
function given(request: APIRequestContext) {
  const run = runMarker();
  const manifest = seed('249-AC-1', run);
  expect(manifest.community_source_id, 'prerequisite: the manifest names the marked source').toBe('fixture-community');
  expect(manifest.plain_source_id, 'prerequisite: the manifest names the unmarked source').toBe('fixture-plain');
  const owner = signIn('owner');
  const fixtures = new URL(requireEnv('E2E_FIXTURE_FEED_URL', 'a canned feed on the fixture feed server')).origin;
  const link = (slug: string) => `${fixtures}/digest-pages/${PAGES[slug][0]}/${run}-${PAGES[slug][1]}.html`;
  const ingested = ingest(runDateToday());
  expect(ingested.report?.status, 'prerequisite: the ingest of today ends completed').toBe('completed');
  // The feed rows of the two sources, with the owner's session or with none.
  const readFeed = async (token?: string): Promise<Row[]> =>
    expectRows(await readRelation(request, 'feed', token, SOURCES), 'the feed');
  // The data proof: each story named is stored as one row, and the feed answers rows with bare among them.
  const proof = async (slugs: string[]): Promise<Record<string, Row>> => {
    const stored = expectRows(await readRelation(request, 'items', owner, SOURCES), 'prerequisite: the items of the two sources');
    const bySlug: Record<string, Row> = {};
    for (const slug of slugs) {
      const rows = stored.filter((row) => row.canonical_url === link(slug));
      expect(rows.length, `prerequisite: the story ${slug} is stored as one row`).toBe(1);
      bySlug[slug] = rows[0];
    }
    const feed = await readFeed(owner);
    expect(feed.length, 'prerequisite: the feed answers rows').toBeGreaterThan(0);
    expect(feed.some((row) => row.canonical_url === link('bare')), 'prerequisite: the feed serves bare').toBe(true);
    return bySlug;
  };
  // The job's digest command against the stand-in in this mode, under the model key `${run}-<n>`.
  const runDigest = (mode: string, n: number, env: Record<string, string> = {}): Record<string, unknown> => {
    const result = digest({ DIGEST_API_BASE: `${fixtures}/model/${mode}/${run}-${n}`, DIGEST_API_KEY: 'stub-key', ...env });
    expect(result.exitCode, `the digest in mode ${mode} exits 0`).toBe(0);
    expect(result.report, `the digest in mode ${mode} prints its report`).not.toBeUndefined();
    return result.report as Record<string, unknown>;
  };
  return { run, owner, fixtures, link, readFeed, proof, runDigest };
}

test(
  '249-AC-5a: stories of an unmarked source are served as today, also beside a hidden marked copy',
  { tag: ['@journey-ingest', '@surface-job', '@story-249'] },
  async ({ request }) => {
    // One ingest, one digest, the seed and the reads need more than the default under load (191-AC-5a's budget).
    test.setTimeout(150_000);
    // Given: set 249-AC-1 after one ingest of today
    const { run, owner, link, readFeed, proof, runDigest } = given(request);
    const twinTitle = `${run}-twin a fictional robotics club shows an AI arm that sorts sea shells`;

    for (const moment of ['after the ingest', 'after the digest in mode none']) {
      if (moment !== 'after the ingest') runDigest('none', 1);
      await proof(['bare', 'shared', 'twin-a', 'twin-b', 'later', 'kept']);

      // Then: shared, later and kept (by link) and twin (by title) are each served once as stories of fixture-plain
      const feed = await readFeed(owner);
      const served: [string, Row[]][] = [
        ['shared', feed.filter((row) => row.canonical_url === link('shared'))],
        ['twin', feed.filter((row) => row.title === twinTitle)],
        ['later', feed.filter((row) => row.canonical_url === link('later'))],
        ['kept', feed.filter((row) => row.canonical_url === link('kept'))],
      ];
      for (const [slug, rows] of served) {
        expect(rows.length, `Then ${moment}: ${slug} is served once`).toBe(1);
        expect(rows[0].source_id, `Then ${moment}: ${slug} is served as a story of fixture-plain`).toBe('fixture-plain');
      }

      // Then: bare is served with no summary
      const bare = feed.filter((row) => row.canonical_url === link('bare'));
      expect(bare.length, `Then ${moment}: bare is served once`).toBe(1);
      expect(bare[0].digest, `Then ${moment}: bare is served with digest null`).toBeNull();
    }
  },
);
