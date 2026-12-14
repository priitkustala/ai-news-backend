// 70-AC-1a (scenario, @surface-job, project api): priitkustala/ai-news-backend#70, criterion AC-1 (@CS-1).
// The Hacker News reader: the job reads the API's top-stories list once, then the first 30 items one at
// a time, and hands each story with a link to the feed path every source uses (the keyword rule keeps
// the AI titles of a source that is not AI-only).
// Given set 70-AC-1: the source fixture-hacker-news (kind hackernews, name Hacker News) on the fixture
// API, whose list holds 35 ids; among the first 30 the stories 1001 to 1004 with a link and an AI word,
// stories with a link and no AI word, an Ask HN with no link, a job, a deleted and a dead item; 1031 to
// 1035 stories with a link and an AI word. When one ingest run completes, then exactly 1001 to 1004 are
// stored for the source, each with the provider's title unchanged and its link as the address; the log
// holds no request for the items 1031 to 1035; the feed returns each of the four with source name
// Hacker News and its link; and a digest run against the stand-in model, in the form of 55-AC-02a,
// stores a digest for each of the four, read from the article at its link.
import { test, expect, type APIRequestContext } from '@playwright/test';
import { requireEnv, runDateToday, runMarker } from '../../support/env';
import { digest, ingest, seed } from '../../support/job';
import { expectRows, readRelation, signIn } from '../../support/data';

const SOURCE_ID = 'fixture-hacker-news';
const STORED_IDS = [1001, 1002, 1003, 1004];
const BEYOND_TOP_30 = [1031, 1032, 1033, 1034, 1035];

// The fixture server keeps the last 2000 request paths; the entries an ingest added are those after
// the longest tail of the earlier log that the later log starts with.
function addedSince(before: string[], after: string[]): string[] {
  for (let i = 0; i <= before.length; i += 1) {
    const tail = before.slice(i);
    if (tail.every((entry, k) => after[k] === entry)) return after.slice(tail.length);
  }
  return after;
}

async function requestLog(request: APIRequestContext, fixtures: string): Promise<string[]> {
  const log = await request.get(`${fixtures}/requests`);
  expect(log.status(), 'prerequisite: the fixture server answers its request log').toBe(200);
  const body = (await log.json()) as { requests?: unknown };
  expect(Array.isArray(body.requests), 'prerequisite: the request log is a list of paths').toBe(true);
  return body.requests as string[];
}

// The stand-in's reply of a mode, asked once under a key of its own (the calls of `run` stay untouched).
async function stubReply(request: APIRequestContext, fixtures: string, mode: string, key: string): Promise<string> {
  const response = await request.post(`${fixtures}/model/${mode}/${key}/chat/completions`, {
    headers: { Authorization: 'Bearer stub-key', 'Content-Type': 'application/json' },
    data: { model: 'gpt-6-luna', messages: [] },
  });
  expect(response.status(), 'prerequisite: the stand-in answers').toBe(200);
  const content = ((await response.json()) as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content;
  expect(typeof content, 'prerequisite: the stand-in answers a text').toBe('string');
  return content as string;
}

test(
  '70-AC-1a: the AI stories of the Hacker News top 30 are stored with their titles and links and get a digest',
  { tag: ['@journey-ingest', '@surface-job', '@story-70', '@CS-1'] },
  async ({ request }) => {
    // An ingest of 31 API reads, a digest of four pages and the reads; two job commands.
    test.setTimeout(120_000);
    // Given: the fixture Hacker News list of 35 ids as the source fixture-hacker-news
    const run = runMarker();
    const manifest = seed('70-AC-1', run);
    expect(manifest.hn_source_id, 'prerequisite: the manifest names the Hacker News source').toBe(SOURCE_ID);
    const fixtures = new URL(requireEnv('E2E_FIXTURE_FEED_URL', 'a canned feed on the fixture feed server')).origin;
    const prefix = `/hackernews/top/${run}/v0/`;
    const links = STORED_IDS.map((id) => `${fixtures}/digest-pages/long/${run}-hn-${id}.html`);
    const owner = signIn('owner');
    const before = await requestLog(request, fixtures);

    // When: one ingest run completes
    const result = ingest(runDateToday());
    expect(result.report?.status, 'prerequisite (1, the run report): the run completes').toBe('completed');
    const added = addedSince(before, await requestLog(request, fixtures));

    // Then: the list was read, and no item beyond the first 30
    const hackerNews = added.filter((entry) => entry.startsWith(prefix));
    expect(hackerNews.length, 'the reader made requests under the list\'s /v0/ prefix').toBeGreaterThan(0);
    expect(hackerNews, 'the list was requested').toContain(`${prefix}topstories.json`);
    for (const id of BEYOND_TOP_30) expect(hackerNews, `no request for the item ${id}`).not.toContain(`${prefix}item/${id}.json`);

    // And: exactly the four stories are stored for the source, each at its link with the provider's title
    const items = expectRows(await readRelation(request, 'items', owner, `source_id=eq.${SOURCE_ID}`), 'Then');
    expect(items.map((row) => String(row.canonical_url)).sort(), 'exactly 1001 to 1004 are stored').toEqual([...links].sort());
    for (const id of STORED_IDS) {
      const provider = await request.get(`${fixtures}${prefix}item/${id}.json`);
      expect(provider.status(), `prerequisite: the fixture API answers the item ${id}`).toBe(200);
      const story = (await provider.json()) as { title?: unknown; url?: unknown };
      expect(typeof story.title, `prerequisite: the item ${id} has a title`).toBe('string');
      const row = items.find((candidate) => candidate.canonical_url === story.url);
      expect(row, `the story ${id} is stored with its link as the address`).toBeDefined();
      expect(row?.title, `the story ${id} keeps the provider's title unchanged`).toBe(story.title);
      expect(row?.source_id).toBe(SOURCE_ID);
    }

    // And: the feed returns each of the four with source name Hacker News and its link
    const feed = expectRows(await readRelation(request, 'feed', owner, `source_id=eq.${SOURCE_ID}`), 'Then (feed)');
    expect(feed.map((row) => [String(row.canonical_url), row.source_name]).sort())
      .toEqual(links.map((link) => [link, 'Hacker News']).sort());

    // And: a digest run against the stand-in model stores a digest for each of the four, from its article
    const others = expectRows(await readRelation(request, 'items', owner, `source_id=neq.${SOURCE_ID}`), 'prerequisite: the other items');
    expect(others.length, 'prerequisite: the set holds other items').toBeGreaterThan(0);
    expect(others.every((row) => typeof row.digest === 'string'), 'prerequisite: every other item holds a digest, so no real page is read')
      .toBe(true);
    const reply = await stubReply(request, fixtures, 'valid', `${run}-probe`);
    const digested = digest({ DIGEST_API_BASE: `${fixtures}/model/valid/${run}`, DIGEST_API_KEY: 'stub-key' });
    expect(digested.exitCode, 'digest exits 0').toBe(0);
    expect(digested.report?.status, 'the digest step is done').toBe('done');
    expect(digested.report?.pending, 'the four stories are pending').toBe(4);
    expect(digested.report?.stored, 'a digest is stored for each of the four').toBe(4);
    expect(digested.report?.stored_page, 'each digest is read from the article at its link').toBe(4);
    const rows = expectRows(await readRelation(request, 'items', owner, `source_id=eq.${SOURCE_ID}`), 'Then (digest)');
    expect(rows.length).toBe(4);
    for (const row of rows) {
      expect(row.digest, 'the row holds the model\'s digest').toBe(reply);
      expect(row.digest_method, 'the digest method is model').toBe('model');
    }
  },
);
