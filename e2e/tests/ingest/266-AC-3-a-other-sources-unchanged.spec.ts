// 266-AC-3a (scenario, @surface-job, project api): priitkustala/ai-news#266 (CR-2), criterion AC-3.
// A story of a source not marked content_review whose article page cannot be read takes the feed path at
// once, as before. Given set 266-AC-1 (the unmarked source fixture-plain, whose story plainfail links to a
// page that does not exist) and the stand-in model in mode valid, when one ingest of today and one digest
// run, then plainfail holds a summary from its title and feed text (the mark [...]) with no attempt
// counted, the feed serves it with that summary, and the run's retried stories are those of the marked
// source only.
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
  const link = (slug: string) => `${fixtures}/digest-pages/${PAGES[slug]}/${run}-${slug}.html`;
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
  return { link, readFeed, proof, runDigest };
}

test(
  '266-AC-3a: a story of an unmarked source whose page fails is served at once with its feed-only summary',
  { tag: ['@journey-ingest', '@surface-job', '@story-266'] },
  async ({ request }) => {
    // One ingest, one digest with page timeouts, the seed and the reads need more than the default under load.
    test.setTimeout(150_000);
    // Given: set 266-AC-1 after one ingest of today
    const { link, readFeed, proof, runDigest } = given(request);

    // When: the digest runs against the stand-in in mode valid
    const report = runDigest('valid', 1);
    const stored = await proof(['plainfail', 'plaingood']);

    // Then: plainfail holds a summary from its title and feed text, with no attempt counted
    expect(typeof stored.plainfail.digest, 'Then: plainfail holds a summary').toBe('string');
    expect(String(stored.plainfail.digest).endsWith('[...]'), 'Then: the summary of plainfail ends with [...]').toBe(true);
    expect(stored.plainfail.digest_attempts, 'Then: plainfail holds 0 attempts').toBe(0);

    // Then: the feed serves plainfail with that summary
    const served = (await readFeed()).filter((row) => row.canonical_url === link('plainfail'));
    expect(served.length, 'Then: the feed serves plainfail once').toBe(1);
    expect(served[0].digest, 'Then: the feed serves plainfail with its stored summary').toBe(stored.plainfail.digest);

    // Then: the retried stories are once and never of the marked source only, never plainfail
    expect(report.article_retry, 'Then: the report holds article_retry 2 (once and never, not plainfail)').toBe(2);
  },
);
