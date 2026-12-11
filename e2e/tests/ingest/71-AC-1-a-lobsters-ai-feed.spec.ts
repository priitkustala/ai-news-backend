// 71-AC-1a (scenario, @surface-job, project api): priitkustala/ai-news-backend#71, criterion AC-1.
// Approved settlement 193 of 2026-12-10: Lobsters stories tagged ai come into the feed by one source row,
// lobsters-ai (feed https://lobste.rs/t/ai.rss, ai_only true), so every story of the feed is kept by its source.
// Given a fixture feed registered under the id fixture-lobsters-ai (ai_only true) with five stories, three with an
// AI keyword in the title and two without, and the stand-in model in mode valid, when one ingest of today and
// then one digest run, then the run is completed with no source error, the five items of the source are stored
// with their fixture titles and links (items 4 and 5 by relevance method source), the feed serves each of the
// five with the source name Lobsters and its link, and each of the five rows holds the stand-in's reply with
// digest_method model.
import { test, expect, type APIRequestContext } from '@playwright/test';
import { requireEnv, runDateToday, runMarker } from '../../support/env';
import { digest, ingest, seed } from '../../support/job';
import { expectRows, readRelation, signIn } from '../../support/data';

// The stand-in's reply of a mode, asked once under a key of its own (the calls of `run` stay untouched).
async function stubReply(request: APIRequestContext, fixtures: string, mode: string, key: string): Promise<string> {
  const response = await request.post(`${fixtures}/model/${mode}/${key}/chat/completions`, {
    headers: { Authorization: 'Bearer stub-key', 'Content-Type': 'application/json' },
    data: { model: 'gpt-6-luna', messages: [] },
  });
  expect(response.status(), 'prerequisite: the stand-in answers').toBe(200);
  const content = ((await response.json()) as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content;
  expect(typeof content, 'prerequisite: the stand-in answers a text').toBe('string');
  return content as string;
}

test(
  '71-AC-1a: the five stories of the lobsters-ai feed are stored, served as Lobsters and digested',
  { tag: ['@journey-ingest', '@surface-job', '@CS-2', '@story-71'] },
  async ({ request }) => {
    // Two job commands plus the seed and the reads need more than the 30 second default under load (backend#37, backend#54).
    test.setTimeout(90_000);
    // Given: the fixture feed of the source fixture-lobsters-ai with five stories, and the stand-in model
    const run = runMarker();
    const manifest = seed('71-AC-1', run);
    const sourceId = String(manifest.source_id);
    const titles = manifest.titles as string[];
    expect(sourceId, 'prerequisite: the manifest names the source').toBe('fixture-lobsters-ai');
    expect(Array.isArray(titles), 'prerequisite: the manifest lists the titles').toBe(true);
    expect(titles.length, 'prerequisite: the manifest lists five titles').toBe(5);
    const owner = signIn('owner');
    const fixtures = new URL(requireEnv('E2E_FIXTURE_FEED_URL', 'a canned feed on the fixture feed server')).origin;
    const links = titles.map((_, index) => `${fixtures}/digest-pages/long/${run}-${index + 1}.html`);
    const reply = await stubReply(request, fixtures, 'valid', `${run}-probe`);
    expect(reply.length, 'prerequisite: the stand-in\'s valid reply has 820 characters').toBe(820);

    // When: one ingest of today runs
    const result = ingest(runDateToday());

    // Then: the run is completed with no source error
    expect(result.report, 'Then: the run prints its report').toBeTruthy();
    expect(result.report?.status, 'Then: the run ends completed').toBe('completed');
    expect(result.report?.source_errors, 'Then: the run has no source error').toEqual([]);

    // Then: the items of the source in this run are exactly the five stories, each with its title and link
    const stored = expectRows(await readRelation(request, 'items', owner, `source_id=eq.${sourceId}`), 'Then: the items of the source');
    const mine = stored.filter((row) => String(row.title).includes(run));
    expect(mine.length, 'Then: exactly five items of the source in this run').toBe(5);
    for (const [index, title] of titles.entries()) {
      const row = mine.find((candidate) => candidate.title === title);
      expect(row, `Then: the item ${index + 1} is stored under its title`).toBeTruthy();
      expect(row?.canonical_url, `Then: the item ${index + 1} holds its fixture link`).toBe(links[index]);
      if (index >= 3) {
        expect(row?.relevance_method, `Then: the item ${index + 1} has no AI keyword and is kept by its source`).toBe('source');
      }
    }

    // Then: the feed serves each of the five with the source name Lobsters and its link
    const feed = expectRows(await readRelation(request, 'feed', owner, `source_id=eq.${sourceId}`), 'Then: the feed');
    const served = feed.filter((row) => String(row.title).includes(run));
    expect(served.length, 'Then: the feed serves five items of the source in this run').toBe(5);
    for (const [index, title] of titles.entries()) {
      const row = served.find((candidate) => candidate.title === title);
      expect(row, `Then: the feed serves the item ${index + 1}`).toBeTruthy();
      expect(row?.source_name, `Then: the feed names the item ${index + 1} Lobsters`).toBe('Lobsters');
      expect(row?.canonical_url, `Then: the feed links the item ${index + 1} to its fixture link`).toBe(links[index]);
    }

    // When: the digest runs against the stand-in model
    const digested = digest({ DIGEST_API_BASE: `${fixtures}/model/valid/${run}`, DIGEST_API_KEY: 'stub-key' });

    // Then: each of the five rows holds the stand-in's reply with digest_method model
    expect(digested.exitCode, 'Then: digest exits 0').toBe(0);
    const ids = mine.map((row) => String(row.id));
    const rows = expectRows(await readRelation(request, 'items', owner, `id=in.(${ids.join(',')})`), 'Then: the digested items');
    expect(rows.length, 'Then: the five items are read back').toBe(5);
    for (const row of rows) {
      expect(row.digest, 'Then: the row holds the stand-in\'s digest').toBe(reply);
      expect(row.digest_method, 'Then: the digest method is model').toBe('model');
    }
  },
);
