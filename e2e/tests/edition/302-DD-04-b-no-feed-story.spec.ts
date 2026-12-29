// 302-DD-04b (@surface-job, project api): priitkustala/ai-news#302 (DDB-2), the failure behaviour of no feed story.
// The approved settlement 267 of 2026-12-21: with no feed story in the feed lookback before now (feed_lookback_hours
// of the settings row) the job sends no model request, stores nothing and exits 0 with the line draft: <next date>:
// no feed story.
// Given the seed radarnik-edition, every item published in the feed lookback moved by the job role three days back
// (moved forward again after the scenario), a run date ten days ahead whose cloud run the job role records as
// completed just now, and the stand-in model in mode draftfit, when the job runs draft for that run date, then it
// exits 0 with the no feed story line, the stand-in model has no call and the owner reads no edition of the next date.
// Changed by priitkustala/ai-news#304, cfg round 2 (finding F-304-CFG-1, Decisions row 2321): the lookback is read
// from the settings row (e2e/support/edition-settings.ts, draftSettings).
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

// The run dates whose cloud run row this scenario made and the items it moved back; both undone after it, so no
// later scenario meets them.
const madeRuns: string[] = [];
const movedItems: string[] = [];
test.afterEach(async () => {
  const restored = await jobSql(
    "update public.items set published_at = published_at + interval '3 days' where id = any($1::text[])",
    [movedItems],
  );
  expect(restored.error, 'the job role moves the items forward again').toBeUndefined();
  const removed = await jobSql("delete from public.ingestion_runs where runner = 'cloud' and run_date = any($1::date[])", [madeRuns]);
  expect(removed.error, 'the job role removes the run rows of the scenario').toBeUndefined();
});

// The completed cloud run of the run date, recorded as the job role, ended just now.
async function completedRun(runDate: string): Promise<void> {
  madeRuns.push(runDate);
  const result = await jobSql(
    `insert into public.ingestion_runs (run_date, runner, status, started_at, ended_at)
     values ($1, 'cloud', 'completed', now() - interval '5 minutes', now())
     on conflict (run_date, runner) do update set status = excluded.status, started_at = excluded.started_at, ended_at = excluded.ended_at
     returning id`,
    [runDate],
  );
  expect(result.error, 'the job role records the completed run of the run date').toBeUndefined();
  expect(result.rows.length, 'the job role reads back the run row').toBe(1);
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
  '302-DD-04b: with no feed story in the feed lookback the job sends no request and stores nothing',
  { tag: ['@journey-edition', '@surface-job', '@story-302'] },
  async ({ request }) => {
    // The seed, the sign-in and the draft run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, a run date ten days ahead and its completed cloud run
    const run = runMarker();
    seed('radarnik-edition', run);
    const owner = signIn('owner');
    const fixtures = new URL(requireEnv('E2E_FIXTURE_FEED_URL', 'a canned feed on the fixture feed server')).origin;
    const runDate = utcDay(10);
    const next = utcDay(11);
    await completedRun(runDate);
    const before = expectRows(await readRelation(request, 'editions', owner), 'the owner reads the editions');
    expect(before.length, 'prerequisite: the owner reads the seeded editions').toBeGreaterThan(0);
    // Given: every item published in the feed lookback (a margin of one hour) moved three days back
    const lookback = (await draftSettings()).feed_lookback_hours;
    const moved = await jobSql(
      "update public.items set published_at = published_at - interval '3 days' where published_at > now() - make_interval(hours => $1::int + 1) returning id",
      [lookback],
    );
    expect(moved.error, `the job role moves the items of the feed lookback, ${lookback} hours, back`).toBeUndefined();
    movedItems.push(...moved.rows.map((row) => String(row.id)));
    const recent = await jobSql('select count(*)::int as n from public.items where published_at > now() - make_interval(hours => $1::int)', [lookback]);
    expect(recent.error, 'the job role counts the items of the feed lookback').toBeUndefined();
    expect(recent.rows, `no item was published in the feed lookback, ${lookback} hours`).toEqual([{ n: 0 }]);
    const feed = expectRows(await readRelation(request, 'feed'), 'the guest reads the feed');
    expect(feed.length, 'prerequisite: the feed still holds older stories').toBeGreaterThan(0);

    // When: the job runs draft for the run date
    const result = draft(runDate, { DIGEST_API_BASE: `${fixtures}/model/draftfit/${run}`, DIGEST_API_KEY: 'stub-key' });

    // Then: it exits 0 with the no feed story line, makes no call and stores nothing
    expect(result.exitCode, `draft exits 0 (stderr: ${result.stderr.trim()})`).toBe(0);
    expect(result.stderr, 'the one line says no feed story').toContain(`draft: ${next}: no feed story`);
    expect(await modelCalls(request, fixtures, run), 'no model call').toEqual([]);
    const after = expectRows(await readRelation(request, 'editions', owner), 'the owner reads the editions after the run');
    expect(after.length, 'the editions are as before the run').toBe(before.length);
    expect(after.some((row) => row.edition_date === next), 'no edition of the next date').toBe(false);
  },
);
