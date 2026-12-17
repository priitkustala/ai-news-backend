// 249-AC-2a (scenario, @surface-job, project api): priitkustala/ai-news#249 (CR-1), criterion AC-2.
// Given set 249-AC-1, whose marked source fixture-community has a story whose page cannot be read
// (missing), one whose page holds under 500 characters (short) and one whose feed summary is only the
// word Comments and whose page the robots file refuses (comments), when one ingest of today and the
// digest in mode valid run, then the feed serves none of the three and serves good, although each of the
// three holds a summary written from its title and feed text (the mark [...]).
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
  '249-AC-2a: a story of a marked source with no summary from its page is not served',
  { tag: ['@journey-ingest', '@surface-job', '@story-249'] },
  async ({ request }) => {
    // One ingest, three digests, the seed and the reads need more than the default under load (191-AC-5a's budget).
    test.setTimeout(180_000);
    // Given: set 249-AC-1 after one ingest of today
    const { owner, link, readFeed, proof, runDigest } = given(request);

    // When: the digest runs against the stand-in in mode valid three times, so that a story of the marked
    // source whose page cannot be read uses its DIGEST_MAX_ATTEMPTS page attempts (priitkustala/ai-news#266)
    runDigest('valid', 1);
    runDigest('valid', 2);
    runDigest('valid', 3);
    const stored = await proof(['good', 'missing', 'short', 'comments', 'bare']);

    // Then: the feed serves none of missing, short and comments, and serves good
    const feed = await readFeed(owner);
    for (const slug of ['missing', 'short', 'comments']) {
      expect(feed.some((row) => row.canonical_url === link(slug)), `Then: ${slug} is not in the feed`).toBe(false);
    }
    expect(feed.filter((row) => row.canonical_url === link('good')).length, 'Then: good is in the feed once').toBe(1);

    // Then: each of the three holds a summary from its title and feed text only, and comments holds the feed summary Comments
    for (const slug of ['missing', 'short', 'comments']) {
      expect(typeof stored[slug].digest, `Then: ${slug} holds a summary`).toBe('string');
      expect(String(stored[slug].digest).endsWith('[...]'), `Then: the summary of ${slug} ends with [...]`).toBe(true);
    }
    expect(stored.comments.summary, 'Then: the stored feed summary of comments is exactly Comments').toBe('Comments');
  },
);
