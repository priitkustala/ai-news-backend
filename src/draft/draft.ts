// The draft step of the scheduled job (priitkustala/ai-news#302, DDB-2; the approved settlement 267 of
// 2026-12-21): once a day, on the first start of the day, the job drafts the Daily debrief of the next date from
// the feed stories of the feed lookback with one model request, and stores it as a draft as the job role (the
// grants of db/migrations/0025_edition_editor_writes.sql). The outcomes in their order: an edition of the next
// date exists; not the first start of the day (the cloud run row of the run date is completed and ended no more
// than first_start_minutes, the job time limit, before now, and no start of the day has claimed the attempt yet);
// no feed story; no model key (skipped, as digest); a failed request, a refused reply or a failed store; drafted.
// Each writes one line on standard error starting draft: <next date>:. A failure stores nothing and is not tried
// again; a reply above the word limit a reader sees is stored as it is. It connects with DATABASE_URL only, the job
// role. Every parameter of the draft is read once from app_private.debrief_settings() (priitkustala/ai-news#304, the
// added scope of 2026-12-25 and cfg round 2, Decisions row 2321; db/migrations/0027_debrief_settings.sql and
// 0028_draft_settings.sql): the zone of published_on, the word limit, the first start window, the story maximum,
// the completion token allowance, the range of ticker lines, the feed lookback and the reading rate.
import { inTransaction, withClient, type Client } from '../db.js';
import { DEFAULT_API_BASE, DIGEST_MODEL, MODEL_TIMEOUT_MS } from '../digest/digest.js';
import { CATEGORIES, decodeReply, nextDate, readingMinutes, visibleWords, type DraftReply, type TickerRange } from './reply.js';

// The parameters of the draft in the settings row of the debrief day.
export type DraftSettings = TickerRange & {
  time_zone: string;
  word_limit: number;
  first_start_minutes: number;
  draft_max_stories: number;
  completion_token_limit: number;
  feed_lookback_hours: number;
  reading_words_per_minute: number;
};
const COUNTS = ['word_limit', 'first_start_minutes', 'draft_max_stories', 'completion_token_limit', 'ticker_lines_min',
  'ticker_lines_max', 'feed_lookback_hours', 'reading_words_per_minute'] as const;

// The one schema of the row: every field is required, and a missing or malformed one is refused by its name.
export function parseDraftSettings(row: Record<string, unknown> | undefined): DraftSettings {
  if (row === undefined) throw new Error('the settings row of the debrief day is missing');
  const timeZone = row.time_zone;
  if (typeof timeZone !== 'string' || timeZone === '') {
    throw new Error(`the settings row's time_zone is missing or not a text (got ${JSON.stringify(timeZone)})`);
  }
  const settings = { time_zone: timeZone } as DraftSettings;
  for (const name of COUNTS) {
    const value = row[name];
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`the settings row's ${name} is missing or not a positive whole number (got ${JSON.stringify(value)})`);
    }
    settings[name] = value;
  }
  if (settings.ticker_lines_min > settings.ticker_lines_max) {
    throw new Error(`the settings row's ticker_lines_min ${settings.ticker_lines_min} is above ticker_lines_max ${settings.ticker_lines_max}`);
  }
  return settings;
}

// The parameters of the draft, read once as the job role.
export async function readDraftSettings(client: Client): Promise<DraftSettings> {
  const result = await client.query<Record<string, unknown>>(`select time_zone, ${COUNTS.join(', ')} from app_private.debrief_settings()`);
  if (result.rows.length !== 1) throw new Error(`the settings row of the debrief day gave ${result.rows.length} rows`);
  return parseDraftSettings(result.rows[0]);
}

// The instruction of the model request, built from the parameters of the settings row.
export const draftPrompt = (settings: DraftSettings): string => [
  `You draft the Daily debrief, a short morning edition of AI news for a news app, from the numbered feed stories of the last ${settings.feed_lookback_hours} hours.`,
  'You are given the stories as JSON, each with its number n, title, source name, category and text.',
  `Answer with JSON only, no other text: an object with ticker_lines, a list of ${settings.ticker_lines_min} to ${settings.ticker_lines_max} short lines, and stories, a list of the stories you choose,`,
  'each an object with n (the number of the story it is written from, each number at most once), title, category (one of',
  `${CATEGORIES.join(', ')}), what_happened, why_it_matters and your_move.`,
  `All the words a reader sees, the ticker lines plus each title and what_happened, stay within ${settings.word_limit} words in all.`,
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

// A feed story of the feed lookback, in the feed's order; published_on is the date of published_at in time_zone of the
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
// day, even one within the time limit, gets no row. The time limit is first_start_minutes of the settings row.
export async function claimFirstStart(client: Client, runDate: string, settings: DraftSettings): Promise<boolean> {
  const result = await client.query(
    `update public.ingestion_runs set counts = counts || jsonb_build_object('draft_attempted_at', now()::text)
      where run_date = $1 and runner = 'cloud' and status = 'completed'
        and ended_at >= now() - make_interval(mins => $2::int) and ended_at <= now()
        and not (counts ? 'draft_attempted_at')
      returning id`,
    [runDate, settings.first_start_minutes],
  );
  return result.rows.length > 0;
}

// The feed stories published within feed_lookback_hours before now: the filter and the order by of the feed view
// of db/migrations/0024_source_content_review.sql, repeated here on the tables, since the job role cannot read
// public.feed; the first draft_max_stories in that order; published_on in time_zone.
export async function feedStories(client: Client, settings: DraftSettings): Promise<FeedStory[]> {
  const result = await client.query<FeedStory>(
    `select i.title, s.name as source_name, i.category, coalesce(i.digest, i.summary) as text, i.canonical_url,
            to_char(i.published_at at time zone $3::text, 'YYYY-MM-DD') as published_on
       from public.items i
       join app_private.sources s on s.id = i.source_id
      where i.status = 'processed' and i.is_representative and not i.arxiv_capped
        and (not s.content_review or (i.digest is not null and right(i.digest, 5) <> '[...]'))
        and i.published_at > now() - make_interval(hours => $1::int) and i.published_at <= now()
      order by i.importance desc nulls last, i.published_at desc nulls last, i.id
      limit $2`,
    [settings.feed_lookback_hours, settings.draft_max_stories, settings.time_zone],
  );
  return result.rows;
}

// The body of the one model request: the numbered stories, the instruction, completion_token_limit.
export function requestBody(stories: FeedStory[], settings: DraftSettings) {
  const user = JSON.stringify(stories.map((story, index) => ({
    n: index + 1, title: story.title, source_name: story.source_name, category: story.category, text: story.text,
  })));
  return {
    model: DIGEST_MODEL,
    messages: [{ role: 'system', content: draftPrompt(settings) }, { role: 'user', content: user }],
    max_completion_tokens: settings.completion_token_limit,
    reasoning_effort: 'none',
  };
}

// The one model request: its status and body, or an error naming a timeout or a network failure with its cause.
async function requestModel(key: string, stories: FeedStory[], settings: DraftSettings): Promise<ModelAnswer> {
  const base = process.env.DIGEST_API_BASE || DEFAULT_API_BASE;
  try {
    const response = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(requestBody(stories, settings)),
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
// to m in the feed order of their numbers, position 1 the strongest; the reading minutes at reading_words_per_minute.
async function store(client: Client, date: string, reply: DraftReply, stories: FeedStory[], settings: DraftSettings): Promise<void> {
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
          readingMinutes(`${story.title} ${story.what_happened}`, settings.reading_words_per_minute)],
      );
    }
  });
}

// The request, the decoder and the store; a failure of any of them comes back as its cause, nothing stored.
async function draftEdition(client: Client, key: string, date: string, stories: FeedStory[], settings: DraftSettings): Promise<DraftReply | { failed: string }> {
  try {
    const reply = decodeReply(readAnswer(await requestModel(key, stories, settings)), stories.length, settings);
    await store(client, date, reply, stories, settings);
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
    const settings = await readDraftSettings(client);
    if (!(await claimFirstStart(client, runDate, settings))) return end('not first start', 'not first start');
    const stories = await feedStories(client, settings);
    report.feed_stories = stories.length;
    if (stories.length === 0) return end('no feed story', 'no feed story');
    const key = process.env.DIGEST_API_KEY ?? '';
    if (key === '') return end('skipped', 'skipped: no model key', 'no model key');
    const drafted = await draftEdition(client, key, next, stories, settings);
    if ('failed' in drafted) return end('failed', `failed: ${drafted.failed}`, drafted.failed);
    report.stories = drafted.stories.length;
    report.words = visibleWords(drafted);
    return end('drafted', `drafted ${report.stories} stories, ${report.words} words`);
  });
}
