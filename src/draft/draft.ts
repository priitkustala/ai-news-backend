// The draft step of the scheduled job (priitkustala/ai-news#302, DDB-2; the approved settlement 267 of
// 2026-12-21): once a day, on the first start of the day, the job drafts the Daily debrief of the next date from
// the feed stories of the last 24 hours with one model request, and stores it as a draft as the job role (the
// grants of db/migrations/0025_edition_editor_writes.sql). The outcomes in their order: an edition of the next
// date exists; not the first start of the day (the cloud run row of the run date is completed and ended no more
// than FIRST_START_MINUTES, the job time limit, before now, and no start of the day has claimed the attempt yet);
// no feed story; no model key (skipped, as digest); a failed request, a refused reply or a failed store; drafted.
// Each writes one line on standard error starting draft: <next date>:. A failure stores nothing and is not tried
// again; a reply above the word limit a reader sees is stored as it is. It connects with DATABASE_URL only, the job
// role. The word limit and the zone of published_on are read from app_private.debrief_settings()
// (priitkustala/ai-news#304, the added scope of 2026-12-25, Decisions row 2321; db/migrations/0027_debrief_settings.sql).
import { inTransaction, withClient, type Client } from '../db.js';
import { DEFAULT_API_BASE, DIGEST_MODEL, MODEL_TIMEOUT_MS } from '../digest/digest.js';
import { CATEGORIES, decodeReply, nextDate, readingMinutes, visibleWords, type DraftReply } from './reply.js';

// The job time limit: a completed run row that ended longer ago belongs to an earlier start of the day.
export const FIRST_START_MINUTES = 30;
export const DRAFT_MAX_STORIES = 20;
const MAX_COMPLETION_TOKENS = 4000;

// The instruction of the model request, with word_limit of the settings row.
export const draftPrompt = (wordLimit: number): string => [
  'You draft the Daily debrief, a short morning edition of AI news for a news app, from the numbered feed stories of the last day.',
  'You are given the stories as JSON, each with its number n, title, source name, category and text.',
  'Answer with JSON only, no other text: an object with ticker_lines, a list of 1 to 3 short lines, and stories, a list of the stories you choose,',
  'each an object with n (the number of the story it is written from, each number at most once), title, category (one of',
  `${CATEGORIES.join(', ')}), what_happened, why_it_matters and your_move.`,
  `All the words a reader sees, the ticker lines plus each title and what_happened, stay within ${wordLimit} words in all.`,
  'Write in professional English that is easy to understand; use only facts stated in the given texts; write no link and no address of any kind.',
].join(' ');

export type DraftStatus = 'exists' | 'not first start' | 'no feed story' | 'skipped' | 'failed' | 'drafted';
export type DraftReport = {
  status: DraftStatus;
  next_date: string;
  reason: string | null;
  feed_stories: number;
  stories: number;
  words: number;
};

// A feed story of the last day, in the feed's order; published_on is the date of published_at in time_zone of the
// settings row.
type FeedStory = {
  title: string;
  source_name: string;
  category: string;
  text: string | null;
  canonical_url: string;
  published_on: string;
};

// The model's answer as it came: the HTTP status and the body text.
type ModelAnswer = { status: number; body: string };

function causeOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function editionExists(client: Client, date: string): Promise<boolean> {
  const result = await client.query('select 1 from public.editions where edition_date = $1', [date]);
  return result.rows.length > 0;
}

// The first start of the day (assumption A-3) claims the day's one draft attempt (DD-04): the cloud run of the run
// date is completed and ended within the job time limit before now, and its counts hold no key draft_attempted_at
// yet; the one update adds that key, so a row back means this start holds the attempt and any later start of the
// day, even one within the time limit, gets no row.
async function claimFirstStart(client: Client, runDate: string): Promise<boolean> {
  const result = await client.query(
    `update public.ingestion_runs set counts = counts || jsonb_build_object('draft_attempted_at', now()::text)
      where run_date = $1 and runner = 'cloud' and status = 'completed'
        and ended_at >= now() - make_interval(mins => $2::int) and ended_at <= now()
        and not (counts ? 'draft_attempted_at')
      returning id`,
    [runDate, FIRST_START_MINUTES],
  );
  return result.rows.length > 0;
}

// The feed stories of the last 24 hours: the filter and the order by of the feed view of
// db/migrations/0024_source_content_review.sql, repeated here on the tables, since the job role cannot read
// public.feed; the first DRAFT_MAX_STORIES in that order.
async function feedStories(client: Client): Promise<FeedStory[]> {
  const result = await client.query<FeedStory>(
    `select i.title, s.name as source_name, i.category, coalesce(i.digest, i.summary) as text, i.canonical_url,
            to_char(i.published_at at time zone settings.time_zone, 'YYYY-MM-DD') as published_on
       from public.items i
       join app_private.sources s on s.id = i.source_id
       cross join app_private.debrief_settings() settings
      where i.status = 'processed' and i.is_representative and not i.arxiv_capped
        and (not s.content_review or (i.digest is not null and right(i.digest, 5) <> '[...]'))
        and i.published_at > now() - interval '24 hours' and i.published_at <= now()
      order by i.importance desc nulls last, i.published_at desc nulls last, i.id
      limit $1`,
    [DRAFT_MAX_STORIES],
  );
  return result.rows;
}

// word_limit of the settings row, read as the job role.
async function wordLimit(client: Client): Promise<number> {
  const result = await client.query<{ word_limit: number }>('select word_limit from app_private.debrief_settings()');
  if (result.rows.length !== 1) throw new Error(`the settings row of the debrief day gave ${result.rows.length} rows`);
  return result.rows[0].word_limit;
}

// The one model request: its status and body, or an error naming a timeout or a network failure with its cause.
async function requestModel(key: string, stories: FeedStory[], limit: number): Promise<ModelAnswer> {
  const base = process.env.DIGEST_API_BASE || DEFAULT_API_BASE;
  const user = JSON.stringify(stories.map((story, index) => ({
    n: index + 1, title: story.title, source_name: story.source_name, category: story.category, text: story.text,
  })));
  try {
    const response = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: DIGEST_MODEL,
        messages: [{ role: 'system', content: draftPrompt(limit) }, { role: 'user', content: user }],
        max_completion_tokens: MAX_COMPLETION_TOKENS,
        reasoning_effort: 'none',
      }),
      signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
    });
    return { status: response.status, body: await response.text() };
  } catch (error) {
    const kind = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError') ? 'timeout' : 'network';
    throw new Error(`request ${kind} (${causeOf(error)})`);
  }
}

// The content of the model's answer: a status outside 2xx, an envelope that is not JSON or one without a text
// content is an error naming it.
function readAnswer(answer: ModelAnswer): string {
  if (answer.status < 200 || answer.status > 299) throw new Error(`request http-${answer.status}`);
  let content: unknown;
  try {
    content = (JSON.parse(answer.body) as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content;
  } catch (error) {
    throw new Error(`unreadable answer (${causeOf(error)})`);
  }
  if (typeof content !== 'string') throw new Error('unreadable answer (no content)');
  return content;
}

// The draft in one transaction as the job role: the edition of the next date, then its stories at positions 1
// to m in the feed order of their numbers, position 1 the strongest.
async function store(client: Client, date: string, reply: DraftReply, stories: FeedStory[]): Promise<void> {
  await inTransaction(client, async () => {
    const edition = await client.query<{ id: string }>(
      "insert into public.editions (edition_date, status, ticker_lines) values ($1, 'draft', $2) returning id",
      [date, reply.ticker_lines],
    );
    const kept = [...reply.stories].sort((a, b) => a.n - b.n);
    for (const [index, story] of kept.entries()) {
      const source = stories[story.n - 1];
      await client.query(
        `insert into public.edition_stories (edition_id, position, title, category, what_happened, why_it_matters,
           your_move, source_name, original_url, published_on, reading_minutes)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [edition.rows[0].id, index + 1, story.title, story.category, story.what_happened, story.why_it_matters,
          story.your_move, source.source_name, source.canonical_url, source.published_on,
          readingMinutes(`${story.title} ${story.what_happened}`)],
      );
    }
  });
}

// The request, the decoder and the store; a failure of any of them comes back as its cause, nothing stored.
async function draftEdition(client: Client, key: string, date: string, stories: FeedStory[]): Promise<DraftReply | { failed: string }> {
  try {
    const reply = decodeReply(readAnswer(await requestModel(key, stories, await wordLimit(client))), stories.length);
    await store(client, date, reply, stories);
    return reply;
  } catch (error) {
    return { failed: causeOf(error) };
  }
}

// A start that claimed the attempt and then finds no feed story or no model key keeps its claim, so a later start
// that day prints not first start: DD-04 allows no second request that day.
export async function draft(runDate: string, log: (line: string) => void): Promise<DraftReport> {
  const next = nextDate(runDate);
  const report: DraftReport = { status: 'drafted', next_date: next, reason: null, feed_stories: 0, stories: 0, words: 0 };
  const end = (status: DraftStatus, line: string, reason: string | null = null): DraftReport => {
    report.status = status;
    report.reason = reason;
    log(`draft: ${next}: ${line}`);
    return report;
  };
  return withClient('DATABASE_URL', async (client) => {
    if (await editionExists(client, next)) return end('exists', 'exists');
    if (!(await claimFirstStart(client, runDate))) return end('not first start', 'not first start');
    const stories = await feedStories(client);
    report.feed_stories = stories.length;
    if (stories.length === 0) return end('no feed story', 'no feed story');
    const key = process.env.DIGEST_API_KEY ?? '';
    if (key === '') return end('skipped', 'skipped: no model key', 'no model key');
    const drafted = await draftEdition(client, key, next, stories);
    if ('failed' in drafted) return end('failed', `failed: ${drafted.failed}`, drafted.failed);
    report.stories = drafted.stories.length;
    report.words = visibleWords(drafted);
    return end('drafted', `drafted ${report.stories} stories, ${report.words} words`);
  });
}
