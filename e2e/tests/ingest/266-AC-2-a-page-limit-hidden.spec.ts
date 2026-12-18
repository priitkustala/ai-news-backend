// 266-AC-2a (scenario, @surface-job, project api): priitkustala/ai-news#266 (CR-2), criterion AC-2.
// A story of a source marked content_review whose article page never answers in time is tried up to
// DIGEST_MAX_ATTEMPTS (3) page reads. Given set 266-AC-1 (the marked source fixture-community, whose story
// never links to a page that always answers too late) and the stand-in model in mode valid, when one ingest
// of today and the digest run, then never holds no summary and one attempt and is not in the feed; after
// two more runs it holds the summary from its title and feed text (the mark [...]), 3 attempts, and is
// still not in the feed; and a fourth run does not ask for its page again (3 requests in all).
import { test, expect, type APIRequestContext } from '@playwright/test';
import { requireEnv, runDateToday, runMarker } from '../../support/env';
import { digest, ingest, seed } from '../../support/job';
import { expectRows, readRelation, signIn, type Row } from '../../support/data';

// The stories of set 266-AC-1 by slug: the page kind of each link (fixtures/feeds/*-retry.xml).
const PAGES: Record<string, string> = {
  once: 'slowonce', never: 'slow', good: 'long', plainfail: 'missing', plaingood: 'long',
};
const SOURCES = 'source_id=in.(fixture-community,fixture-plain)';

// Set 266-AC-1 under a fresh run marker, one ingest of today, and the reads of the scenario.
function given(request: APIRequestContext) {
  const run = runMarker();
  const manifest = seed('266-AC-1', run);
  expect(manifest.community_source_id, 'prerequisite: the manifest names the marked source').toBe('fixture-community');
  expect(manifest.plain_source_id, 'prerequisite: the manifest names the unmarked source').toBe('fixture-plain');
  const owner = signIn('owner');
  const fixtures = new URL(requireEnv('E2E_FIXTURE_FEED_URL', 'a canned feed on the fixture feed server')).origin;
  const path = (slug: string) => `/digest-pages/${PAGES[slug]}/${run}-${slug}.html`;
  const link = (slug: string) => `${fixtures}${path(slug)}`;
  const ingested = ingest(runDateToday());
  expect(ingested.report?.status, 'prerequisite: the ingest of today ends completed').toBe('completed');
  // The feed rows of the two sources, with the owner's session.
  const readFeed = async (): Promise<Row[]> => expectRows(await readRelation(request, 'feed', owner, SOURCES), 'the feed');
  // The data proof: each story named is stored as one row, and the feed answers rows with good and plaingood among them.
  const proof = async (slugs: string[]): Promise<Record<string, Row>> => {
    const stored = expectRows(await readRelation(request, 'items', owner, SOURCES), 'prerequisite: the items of the two sources');
    const bySlug: Record<string, Row> = {};
    for (const slug of slugs) {
      const rows = stored.filter((row) => row.canonical_url === link(slug));
      expect(rows.length, `prerequisite: the story ${slug} is stored as one row`).toBe(1);
      bySlug[slug] = rows[0];
    }
    const feed = await readFeed();
    expect(feed.length, 'prerequisite: the feed answers rows').toBeGreaterThan(0);
    for (const slug of ['good', 'plaingood']) {
      expect(feed.some((row) => row.canonical_url === link(slug)), `prerequisite: the feed serves ${slug}`).toBe(true);
    }
    return bySlug;
  };
  // The job's digest command against the stand-in in this mode, under the model key `${run}-<n>`.
  const runDigest = (mode: string, n: number): Record<string, unknown> => {
    const result = digest({ DIGEST_API_BASE: `${fixtures}/model/${mode}/${run}-${n}`, DIGEST_API_KEY: 'stub-key' });
    expect(result.exitCode, `the digest in mode ${mode} exits 0`).toBe(0);
    expect(result.report, `the digest in mode ${mode} prints its report`).not.toBeUndefined();
    return result.report as Record<string, unknown>;
  };
  // The paths of the fixture server's request log, asserted non-empty.
  const requestPaths = async (): Promise<string[]> => {
    const response = await request.get(`${fixtures}/requests`, { headers: { Connection: 'close' } });
    expect(response.status(), 'prerequisite: the fixture server answers its request log').toBe(200);
    const requests = ((await response.json()) as { requests?: unknown }).requests;
    expect(Array.isArray(requests), 'prerequisite: the request log is a list').toBe(true);
    const paths = (requests as unknown[]).map(String);
    expect(paths.length, 'prerequisite: the request log holds entries').toBeGreaterThan(0);
    return paths;
  };
  return { path, link, readFeed, proof, runDigest, requestPaths };
}

test(
  '266-AC-2a: a story of a marked source whose page never answers holds the mark after 3 page attempts and stays hidden',
  { tag: ['@journey-ingest', '@surface-job', '@story-266'] },
  async ({ request }) => {
    // One ingest, four digests with page timeouts, the seed and the reads need more than the default under load.
    test.setTimeout(240_000);
    // Given: set 266-AC-1 after one ingest of today
    const { path, link, readFeed, proof, runDigest, requestPaths } = given(request);
    const inFeed = async (slug: string): Promise<boolean> => (await readFeed()).some((row) => row.canonical_url === link(slug));

    // When: the digest runs against the stand-in in mode valid
    runDigest('valid', 1);
    const after1 = await proof(['never', 'good']);

    // Then: never holds no summary and one attempt, and is not in the feed
    expect(after1.never.digest, 'Then: never holds no summary after run 1').toBeNull();
    expect(after1.never.digest_attempts, 'Then: never holds 1 attempt after run 1').toBe(1);
    expect(await inFeed('never'), 'Then: never is not in the feed after run 1').toBe(false);

    // When: the digest runs twice more
    runDigest('valid', 2);
    runDigest('valid', 3);
    const after3 = await proof(['never', 'good']);

    // Then: never holds a summary from its title and feed text, 3 attempts, and is not in the feed
    expect(typeof after3.never.digest, 'Then: never holds a summary after run 3').toBe('string');
    expect(String(after3.never.digest).endsWith('[...]'), 'Then: the summary of never ends with [...]').toBe(true);
    expect(after3.never.digest_attempts, 'Then: never holds 3 attempts after run 3').toBe(3);
    expect(await inFeed('never'), 'Then: never is not in the feed after run 3').toBe(false);

    // When: the digest runs a fourth time
    runDigest('valid', 4);
    await proof(['never', 'good']);

    // Then: the fixture server was asked for the page of never exactly 3 times
    const paths = await requestPaths();
    expect(paths.filter((entry) => entry === path('good')).length, 'prerequisite: the request log holds the page of good').toBe(1);
    expect(paths.filter((entry) => entry === path('never')).length, 'Then: the page of never was asked for 3 times').toBe(3);
  },
);
