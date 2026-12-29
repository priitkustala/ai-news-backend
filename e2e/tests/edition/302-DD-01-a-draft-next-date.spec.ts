// 302-DD-01a (@surface-job, project api): priitkustala/ai-news#302 (DDB-2), criterion 1.
// The approved settlement 267 of 2026-12-21: on the first start of the day the job drafts the edition of the
// next date from the feed stories of the feed lookback (feed_lookback_hours of the settings row), with one model
// request, stored as a draft by the job role.
// Given the seed radarnik-edition, the base feed stories moved by the job role to 3 to 8 hours ago, a run date
// ten days ahead (UTC) whose cloud run the job role records as completed just now, and the stand-in model in
// mode draftfit, when the job runs draft for that run date, then it exits 0 after one model call, and the owner
// reads an edition of the next date with status draft, ticker_lines_min to ticker_lines_max ticker lines (of the
// settings row) and at least one story; every story
// field is filled, each source name is one of the feed's, and position 1 is the story first in feed order among
// those kept.
// Changed by priitkustala/ai-news#304, cfg round 2 (finding F-304-CFG-1, Decisions row 2321): the range of ticker
// lines is read from the settings row (e2e/support/edition-settings.ts, draftSettings).
import { test, expect, type APIRequestContext } from '@playwright/test';
import { requireEnv, runMarker } from '../../support/env';
import { draft, seed } from '../../support/job';
import { jobSql } from '../../support/job-sql';
import { draftSettings } from '../../support/edition-settings';
import { expectRows, readRelation, signIn } from '../../support/data';

// The UTC date offset by whole days from today's: the run date the workflow gives (date -u +%F).
function utcDay(offset: number): string {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}

// The run dates whose cloud run row this scenario made; removed again after it, so no later scenario meets them.
const madeRuns: string[] = [];
test.afterEach(async () => {
  const removed = await jobSql("delete from public.ingestion_runs where runner = 'cloud' and run_date = any($1::date[])", [madeRuns]);
  expect(removed.error, 'the job role removes the run rows of the scenario').toBeUndefined();
});

// The completed cloud run of the run date, recorded as the job role, ended the given hours before now.
async function completedRun(runDate: string, endedHoursAgo: number): Promise<void> {
  madeRuns.push(runDate);
  const result = await jobSql(
    `insert into public.ingestion_runs (run_date, runner, status, started_at, ended_at)
     values ($1, 'cloud', 'completed', now() - make_interval(hours => $2::int, mins => 5), now() - make_interval(hours => $2::int))
     on conflict (run_date, runner) do update set status = excluded.status, started_at = excluded.started_at, ended_at = excluded.ended_at
     returning id`,
    [runDate, endedHoursAgo],
  );
  expect(result.error, 'the job role records the completed run of the run date').toBeUndefined();
  expect(result.rows.length, 'the job role reads back the run row').toBe(1);
}

// The base seed items moved as the job role so that the newest is 3 hours old, their gaps kept: the feed
// stories of the feed lookback, however long ago the base seed ran.
async function freshFeed(): Promise<void> {
  const result = await jobSql(
    `update public.items i set published_at = i.published_at + s.shift
     from (select now() - interval '3 hours' - max(published_at) as shift from public.items
           where canonical_url like '%/ai-news-fixture/base-%') s
     where i.canonical_url like '%/ai-news-fixture/base-%' returning i.id`,
  );
  expect(result.error, 'the job role moves the base seed items into the feed lookback').toBeUndefined();
  expect(result.rows.length, 'prerequisite: the base seed items exist').toBeGreaterThan(0);
}

// The stand-in model's calls under a key, read from the fixture server.
async function modelCalls(request: APIRequestContext, fixtures: string, key: string): Promise<unknown[]> {
  const response = await request.get(`${fixtures}/model-calls/${key}`, { headers: { Connection: 'close' } });
  expect(response.status(), 'the fixture server answers the read of the model calls').toBe(200);
  const body = (await response.json()) as { calls?: unknown };
  expect(Array.isArray(body.calls), 'the model calls are a list').toBe(true);
  return body.calls as unknown[];
}

test(
  '302-DD-01a: the first start of the day drafts the edition of the next date from the feed with one model call',
  { tag: ['@journey-edition', '@surface-job', '@story-302'] },
  async ({ request }) => {
    // The seed, the sign-in and the draft run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, the feed stories of the last day, a run date ten days ahead and its completed cloud run
    const run = runMarker();
    seed('radarnik-edition', run);
    const owner = signIn('owner');
    const fixtures = new URL(requireEnv('E2E_FIXTURE_FEED_URL', 'a canned feed on the fixture feed server')).origin;
    const { ticker_lines_min: tickerMin, ticker_lines_max: tickerMax } = await draftSettings();
    const runDate = utcDay(10);
    const next = utcDay(11);
    await freshFeed();
    await completedRun(runDate, 0);
    const feed = expectRows(await readRelation(request, 'feed'), 'the guest reads the feed');
    expect(feed.length, 'prerequisite: the feed holds stories').toBeGreaterThan(0);
    const feedUrls = feed.map((row) => String(row.canonical_url));
    const sourceNames = new Set(feed.map((row) => String(row.source_name)));

    // When: the job runs draft for the run date
    const result = draft(runDate, { DIGEST_API_BASE: `${fixtures}/model/draftfit/${run}`, DIGEST_API_KEY: 'stub-key' });

    // Then: it exits 0 after one model call
    expect(result.exitCode, `draft exits 0 (stderr: ${result.stderr.trim()})`).toBe(0);
    expect(result.stderr, 'the one line names the drafted next date').toContain(`draft: ${next}: drafted `);
    expect((await modelCalls(request, fixtures, run)).length, 'one model call').toBe(1);
    // Then: the owner reads a draft edition of the next date with its ticker lines and stories
    const editions = expectRows(await readRelation(request, 'editions', owner, `edition_date=eq.${next}`), 'the owner reads the next date');
    expect(editions.map((row) => row.status), 'one edition of the next date, a draft').toEqual(['draft']);
    const ticker = editions[0].ticker_lines as unknown[];
    expect(ticker.length >= tickerMin && ticker.length <= tickerMax, `${tickerMin} to ${tickerMax} ticker lines, the range of the settings (got ${ticker.length})`).toBe(true);
    const stories = expectRows(
      await readRelation(request, 'edition_stories', owner, `edition_id=eq.${String(editions[0].id)}&order=position`),
      'the owner reads the stories of the draft',
    );
    expect(stories.length, 'the draft holds at least one story').toBeGreaterThan(0);
    for (const story of stories) {
      for (const field of ['title', 'category', 'what_happened', 'why_it_matters', 'your_move', 'source_name', 'original_url', 'published_on']) {
        expect(typeof story[field], `story ${String(story.position)}: ${field} is a text`).toBe('string');
        expect(String(story[field]).trim(), `story ${String(story.position)}: ${field} is filled`).not.toBe('');
      }
      expect(Number(story.reading_minutes), `story ${String(story.position)}: reading minutes at least 1`).toBeGreaterThanOrEqual(1);
      expect(sourceNames.has(String(story.source_name)), `story ${String(story.position)}: the source name is one of the feed's`).toBe(true);
    }
    expect(stories.map((row) => row.position), 'positions 1 to m').toEqual(stories.map((_, index) => index + 1));
    const kept = stories.map((row) => String(row.original_url));
    const order = kept.map((url) => feedUrls.indexOf(url));
    expect(order.every((index) => index >= 0), 'every story links a feed story').toBe(true);
    expect(order, 'the stories stand in feed order, position 1 the first kept').toEqual([...order].sort((a, b) => a - b));
  },
);
