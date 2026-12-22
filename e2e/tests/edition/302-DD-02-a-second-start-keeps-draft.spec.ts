// 302-DD-02a (@surface-job, project api): priitkustala/ai-news#302 (DDB-2), criterion 3.
// The approved settlement 267 of 2026-12-21: the job drafts once a day, on the first start of the day; a later
// start of the same day leaves the draft and the owner's corrections as they are and makes no model call.
// Given the seed radarnik-edition, the base feed stories moved by the job role into the last 24 hours, a run date
// ten days ahead whose cloud run the job role records as completed just now, a first start that drafts the next
// date in mode draftfit, and the owner's correction of a story text through the REST interface, when a later
// start of the same day runs draft (the run row ended six hours ago), then it exits 0, the stand-in model has had
// one call in all, the owner reads the corrected text unchanged, and the next date holds exactly one edition.
import { test, expect, type APIRequestContext } from '@playwright/test';
import { requireEnv, runMarker } from '../../support/env';
import { draft, seed } from '../../support/job';
import { jobSql } from '../../support/job-sql';
import { expectRows, readRelation, signIn, writeRelation } from '../../support/data';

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
  '302-DD-02a: a later start of the same day keeps the draft and the owner\'s correction and makes no model call',
  { tag: ['@journey-edition', '@surface-job', '@story-302'] },
  async ({ request }) => {
    // The seed, the sign-in and two draft runs run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, the feed stories of the last day, a run date ten days ahead and its completed cloud run
    const run = runMarker();
    seed('radarnik-edition', run);
    const owner = signIn('owner');
    const fixtures = new URL(requireEnv('E2E_FIXTURE_FEED_URL', 'a canned feed on the fixture feed server')).origin;
    const env = { DIGEST_API_BASE: `${fixtures}/model/draftfit/${run}`, DIGEST_API_KEY: 'stub-key' };
    const runDate = utcDay(10);
    const next = utcDay(11);
    await freshFeed();
    await completedRun(runDate, 0);
    // Given: the first start of the day drafts the next date
    const first = draft(runDate, env);
    expect(first.exitCode, `the first start exits 0 (stderr: ${first.stderr.trim()})`).toBe(0);
    const drafted = expectRows(await readRelation(request, 'editions', owner, `edition_date=eq.${next}`), 'the owner reads the next date');
    expect(drafted.map((row) => row.status), 'the first start drafted the next date').toEqual(['draft']);
    const id = String(drafted[0].id);
    const before = expectRows(
      await readRelation(request, 'edition_stories', owner, `edition_id=eq.${id}&order=position`),
      'the owner reads the stories of the draft',
    );
    expect(before.length, 'the draft holds at least one story').toBeGreaterThan(0);
    // Given: the owner corrects the text of the first story through the REST interface
    const corrected = `${run} the owner's corrected account of what happened.`;
    const write = await writeRelation(
      request, 'edition_stories', 'PATCH', { what_happened: corrected }, owner, `id=eq.${String(before[0].id)}`,
    );
    expect(write.status, `the owner corrects a story of the draft (got ${write.status}: ${write.body.slice(0, 200)})`).toBe(200);
    expect(write.rows?.length, 'the correction changed one story').toBe(1);
    // Given: the run row of the day ended six hours ago, as at a later start of the same day
    await completedRun(runDate, 6);

    // When: the later start runs draft for the same run date
    const second = draft(runDate, env);

    // Then: it exits 0, no second model call, the correction stands and the next date holds one edition
    expect(second.exitCode, `the later start exits 0 (stderr: ${second.stderr.trim()})`).toBe(0);
    expect(second.stderr, 'the later start writes its one draft line').toContain(`draft: ${next}: `);
    expect((await modelCalls(request, fixtures, run)).length, 'one model call in all').toBe(1);
    const editions = expectRows(await readRelation(request, 'editions', owner, `edition_date=eq.${next}`), 'the owner reads the next date again');
    expect(editions.map((row) => String(row.id)), 'exactly one edition of the next date, the first draft').toEqual([id]);
    expect(editions[0].status, 'the edition is still a draft').toBe('draft');
    const after = expectRows(
      await readRelation(request, 'edition_stories', owner, `id=eq.${String(before[0].id)}`),
      'the owner reads the corrected story again',
    );
    expect(after.map((row) => row.what_happened), 'the corrected text is unchanged').toEqual([corrected]);
  },
);
