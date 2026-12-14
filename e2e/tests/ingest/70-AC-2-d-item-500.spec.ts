// 70-AC-2d (scenario, @surface-job, project api): priitkustala/ai-news-backend#70, criterion AC-2 (@CS-5), example d.
// A failed read of one Hacker News item drops that story only; the miss is recorded with the source, the
// failure kind and numbers only (R-21), never the item's id, title or body.
// Given set 70-AC-2d: the source fixture-hacker-news on the fixture API whose item 1001 answers HTTP 500
// on every attempt, the Lobsters-shaped feed and the base sources, when one ingest run completes, then
// the source did not fail, only 1001 is missing and 1002 to 1004 are stored, and the run's rejected
// record of the source reads item 1 of 30: http-500, with no id, title or body in it.
import { test, expect } from '@playwright/test';
import { requireEnv, runDateToday, runMarker } from '../../support/env';
import { ingest, seed } from '../../support/job';
import { expectRows, readRelation, signIn } from '../../support/data';

test(
  '70-AC-2d: a Hacker News item answering HTTP 500 drops that story only and records its position and kind',
  { tag: ['@journey-ingest', '@surface-job', '@story-70', '@CS-5'] },
  async ({ request }) => {
    // An ingest of 31 API reads, one of them retried three times.
    test.setTimeout(60_000);
    // Given: the item 1001 answers HTTP 500 on every attempt
    const run = runMarker();
    const manifest = seed('70-AC-2d', run);
    expect(manifest.hn_source_id, 'prerequisite: the manifest names the Hacker News source').toBe('fixture-hacker-news');
    const fixtures = new URL(requireEnv('E2E_FIXTURE_FEED_URL', 'a canned feed on the fixture feed server')).origin;
    const owner = signIn('owner');

    // When: one ingest run completes
    const result = ingest(runDateToday());
    expect(result.report?.status, 'prerequisite (1, the run report): the run ends with a recorded status').toMatch(/^(completed|partial)$/);

    // Then: the source did not fail, and only the story 1001 is missing
    const errors = result.report?.source_errors;
    expect(Array.isArray(errors), 'the report holds source_errors').toBe(true);
    expect((errors as { source_id: string }[]).filter((e) => e.source_id === 'fixture-hacker-news'), 'the source did not fail').toEqual([]);
    const items = expectRows(await readRelation(request, 'items', owner, 'source_id=eq.fixture-hacker-news'), 'Then');
    expect(items.map((row) => String(row.canonical_url)).sort(), 'only 1001 is missing; 1002 to 1004 are stored')
      .toEqual([1002, 1003, 1004].map((id) => `${fixtures}/digest-pages/long/${run}-hn-${id}.html`).sort());

    // And: the record of the miss holds the source, the position and the kind only
    const rejected = result.report?.rejected;
    expect(Array.isArray(rejected), 'the report holds rejected').toBe(true);
    const ours = (rejected as { source_id: string; reason: string }[]).filter((r) => r.source_id === 'fixture-hacker-news');
    expect(ours, 'one rejected record of the source, its position and kind').toEqual([{ source_id: 'fixture-hacker-news', reason: 'item 1 of 30: http-500' }]);
    expect(ours[0].reason, 'no item id in the record').not.toContain('1001');
    expect(ours[0].reason, 'no title in the record').not.toContain(run);
  },
);
