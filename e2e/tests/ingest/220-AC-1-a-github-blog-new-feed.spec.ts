// 220-AC-1a and 220-AC-2a (scenarios, @surface-job, project api): priitkustala/ai-news#220, criteria AC-1 and AC-2.
// Approved settlement 163 of 2026-12-04: the feed address of github-blog-ai (https://github.blog/ai-and-ml/feed/)
// answers HTTP 301 to another host, which the fetch refuses by design (priitkustala/ai-news#108), so the source
// becomes the general source github-blog on the feed of the whole blog (https://blog.github.com/feed/); its id is
// not in the AI-only list, so only items whose title holds an AI keyword are kept.
// 220-AC-1a: Given the committed source list, when it is read, then it holds exactly one entry github-blog at the
// new address with the other fields unchanged, and no entry github-blog-ai.
// 220-AC-2a: Given a fixture feed registered under the id github-blog with one AI-keyword item and one non-AI item,
// when the run completes, then the run is completed with no source error and only the AI item is stored, with
// relevance method keyword.
import { test, expect } from '@playwright/test';
import { runDateToday, runMarker } from '../../support/env';
import { ingest, seed } from '../../support/job';
import { committedSources, expectRows, readRelation, signIn, titleOf } from '../../support/data';

test(
  '220-AC-1a: the committed source list carries the GitHub blog source at the feed of the whole blog',
  { tag: ['@journey-ingest', '@surface-job', '@bug-220'] },
  async () => {
    // Given: the committed source list
    // When: it is read
    const sources = committedSources();
    expect(sources.length, 'prerequisite: the committed source list is not empty').toBeGreaterThan(0);

    // Then: exactly one entry github-blog at the new address with the other fields unchanged, and no entry github-blog-ai
    const blog = sources.filter((s) => s.id === 'github-blog');
    expect(blog.length, 'Then: exactly one entry with id github-blog').toBe(1);
    expect(blog[0]).toMatchObject({
      feed_url: 'https://blog.github.com/feed/',
      name: 'GitHub blog',
      source_type: 'feed',
      default_categories: ['business'],
      display_policy: 'feed-summary',
      source_weight: 1,
    });
    expect(sources.filter((s) => s.id === 'github-blog-ai'), 'Then: no entry with id github-blog-ai').toEqual([]);
  },
);

test(
  '220-AC-2a: a run keeps only the AI-keyword item of the general source github-blog and ends completed',
  { tag: ['@journey-ingest', '@surface-job', '@bug-220'] },
  async ({ request }) => {
    // Given: a fixture feed under the id github-blog with one AI-keyword item (<run>-ai) and one non-AI item (<run>-general)
    const run = runMarker();
    seed('220-AC-2a', run);
    const owner = signIn('owner');

    // When: the run completes
    const result = ingest(runDateToday());

    // Then: the run is completed with no source error, and only the AI item is stored, with relevance method keyword
    const report = result.report;
    expect(report, 'Then: the run prints its report').toBeTruthy();
    expect(report?.status, 'Then: the run ends completed').toBe('completed');
    expect(report?.source_errors, 'Then: the run has no source error').toEqual([]);
    const items = expectRows(await readRelation(request, 'items', owner), 'Then: the items');
    expect(items.length, 'Then: the items are not empty').toBeGreaterThan(0);
    const mine = items.filter((row) => titleOf(row).includes(run) && row.source_id === 'github-blog');
    expect(mine.length, 'Then: exactly one item of github-blog in this run').toBe(1);
    expect(titleOf(mine[0]), 'Then: the kept item is the AI-keyword item').toContain(`${run}-ai`);
    expect(mine[0].relevance_method, 'Then: the item was kept by keyword').toBe('keyword');
    expect(mine.filter((row) => titleOf(row).includes(`${run}-general`)), 'Then: the non-AI item is not stored').toEqual([]);
  },
);
