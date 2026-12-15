// 249-AC-1a (scenario, @surface-job, project api): priitkustala/ai-news#249 (CR-1), criterion AC-1.
// A story of a source marked content_review is served only while it holds a summary the app wrote from
// its article page. Given set 249-AC-1 (the marked source fixture-community, whose story good links to a
// long synthetic AI page) and the stand-in model in mode valid, when one ingest of today runs, then good is
// not in the feed; when the digest then runs, then the feed serves good with exactly the stand-in's reply,
// for the owner and for a reader with no session.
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

// The stand-in's reply of a mode, asked once under a key of its own (as stubReply of 218-AC-1a).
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

test(
  '249-AC-1a: a story of a marked source is served once it holds a summary from its page',
  { tag: ['@journey-ingest', '@surface-job', '@story-249'] },
  async ({ request }) => {
    // One ingest, one digest, the seed and the reads need more than the default under load (191-AC-5a's budget).
    test.setTimeout(150_000);
    // Given: set 249-AC-1 after one ingest of today, and the stand-in's valid reply
    const { run, owner, fixtures, link, readFeed, proof, runDigest } = given(request);
    const reply = await stubReply(request, fixtures, 'valid', `${run}-probe`);
    expect(reply.length, 'prerequisite: the stand-in\'s valid reply has 820 characters').toBe(820);
    await proof(['good', 'bare']);

    // Then: before any summary, good is not in the feed
    const before = await readFeed(owner);
    expect(before.some((row) => row.canonical_url === link('good')), 'Then: good is not in the feed before its review').toBe(false);

    // When: the digest runs against the stand-in in mode valid
    const report = runDigest('valid', 1);
    await proof(['good', 'bare']);

    // Then: the feed serves good with exactly the stand-in's reply, for the owner and for a reader with no session
    for (const [reader, rows] of [['the owner', await readFeed(owner)], ['a reader with no session', await readFeed()]] as const) {
      const served = rows.filter((row) => row.canonical_url === link('good'));
      expect(served.length, `Then: the feed serves good once to ${reader}`).toBe(1);
      expect(served[0].digest, `Then: the feed serves good with the stand-in's reply to ${reader}`).toBe(reply);
      expect(served[0].source_id, `Then: good is served as a story of the marked source to ${reader}`).toBe('fixture-community');
    }
    expect(Number(report.stored_page), 'Then: the digest stored at least one summary from a page').toBeGreaterThan(0);
  },
);
