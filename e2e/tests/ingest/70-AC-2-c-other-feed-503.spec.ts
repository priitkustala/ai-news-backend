// 70-AC-2c (scenario, @surface-job, project api): priitkustala/ai-news-backend#70, criterion AC-2 (@CS-5), example c.
// A failing feed beside the Hacker News source is that feed's recorded failure; the Hacker News stories
// still come in (B-02).
// Given set 70-AC-2c: the source fixture-hacker-news on the fixture API's top list, the Lobsters-shaped
// feed answering HTTP 503 and the base sources, when one ingest run completes, then the run is partial,
// source_errors names fixture-lobsters-shaped with http-503, no other source failed, and the other
// sources' items are stored: the Hacker News stories 1001 to 1004 and the entries of the five base feeds.
import { test, expect } from '@playwright/test';
import { requireEnv, runDateToday, runMarker } from '../../support/env';
import { ingest, seed } from '../../support/job';
import { expectRows, readRelation, signIn } from '../../support/data';

const BASE_FEED_SOURCES = ['anthropic-news-mirror', 'federal-register-ai', 'openai-news', 'simon-willison', 'techcrunch-ai'];

test(
  '70-AC-2c: a Lobsters-shaped feed answering HTTP 503 leaves the run partial and the Hacker News stories stored',
  { tag: ['@journey-ingest', '@surface-job', '@story-70', '@CS-5'] },
  async ({ request }) => {
    // An ingest of 31 API reads beside a feed retried three times.
    test.setTimeout(60_000);
    // Given: the Lobsters-shaped feed answers HTTP 503; the fixture API and the base feeds answer
    const run = runMarker();
    const manifest = seed('70-AC-2c', run);
    expect(manifest.hn_source_id, 'prerequisite: the manifest names the Hacker News source').toBe('fixture-hacker-news');
    expect(manifest.lobsters_source_id, 'prerequisite: the manifest names the Lobsters-shaped source').toBe('fixture-lobsters-shaped');
    const fixtures = new URL(requireEnv('E2E_FIXTURE_FEED_URL', 'a canned feed on the fixture feed server')).origin;
    const owner = signIn('owner');

    // When: one ingest run completes
    const result = ingest(runDateToday());
    expect(result.report?.status, 'prerequisite (1, the run report): the run ends with a recorded status').toMatch(/^(completed|partial|failed)$/);

    // Then: the run is partial and source_errors names the Lobsters-shaped source with http-503, and only it
    expect(result.report?.status).toBe('partial');
    const errors = result.report?.source_errors;
    expect(Array.isArray(errors), 'the report holds source_errors').toBe(true);
    expect((errors as { source_id: string; error: string }[]).map((e) => e.source_id), 'only the Lobsters-shaped source failed').toEqual(['fixture-lobsters-shaped']);
    expect((errors as { source_id: string; error: string }[])[0].error).toMatch(/^http-503\b/);

    // And: the other sources' items are stored
    const items = expectRows(await readRelation(request, 'items', owner), 'Then');
    const stories = items.filter((row) => row.source_id === 'fixture-hacker-news').map((row) => String(row.canonical_url)).sort();
    expect(stories, 'the Hacker News stories 1001 to 1004 are stored')
      .toEqual([1001, 1002, 1003, 1004].map((id) => `${fixtures}/digest-pages/long/${run}-hn-${id}.html`).sort());
    for (const id of BASE_FEED_SOURCES) {
      const fed = items.filter((row) => row.source_id === id && String(row.title).startsWith('fixture'));
      expect(fed.length, `the entries of the base feed ${id} are stored`).toBeGreaterThan(0);
    }
    expect(items.filter((row) => row.source_id === 'fixture-lobsters-shaped'), 'nothing is stored for the failed source').toEqual([]);
  },
);
