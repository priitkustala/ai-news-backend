// 70-AC-2b (scenario, @surface-job, project api): priitkustala/ai-news-backend#70, criterion AC-2 (@CS-5), example b.
// A Hacker News list answering HTTP 429 on every attempt is that source's recorded failure after its
// retries, and never stops the others (B-02).
// Given set 70-AC-2b: the source fixture-hacker-news whose list answers HTTP 429 on every attempt, the
// Lobsters-shaped feed and the base sources, when one ingest run completes, then the run is partial,
// source_errors names fixture-hacker-news with http-429, no other source failed, and the other sources'
// items are stored: the Lobsters-shaped item and the entries of the five base feeds.
import { test, expect } from '@playwright/test';
import { runDateToday, runMarker } from '../../support/env';
import { ingest, seed } from '../../support/job';
import { expectRows, readRelation, signIn } from '../../support/data';

const BASE_FEED_SOURCES = ['anthropic-news-mirror', 'federal-register-ai', 'openai-news', 'simon-willison', 'techcrunch-ai'];

test(
  '70-AC-2b: a Hacker News list answering HTTP 429 on every attempt leaves the run partial and the other sources stored',
  { tag: ['@journey-ingest', '@surface-job', '@story-70', '@CS-5'] },
  async ({ request }) => {
    // Given: the list answers HTTP 429 on every attempt; the Lobsters-shaped feed and the base feeds answer
    const run = runMarker();
    const manifest = seed('70-AC-2b', run);
    expect(manifest.hn_source_id, 'prerequisite: the manifest names the Hacker News source').toBe('fixture-hacker-news');
    expect(manifest.lobsters_source_id, 'prerequisite: the manifest names the Lobsters-shaped source').toBe('fixture-lobsters-shaped');
    const owner = signIn('owner');

    // When: one ingest run completes
    const result = ingest(runDateToday());
    expect(result.report?.status, 'prerequisite (1, the run report): the run ends with a recorded status').toMatch(/^(completed|partial|failed)$/);

    // Then: the run is partial and source_errors names the Hacker News source with http-429, and only it
    expect(result.report?.status).toBe('partial');
    const errors = result.report?.source_errors;
    expect(Array.isArray(errors), 'the report holds source_errors').toBe(true);
    expect((errors as { source_id: string; error: string }[]).map((e) => e.source_id), 'only the Hacker News source failed').toEqual(['fixture-hacker-news']);
    expect((errors as { source_id: string; error: string }[])[0].error).toMatch(/^http-429\b/);

    // And: the other sources' items are stored
    const items = expectRows(await readRelation(request, 'items', owner), 'Then');
    const lobsters = items.filter((row) => row.source_id === 'fixture-lobsters-shaped');
    expect(lobsters.map((row) => row.title), 'the Lobsters-shaped item is stored').toEqual([`${run}-lobsters synthetic AI agent note`]);
    for (const id of BASE_FEED_SOURCES) {
      const fed = items.filter((row) => row.source_id === id && String(row.title).startsWith('fixture'));
      expect(fed.length, `the entries of the base feed ${id} are stored`).toBeGreaterThan(0);
    }
    expect(items.filter((row) => row.source_id === 'fixture-hacker-news'), 'nothing is stored for the failed source').toEqual([]);
  },
);
