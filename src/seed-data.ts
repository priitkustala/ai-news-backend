// The base seed and the fixture sets of the local test environment (priitkustala/ai-news#40;
// Locked, Local test environment, row PostgreSQL; both repositories' tests/README-testids.md,
// section Fixture sets). Every value is synthetic. A fixture set is a complete Given: the seed
// resets the run records, the source configuration, the stored items and the bookmarks to the
// base seed plus that set. Feeds a later run reads are served by the fixture feed server
// (fixtures/server.mjs), addressed with the run marker so their content carries it.
import { createHash } from 'node:crypto';
import { ARXIV_DAILY_CAP } from './process/rank-weights.js';
import { fixtureManifest } from './measure/sample.js';

export type Category = 'releases' | 'research' | 'policy' | 'business' | 'other';
export const CATEGORY_NAMES: Record<Category, string> = {
  releases: 'Model and product releases',
  research: 'Research',
  policy: 'Regulation and policy',
  business: 'Business and developer tools',
  other: 'Other',
};

export type SourceRow = {
  id: string;
  name: string;
  feed_url: string;
  source_type?: 'feed' | 'reddit' | 'page' | 'hackernews';
  community?: string | null;
  default_categories?: Category[];
  image_policy?: 'licensed' | 'owner-accepted hotlink' | 'placeholder';
  display_policy?: 'title-link' | 'feed-summary';
  // The configured source weight (B-07, B-08); the column's default 1 when absent.
  source_weight?: number;
  // Every post of the source counts as AI news (priitkustala/ai-news-backend#68); false when absent.
  ai_only?: boolean;
  // The feed shows a story of the source only with a page summary (priitkustala/ai-news#249); false when absent.
  content_review?: boolean;
};

export type ItemRow = {
  id: string;
  canonical_url: string;
  source_id: string;
  title: string;
  // null: the feed gave no publication time (the window then counts the fetch time).
  published_at: string | null;
  // The fetch time; when absent the database records the seed time.
  fetched_at?: string;
  image_url: string | null;
  summary: string | null;
  category: Category;
  status: 'collected' | 'processed';
  // The Reddit fields of an item of a Reddit source (S-07, priitkustala/ai-news#44); null when absent.
  raw?: Record<string, unknown> | null;
  post_url?: string | null;
  external_url?: string | null;
  author_handle?: string | null;
  // The model's digest of the article (priitkustala/ai-news-backend#55); null or absent: none yet.
  digest?: string | null;
  // The digest attempts so far; the column's default 0 when absent.
  digest_attempts?: number;
};

export type RunRow = { run_date: string; status: string; started_at: string; ended_at: string | null };

// A Radarnik edition of one date and its stories in order, position 1 being the lead story (priitkustala/ai-news#213).
export type EditionRow = {
  edition_date: string;
  status: 'draft' | 'approved';
  ticker_lines: string[];
  stories: {
    position: number;
    title: string;
    category: Category;
    what_happened: string;
    why_it_matters: string;
    your_move: string;
    source_name: string;
    original_url: string;
    published_on: string;
    reading_minutes: number;
  }[];
};

export type FixtureSet = {
  sources: SourceRow[];
  items: ItemRow[];
  runs: RunRow[];
  editions?: EditionRow[];
  manifest: Record<string, unknown>;
  // The Given "no Reddit credentials" (S-07): the seed writes the one row of
  // app_private.reddit_credentials_withheld, and the job then treats the credentials as unset.
  reddit_credentials_withheld?: boolean;
};

// timeZone: the zone of the settings row of the debrief day after the seed set the run clock
// (src/edition-settings.ts, setRunClock); absent only where no edition is dated (the base seed of migrate), and
// the dating of an edition refuses a context without it.
export type SeedContext = { run: string; fixtures: string; now: Date; timeZone?: string };

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function ago(ctx: SeedContext, ms: number): string {
  return new Date(ctx.now.getTime() - ms).toISOString();
}

export function itemId(canonicalUrl: string): string {
  return createHash('sha256').update(canonicalUrl).digest('hex');
}

function item(
  source: SourceRow,
  slug: string,
  title: string,
  category: Category,
  publishedAt: string,
  extra: Partial<Pick<ItemRow, 'image_url' | 'summary' | 'status' | 'raw'>> = {},
): ItemRow {
  const host = new URL(source.source_type === 'reddit' ? 'https://www.reddit.com' : HOSTS[source.id] ?? 'https://example.com').origin;
  const canonical = `${host}/ai-news-fixture/${slug}`;
  const summary = source.display_policy === 'title-link' ? null : `Synthetic summary of ${title}.`;
  return {
    id: itemId(canonical),
    canonical_url: canonical,
    source_id: source.id,
    title,
    published_at: publishedAt,
    image_url: null,
    summary,
    category,
    status: 'processed',
    ...extra,
  };
}

// The original hosts of the fixed sources (Locked, News sources); fixture items link there.
const HOSTS: Record<string, string> = {
  'openai-news': 'https://openai.com',
  'federal-register-ai': 'https://www.federalregister.gov',
  'techcrunch-ai': 'https://techcrunch.com',
  'simon-willison': 'https://simonwillison.net',
  'anthropic-news-mirror': 'https://www.anthropic.com',
  'arxiv-cs-ai': 'https://arxiv.org',
  'mit-news-ai': 'https://news.mit.edu',
  'fixture-general': 'https://general.example.com',
};

// The fixed sources of the base seed; each feed address is on the fixture feed server.
function baseSources(ctx: SeedContext): SourceRow[] {
  const feed = (id: string) => `${ctx.fixtures}/feeds/${id}.xml`;
  return [
    { id: 'openai-news', name: 'OpenAI News', feed_url: feed('openai-news'), default_categories: ['releases'], display_policy: 'feed-summary', ai_only: true },
    { id: 'federal-register-ai', name: 'US Federal Register', feed_url: feed('federal-register-ai'), default_categories: ['policy'], image_policy: 'licensed', display_policy: 'feed-summary', ai_only: true },
    { id: 'techcrunch-ai', name: 'TechCrunch AI', feed_url: feed('techcrunch-ai'), default_categories: ['business', 'releases'], display_policy: 'feed-summary', ai_only: true },
    { id: 'simon-willison', name: "Simon Willison's Weblog", feed_url: feed('simon-willison'), default_categories: ['releases', 'business'], image_policy: 'owner-accepted hotlink', display_policy: 'feed-summary', ai_only: true },
    { id: 'anthropic-news-mirror', name: 'Anthropic News', feed_url: feed('anthropic-news-mirror'), default_categories: ['releases', 'research'], display_policy: 'title-link', ai_only: true },
  ];
}

// What a run ingests from the base feeds: their addresses carry no run marker, so the fixture server fills in the word fixture.
const BASE_FEED_ENTRIES = [
  { link: 'https://openai.com/ai-news-fixture/fixture-release', title: 'fixture synthetic model release' },
  { link: 'https://www.federalregister.gov/ai-news-fixture/fixture-rule', title: 'fixture synthetic proposed rule on AI' },
  { link: 'https://techcrunch.com/ai-news-fixture/fixture-round', title: 'fixture synthetic AI startup raises a round' },
  { link: 'https://techcrunch.com/ai-news-fixture/fixture-tool', title: 'fixture synthetic developer tool launch' },
  { link: 'https://simonwillison.net/ai-news-fixture/fixture', title: 'fixture synthetic notes on an LLM tool' },
  { link: 'https://www.anthropic.com/news/ai-news-fixture-fixture', title: 'fixture-mirror synthetic announcement' },
];

// The base seed: items in every category but Research (the one empty category), one item
// with a broken image address, mirror-shaped items without a summary, and a last completed
// run older than a day (the Stale state).
export function baseSeed(ctx: SeedContext): FixtureSet {
  const sources = baseSources(ctx);
  const [openai, register, techcrunch, simon, mirror] = sources;
  const items = [
    item(openai, 'base-model-release', 'Seed: a new model release and its system card', 'releases', ago(ctx, 3 * HOUR)),
    item(register, 'base-ai-rule-notice', 'Seed: a proposed rule on AI procurement', 'policy', ago(ctx, 5 * HOUR),
      { image_url: `${ctx.fixtures}/images/licensed.png` }),
    item(techcrunch, 'base-developer-tools', 'Seed: a developer tools company raises a round', 'business', ago(ctx, 4 * HOUR)),
    item(techcrunch, 'base-broken-image', 'Seed: an item whose image address is broken', 'business', ago(ctx, 6 * HOUR),
      { image_url: `${ctx.fixtures}/images/missing.png` }),
    item(simon, 'base-assorted-notes', 'Seed: weekly notes on assorted topics', 'other', ago(ctx, 7 * HOUR)),
    item(mirror, 'base-mirror-announcement', 'Seed: an announcement from the Anthropic news mirror', 'releases', ago(ctx, 8 * HOUR)),
  ];
  const stale = new Date(ctx.now.getTime() - 2 * DAY);
  const runs: RunRow[] = [
    { run_date: isoDate(stale), status: 'completed', started_at: stale.toISOString(), ended_at: new Date(stale.getTime() + 5 * 60 * 1000).toISOString() },
  ];
  return {
    sources,
    items,
    runs,
    manifest: {
      source_ids: [...new Set(items.map((row) => row.source_id))].sort(),
      item_ids: items.map((row) => row.id),
      stale_run_date: isoDate(stale),
    },
  };
}

// ---------------------------------------------------------------------------------------
// Fixture sets: one per feature row of both repositories (the row id is the set's name).

type Extra = {
  sources?: SourceRow[];
  items?: ItemRow[];
  runs?: RunRow[];
  editions?: EditionRow[];
  reddit_credentials_withheld?: boolean;
  // Changes to the base seed that the row's Given needs (a failing feed, older items).
  adjust?: (set: FixtureSet) => void;
  // Fields the row reads from the manifest, computed from the complete set.
  manifest?: (set: FixtureSet) => Record<string, unknown>;
};

// A fixture feed on the fixture feed server whose content carries the run marker and a
// publication time; `name` is a template under fixtures/feeds/.
function fixtureFeed(ctx: SeedContext, name: string, extra: Record<string, string> = {}): string {
  const query = new URLSearchParams({ run: ctx.run, at: ctx.now.toISOString(), ...extra });
  return `${ctx.fixtures}/feeds/${name}?${query}`;
}

// A fixture news page on the fixture feed server (priitkustala/ai-news-backend#41); `name` is a
// page under fixtures/pages/, or blocked/<page> for the address the fixture robots file disallows.
function fixturePage(ctx: SeedContext, name: string): string {
  const query = new URLSearchParams({ run: ctx.run, at: ctx.now.toISOString() });
  return `${ctx.fixtures}/pages/${name}?${query}`;
}

// The top-stories list of the fixture Hacker News API (priitkustala/ai-news-backend#70); `set` is top,
// item500 or shared. The run marker is in the path: an item address beside the list carries no query.
function fixtureHackerNews(ctx: SeedContext, set: string): string {
  return `${ctx.fixtures}/hackernews/${set}/${ctx.run}/v0/topstories.json`;
}

function failing(ctx: SeedContext, status: number, id: string): string {
  return `${ctx.fixtures}/status/${status}/${id}`;
}

function source(id: string, name: string, feedUrl: string, extra: Partial<SourceRow> = {}): SourceRow {
  return { id, name, feed_url: feedUrl, display_policy: 'feed-summary', ...extra };
}

function redditSource(ctx: SeedContext, community: string, listing: Record<string, string> = {}): SourceRow {
  const query = new URLSearchParams({ run: ctx.run, at: ctx.now.toISOString(), ...listing });
  return source(`reddit-${community.toLowerCase()}`, `r/${community}`, `${ctx.fixtures}/reddit/r/${community}/new.json?${query}`,
    { source_type: 'reddit', community, display_policy: 'title-link' });
}

function pageSet(ctx: SeedContext, name: string): Extra {
  const id = 'anthropic-news-mirror';
  return {
    adjust: (set) => { Object.assign(src(set, id), { source_type: 'page', feed_url: fixturePage(ctx, name) }); },
    manifest: () => ({
      page_source_id: id,
      page_titles: ['one', 'two', 'three'].map((word, index) => `${ctx.run}-page-${index + 1} synthetic announcement ${word}`),
    }),
  };
}

function od41(ctx: SeedContext, owner: 'reddit' | 'feed'): Extra {
  const reddit = redditSource(ctx, 'artificial');
  const feed = source('fixture-shared-article', 'Fixture shared-article feed', fixtureFeed(ctx, 'reddit-shared.xml'));
  const url = `https://external.example.com/ai-news-fixture/${ctx.run}-reddit-admitted`;
  const feedTitle = `${ctx.run}-shared-article synthetic AI model note (feed copy)`;
  const stored: ItemRow = owner === 'reddit'
    ? {
      ...item(reddit, `${ctx.run}-reddit-admitted`, `${ctx.run}-reddit-admitted synthetic post`, 'other', ago(ctx, 2 * HOUR)),
      raw: { reddit_id: `${ctx.run}-admitted` },
      post_url: `https://www.reddit.com/r/artificial/comments/${ctx.run}/admitted/`,
      external_url: url,
      author_handle: `fixture-author-${ctx.run}`,
    }
    : item(feed, `${ctx.run}-reddit-admitted`, feedTitle, 'other', ago(ctx, 2 * HOUR));
  return {
    sources: [reddit, feed],
    items: [{ ...stored, id: itemId(url), canonical_url: url }],
    manifest: () => ({ shared_url: url, feed_source: feed.name, feed_title: feedTitle }),
  };
}

// The sets of priitkustala/ai-news-backend#70: beside the base sources, the source fixture-hacker-news
// (kind hackernews, name Hacker News) reading the list at `list` and, with `lobsters`, the feed source
// fixture-lobsters-shaped at that address (fixtures/feeds/lobsters-shaped.xml, a Lobsters tag feed's
// shape, whose one item links to the external address of the fixture Reddit post); `extra` adds sources.
function hackerNewsSet(ctx: SeedContext, list: string, lobsters: string | null, extra: SourceRow[] = []): Extra {
  const hackerNews = source('fixture-hacker-news', 'Hacker News', list, { source_type: 'hackernews' });
  const feeds = lobsters === null ? [] : [source('fixture-lobsters-shaped', 'Lobsters-shaped fixture feed', lobsters)];
  return {
    sources: [hackerNews, ...feeds, ...extra],
    manifest: () => ({
      hn_source_id: hackerNews.id,
      hn_list: list,
      lobsters_source_id: feeds.length > 0 ? feeds[0].id : null,
      shared_url: `https://external.example.com/ai-news-fixture/${ctx.run}-reddit-admitted`,
    }),
  };
}

// 70-AC-1 runs the digest step after the ingest, and every other item it would find pending links to a
// real host (the base seed's items and the entries the base feeds deliver), whose page no test reads. So
// each of them is stored with a fixture digest: the base items, and the base feeds' entries as stored
// rows of their sources, published two hours ago (an ingest never changes a stored digest,
// src/ingest/ingest.ts); the digest step then finds only the set's Hacker News stories pending.
function digestsStored(ctx: SeedContext): (set: FixtureSet) => void {
  return (set) => {
    for (const entry of BASE_FEED_ENTRIES) {
      const host = new URL(entry.link).host;
      const owner = set.sources.find((s) => HOSTS[s.id] !== undefined && new URL(HOSTS[s.id]).host === host);
      if (!owner) throw new Error(`No base source owns the base feed entry ${entry.link}.`);
      set.items.push({ ...item(owner, 'base-feed-entry', entry.title, 'releases', ago(ctx, 2 * HOUR)), id: itemId(entry.link), canonical_url: entry.link });
    }
    for (const row of set.items) row.digest = 'Synthetic stored digest of a fixture item.';
  };
}

const nameOf = (set: FixtureSet, sourceId: string) => set.sources.find((s) => s.id === sourceId)?.name ?? sourceId;

function shown(set: FixtureSet, row: ItemRow) {
  return {
    title: row.title,
    source: nameOf(set, row.source_id),
    category: CATEGORY_NAMES[row.category],
    summary: row.summary,
    published_at: row.published_at,
    original_url: row.canonical_url,
  };
}

function lastCompleted(set: FixtureSet): RunRow | undefined {
  return set.runs.filter((r) => r.status === 'completed').sort((a, b) => b.run_date.localeCompare(a.run_date))[0];
}

function withPolicy(set: FixtureSet, row: ItemRow): string {
  return set.sources.find((s) => s.id === row.source_id)?.image_policy ?? 'placeholder';
}

// The cap the fixture's local configuration uses for AC-08: the configured cap of the job
// (src/process/rank-weights.ts; B-08; the real starting value is OD-26).
export const ARXIV_DAILY_CAP_FIXTURE = ARXIV_DAILY_CAP;
const ARXIV_SEEDED_FOR_DAY = 25;
const OLD = 3 * 365 * DAY; // older than any retention window OD-20 can choose

export function fixtureSet(name: string, ctx: SeedContext): FixtureSet {
  const set = baseSeed(ctx);
  const define = FIXTURE_SETS[name];
  if (!define) throw new Error(`Unknown fixture set ${name}.`);
  const extra = define(ctx, set);
  set.sources.push(...(extra.sources ?? []));
  set.items.push(...(extra.items ?? []));
  set.runs.push(...(extra.runs ?? []));
  if (extra.editions) set.editions = [...(set.editions ?? []), ...extra.editions];
  if (extra.reddit_credentials_withheld) set.reddit_credentials_withheld = true;
  extra.adjust?.(set);
  const fields = name === '40g' ? set.manifest : {};
  set.manifest = { fixture_set: name, run: ctx.run, ...fields, ...(extra.manifest?.(set) ?? {}) };
  return set;
}

export function fixtureSetNames(): string[] {
  return Object.keys(FIXTURE_SETS);
}

const today = (ctx: SeedContext) => isoDate(ctx.now);
const src = (set: FixtureSet, id: string) => set.sources.find((s) => s.id === id) as SourceRow;

// Items titled with the run marker on the fixed sources, for rows that only need "a seeded item".
function markedItems(ctx: SeedContext, set: FixtureSet, suffixes: string[], category: Category = 'releases'): ItemRow[] {
  return suffixes.map((suffix, index) =>
    item(src(set, 'openai-news'), `${ctx.run}${suffix}`, `${ctx.run}${suffix} synthetic headline`, category, ago(ctx, (index + 1) * HOUR)));
}

// The date of the seed time in time_zone of the settings row (the run clock), moved by `offset` days; an edition is
// dated by it (priitkustala/ai-news#213; priitkustala/ai-news#304, Decisions row 2321).
function editionDay(ctx: SeedContext, offset: number): string {
  if (ctx.timeZone === undefined) throw new Error('The seed dates an edition only in the zone of the run clock; this seed context has none.');
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: ctx.timeZone }).format(ctx.now);
  return isoDate(new Date(Date.parse(`${day}T00:00:00Z`) + offset * DAY));
}

// The run clock (priitkustala/ai-news#304, the added scope of 2026-12-25, Decisions row 2321): every seed puts the
// local time of the seed instant this many hours after publish_time of the settings row, so a scenario finds the
// edition of yesterday out, the take-back of today closed and the draft hour of today still ahead, at any hour of
// the real day.
export const SEED_HOUR_OFFSET = 1;
// The fixed-offset zones of the zone database run from Etc/GMT+12 (12 hours west) to Etc/GMT-14 (14 hours east).
const ETC_WEST_MOST = -12;
const ETC_EAST_MOST = 14;

// The zone of the run clock: N hours east of UTC with N the publish hour plus the seed hour offset minus the UTC hour
// of now, brought into the range of the Etc zones by whole days; the zone database writes N hours east as Etc/GMT-N.
export function runClockZone(publishTime: string, now: Date): string {
  if (!/^([01][0-9]|2[0-3]):/.test(publishTime)) throw new Error(`runClockZone: the publish time ${JSON.stringify(publishTime)} is not HH:MM.`);
  const publishHour = Number(publishTime.slice(0, 2));
  let east = publishHour + SEED_HOUR_OFFSET - now.getUTCHours();
  while (east > ETC_EAST_MOST) east -= 24;
  while (east < ETC_WEST_MOST) east += 24;
  if (east === 0) return 'Etc/GMT';
  return `Etc/GMT${east > 0 ? '-' : '+'}${Math.abs(east)}`;
}

// radarnik-edition (priitkustala/ai-news#213): dated by the date of the seed time in the run clock zone. An approved edition for
// yesterday with two ticker lines and six stories, one per category and a second research story; an approved edition
// for tomorrow with three stories, whose publish time (publish_time of the settings row) has not passed; a draft edition for the
// day before yesterday with two stories. Each title starts with the run marker and names its edition.
function radarnikEditions(ctx: SeedContext): EditionRow[] {
  const day = (offset: number) => editionDay(ctx, offset);
  const edition = (label: string, offset: number, status: EditionRow['status'], categories: Category[], tickerLines: string[]): EditionRow => ({
    edition_date: day(offset),
    status,
    ticker_lines: tickerLines,
    stories: categories.map((category, index) => ({
      position: index + 1,
      title: `${ctx.run} ${label} story ${index + 1}: synthetic ${category} headline`,
      category,
      what_happened: `Synthetic account of what happened in ${label} story ${index + 1}.`,
      why_it_matters: `Synthetic reason why ${label} story ${index + 1} matters.`,
      your_move: `Synthetic next step after ${label} story ${index + 1}.`,
      source_name: 'Fixture Edition Source',
      original_url: `https://edition.example.test/${ctx.run}/${label}-${index + 1}`,
      published_on: day(offset - (index % 2)),
      reading_minutes: 1 + (index % 4),
    })),
  });
  return [
    edition('yesterday', -1, 'approved', ['releases', 'research', 'policy', 'business', 'other', 'research'],
      [`${ctx.run} synthetic ticker line 1`, `${ctx.run} synthetic ticker line 2`]),
    edition('tomorrow', 1, 'approved', ['releases', 'research', 'policy'], [`${ctx.run} synthetic ticker line of tomorrow`]),
    edition('draft', -2, 'draft', ['business', 'other'], []),
  ];
}

// debrief-day (priitkustala/ai-news#304, DDB-4): the day of a Daily debrief, dated by the date in the run clock zone of the seed
// time. An approved edition for yesterday, a draft for today and a draft for tomorrow, the next date, each with two
// ticker lines and three stories at positions 1 to 3, position 1 the lead. The draft command of DDB-2 is not relayed
// to the frontend's scenarios (settlement D-1), so the drafts are seeded in the shape that command writes. Each title
// starts with the run marker and names its edition; each edition stays far below word_limit, which approve_edition reads.
function debriefDayEditions(ctx: SeedContext): EditionRow[] {
  const day = (offset: number) => editionDay(ctx, offset);
  const categories: Category[] = ['releases', 'research', 'policy'];
  const edition = (label: string, offset: number, status: EditionRow['status']): EditionRow => ({
    edition_date: day(offset),
    status,
    ticker_lines: [`${ctx.run} ${label} synthetic ticker line 1`, `${ctx.run} ${label} synthetic ticker line 2`],
    stories: categories.map((category, index) => ({
      position: index + 1,
      title: `${ctx.run} ${label} story ${index + 1}: synthetic ${category} headline`,
      category,
      what_happened: `Synthetic account of what happened in ${label} story ${index + 1}.`,
      why_it_matters: `Synthetic reason why ${label} story ${index + 1} matters.`,
      your_move: `Synthetic next step after ${label} story ${index + 1}.`,
      source_name: 'Fixture Debrief Source',
      original_url: `https://edition.example.test/${ctx.run}/${label}-${index + 1}`,
      published_on: day(offset - 1),
      reading_minutes: 2 + index,
    })),
  });
  return [edition('yesterday', -1, 'approved'), edition('today', 0, 'draft'), edition('tomorrow', 1, 'draft')];
}

// debrief-noon (priitkustala/ai-news#304, the added scope, Decisions row 2125): the editions of debrief-day with
// yesterday a draft, no edition today and tomorrow a draft, so a draft past its draft_time (yesterday) and
// one before it (tomorrow) stand side by side. The shape, the titles and the ticker lines are those of debrief-day.
function debriefNoonEditions(ctx: SeedContext): EditionRow[] {
  const todayDate = editionDay(ctx, 0);
  return debriefDayEditions(ctx)
    .filter((edition) => edition.edition_date !== todayDate)
    .map((edition) => ({ ...edition, status: 'draft' }));
}

const FIXTURE_SETS: Record<string, (ctx: SeedContext, set: FixtureSet) => Extra> = {
  // Bootstrap row 40g: the base seed only.
  '40g': () => ({}),

  // ai-news-backend rows.
  'AC-01a': () => ({}),
  'AC-01b': (ctx) => ({ runs: [{ run_date: today(ctx), status: 'running', started_at: ago(ctx, HOUR), ended_at: null }] }),
  'AC-01c': () => ({}),
  'AC-02a': (ctx) => ({
    sources: [
      source('fixture-ok', 'Fixture feed that succeeds', fixtureFeed(ctx, 'ok.xml')),
      source('fixture-http-500', 'Fixture feed answering HTTP 500', failing(ctx, 500, 'fixture-http-500')),
      source('fixture-invalid-xml', 'Fixture feed with invalid XML', fixtureFeed(ctx, 'invalid.xml')),
    ],
    manifest: () => ({
      failing_sources: [
        { source_id: 'fixture-http-500', failure: 'http-500' },
        { source_id: 'fixture-invalid-xml', failure: 'invalid-xml' },
      ],
      ok_source_id: 'fixture-ok',
    }),
  }),
  'AC-02b': (ctx) => ({ adjust: (set) => { for (const s of set.sources) s.feed_url = failing(ctx, 500, s.id); } }),
  'AC-03c': (ctx) => ({ sources: [source('fixture-xxe', 'Fixture feed with an external entity', fixtureFeed(ctx, 'xxe.xml'))] }),
  'AC-03d': (ctx) => ({
    sources: [source('fixture-oversized', 'Fixture feed with an oversized item', fixtureFeed(ctx, 'oversized.xml'))],
    manifest: () => ({ oversized_source_id: 'fixture-oversized' }),
  }),
  'AC-03e': (ctx) => ({ sources: [source('fixture-offsite', 'Fixture feed linking off the feed list', fixtureFeed(ctx, 'offsite.xml'))] }),
  'AC-04': (ctx) => ({ sources: [source('fixture-general', 'Fixture general news feed', fixtureFeed(ctx, 'general.xml'))] }),
  '220-AC-2a': (ctx) => ({ sources: [source('github-blog', 'GitHub blog', fixtureFeed(ctx, 'general.xml'))] }),
  '71-AC-1': lobstersSet,
  'AC-05': (ctx) => ({ sources: [source('fixture-categories', 'Fixture feed for the category rules', fixtureFeed(ctx, 'categories.xml'))] }),
  'AC-06': (ctx, set) => {
    // The 7-day window of OD-15 holds 10 representative items, 4 of them in Other; the base
    // items are moved out of the window (8 days back).
    const plan: Category[] = ['other', 'other', 'other', 'other', 'releases', 'releases', 'policy', 'policy', 'business', 'business'];
    return {
      items: plan.map((category, index) =>
        item(src(set, 'techcrunch-ai'), `${ctx.run}-window-${index}`, `${ctx.run}-window-${index} synthetic headline`, category, ago(ctx, (index + 1) * HOUR))),
      adjust: (all) => { for (const row of all.items) if (!row.title.startsWith(ctx.run)) row.published_at = ago(ctx, 8 * DAY); },
    };
  },
  'AC-07a': (ctx) => ({ sources: [source('fixture-same-url', 'Fixture feed with utm variants', fixtureFeed(ctx, 'same-url.xml'))] }),
  'AC-07b': (ctx) => ({
    sources: [
      source('fixture-near-title-a', 'Fixture feed A with a near-identical title', fixtureFeed(ctx, 'near-title-a.xml')),
      source('fixture-near-title-b', 'Fixture feed B with a near-identical title', fixtureFeed(ctx, 'near-title-b.xml')),
    ],
  }),
  'AC-08': (ctx) => ({
    sources: [source('arxiv-cs-ai', 'arXiv cs.AI', fixtureFeed(ctx, 'arxiv.xml', { count: String(ARXIV_SEEDED_FOR_DAY) }), { default_categories: ['research'], ai_only: true })],
    manifest: () => ({
      arxiv_daily_cap: ARXIV_DAILY_CAP_FIXTURE,
      arxiv_day: today(ctx),
      arxiv_seeded_for_day: ARXIV_SEEDED_FOR_DAY,
      arxiv_source_id: 'arxiv-cs-ai',
    }),
  }),
  // Review finding F-S04-1 of backend#3 (S-04 round 1): a copy of a stored item arriving in a
  // later run competes with the stored copy under B-07. Both sets store copy A of
  // <run>-later-copy as a completed run of yesterday left it; today's run delivers copy B.
  // F-S04-1a: B weighs 2 and A 1, and B's copy is the later one, so the weight decides; A's feed
  // also delivers an earlier copy of <run>-kept-copy, whose stored copy is B's: that copy loses.
  // F-S04-1b: equal weights, and B's copy is the earlier one, so the time decides.
  'F-S04-1a': (ctx) => laterRunCopies(ctx, 2, ctx.now),
  'F-S04-1b': (ctx) => laterRunCopies(ctx, 1, new Date(ctx.now.getTime() - 3 * HOUR)),
  'AC-15c': (ctx, set) => ({ items: markedItems(ctx, set, ['-a']) }),
  'AC-15d': (ctx, set) => ({ items: markedItems(ctx, set, ['-a']) }),
  'AC-20a': (ctx, set) => ({ items: markedItems(ctx, set, ['-a', '-b']) }),
  'AC-20b': (ctx, set) => ({ items: markedItems(ctx, set, ['-a', '-b']) }),
  'AC-20c': (ctx, set) => ({ items: markedItems(ctx, set, ['-a']) }),
  'AC-20d': () => ({}),
  'AC-21a': (ctx) => {
    const earlier = new Date(ctx.now.getTime() - 5 * DAY);
    return { runs: [{ run_date: isoDate(earlier), status: 'completed', started_at: earlier.toISOString(), ended_at: earlier.toISOString() }] };
  },
  'AC-22a': (ctx, set) => ({
    items: ['-old-1', '-old-2'].map((suffix) =>
      item(src(set, 'techcrunch-ai'), `${ctx.run}${suffix}`, `${ctx.run}${suffix} synthetic old headline`, 'business', ago(ctx, OLD))),
  }),
  'AC-22b': (ctx) => {
    // The source of these items is no longer in the source configuration.
    const removed: SourceRow = { id: 'removed-source', name: 'Removed source', feed_url: '' };
    return {
      items: ['-removed-source-1', '-removed-source-2'].map((suffix) =>
        item(removed, `${ctx.run}${suffix}`, `${ctx.run}${suffix} synthetic headline`, 'other', ago(ctx, 2 * HOUR))),
    };
  },
  'AC-22c': (ctx, set) => ({
    items: [
      item(src(set, 'techcrunch-ai'), `${ctx.run}-bookmarked-old`, `${ctx.run}-bookmarked-old synthetic headline`, 'business', ago(ctx, OLD)),
      item(src(set, 'techcrunch-ai'), `${ctx.run}-old`, `${ctx.run}-old synthetic headline`, 'business', ago(ctx, OLD)),
    ],
  }),
  'AC-25': () => ({
    // The frozen validation sample with its labels (fixtures/validation-sample/, S-06; fixture
    // labels until the owner labels a sample, B-25) and the seeded injection and malformed
    // fixtures (fixtures/validation/hostile.json): every fixture record of the set and the
    // sample's sources, read from those files, which the measure command reads (src/measure/).
    manifest: () => fixtureManifest(),
  }),
  'AC-26c': (ctx) => {
    const reddit = redditSource(ctx, 'artificial', { omit: 'admitted' });
    return {
      sources: [reddit],
      items: [item(reddit, `${ctx.run}-reddit-admitted`, `${ctx.run}-reddit-admitted synthetic post`, 'other', ago(ctx, 2 * HOUR),
        { raw: { reddit_id: `${ctx.run}-admitted` } })],
    };
  },
  'AC-27a': (ctx) => ({ sources: [redditSource(ctx, 'artificial')], reddit_credentials_withheld: true }),
  'AC-27c': (ctx) => ({ sources: [redditSource(ctx, 'artificial')], reddit_credentials_withheld: true }),
  // OD-41 in both stored orders (finding F-S07-1 of S-07 round 1): the fixture Reddit post's
  // external page is stored as if by an earlier run, two hours before this run's copies, owned
  // by the Reddit source (reddit-first) or by a feed source of the same weight (feed-first);
  // this run's listing still carries the post and the feed (fixtures/feeds/reddit-shared.xml)
  // carries the same page at the seed time, later than the stored copy.
  'OD-41-reddit-first': (ctx) => od41(ctx, 'reddit'),
  'OD-41-feed-first': (ctx) => od41(ctx, 'feed'),
  'AC-28c': (ctx) => ({ adjust: (set) => { src(set, 'anthropic-news-mirror').feed_url = fixtureFeed(ctx, 'mirror.xml'); } }),
  'AC-28d': (ctx) => ({ adjust: (set) => { src(set, 'anthropic-news-mirror').feed_url = failing(ctx, 503, 'anthropic-news-mirror'); } }),
  // The vendor's own news page (priitkustala/ai-news-backend#41): the mirror row as a page source
  // reading the fixture listing (41-AC-03), the listing after a layout change (41-AC-02), or the
  // listing at an address the fixture robots file disallows (41-AC-04).
  '41-AC-03': (ctx) => pageSet(ctx, 'news.html'),
  '41-AC-02': (ctx) => pageSet(ctx, 'news-changed.html'),
  '41-AC-04': (ctx) => pageSet(ctx, 'blocked/news.html'),
  // A second page source added by one row beside the base sources (priitkustala/ai-news-backend#67).
  'second-page-source': (ctx) => ({
    adjust: (set) => {
      set.sources.push(source('fixture-page-two', 'Fixture Page Two', fixturePage(ctx, 'news-second-source.html'), { source_type: 'page', display_policy: 'title-link' }));
    },
    manifest: () => ({
      page_source_id: 'fixture-page-two',
      page_titles: ['one', 'two', 'three'].map((word, index) => `${ctx.run}-page-two-${index + 1} synthetic AI model note ${word}`),
    }),
  }),

  // The Hacker News reader (priitkustala/ai-news-backend#70): the fixture API's list as top, answering 403
  // or 429 (AC-2a, AC-2b), with item 1001 answering 500 (AC-2d), or with item 1001 at the Reddit post's
  // external address three hours earlier (AC-4, beside the Reddit source and listing of od41); the
  // Lobsters-shaped feed beside it from AC-2 on, answering 503 in AC-2c.
  '70-AC-1': (ctx) => ({ ...hackerNewsSet(ctx, fixtureHackerNews(ctx, 'top'), null), adjust: digestsStored(ctx) }),
  '70-AC-2a': (ctx) => hackerNewsSet(ctx, failing(ctx, 403, 'fixture-hacker-news'), fixtureFeed(ctx, 'lobsters-shaped.xml')),
  '70-AC-2b': (ctx) => hackerNewsSet(ctx, failing(ctx, 429, 'fixture-hacker-news'), fixtureFeed(ctx, 'lobsters-shaped.xml')),
  '70-AC-2c': (ctx) => hackerNewsSet(ctx, fixtureHackerNews(ctx, 'top'), failing(ctx, 503, 'fixture-lobsters-shaped')),
  '70-AC-2d': (ctx) => hackerNewsSet(ctx, fixtureHackerNews(ctx, 'item500'), fixtureFeed(ctx, 'lobsters-shaped.xml')),
  '70-AC-3': (ctx) => hackerNewsSet(ctx, fixtureHackerNews(ctx, 'top'), fixtureFeed(ctx, 'lobsters-shaped.xml')),
  '70-AC-4': (ctx) => hackerNewsSet(ctx, fixtureHackerNews(ctx, 'shared'), fixtureFeed(ctx, 'lobsters-shaped.xml'), [redditSource(ctx, 'artificial')]),

  // Repair round 2 of S-03 (Astra round 1 findings on AC-06's Other share; OD-15, B-06).
  'F-S03-1': (ctx, set) => {
    // Ten representatives in the window ending at the seed time, four in Other; one has no
    // publication time and is in the window by its fetch time. Outside it: future-dated items
    // in Other and elsewhere, and expired ones (by publication time and by fetch time).
    const plan: Category[] = ['other', 'other', 'other', 'other', 'releases', 'releases', 'policy', 'policy', 'business', 'business'];
    const items = windowItems(ctx, set, plan);
    items[9] = { ...items[9], published_at: null, fetched_at: ago(ctx, 2 * HOUR) };
    const tc = src(set, 'techcrunch-ai');
    const outside = (slug: string, category: Category, at: number, fetched?: number) => {
      const row = item(tc, `${ctx.run}-${slug}`, `${ctx.run}-${slug} synthetic headline`, category, ago(ctx, at));
      return fetched === undefined ? row : { ...row, published_at: null, fetched_at: ago(ctx, fetched) };
    };
    return {
      items: [
        ...items,
        outside('future-other-1', 'other', -DAY), outside('future-other-2', 'other', -3 * DAY), outside('future-policy', 'policy', -2 * DAY),
        outside('expired-other', 'other', 8 * DAY), outside('expired-releases', 'releases', 9 * DAY),
        outside('expired-fetched-other', 'other', 0, 8 * DAY),
      ],
      adjust: outOfWindow(ctx),
    };
  },
  'F-S03-2-exact': (ctx, set) => shareWindow(ctx, set, 3, 10),
  'F-S03-2-above': (ctx, set) => shareWindow(ctx, set, 1000, 3333),
  'F-S03-2-below': (ctx, set) => shareWindow(ctx, set, 999, 3333),
  'F-S03-3': (ctx, set) => {
    // AC-06's window plus one more Other item that leaves the 7-day window 40 seconds after
    // the seed time: a share computed when the view is read changes then by itself. The run
    // dates the scenario uses (yesterday and today) are kept free: the stale run moves back.
    const plan: Category[] = ['other', 'other', 'other', 'other', 'releases', 'releases', 'policy', 'policy', 'business', 'business'];
    const leavesAt = new Date(ctx.now.getTime() + 40 * 1000);
    const leaving = item(src(set, 'techcrunch-ai'), `${ctx.run}-leaving`, `${ctx.run}-leaving synthetic headline`, 'other',
      new Date(leavesAt.getTime() - 7 * DAY).toISOString());
    return {
      items: [...windowItems(ctx, set, plan), leaving],
      adjust: (all) => {
        outOfWindow(ctx)(all);
        const stale = new Date(ctx.now.getTime() - 5 * DAY);
        all.runs = [{ run_date: isoDate(stale), status: 'completed', started_at: stale.toISOString(), ended_at: stale.toISOString() }];
      },
      manifest: () => ({ leaves_window_at: leavesAt.toISOString() }),
    };
  },

  // priitkustala/ai-news#108 rows: a permanent redirect within the configured site (B-03).
  '108-AC-01a': (ctx) => redirectCase(ctx, 301, 1, 'case-01a-rd'),
  '108-AC-01b': (ctx) => redirectCase(ctx, 308, 1, 'case-01b-rd'),
  '108-AC-01c': (ctx) => redirectCase(ctx, 301, 2, 'case-01c-rd'),
  '108-AC-03a': (ctx) => redirectCase(ctx, 302, 1, 'case-03a-rd'),
  '108-AC-03b': (ctx) => redirectCase(ctx, 307, 1, 'case-03b-rd'),
  '108-AC-03c': (ctx) => redirectCase(ctx, 301, 1, 'case-03c-rd', { to: 'other' }),
  '108-AC-03d': (ctx) => redirectCase(ctx, 301, 3, 'case-03d-rd'),

  // priitkustala/ai-news#109 rows: a feed summary ends at a sentence (B-09).
  '109-AC-01a': (ctx) => summaryCase(ctx, 'long'),
  '109-AC-02a': (ctx) => summaryCase(ctx, 'short'),
  '109-AC-03a': (ctx) => summaryCase(ctx, 'nosentence'),
  '109-AC-04a': (ctx) => summaryCase(ctx, 'empty'),
  // priitkustala/ai-news#211 rows: the source summary is stored as clean text.
  '211-AC-1a': (ctx) => sourceMarkupCase(ctx, 'numeric'),
  '211-AC-2a': (ctx) => sourceMarkupCase(ctx, 'marks'),
  '211-AC-3a': (ctx) => sourceMarkupCase(ctx, 'plain'),
  '37-AC-01': (ctx) => storedSummaries(ctx),
  // priitkustala/ai-news-backend#55 rows: the article digest. Each set the command reads keeps only its own
  // items, on the synthetic article pages of the fixture server; 55-AC-08 and digests keep the base seed.
  '55-AC-01': (ctx) => digestSet(ctx, ['long']),
  '55-AC-02': (ctx) => digestSet(ctx, ['long', 'long', 'long']),
  '55-AC-03': (ctx) => digestSet(ctx, ['long', 'long']),
  '55-AC-04': (ctx) => digestSet(ctx, ['blocked', 'missing', 'slow', 'short']),
  '55-AC-05': (ctx) => digestSet(ctx, ['long']),
  '55-AC-06': (ctx) => digestSet(ctx, ['long', 'long'], { attempts: { 2: 3 } }),
  '55-AC-07': (ctx) => digestSet(ctx, Array.from({ length: 105 }, () => 'big')),
  '55-AC-08': (ctx) => keptDigest(ctx),
  '55-AC-09': (ctx) => digestSet(ctx, ['marker']),
  '55-AC-10': (ctx) => digestSet(ctx, ['long', 'long'], { nullSummary: [1] }),
  '55-AC-12': (ctx) => digestSet(ctx, ['long', 'long', 'long']),
  // priitkustala/ai-news-backend#88 AC-8: one pending story of a reddit source, whose page is never read.
  '88-AC-08': (ctx) => digestSet(ctx, ['long'], { reddit: true }),
  // priitkustala/ai-news#191 rows: every story of the day gets its digest on that day (DC-1).
  '191-AC-1': (ctx) => digestSet(ctx, Array.from({ length: 150 }, () => 'long')),
  '191-AC-2': (ctx) => digestSet(ctx, Array.from({ length: 10 }, () => 'long'), { attempts: { 2: 1, 4: 1, 6: 1, 8: 1, 10: 1 } }),
  '191-AC-3': (ctx) => digestSet(ctx, Array.from({ length: 6 }, () => 'long')),
  '191-AC-4': (ctx) => digestSet(ctx, ['long', 'long'], { attempts: { 1: 4, 2: 5 } }),
  '191-AC-5': (ctx) => digestSet(ctx, ['long']),
  // priitkustala/ai-news#249 rows: a community story is shown only when its article passes a content review.
  '249-AC-1': (ctx) => communityReviewSet(ctx),
  // priitkustala/ai-news#266 rows: a community story whose article page fails is tried again on later runs.
  '266-AC-1': (ctx) => communityRetrySet(ctx),
  '266-AC-1-once': (ctx) => communityRetryOnceSet(ctx),
  '266-AC-3': (ctx) => communityRetryGoodSet(ctx),
  digests: (ctx) => storedDigests(ctx),
  // priitkustala/ai-news-frontend#77 (PSS-1): a phone page that must never grow wider than the screen.
  'long-words': (ctx) => longWords(ctx),

  // ai-news-frontend rows.
  'AC-03a': (ctx) => ({ sources: [source('fixture-hostile-title', 'Fixture feed with a script title', fixtureFeed(ctx, 'hostile-title.xml'))] }),
  'AC-03b': (ctx) => ({
    sources: [source('fixture-hostile-links', 'Fixture feed with a javascript link', fixtureFeed(ctx, 'hostile-links.xml'))],
    manifest: (set) => ({
      feed_links: [
        ...set.items.map((row) => row.canonical_url),
        ...BASE_FEED_ENTRIES.map((entry) => entry.link),
        `https://hostile.example.com/ai-news-fixture/${ctx.run}-hostile-ok`,
      ],
    }),
  }),
  'AC-09': (ctx, set) => ({
    items: [
      item(src(set, 'openai-news'), `${ctx.run}-release`, `${ctx.run} release headline`, 'releases', ago(ctx, HOUR)),
      item(src(set, 'federal-register-ai'), `${ctx.run}-policy`, `${ctx.run} policy headline`, 'policy', ago(ctx, 2 * HOUR)),
      item(src(set, 'techcrunch-ai'), `${ctx.run}-business`, `${ctx.run} business headline`, 'business', ago(ctx, 3 * HOUR)),
    ],
    manifest: (all) => ({
      items: all.items.map((row) => shown(all, row)),
      last_completed_run_date: lastCompleted(all)?.run_date,
    }),
  }),
  'AC-17': (ctx) => {
    const ended = new Date(ctx.now.getTime() - 30 * HOUR);
    return {
      adjust: (set) => {
        set.runs = [{ run_date: isoDate(ended), status: 'completed', started_at: new Date(ended.getTime() - 5 * 60 * 1000).toISOString(), ended_at: ended.toISOString() }];
      },
      manifest: () => ({ last_completed_at: ended.toISOString() }),
    };
  },
  'AC-21b': () => ({}),
  'AC-10a': (ctx) => {
    const licensed = source('fixture-licensed', 'Fixture licensed source', `${ctx.fixtures}/feeds/fixture-licensed.xml`, { image_policy: 'licensed' });
    return {
      sources: [licensed],
      items: [item(licensed, `${ctx.run}-licensed`, `${ctx.run}-licensed synthetic headline`, 'research', ago(ctx, HOUR),
        { image_url: `${ctx.fixtures}/images/licensed.png?run=${ctx.run}` })],
    };
  },
  'AC-10b': (ctx) => {
    const placeholder = source('fixture-placeholder', 'Fixture placeholder source', `${ctx.fixtures}/feeds/fixture-placeholder.xml`);
    return {
      sources: [placeholder],
      items: [item(placeholder, `${ctx.run}-placeholder`, `${ctx.run}-placeholder synthetic headline`, 'business', ago(ctx, HOUR))],
      manifest: () => ({ source: placeholder.name }),
    };
  },
  'AC-10c': (ctx) => {
    const licensed = source('fixture-licensed', 'Fixture licensed source', `${ctx.fixtures}/feeds/fixture-licensed.xml`, { image_policy: 'licensed' });
    const placeholder = source('fixture-placeholder', 'Fixture placeholder source', `${ctx.fixtures}/feeds/fixture-placeholder.xml`);
    const failedImage = `${ctx.fixtures}/images/fail.png?run=${ctx.run}`;
    return {
      sources: [licensed, placeholder],
      items: [
        item(licensed, `${ctx.run}-failed-image`, `${ctx.run}-failed-image synthetic headline`, 'research', ago(ctx, HOUR), { image_url: failedImage }),
        item(placeholder, `${ctx.run}-placeholder`, `${ctx.run}-placeholder synthetic headline`, 'business', ago(ctx, 2 * HOUR)),
      ],
      manifest: () => ({ failed_image_url: failedImage }),
    };
  },
  'AC-11a': (ctx, set) => threeCategories(ctx, set),
  'AC-11b': (ctx, set) => threeCategories(ctx, set),
  'AC-19': (ctx, set) => ({ items: markedItems(ctx, set, ['-1', '-2']) }),
  'AC-12': (ctx, set) => {
    const article = item(src(set, 'techcrunch-ai'), `${ctx.run}-article`, `${ctx.run} article headline`, 'business', ago(ctx, HOUR));
    // The original address is the fixture publisher page whose body starts with <run>-body.
    article.canonical_url = `${ctx.fixtures}/articles/article.html?run=${ctx.run}`;
    article.id = itemId(article.canonical_url);
    return { items: [article], manifest: (all) => shown(all, article) };
  },
  'AC-13a': (ctx) => ({
    runs: [{ run_date: today(ctx), status: 'completed', started_at: ago(ctx, 2 * HOUR), ended_at: ago(ctx, HOUR) }],
    manifest: (set) => ({
      // The frozen briefing fixture (OD-08: briefing or both): each category in order with its titles.
      briefing: (Object.keys(CATEGORY_NAMES) as Category[])
        .map((category) => ({ category: CATEGORY_NAMES[category], top_titles: set.items.filter((row) => row.category === category).map((row) => row.title) }))
        .filter((entry) => entry.top_titles.length > 0),
    }),
  }),
  'AC-13b': (ctx) => ({
    runs: [{ run_date: today(ctx), status: 'failed', started_at: ago(ctx, 2 * HOUR), ended_at: ago(ctx, HOUR) }],
    manifest: (set) => ({ previous_run_date: lastCompleted(set)?.run_date }),
  }),
  'AC-14a': () => ({}),
  'AC-14b': (ctx, set) => ({ items: markedItems(ctx, set, ['-1']) }),
  'AC-15a': (ctx, set) => ({ items: markedItems(ctx, set, ['']) }),
  'AC-15b': (ctx, set) => ({ items: markedItems(ctx, set, ['']) }),
  'AC-15e': (ctx, set) => ({ items: markedItems(ctx, set, ['']) }),
  'AC-24a': (ctx, set) => ({ items: markedItems(ctx, set, ['']) }),
  'AC-24b': (ctx, set) => ({ items: markedItems(ctx, set, ['']) }),
  'AC-24c': (ctx) => {
    const licensed = source('fixture-licensed', 'Fixture licensed source', `${ctx.fixtures}/feeds/fixture-licensed.xml`, { image_policy: 'licensed' });
    const placeholder = source('fixture-placeholder', 'Fixture placeholder source', `${ctx.fixtures}/feeds/fixture-placeholder.xml`);
    return {
      sources: [licensed, placeholder],
      items: [
        item(licensed, `${ctx.run}-licensed`, `${ctx.run}-licensed synthetic headline`, 'research', ago(ctx, HOUR),
          { image_url: `${ctx.fixtures}/images/licensed.png?run=${ctx.run}` }),
        item(placeholder, `${ctx.run}-placeholder`, `${ctx.run}-placeholder synthetic headline`, 'business', ago(ctx, 2 * HOUR)),
      ],
      manifest: (set) => {
        const withImage = set.items.filter((row) => withPolicy(set, row) !== 'placeholder' && row.image_url);
        return { image_count: withImage.length, placeholder_count: set.items.length - withImage.length };
      },
    };
  },
  'AC-16a': (ctx, set) => {
    const [row] = markedItems(ctx, set, ['']);
    return { items: [row], manifest: () => ({ title: row.title, summary: row.summary }) };
  },
  'AC-16b': (ctx, set) => ({
    items: markedItems(ctx, set, ['']),
    manifest: (all) => ({
      item_count: all.items.length,
      non_licensed_count: all.items.filter((row) => withPolicy(all, row) !== 'licensed').length,
    }),
  }),
  'AC-16c': (ctx, set) => {
    const [row] = markedItems(ctx, set, ['']);
    return { items: [row], manifest: (all) => shown(all, row) };
  },
  'AC-18a': (ctx, set) => ({ items: markedItems(ctx, set, ['-1', '-2']) }),
  'AC-18b': (ctx, set) => ({ items: markedItems(ctx, set, ['-1', '-2']) }),
  'AC-26a': (ctx) => ({
    sources: [redditSource(ctx, 'artificial')],
    manifest: () => ({
      community: 'r/artificial',
      author: `fixture-author-${ctx.run}`,
      post_url: `https://www.reddit.com/r/artificial/comments/${ctx.run}/admitted/`,
      external_url: `https://external.example.com/ai-news-fixture/${ctx.run}-reddit-admitted`,
    }),
  }),
  'AC-26b': (ctx) => ({
    sources: [redditSource(ctx, 'artificial')],
    manifest: (set) => ({
      feed_titles: [...set.items.map((row) => row.title), ...BASE_FEED_ENTRIES.map((entry) => entry.title), `${ctx.run}-reddit-admitted synthetic post`],
    }),
  }),
  'AC-26d': (ctx) => {
    const reddit = redditSource(ctx, 'artificial');
    const ended = new Date(ctx.now.getTime() - 30 * HOUR);
    return {
      sources: [reddit],
      items: [item(reddit, `${ctx.run}-reddit`, `${ctx.run}-reddit synthetic post`, 'other', ago(ctx, 31 * HOUR))],
      adjust: (set) => {
        set.runs = [{ run_date: isoDate(ended), status: 'completed', started_at: new Date(ended.getTime() - 5 * 60 * 1000).toISOString(), ended_at: ended.toISOString() }];
      },
    };
  },
  'AC-26e': (ctx) => {
    const empty = `empty-${ctx.run}`;
    return {
      sources: [redditSource(ctx, empty, { omit: 'admitted' }), redditSource(ctx, 'artificial')],
      manifest: (set) => ({
        feed_titles: [...set.items.map((row) => row.title), ...BASE_FEED_ENTRIES.map((entry) => entry.title), `${ctx.run}-reddit-admitted synthetic post`],
        feed_communities: ['r/artificial'],
      }),
    };
  },
  'AC-26f': (ctx) => ({
    sources: [redditSource(ctx, 'artificial')],
    manifest: () => ({ community: 'r/artificial', author: `fixture-author-${ctx.run}` }),
  }),
  'AC-27b': (ctx) => ({ sources: [redditSource(ctx, 'artificial')], reddit_credentials_withheld: true }),
  'AC-28a': (ctx) => ({
    adjust: (set) => { src(set, 'anthropic-news-mirror').feed_url = fixtureFeed(ctx, 'mirror.xml'); },
    manifest: () => ({
      mirror_items: [1, 2].map((n) => ({ title: `${ctx.run}-mirror-${n} synthetic announcement`, source: 'Anthropic News', published_at: ctx.now.toISOString() })),
    }),
  }),
  'AC-28b': (ctx) => ({
    adjust: (set) => { src(set, 'anthropic-news-mirror').feed_url = fixtureFeed(ctx, 'mirror.xml'); },
    manifest: () => ({ mirror_titles: [1, 2].map((n) => `${ctx.run}-mirror-${n} synthetic announcement`) }),
  }),
  // priitkustala/ai-news#210 (CARD-1): the two card shapes the owner saw, and a story without a digest.
  'card-text': (ctx) => storedCardText(ctx),
  // priitkustala/ai-news#213 (ED-1): one dated Radarnik edition a day, shown from publish_time of the settings row.
  'radarnik-edition': (ctx) => ({ editions: radarnikEditions(ctx) }),
  // priitkustala/ai-news#304 (DDB-4): yesterday approved, today and tomorrow drafts; the drafts are seeded because
  // the draft command is not relayed (D-1).
  'debrief-day': (ctx) => {
    const editions = debriefDayEditions(ctx);
    return { editions, manifest: () => ({ editions: editions.map((e) => ({ edition_date: e.edition_date, status: e.status })) }) };
  },
  // priitkustala/ai-news#304, the added scope: yesterday and tomorrow drafts, no edition today; the draft of
  // yesterday is past its draft_time and published, the draft of tomorrow is not.
  'debrief-noon': (ctx) => {
    const editions = debriefNoonEditions(ctx);
    return { editions, manifest: () => ({ editions: editions.map((e) => ({ edition_date: e.edition_date, status: e.status })) }) };
  },
  // priitkustala/ai-news#299 (SFB-1): sources to switch off on the Feed tab, two of them MIT sources.
  'source-filter': (ctx) => sourceFilter(ctx),
  // priitkustala/ai-news#299 (SFB-1, SF-07): source-filter and a source that was not in its feed.
  'source-filter-later': (ctx) => sourceFilterLater(ctx),
};

// card-text (priitkustala/ai-news#210, Scope 3, for the frontend's scenarios): the base seed and three
// items of the source fixture-card-text, published 10, 20 and 30 minutes ago. A: a long source summary
// holding the entity text &#8217; four times, and a feed-only digest in three sentences ending ` [...]`
// (row 775). B: a source summary holding a footnote mark \1\ and a run of 40 hyphens, and a shorter
// digest in two sentences. C: no digest, a source summary in three sentences.
function storedCardText(ctx: SeedContext): Extra {
  const summaries = [
    [
      'An invented federal agency published a synthetic notice on how it will treat AI tools that help its staff sort the public comments on a proposed rule.',
      'The agency&#8217;s notice says the tools only group comments by topic and never decide what a comment means, and that a named official reads every group.',
      'Commenters asked how the agency&#8217;s staff would check that no comment is lost when the tools group thousands of letters that repeat the same text.',
      'The notice answers that a sample of each group is read in full, and that the agency&#8217;s auditors compare the counts of the tools with a manual count.',
      'A fictional trade group asked that the agency&#8217;s records of each grouping be kept for as long as the rule stays in force, so later readers can follow it.',
    ].join(' '),
    [
      'A fictional standards body asked for comments on a synthetic guide to testing the AI systems that public services use.\\1\\',
      'The guide lists checks for bias, safety and record keeping, and asks each agency to publish the results of its tests once a year.',
      'Comments are open for sixty days. ----------------------------------------',
    ].join(' '),
    [
      'An invented city library lent small AI reading helpers to its fictional members for one synthetic month.',
      'Members said the helpers read short texts aloud and explained hard words, but often lost their place in longer books.',
      'The library will decide in the spring whether to buy more of them.',
    ].join(' '),
  ];
  const digests = [
    [
      'An invented federal agency set out how its staff may use AI tools to sort the public comments on a proposed rule, with a named official reading each group.',
      'The tools only group comments by topic, and a sample of every group is read in full before the agency writes any summary of what the commenters said.',
      'Auditors compare the counts of the tools with a manual count each month, and a fictional trade group asked that the records be kept for [...]',
    ].join(' '),
    [
      'A fictional standards body proposed a synthetic guide to testing the AI systems of public services.',
      'Each agency would test its systems for bias, safety and record keeping and publish the results once a year.',
    ].join(' '),
    null,
  ];
  const stored = source('fixture-card-text', 'Fixture card text', fixtureFeed(ctx, 'ok.xml'));
  const categories: Category[] = ['policy', 'policy', 'other'];
  const items = summaries.map((summary, index): ItemRow => ({
    ...item(stored, `${ctx.run}-card-${index + 1}`, `${ctx.run}-card-${index + 1}`, categories[index], ago(ctx, (index + 1) * 10 * MINUTE), { summary }),
    digest: digests[index],
  }));
  return {
    sources: [stored],
    items,
    manifest: () => ({
      ids: items.map((row) => row.id),
      summary_lengths: summaries.map((summary) => summary.length),
      digest_lengths: digests.map((digest) => (digest === null ? null : digest.length)),
    }),
  };
}

// The stories of a source-filter set as the frontend's scenarios read them: id, title, the name the story
// shows (source_name) and the category.
function sourceFilterStories(set: FixtureSet, items: ItemRow[]) {
  return items.map((row) => ({ id: row.id, title: row.title, source_name: nameOf(set, row.source_id), category: row.category }));
}

// source-filter (priitkustala/ai-news#299, for the frontend's scenarios of the source filter and SF-04 and SF-05 of
// SFB-2): the base seed, the sources MIT News AI topic and MIT Technology Review AI named as config/sources.json
// names them, and stories titled `<run>-sf-<key>`, published 10 to 80 minutes ago. Research stories come from
// the two MIT sources only (the base seed holds none); OpenAI News and TechCrunch AI get a story each in another
// category; `bookmark_id` names the story of MIT News AI topic the bookmark scenario bookmarks. An approved edition
// of yesterday (the date in the run clock zone) holds a story of MIT News AI topic and one of OpenAI News.
function sourceFilter(ctx: SeedContext): Extra & Required<Pick<Extra, 'sources' | 'items' | 'manifest'>> {
  const mitNews = source('mit-news-ai', 'MIT News AI topic', fixtureFeed(ctx, 'ok.xml'));
  const mitReview = source('mit-technology-review-ai', 'MIT Technology Review AI', fixtureFeed(ctx, 'ok.xml'));
  const story = (from: SourceRow, key: string, category: Category, index: number) =>
    item(from, `${ctx.run}-sf-${key}`, `${ctx.run}-sf-${key} synthetic ${category} headline`, category, ago(ctx, (index + 1) * 10 * MINUTE));
  const bookmark = story(mitNews, 'mit-news-bookmark', 'research', 2);
  const own = [
    story(mitNews, 'mit-news-research', 'research', 0),
    story(mitNews, 'mit-news-releases', 'releases', 1),
    bookmark,
    story(mitReview, 'mit-review-research', 'research', 3),
    story(mitReview, 'mit-review-business', 'business', 4),
  ];
  const editionStories: [string, Category][] = [[mitNews.name, 'research'], ['OpenAI News', 'releases']];
  const edition: EditionRow = {
    edition_date: editionDay(ctx, -1),
    status: 'approved',
    ticker_lines: [`${ctx.run} synthetic source-filter ticker line`],
    stories: editionStories.map(([sourceName, category], index) => ({
      position: index + 1,
      title: `${ctx.run} source-filter edition story ${index + 1}: synthetic ${category} headline`,
      category,
      what_happened: `Synthetic account of what happened in source-filter edition story ${index + 1}.`,
      why_it_matters: `Synthetic reason why source-filter edition story ${index + 1} matters.`,
      your_move: `Synthetic next step after source-filter edition story ${index + 1}.`,
      source_name: sourceName,
      original_url: `https://edition.example.test/${ctx.run}/source-filter-${index + 1}`,
      published_on: editionDay(ctx, -1),
      reading_minutes: 2,
    })),
  };
  return {
    sources: [mitNews, mitReview],
    items: own,
    editions: [edition],
    adjust: (set) => {
      set.items.push(story(src(set, 'openai-news'), 'openai-releases', 'releases', 5), story(src(set, 'techcrunch-ai'), 'techcrunch-business', 'business', 6));
    },
    manifest: (set) => ({
      stories: sourceFilterStories(set, set.items.filter((row) => row.title.startsWith(`${ctx.run}-sf-`))),
      bookmark_id: bookmark.id,
      edition: { edition_date: edition.edition_date, stories: edition.stories.map((s) => ({ title: s.title, source_name: s.source_name })) },
    }),
  };
}

// source-filter-later (priitkustala/ai-news#299, SF-07): source-filter and the source EU AI Act Newsletter, which no
// story of source-filter's feed shows, with two Policy stories titled `<run>-sf-later-<n>`, published 5 and 15
// minutes ago. Seeded after source-filter, the feed then holds every story it held and the new source's two.
function sourceFilterLater(ctx: SeedContext): Extra {
  const base = sourceFilter(ctx);
  const later = source('eu-ai-act-newsletter', 'EU AI Act Newsletter', fixtureFeed(ctx, 'ok.xml'));
  const items = [1, 2].map((n) =>
    item(later, `${ctx.run}-sf-later-${n}`, `${ctx.run}-sf-later-${n} synthetic policy headline`, 'policy', ago(ctx, (2 * n - 1) * 5 * MINUTE)));
  return {
    ...base,
    sources: [...base.sources, later],
    items: [...base.items, ...items],
    manifest: (set) => ({ ...base.manifest(set), later_source_name: later.name, later_stories: sourceFilterStories(set, items) }),
  };
}

// Window items on TechCrunch AI titled `<run>-window-<n>`, one per category of the plan, an
// hour or less apart inside the 7-day window ending at the seed time.
function windowItems(ctx: SeedContext, set: FixtureSet, plan: Category[]): ItemRow[] {
  const step = Math.min(HOUR, Math.floor((6 * DAY) / plan.length));
  return plan.map((category, index) =>
    item(src(set, 'techcrunch-ai'), `${ctx.run}-window-${index}`, `${ctx.run}-window-${index} synthetic headline`, category, ago(ctx, (index + 1) * step)));
}

// Moves the base items out of the window (8 days back), as AC-06 does.
function outOfWindow(ctx: SeedContext): (set: FixtureSet) => void {
  return (set) => { for (const row of set.items) if (!row.title.startsWith(ctx.run)) row.published_at = ago(ctx, 8 * DAY); };
}

// F-S03-2: a window of `total` representatives, `other` of them in Other.
function shareWindow(ctx: SeedContext, set: FixtureSet, other: number, total: number): Extra {
  const plan = Array.from({ length: total }, (_, index): Category => (index < other ? 'other' : 'business'));
  return { items: windowItems(ctx, set, plan), adjust: outOfWindow(ctx), manifest: () => ({ window_other: other, window_items: total }) };
}

// AC-11: items in three categories and none in Research today: the base items outside
// Releases, Policy and Business are moved out of today.
function threeCategories(ctx: SeedContext, set: FixtureSet): Extra {
  const items = [
    item(src(set, 'openai-news'), `${ctx.run}-release`, `${ctx.run} release headline`, 'releases', ago(ctx, HOUR)),
    item(src(set, 'federal-register-ai'), `${ctx.run}-policy-1`, `${ctx.run} policy headline one`, 'policy', ago(ctx, 2 * HOUR)),
    item(src(set, 'federal-register-ai'), `${ctx.run}-policy-2`, `${ctx.run} policy headline two`, 'policy', ago(ctx, 3 * HOUR)),
    item(src(set, 'techcrunch-ai'), `${ctx.run}-business`, `${ctx.run} business headline`, 'business', ago(ctx, 4 * HOUR)),
  ];
  return {
    items,
    adjust: (all) => { all.items = all.items.filter((row) => ['releases', 'policy', 'business'].includes(row.category)); },
    manifest: (all) => ({ policy_titles: all.items.filter((row) => row.category === 'policy').map((row) => row.title) }),
  };
}

// The sets of priitkustala/ai-news#108 (above): the fixture feed that succeeds and one case source
// addressed at the fixture server's /redirect route, which answers `status` `hops` times before
// ok.xml with the run marker followed by `id` (so the case's items differ from the ok source's)
// and target=`id`. The id has three words, so its items' titles are not near-identical to the
// ok source's (B-07).
function redirectCase(ctx: SeedContext, status: number, hops: number, id: string, extra: Record<string, string> = {}): Extra {
  const query = new URLSearchParams({ run: ctx.run, at: ctx.now.toISOString(), ...extra });
  const caseSource = source('fixture-redirect', `Fixture feed answering HTTP ${status} ${hops} times`,
    `${ctx.fixtures}/redirect/${status}/${hops}/${id}?${query}`);
  return {
    sources: [source('fixture-ok', 'Fixture feed that succeeds', fixtureFeed(ctx, 'ok.xml')), caseSource],
    manifest: () => ({ case_source_id: caseSource.id, case_id: id, ok_source_id: 'fixture-ok' }),
  };
}

// The sets of priitkustala/ai-news#109 (above): the fixture feed with summaries of four lengths as the
// feed-summary source fixture-summary, and the mirror shaped feed as anthropic-news-mirror (title-link,
// as in AC-28c); `marker` is the case the row reads (long, short, nosentence, empty).
function summaryCase(ctx: SeedContext, marker: string): Extra {
  const summary = source('fixture-summary', 'Fixture feed with summaries of four lengths', fixtureFeed(ctx, 'summary-cut.xml'));
  return {
    sources: [summary],
    adjust: (set) => { src(set, 'anthropic-news-mirror').feed_url = fixtureFeed(ctx, 'mirror.xml'); },
    manifest: () => ({ summary_source_id: summary.id, mirror_source_id: 'anthropic-news-mirror', case_marker: marker }),
  };
}

// The sets of priitkustala/ai-news#211 (above): the fixture feed with source markup as the feed-summary
// source fixture-source-markup, and the mirror shaped feed as anthropic-news-mirror (title-link, as in
// AC-28c); `marker` is the case the row reads (numeric, which reads named too, marks, plain).
function sourceMarkupCase(ctx: SeedContext, marker: string): Extra {
  const markup = source('fixture-source-markup', 'Fixture feed with source markup', fixtureFeed(ctx, 'source-markup.xml'));
  return {
    sources: [markup],
    adjust: (set) => { src(set, 'anthropic-news-mirror').feed_url = fixtureFeed(ctx, 'mirror.xml'); },
    manifest: () => ({ markup_source_id: markup.id, mirror_source_id: 'anthropic-news-mirror', case_marker: marker }),
  };
}

// The set of priitkustala/ai-news-backend#37 (above): stored summaries a host script may fill. The
// feed-summary source fixture-stored-summaries on stored-summaries.xml, whose copies are 4 hours old,
// and six stored items of that source: a null, an empty, a 12-character and a 200-character summary,
// and two items without one that the feed delivers again, earlier than the stored copies at the same
// weight, so that the copy wins (B-07): <run>-model-kept with no summary and <run>-feed-wins with the
// 100 characters of FEED_TEXT_100.
function storedSummaries(ctx: SeedContext): Extra {
  const FEED_TEXT_100 = 'Synthetic fixture text: an invented lab reports a safety review of its AI model ahead of its launch.';
  const LONG_SUMMARY = 'Synthetic stored summary: an invented operator reports that its AI data centre used less power this quarter, and it plans to publish the figures in a short fixture note that no real outlet ever wrote.';
  const at = new Date(Math.floor((ctx.now.getTime() - 4 * HOUR) / 1000) * 1000);
  const stored = source('fixture-stored-summaries', 'Fixture feed of stored summaries', fixtureFeed(ctx, 'stored-summaries.xml', { at: at.toISOString() }));
  const cases: [string, string, string | null][] = [
    ['sum-null', 'synthetic brief on an AI chip roadmap', null],
    ['sum-empty', 'synthetic memo on AI benchmark results', ''],
    ['sum-short', 'synthetic digest of an AI coding assistant update', 'Twelve chars'],
    ['sum-long', 'synthetic report on AI data centre power use', LONG_SUMMARY],
    ['model-kept', 'synthetic note on an AI model card', null],
    ['feed-wins', 'synthetic note on an AI safety review', null],
  ];
  const items = cases.map(([slug, words, summary], index) =>
    item(stored, `${ctx.run}-${slug}`, `${ctx.run}-${slug} ${words}`, 'releases', ago(ctx, (index + 1) * 10 * 60 * 1000), { summary }));
  return {
    sources: [stored],
    items,
    manifest: () => ({
      source_id: stored.id,
      ids: Object.fromEntries(cases.map(([slug], index) => [slug, items[index].id])),
      long_summary_length: LONG_SUMMARY.length,
      feed_text_100: FEED_TEXT_100,
    }),
  };
}

// The sets of priitkustala/ai-news-backend#55 (above): the article digest. The feed-summary source
// fixture-digest with one item per kind, each linking to the synthetic article page
// /digest-pages/<kind>/<run>-<n>.html of the fixture server (n its position from 1), titled
// <run>-<n> synthetic note on an AI <word> (each matches the AI keyword), in Releases, published n
// minutes ago (the first is the newest), with an invented feed summary. `options` sets the summary of
// the positions in nullSummary to null and the stored attempts of the positions in attempts; with
// reddit, the items' source is the reddit source r/artificial instead (priitkustala/ai-news-backend#88).
// Only the set's own items stay: the base seed's items link to real hosts, and no test reads a real page.
const MINUTE = 60 * 1000;
const DIGEST_WORDS = [
  'chip roadmap', 'tutor', 'weather model', 'robot arm', 'compiler', 'translator', 'dataset', 'benchmark', 'camera',
  'sensor', 'search tool', 'chess engine', 'music tool', 'map service', 'spell checker', 'farm planner', 'tram planner',
  'library index', 'drug screen', 'code helper', 'image filter', 'speech tool', 'traffic study', 'energy forecast',
  'quiz maker', 'recipe planner', 'garden guide', 'bird counter', 'ship router', 'sales report', 'news reader',
  'text checker', 'lab notebook', 'data cleaner', 'grid planner', 'flight study', 'shop assistant', 'museum guide',
  'tax helper', 'rail study', 'water model', 'school planner', 'sports study', 'film editor', 'stock counter',
];
type DigestOptions = { nullSummary?: number[]; attempts?: Record<number, number>; reddit?: boolean };

// 71-AC-1 (priitkustala/ai-news-backend#71): the source row lobsters-ai on its fixture feed of five stories
// (the three first hold an AI keyword in the title, the last two none), with the items of the base seed
// removed so that the digest has only the ingested items before it. The titles follow the file
// fixtures/feeds/lobsters-ai.xml, {{run}} being the run marker.
const LOBSTERS_TITLES = [
  'an invented lab shares a new machine learning model for tram logs',
  'an invented team tests an LLM for library catalogues',
  'a made-up startup builds an AI helper for garden notes',
  'an invented club reviews a quiet week of garden tools',
  'a made-up town opens a new reading room for tram fans',
];

function lobstersSet(ctx: SeedContext): Extra {
  const lobsters = source('fixture-lobsters-ai', 'Lobsters', fixtureFeed(ctx, 'lobsters-ai.xml'),
    { source_type: 'feed', ai_only: true, default_categories: ['other'], source_weight: 1 });
  return {
    sources: [lobsters],
    adjust: (set) => { set.items = []; },
    manifest: () => ({ source_id: lobsters.id, titles: LOBSTERS_TITLES.map((title, index) => `${ctx.run}-${index + 1} ${title}`) }),
  };
}

// 249-AC-1 (priitkustala/ai-news#249), in the form of lobstersSet: the marked source fixture-community on
// fixtures/feeds/community-review.xml (eight stories) and the unmarked source fixture-plain on
// fixtures/feeds/community-plain.xml (four stories), both AI-only, feed-summary, Other and weight 1, their
// feeds four hours old in whole seconds. Only the set's own sources and items stay, so that no page outside
// the box is asked for. Two items are stored, with no digest: later of fixture-community (published at the
// feeds' time) at the address of later in community-plain.xml, and kept of fixture-plain (published an hour
// ago) at the address of kept in community-review.xml; the ingest then meets a copy of each from the other
// source.
function communityReviewSet(ctx: SeedContext): Extra {
  const at = new Date(Math.floor((ctx.now.getTime() - 4 * HOUR) / 1000) * 1000);
  const fields: Partial<SourceRow> = { source_type: 'feed', ai_only: true, default_categories: ['other'], source_weight: 1 };
  const community = source('fixture-community', 'Fixture community source',
    fixtureFeed(ctx, 'community-review.xml', { at: at.toISOString() }), { ...fields, content_review: true });
  const plain = source('fixture-plain', 'Fixture plain source', fixtureFeed(ctx, 'community-plain.xml', { at: at.toISOString() }), fields);
  const stored = (owner: SourceRow, slug: string, words: string, publishedAt: string): ItemRow => {
    const url = `${ctx.fixtures}/digest-pages/long/${ctx.run}-${slug}.html`;
    return { ...item(owner, `${ctx.run}-${slug}`, `${ctx.run}-${slug} ${words}`, 'other', publishedAt), id: itemId(url), canonical_url: url };
  };
  const items = [
    stored(community, 'later', 'a made-up port authority tests an AI planner for cargo cranes', at.toISOString()),
    stored(plain, 'kept', 'an invented clinic pilots an AI scheduler for night shifts', ago(ctx, HOUR)),
  ];
  return {
    sources: [community, plain],
    items,
    adjust: (set) => {
      set.sources = [community, plain];
      set.items = items;
    },
    manifest: () => ({ community_source_id: community.id, plain_source_id: plain.id }),
  };
}

// 266-AC-1 (priitkustala/ai-news#266), in the form of communityReviewSet: the marked source fixture-community
// on fixtures/feeds/community-retry.xml (once, never, good) and the unmarked source fixture-plain on
// fixtures/feeds/plain-retry.xml (plainfail, plaingood), with the fields of 249-AC-1. Only the set's own
// sources stay and no item is stored, so that no page outside the box is asked for.
function communityRetrySet(ctx: SeedContext): Extra {
  const at = new Date(Math.floor((ctx.now.getTime() - 4 * HOUR) / 1000) * 1000);
  const fields: Partial<SourceRow> = { source_type: 'feed', ai_only: true, default_categories: ['other'], source_weight: 1 };
  const community = source('fixture-community', 'Fixture community source',
    fixtureFeed(ctx, 'community-retry.xml', { at: at.toISOString() }), { ...fields, content_review: true });
  const plain = source('fixture-plain', 'Fixture plain source', fixtureFeed(ctx, 'plain-retry.xml', { at: at.toISOString() }), fields);
  return {
    sources: [community, plain],
    adjust: (set) => {
      set.sources = [community, plain];
      set.items = [];
    },
    manifest: () => ({ community_source_id: community.id, plain_source_id: plain.id }),
  };
}

// 266-AC-1-once (priitkustala/ai-news#266), in the form of communityRetrySet: only the marked source
// fixture-community on fixtures/feeds/community-once.xml (once, good), so that once is the only story of
// the run whose page fails. Only the set's own source stays and no item is stored.
function communityRetryOnceSet(ctx: SeedContext): Extra {
  const at = new Date(Math.floor((ctx.now.getTime() - 4 * HOUR) / 1000) * 1000);
  const fields: Partial<SourceRow> = { source_type: 'feed', ai_only: true, default_categories: ['other'], source_weight: 1 };
  const community = source('fixture-community', 'Fixture community source',
    fixtureFeed(ctx, 'community-once.xml', { at: at.toISOString() }), { ...fields, content_review: true });
  return {
    sources: [community],
    adjust: (set) => {
      set.sources = [community];
      set.items = [];
    },
    manifest: () => ({ community_source_id: community.id }),
  };
}

// 266-AC-3 (priitkustala/ai-news#266), in the form of communityRetrySet: the marked source fixture-community
// on fixtures/feeds/community-good.xml (good) and the unmarked source fixture-plain on
// fixtures/feeds/plain-retry.xml (plainfail, plaingood), so that no story of the marked source has a page
// that fails. Only the set's own sources stay and no item is stored.
function communityRetryGoodSet(ctx: SeedContext): Extra {
  const at = new Date(Math.floor((ctx.now.getTime() - 4 * HOUR) / 1000) * 1000);
  const fields: Partial<SourceRow> = { source_type: 'feed', ai_only: true, default_categories: ['other'], source_weight: 1 };
  const community = source('fixture-community', 'Fixture community source',
    fixtureFeed(ctx, 'community-good.xml', { at: at.toISOString() }), { ...fields, content_review: true });
  const plain = source('fixture-plain', 'Fixture plain source', fixtureFeed(ctx, 'plain-retry.xml', { at: at.toISOString() }), fields);
  return {
    sources: [community, plain],
    adjust: (set) => {
      set.sources = [community, plain];
      set.items = [];
    },
    manifest: () => ({ community_source_id: community.id, plain_source_id: plain.id }),
  };
}

function digestSet(ctx: SeedContext, kinds: string[], options: DigestOptions = {}): Extra {
  const digestSource = options.reddit
    ? redditSource(ctx, 'artificial')
    : source('fixture-digest', 'Fixture digest source', fixtureFeed(ctx, 'ok.xml'), { source_weight: 1 });
  const items = kinds.map((kind, index): ItemRow => {
    const n = index + 1;
    const word = DIGEST_WORDS[index % DIGEST_WORDS.length];
    const summary = options.nullSummary?.includes(n) ? null : `Synthetic feed summary ${n}: an invented team shares a short note about its AI ${word}.`;
    const row = item(digestSource, `${ctx.run}-${n}`, `${ctx.run}-${n} synthetic note on an AI ${word}`, 'releases', ago(ctx, n * MINUTE), { summary });
    row.canonical_url = `${ctx.fixtures}/digest-pages/${kind}/${ctx.run}-${n}.html`;
    row.id = itemId(row.canonical_url);
    const attempts = options.attempts?.[n];
    return attempts === undefined ? row : { ...row, digest_attempts: attempts };
  });
  const own = new Set(items.map((row) => row.id));
  return {
    sources: [digestSource],
    items,
    adjust: (set) => { set.items = set.items.filter((row) => own.has(row.id)); },
    manifest: () => ({ source_id: digestSource.id, ids: items.map((row) => row.id), links: items.map((row) => row.canonical_url) }),
  };
}

// 55-AC-08 (priitkustala/ai-news-backend#55), in the form of storedSummaries: the feed-summary source
// fixture-digest-kept on digest-kept.xml, whose copy is 4 hours old, and the stored item <run>-kept with
// no summary and a stored digest, published 50 minutes ago; the feed delivers the same item earlier at
// the same weight with the 100 characters of FEED_TEXT_100, so the copy wins (B-07). The base seed stays.
function keptDigest(ctx: SeedContext): Extra {
  const FEED_TEXT_100 = 'Synthetic fixture text: an invented team revises its AI digest note with a later summary for a feed.';
  // 708 characters, 5 sentences.
  const DIGEST = [
    'An invented AI lab published a digest tool that turns its own weekly research notes into short summaries for a fictional newsletter.',
    'The lab said the tool works only on the notes that its staff already write, and that every summary is checked by an editor before it goes out.',
    'In a made-up trial of eight weeks, readers of the newsletter opened the summaries more often than the full notes and asked fewer follow-up questions.',
    'The lab plans to share the prompts it used and a small synthetic set of notes, so that other teams can test the same approach on their own material.',
    'A later version will add short charts to each summary if the editors find that they help readers understand the figures in the notes.',
  ].join(' ');
  const at = new Date(Math.floor((ctx.now.getTime() - 4 * HOUR) / 1000) * 1000);
  const kept = source('fixture-digest-kept', 'Fixture feed of a kept digest', fixtureFeed(ctx, 'digest-kept.xml', { at: at.toISOString() }));
  const row: ItemRow = {
    ...item(kept, `${ctx.run}-kept`, `${ctx.run}-kept synthetic note on an AI lab digest`, 'releases', ago(ctx, 50 * MINUTE), { summary: null }),
    digest: DIGEST,
    digest_attempts: 0,
  };
  return { sources: [kept], items: [row], manifest: () => ({ id: row.id, digest: DIGEST, feed_text_100: FEED_TEXT_100 }) };
}

// digests (priitkustala/ai-news-backend#55, Scope 5, for the frontend's scenarios): the base seed and three
// items of the source fixture-digests, published 10, 20 and 30 minutes ago; the first two hold a stored
// digest (699 and 647 characters), the third none.
function storedDigests(ctx: SeedContext): Extra {
  const digests = [
    [
      'An invented hospital group tested an AI scheduling assistant that plans the shifts of nurses across three fictional wards over a busy winter month.',
      'The group said the assistant uses only the rota rules and the leave requests that staff already enter, and that a manager approves every plan.',
      'During the trial the plans left fewer gaps at night, and staff reported that swaps between wards were easier to arrange than before.',
      'The group will publish a short synthetic report on the trial and plans to extend it to two more wards in the spring if the results hold.',
      'Staff representatives in the fictional region welcomed the trial but asked for clear rules on how the assistant treats requests for leave.',
    ].join(' '),
    [
      'An invented software company released an AI code review helper that comments on small changes before a human reviewer reads them.',
      'The company said the helper was trained on synthetic code only, and that it never stores the code of its customers after a review ends.',
      'In a fictional study with four teams, reviews finished faster and fewer simple mistakes reached the main branch of each project.',
      'Reviewers still made every final decision, and the company says the helper is meant to save time rather than replace their judgement.',
      'A free plan for small open source projects is planned for next year, with paid plans for larger teams following later.',
    ].join(' '),
    null,
  ];
  const stored = source('fixture-digests', 'Fixture digests', fixtureFeed(ctx, 'ok.xml'));
  const words = ['hospital rota', 'code review helper', 'weather service'];
  const items = digests.map((digest, index): ItemRow => ({
    ...item(stored, `${ctx.run}-digest-${index + 1}`, `${ctx.run}-digest-${index + 1} synthetic note on an AI ${words[index]}`, 'releases',
      ago(ctx, (index + 1) * 10 * MINUTE)),
    digest,
  }));
  return {
    sources: [stored],
    items,
    manifest: () => ({ ids: items.map((row) => row.id), digest_lengths: digests.map((digest) => (digest === null ? null : digest.length)) }),
  };
}

// The sets of review finding F-S04-1 (above). Feed times are whole seconds, as RFC 822 carries them.
function laterRunCopies(ctx: SeedContext, weightB: number, copyBAt: Date): Extra {
  const second = (date: Date) => new Date(Math.floor(date.getTime() / 1000) * 1000);
  const copyB = second(copyBAt);
  const copyAAt = second(new Date(ctx.now.getTime() - 4 * HOUR));
  const a = source('fixture-later-a', 'Fixture feed A of a later-run copy', fixtureFeed(ctx, 'later-run-a.xml', { at: copyAAt.toISOString() }));
  const b = source('fixture-later-b', 'Fixture feed B of a later-run copy', fixtureFeed(ctx, 'later-run-b.xml', { at: copyB.toISOString() }),
    { source_weight: weightB });
  const stored = item(a, `${ctx.run}-later-copy`, `${ctx.run}-later-copy synthetic AI story (copy A)`, 'releases', ago(ctx, HOUR));
  const kept = item(b, `${ctx.run}-kept-copy`, `${ctx.run}-kept-copy synthetic note on model evaluations (copy B)`, 'research', ago(ctx, HOUR));
  const yesterday = new Date(ctx.now.getTime() - DAY);
  return {
    sources: [a, b],
    items: weightB > 1 ? [stored, kept] : [stored],
    runs: [{ run_date: isoDate(yesterday), status: 'completed', started_at: yesterday.toISOString(), ended_at: yesterday.toISOString() }],
    manifest: () => ({
      earlier_run_date: isoDate(yesterday),
      stored_source_id: a.id,
      later_source_id: b.id,
      later_copy_url: stored.canonical_url,
      later_copy_item_id: stored.id,
      later_copy_published_at: copyB.toISOString(),
      ...(weightB > 1 ? { kept_copy_url: kept.canonical_url, kept_copy_item_id: kept.id } : {}),
    }),
  };
}

// priitkustala/ai-news-frontend#77 (PSS-1): the Given of a phone page that must never grow wider than the screen.
// One item in releases and one in research, on a source whose name holds a run of 120 letters with no break point;
// each item title, summary, digest and original address hold such a run too (no space, hyphen, slash or dot in it).
function longWords(ctx: SeedContext): Extra {
  const word = 'x'.repeat(120);
  const stored = source('fixture-long-words', `Fixture${word}`, fixtureFeed(ctx, 'ok.xml'));
  const host = `https://${'x'.repeat(60)}.example.com`;
  const titles = [`${ctx.run}-${word}`, `${ctx.run}-research-${word}`];
  const items = (['releases', 'research'] as Category[]).map((category, index): ItemRow => {
    const slug = `${ctx.run}-long-words-${index + 1}`;
    const url = `${host}/ai-news-fixture/${slug}`;
    return {
      ...item(stored, slug, titles[index], category, ago(ctx, (index + 1) * 10 * MINUTE)),
      id: itemId(url),
      canonical_url: url,
      summary: `Synthetic summary ${word}.`,
      digest: `Synthetic digest ${word}.`,
    };
  });
  return {
    sources: [stored],
    items,
    manifest: () => ({ long_title: titles[0], research_title: titles[1], ids: items.map((row) => row.id) }),
  };
}
