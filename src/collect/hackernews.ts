// The Hacker News reader, the source kind `hackernews` (priitkustala/ai-news-backend#70; approved
// settlement 192 of 2026-12-10). The row's feed address is the official API's top-stories list: the
// reader reads it once, then the first HN_TOP_STORIES ids in list order, one at a time, each at
// item/<id>.json beside the list, through the same fetch as a feed (client name, redirect rule,
// timeout, size bound, retry). An item becomes a feed entry only when it is a story with a link that is
// neither deleted nor dead: its title unchanged, its link the story's url (never the discussion page),
// no summary, its published time from the item's time. Every other item is skipped. A failed item
// read drops that story only and is recorded by its position and failure kind, never its id, title or
// body (R-21). The reader requests only the list and item addresses, never a page of the site.
import { fetchFeed, SourceFailure } from './fetch.js';
import type { FeedEntry } from './parse.js';

// The stories read of the list: Hacker News's front page.
export const HN_TOP_STORIES = 30;
const JSON_ACCEPT = { accept: 'application/json' };

export type HackerNewsSource = { id: string; feed_url: string };
export type HackerNewsResult =
  | { source_id: string; ok: true; entries: FeedEntry[]; rejected: string[]; attempts: number }
  | { source_id: string; ok: false; error: string };

// The parsed body, or undefined when it is not JSON. The catch is the design: a list that is not JSON
// is the source failure of listIds, and an item that is not JSON is skipped like any other non-story.
function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

function listIds(body: string): number[] {
  const list = parseJson(body);
  if (!Array.isArray(list) || !list.every((id) => typeof id === 'number')) {
    throw new SourceFailure('parse', 'the list is not an array of ids');
  }
  return list;
}

function isLinkedStory(item: Record<string, unknown>): boolean {
  return item.type === 'story' && typeof item.url === 'string' && item.url !== '' && typeof item.title === 'string'
    && item.deleted !== true && item.dead !== true;
}

// The ISO time of the item's Unix time in seconds, or null when it has none that is a valid date.
function publishedOf(time: unknown): string | null {
  if (typeof time !== 'number') return null;
  const date = new Date(time * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

// The feed entry of an item, or null for every item that is not a linked story.
function entryOf(item: unknown): FeedEntry | null {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return null;
  const story = item as Record<string, unknown>;
  if (!isLinkedStory(story)) return null;
  return { title: story.title as string, link: story.url as string, summary: null, published: publishedOf(story.time), guid: null };
}

// The entries of the first HN_TOP_STORIES ids, read one at a time beside the list at `listUrl`; a
// failed read is one rejected string of its position and failure kind.
async function readItems(listUrl: string, ids: number[]): Promise<{ entries: FeedEntry[]; rejected: string[] }> {
  const entries: FeedEntry[] = [];
  const rejected: string[] = [];
  for (const [index, id] of ids.slice(0, HN_TOP_STORIES).entries()) {
    try {
      const { body } = await fetchFeed(new URL(`item/${id}.json`, listUrl).href, { headers: JSON_ACCEPT });
      const entry = entryOf(parseJson(body));
      if (entry) entries.push(entry);
    } catch (error) {
      if (!(error instanceof SourceFailure)) throw error;
      rejected.push(`item ${index + 1} of ${HN_TOP_STORIES}: ${error.kind}`);
    }
  }
  return { entries, rejected };
}

// One run's collection of a Hacker News source, in the result form of collectPage (src/collect/page.ts):
// a failed list read is the source's failure with its message; any other error is reported as unexpected
// by kind only, as collectPage does, since a report names kinds and numbers only (R-21).
export async function collectHackerNews(source: HackerNewsSource): Promise<HackerNewsResult> {
  try {
    const list = await fetchFeed(source.feed_url, { headers: JSON_ACCEPT });
    const { entries, rejected } = await readItems(source.feed_url, listIds(list.body));
    return { source_id: source.id, ok: true, entries, rejected, attempts: list.attempts };
  } catch (error) {
    return { source_id: source.id, ok: false, error: error instanceof SourceFailure ? error.message : 'unexpected: the source could not be collected' };
  }
}
