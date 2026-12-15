// 249-AC-3a (scenario, @surface-job, project api): priitkustala/ai-news#249 (CR-1), criterion AC-3.
// Given set 249-AC-1, whose marked source fixture-community has a story with a long page that is not AI
// news (offtopic), and the stand-in model in mode none, when one ingest of today and the digest run, then
// offtopic is not in the feed and holds no summary; the request for offtopic told the model that the story
// comes from a community site and to answer NONE when it is not AI news, and the request for later (a story
// of the unmarked source fixture-plain after the ingest, its page read) did not.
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

type Call = { n: number; body: { messages?: { role?: string; content?: unknown }[] } };

// The stand-in's calls under the model key, on a connection of its own (as calls of 218-AC-1a).
async function calls(request: APIRequestContext, fixtures: string, key: string): Promise<Call[]> {
  const response = await request.get(`${fixtures}/model-calls/${key}`, { headers: { Connection: 'close' } });
  expect(response.status(), 'the stand-in answers its call record').toBe(200);
  const record = (await response.json()) as { calls?: unknown };
  expect(Array.isArray(record.calls), 'the call record holds a list of calls').toBe(true);
  return record.calls as Call[];
}

// The text of a message of a recorded call by role; a call without it fails the scenario.
function message(call: Call, role: 'system' | 'user'): string {
  const content = call.body.messages?.find((entry) => entry.role === role)?.content;
  expect(typeof content, `call ${call.n} carries a ${role} message`).toBe('string');
  return content as string;
}

test(
  '249-AC-3a: a story of a marked source whose page is not AI news is not served',
  { tag: ['@journey-ingest', '@surface-job', '@story-249'] },
  async ({ request }) => {
    // One ingest, one digest, the seed and the reads need more than the default under load (191-AC-5a's budget).
    test.setTimeout(150_000);
    // Given: set 249-AC-1 after one ingest of today
    const { run, owner, fixtures, link, readFeed, proof, runDigest } = given(request);

    // When: the digest runs against the stand-in in mode none
    runDigest('none', 1);
    const stored = await proof(['offtopic', 'later', 'bare']);

    // Then: offtopic is not in the feed
    const feed = await readFeed(owner);
    expect(feed.some((row) => row.canonical_url === link('offtopic')), 'Then: offtopic is not in the feed').toBe(false);

    // Then: offtopic holds no summary, and later belongs to the unmarked source
    expect(stored.offtopic.digest, 'Then: offtopic holds no summary').toBeNull();
    expect(stored.later.source_id, 'Then: later belongs to the unmarked source after the ingest').toBe('fixture-plain');

    // Then: the request for offtopic carries the content review note, the request for later does not
    const recorded = await calls(request, fixtures, `${run}-1`);
    expect(recorded.length, 'the stand-in was called').toBeGreaterThan(0);
    const of = (slug: string) => recorded.filter((call) => String(JSON.parse(message(call, 'user')).title).startsWith(`${run}-${slug} `));
    const offtopic = of('offtopic');
    expect(offtopic.length, 'Then: one call for offtopic').toBe(1);
    expect(message(offtopic[0], 'system').includes('This story comes from a community site'), 'Then: the call for offtopic carries the note').toBe(true);
    const later = of('later');
    expect(later.length, 'Then: one call for later').toBe(1);
    expect(message(later[0], 'system').includes('This story comes from a community site'), 'Then: the call for later carries no note').toBe(false);
  },
);
