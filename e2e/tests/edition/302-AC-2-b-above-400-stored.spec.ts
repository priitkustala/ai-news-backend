// 302-AC-2b (@surface-job, project api): priitkustala/ai-news#302 (DDB-2), criterion 2.
// The approved settlement 267 of 2026-12-21: a reply above the word limit of the settings (word_limit) a reader
// sees is stored as it is, as a draft, with no trimming; the owner shortens it before the approval (DDB-1 refuses
// the approval above the word limit).
// Given the seed radarnik-edition, the base feed stories moved by the job role into the feed lookback (feed_lookback_hours of the settings row), a run date
// ten days ahead whose cloud run the job role records as completed just now, and the stand-in model in mode
// draftover (a reply of exactly 452 words a reader sees), when the job runs draft for that run date, then it
// exits 0 and the owner reads the draft of the next date with its ticker lines, titles and what_happened at
// 452 words.
// Changed by priitkustala/ai-news#304, the added scope of 2026-12-25 on no hardcoded values (Decisions row
// 2321): the word limit is read from the settings row (e2e/support/edition-settings.ts).
import { test, expect } from '@playwright/test';
import { requireEnv, runMarker } from '../../support/env';
import { draft, seed } from '../../support/job';
import { editionSettings } from '../../support/edition-settings';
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

// The base seed items moved as the job role so that the newest is 3 hours old, their gaps kept.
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

// The word rule of DDB-1: a word is a run of characters between white space.
function words(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

test(
  '302-AC-2b: a draft above the word limit is stored as it is, as a draft',
  { tag: ['@journey-edition', '@surface-job', '@story-302'] },
  async ({ request }) => {
    // The seed, the sign-in and the draft run as commands and take tens of seconds on the local stack
    test.setTimeout(120_000);
    // Given: the seed radarnik-edition, the feed stories of the last day, a run date ten days ahead and its completed cloud run
    const run = runMarker();
    seed('radarnik-edition', run);
    const limit = editionSettings().word_limit;
    const owner = signIn('owner');
    const fixtures = new URL(requireEnv('E2E_FIXTURE_FEED_URL', 'a canned feed on the fixture feed server')).origin;
    const runDate = utcDay(10);
    const next = utcDay(11);
    await freshFeed();
    await completedRun(runDate);

    // When: the job runs draft for the run date with a reply of 452 words
    const result = draft(runDate, { DIGEST_API_BASE: `${fixtures}/model/draftover/${run}`, DIGEST_API_KEY: 'stub-key' });

    // Then: it exits 0 and the owner reads the draft as the model wrote it, 452 words
    expect(result.exitCode, `draft exits 0 (stderr: ${result.stderr.trim()})`).toBe(0);
    const editions = expectRows(await readRelation(request, 'editions', owner, `edition_date=eq.${next}`), 'the owner reads the next date');
    expect(editions.map((row) => row.status), 'one edition of the next date, a draft').toEqual(['draft']);
    const stories = expectRows(
      await readRelation(request, 'edition_stories', owner, `edition_id=eq.${String(editions[0].id)}&order=position`),
      'the owner reads the stories of the draft',
    );
    expect(stories.length, 'the draft holds the three stories of the reply').toBe(3);
    const seen = [...(editions[0].ticker_lines as string[]), ...stories.flatMap((row) => [String(row.title), String(row.what_happened)])];
    // the words a reader sees in the reply of the stand-in model in mode draftover (synthetic fixture data)
    const replyWords = 452;
    expect(replyWords, `prerequisite: the reply of the stand-in model is above the word limit, ${limit} words`).toBeGreaterThan(limit);
    expect(words(seen.join(' ')), `a reader sees the ${replyWords} words of the reply, not trimmed`).toBe(replyWords);
  },
);
