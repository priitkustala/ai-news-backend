// 302-DD-04a (@surface-job, project api): priitkustala/ai-news#302 (DDB-2), criterion 4.
// The approved settlement 267 of 2026-12-21: a failed model request stores nothing, exits 1 with one failed line
// and is not tried again; a later start of the same day makes no call; the next day's first start drafts its own
// next date as usual, and the date passed over gets no edition (no backfill).
// Given the seed radarnik-edition, the base feed stories moved by the job role into the last 24 hours, a run date
// ten days ahead whose cloud run the job role records as completed just now, and the stand-in model in mode
// http429, when the job runs draft, then it exits 1 with the line draft: <next date>: failed: and the owner reads
// no edition of the next date; a later start of the same day makes no call; then the first start of the following
// day (its own completed run row, mode draftfit) makes one call and stores the edition of its next date, and the
// date passed over still has no edition.
import { test, expect, type APIRequestContext } from '@playwright/test';
import { requireEnv, runMarker } from '../../support/env';
import { draft, seed } from '../../support/job';
import { jobSql } from '../../support/job-sql';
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

// The base seed items moved as the job role so that the newest is 3 hours old, their gaps kept.
async function freshFeed(): Promise<void> {
  const result = await jobSql(
    `update public.items i set published_at = i.published_at + s.shift
     from (select now() - interval '3 hours' - max(published_at) as shift from public.items
           where canonical_url like '%/ai-news-fixture/base-%') s
     where i.canonical_url like '%/ai-news-fixture/base-%' returning i.id`,
  );
  expect(result.error, 'the job role moves the base seed items into the last 24 hours').toBeUndefined();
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
  '302-DD-04a: a failed model request stores nothing and is not tried again; the next day drafts its own next date',
  { tag: ['@journey-edition', '@surface-job', '@story-302'] },
  async ({ request }) => {
    // The seed, the sign-in and four draft runs run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, the feed stories of the last day, a run date ten days ahead and its completed cloud run
    const run = runMarker();
    seed('radarnik-edition', run);
    const owner = signIn('owner');
    const fixtures = new URL(requireEnv('E2E_FIXTURE_FEED_URL', 'a canned feed on the fixture feed server')).origin;
    const failing = { DIGEST_API_BASE: `${fixtures}/model/http429/${run}`, DIGEST_API_KEY: 'stub-key' };
    const runDate = utcDay(10);
    const passedOver = utcDay(11);
    const following = utcDay(12);
    await freshFeed();
    await completedRun(runDate, 0);
    const before = expectRows(await readRelation(request, 'editions', owner), 'the owner reads the editions');
    expect(before.length, 'prerequisite: the owner reads the seeded editions').toBeGreaterThan(0);

    // When: the first start of the day meets a refused model request
    const failed = draft(runDate, failing);

    // Then: it exits 1 with the failed line after one call, and no edition of the next date is stored
    expect(failed.exitCode, `the failed start exits 1 (stderr: ${failed.stderr.trim()})`).toBe(1);
    expect(failed.stderr, 'the one line says the draft failed').toContain(`draft: ${passedOver}: failed:`);
    expect((await modelCalls(request, fixtures, run)).length, 'one model call').toBe(1);
    const seeded = expectRows(await readRelation(request, 'editions', owner), 'the owner reads the editions after the failure');
    expect(seeded.length, 'the editions are as before the failure').toBe(before.length);
    expect(seeded.some((row) => row.edition_date === passedOver), 'no edition of the next date').toBe(false);

    // When: a second start of the same day runs draft at once, the run row as the first start left it (still
    // within the job time limit)
    const again = draft(runDate, failing);

    // Then: it exits 0 and makes no call: the failed first start held the day's one attempt
    expect(again.exitCode, `the second start exits 0 (stderr: ${again.stderr.trim()})`).toBe(0);
    expect(again.stderr, 'the second start writes its one draft line').toContain(`draft: ${passedOver}: not first start`);
    expect((await modelCalls(request, fixtures, run)).length, 'still one model call within the time limit: no retry').toBe(1);
    const none = expectRows(await readRelation(request, 'editions', owner, `edition_date=eq.${passedOver}`), 'the owner reads the next date after the second start');
    expect(none.length, 'no edition of the next date after the second start').toBe(0);

    // When: a later start of the same day runs draft (the run row ended six hours ago)
    await completedRun(runDate, 6);
    const later = draft(runDate, failing);

    // Then: it exits 0 and makes no call: no retry
    expect(later.exitCode, `the later start exits 0 (stderr: ${later.stderr.trim()})`).toBe(0);
    expect(later.stderr, 'the later start writes its one draft line').toContain(`draft: ${passedOver}: `);
    expect((await modelCalls(request, fixtures, run)).length, 'still one model call: no retry').toBe(1);

    // When: the first start of the following day runs draft with a good reply
    const nextKey = `${run}-next`;
    await completedRun(passedOver, 0);
    const nextDay = draft(passedOver, { DIGEST_API_BASE: `${fixtures}/model/draftfit/${nextKey}`, DIGEST_API_KEY: 'stub-key' });

    // Then: one call stores the edition of its next date, and the date passed over has none
    expect(nextDay.exitCode, `the following day exits 0 (stderr: ${nextDay.stderr.trim()})`).toBe(0);
    expect((await modelCalls(request, fixtures, nextKey)).length, 'one model call on the following day').toBe(1);
    const drafted = expectRows(await readRelation(request, 'editions', owner, `edition_date=eq.${following}`), 'the owner reads the following next date');
    expect(drafted.map((row) => row.status), 'the edition of the following next date, a draft').toEqual(['draft']);
    const skipped = expectRows(await readRelation(request, 'editions', owner, `edition_date=eq.${passedOver}`), 'the owner reads the date passed over');
    expect(skipped.length, 'no edition of the date passed over').toBe(0);
  },
);
