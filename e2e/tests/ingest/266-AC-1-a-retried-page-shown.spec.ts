// 266-AC-1a (scenario, @surface-job, project api): priitkustala/ai-news#266 (CR-2), criterion AC-1.
// A story of a source marked content_review whose article page cannot be read is tried again on later
// runs. Given set 266-AC-1 (the marked source fixture-community, whose story once links to a page that
// answers too late on its first request and in time on every later one) and the stand-in model in mode
// valid, when one ingest of today and the digest run, then once is not in the feed, holds no summary and
// one page attempt, and the run reports the retried stories; when the digest runs again, then the feed
// serves once with exactly the stand-in's reply.
import { test, expect, type APIRequestContext } from '@playwright/test';
import { requireEnv, runDateToday, runMarker } from '../../support/env';
import { digest, ingest, seed } from '../../support/job';
import { expectRows, readRelation, signIn, type Row } from '../../support/data';

// The stories of set 266-AC-1 by slug: the page kind of each link (fixtures/feeds/*-retry.xml).
const PAGES: Record<string, string> = {
  once: 'slowonce', never: 'slow', good: 'long', plainfail: 'missing', plaingood: 'long',
};
const SOURCES = 'source_id=in.(fixture-community,fixture-plain)';

// The stand-in's reply of a mode, asked once under a key of its own (as stubReply of 249-AC-1a).
async function stubReply(request: APIRequestContext, fixtures: string, mode: string, key: string): Promise<string> {
  const response = await request.post(`${fixtures}/model/${mode}/${key}/chat/completions`, {
    headers: { Authorization: 'Bearer stub-key', 'Content-Type': 'application/json', Connection: 'close' },
    data: { model: 'gpt-6-luna', messages: [] },
  });
  expect(response.status(), 'prerequisite: the stand-in answers').toBe(200);
  const content = ((await response.json()) as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content;
  expect(typeof content, 'prerequisite: the stand-in answers a text').toBe('string');
  return content as string;
}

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
  return { run, fixtures, link, readFeed, proof, runDigest };
}

test(
  '266-AC-1a: a story of a marked source whose page failed once is served after a later run reads it',
  { tag: ['@journey-ingest', '@surface-job', '@story-266'] },
  async ({ request }) => {
    // One ingest, two digests with page timeouts, the seed and the reads need more than the default under load.
    test.setTimeout(180_000);
    // Given: set 266-AC-1 after one ingest of today, and the stand-in's valid reply
    const { run, fixtures, link, readFeed, proof, runDigest } = given(request);
    const reply = await stubReply(request, fixtures, 'valid', `${run}-probe`);
    expect(reply.length, 'prerequisite: the stand-in\'s valid reply has 820 characters').toBe(820);

    // When: the digest runs against the stand-in in mode valid, and the page of once answers too late
    const first = runDigest('valid', 1);
    const stored = await proof(['once', 'never', 'good']);

    // Then: once is not in the feed, holds no summary and one page attempt, and the run reports the retried stories
    const after1 = await readFeed();
    expect(after1.some((row) => row.canonical_url === link('once')), 'Then: once is not in the feed after run 1').toBe(false);
    expect(stored.once.digest, 'Then: once holds no summary after run 1').toBeNull();
    expect(stored.once.digest_attempts, 'Then: once holds 1 attempt after run 1').toBe(1);
    // once and never, the two stories of the marked source whose pages answered too late, are retried.
    expect(first.article_retry, 'Then: the report of run 1 holds article_retry 2 (once and never)').toBe(2);

    // When: the digest runs again in mode valid, and the page of once answers in time
    runDigest('valid', 2);
    await proof(['once', 'never', 'good']);

    // Then: the feed serves once with exactly the stand-in's reply
    const served = (await readFeed()).filter((row) => row.canonical_url === link('once'));
    expect(served.length, 'Then: the feed serves once after run 2').toBe(1);
    expect(served[0].digest, 'Then: the feed serves once with the stand-in\'s reply').toBe(reply);
  },
);
