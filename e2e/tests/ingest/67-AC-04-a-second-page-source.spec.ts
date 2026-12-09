// 67-AC-04a (scenario, @surface-job, project api): priitkustala/ai-news-backend#67, criterion AC-4.
// A source of an existing kind is added by one row: a second page source beside the base sources is
// read by the page reader under its own id, with no code change for that id.
// Given the box stack seeded with the set second-page-source, whose source fixture-page-two is a page
// source reading its own fixture page (fixtures/pages/news-second-source.html, three dated posts),
// when an ingest run completes, then the run report lists one request of fixture-page-two as a page
// source and no error for it, and the owner reads exactly the three posts the manifest names as
// items stored with source_id fixture-page-two.
import { test, expect } from '@playwright/test';
import { runDateToday, runMarker } from '../../support/env';
import { ingest, seed, type JobRequest, type SourceError } from '../../support/job';
import { expectRows, readRelation, signIn, type Row } from '../../support/data';

test(
  '67-AC-04a: a second page source added by one row is read and its posts are stored under its own id',
  { tag: ['@journey-ingest', '@surface-job', '@story-67'] },
  async ({ request }) => {
    // Given: a second page source fixture-page-two reads its own fixture news page
    const run = runMarker();
    const manifest = seed('second-page-source', run);
    const sourceId = String(manifest.page_source_id);
    expect(Array.isArray(manifest.page_titles), 'prerequisite: the manifest holds its page titles as a list').toBe(true);
    const titles = manifest.page_titles as string[];
    expect(sourceId, 'prerequisite: the manifest names the second page source').toBe('fixture-page-two');
    expect(titles.length, 'prerequisite: the manifest names three page titles').toBe(3);
    const owner = signIn('owner');

    // When: the run completes
    const result = ingest(runDateToday());
    expect(result.report?.status, 'prerequisite (the run report): the run ends with a recorded status').toMatch(/^(completed|partial|failed)$/);

    // Then: the source was fetched once as a page source, with no error, and its three posts are stored under its id
    const report = result.report;
    expect(Array.isArray(report?.requests), 'the run report holds its requests').toBe(true);
    const requests = (report?.requests as JobRequest[]).filter((r) => r.source_id === sourceId);
    expect(requests.length, 'the run report lists one request of the second page source').toBe(1);
    expect(requests[0].source_type).toBe('page');
    expect(Array.isArray(report?.source_errors), 'the run report holds its source errors').toBe(true);
    expect((report?.source_errors as SourceError[]).filter((e) => e.source_id === sourceId), 'the second page source has no error').toEqual([]);
    const items = expectRows(await readRelation(request, 'items', owner), 'Then')
      .filter((row: Row) => row.source_id === sourceId && String(row.title).includes(run));
    expect(items.length, 'the second page source stored the three posts of this run').toBe(3);
    expect(items.map((row) => String(row.title)).sort()).toEqual([...titles].sort());
  },
);
