// 70-AC-3a (scenario, @surface-job, project api): priitkustala/ai-news-backend#70, criterion AC-3 (@CS-6).
// The Hacker News reader is polite: one list read and at most 30 item reads, all under the API's /v0/
// prefix; every request names the job's client and sends no cookie; a second start of the same run date
// fetches nothing.
// Given set 70-AC-3: the source fixture-hacker-news on the fixture API's top list, the Lobsters-shaped
// feed and the base sources, with the fixture server's request log and its details (path, user_agent,
// cookie per request). When one ingest run completes, then, counting the requests of that run in the
// log, the reader made at most 31, every one under /hackernews/top/<run>/v0/; the Lobsters-shaped
// source exactly one; every request of the run carries user_agent ai-news-backend ingest and no
// cookie. When a second start for the same run date follows, then it adds no request.
import { test, expect, type APIRequestContext } from '@playwright/test';
import { requireEnv, runDateToday, runMarker } from '../../support/env';
import { ingest, seed } from '../../support/job';

type Detail = { path: string; user_agent: string | null; cookie: boolean };

// The fixture server keeps the last 2000 requests; the entries a command added are those after the
// longest tail of the earlier log that the later log starts with.
function addedSince(before: Detail[], after: Detail[]): Detail[] {
  const key = (detail: Detail) => JSON.stringify(detail);
  for (let i = 0; i <= before.length; i += 1) {
    const tail = before.slice(i);
    if (tail.every((entry, k) => k < after.length && key(after[k]) === key(entry))) return after.slice(tail.length);
  }
  return after;
}

async function requestDetails(request: APIRequestContext, fixtures: string): Promise<Detail[]> {
  const log = await request.get(`${fixtures}/requests`);
  expect(log.status(), 'prerequisite: the fixture server answers its request log').toBe(200);
  const body = (await log.json()) as { details?: unknown };
  expect(Array.isArray(body.details), 'prerequisite: the request log holds the details of each request').toBe(true);
  return body.details as Detail[];
}

test(
  '70-AC-3a: the Hacker News reader makes at most 31 requests under /v0/, as the job\'s client with no cookie, once per run date',
  { tag: ['@journey-ingest', '@surface-job', '@story-70', '@CS-6'] },
  async ({ request }) => {
    // Two job commands, the first with 31 API reads.
    test.setTimeout(60_000);
    // Given: the fixture API's top list and the Lobsters-shaped feed beside the base sources
    const run = runMarker();
    const manifest = seed('70-AC-3', run);
    expect(manifest.hn_source_id, 'prerequisite: the manifest names the Hacker News source').toBe('fixture-hacker-news');
    expect(manifest.lobsters_source_id, 'prerequisite: the manifest names the Lobsters-shaped source').toBe('fixture-lobsters-shaped');
    const fixtures = new URL(requireEnv('E2E_FIXTURE_FEED_URL', 'a canned feed on the fixture feed server')).origin;
    const runDate = runDateToday();
    const before = await requestDetails(request, fixtures);

    // When: one ingest run completes
    const first = ingest(runDate);
    expect(first.report?.status, 'prerequisite (1, the run report): the run completes').toBe('completed');
    const afterFirst = await requestDetails(request, fixtures);
    const added = addedSince(before, afterFirst);

    // Then: at most 31 requests under the list's /v0/ prefix, exactly one for the Lobsters-shaped feed
    expect(added.length, 'the run made requests').toBeGreaterThan(0);
    const hackerNews = added.filter((detail) => detail.path.startsWith('/hackernews/'));
    expect(hackerNews.length, 'the reader made requests').toBeGreaterThan(0);
    expect(hackerNews.length, 'the reader made at most 31 requests').toBeLessThanOrEqual(31);
    expect(hackerNews.every((detail) => detail.path.startsWith(`/hackernews/top/${run}/v0/`)), 'every request of the reader is under the list\'s /v0/ prefix')
      .toBe(true);
    const lobsters = added.filter((detail) => detail.path.startsWith('/feeds/lobsters-shaped.xml?')
      && new URLSearchParams(detail.path.split('?')[1]).get('run') === run);
    expect(lobsters.length, 'the Lobsters-shaped source made one request').toBe(1);

    // And: every request of the run names the job's client and carries no cookie
    for (const detail of added) {
      expect(detail.user_agent, `${detail.path}: the job's client name`).toBe('ai-news-backend ingest');
      expect(detail.cookie, `${detail.path}: no cookie`).toBe(false);
    }

    // When: a second start for the same run date
    const second = ingest(runDate);
    const firstRunId = first.report?.run_id;
    expect(typeof firstRunId === 'string' && firstRunId.length > 0, 'prerequisite (1): the first run reports a nonempty run id').toBe(true);
    expect(second.exitCode, `prerequisite (2): the second start exits 0: ${second.stderr}`).toBe(0);
    expect(second.report, 'prerequisite (2): the second start prints its run report').toBeDefined();
    expect(second.report?.run_id, 'prerequisite (2): the second start reports the run of the date').toBe(first.report?.run_id);

    // Then: it adds no request
    expect(addedSince(afterFirst, await requestDetails(request, fixtures)), 'the second start adds no request').toEqual([]);
  },
);
