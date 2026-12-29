// The Daily debrief draft's pure rules (priitkustala/ai-news#302, DDB-2; the approved settlement 267 of
// 2026-12-21): the one decoder of the model reply, read once at the boundary, which refuses the whole reply with
// an error naming the field (no default for a required field); the word rule of DDB-1 (a word is a run of
// characters between white space) and the words a reader sees (the ticker lines plus each title and
// what_happened); the reading minutes of a story; the next date of a run date. The range of ticker lines and the
// reading rate are parameters of the settings row (priitkustala/ai-news#304, cfg round 2; Decisions row 2321;
// db/migrations/0028_draft_settings.sql), given by the caller.

export const CATEGORIES = ['releases', 'research', 'policy', 'business', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];
// ticker_lines_min and ticker_lines_max of the settings row.
export type TickerRange = { ticker_lines_min: number; ticker_lines_max: number };

export type DraftStory = {
  n: number;
  title: string;
  category: Category;
  what_happened: string;
  why_it_matters: string;
  your_move: string;
};
export type DraftReply = { ticker_lines: string[]; stories: DraftStory[] };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// A required text: a string that is not empty after trim, returned trimmed.
function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`the reply's ${field} must be a text that is not empty`);
  return value.trim();
}

// One story of the reply: n one of the sent numbers 1 to sent and not seen before, a category of the five, and
// the four texts.
function decodeStory(value: unknown, field: string, sent: number, seen: Set<number>): DraftStory {
  if (!isObject(value)) throw new Error(`the reply's ${field} must be an object`);
  const n = value.n;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > sent) {
    throw new Error(`the reply's ${field}.n must be one of the sent numbers 1 to ${sent}`);
  }
  if (seen.has(n)) throw new Error(`the reply's ${field}.n ${n} names a story twice`);
  seen.add(n);
  const category = CATEGORIES.find((name) => name === value.category);
  if (category === undefined) throw new Error(`the reply's ${field}.category must be one of ${CATEGORIES.join(', ')}`);
  return {
    n,
    title: text(value.title, `${field}.title`),
    category,
    what_happened: text(value.what_happened, `${field}.what_happened`),
    why_it_matters: text(value.why_it_matters, `${field}.why_it_matters`),
    your_move: text(value.your_move, `${field}.your_move`),
  };
}

// The model's reply text read once: a JSON object with ticker_lines_min to ticker_lines_max ticker_lines and at least one story among the
// sent numbers 1 to sent, its texts returned trimmed. Anything else throws an error naming the field; nothing is
// defaulted.
export function decodeReply(content: string, sent: number, range: TickerRange): DraftReply {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    throw new Error(`the reply is not JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  if (!isObject(parsed)) throw new Error('the reply is not a JSON object');
  const ticker = parsed.ticker_lines;
  if (!Array.isArray(ticker) || ticker.length < range.ticker_lines_min || ticker.length > range.ticker_lines_max) {
    throw new Error(`the reply's ticker_lines must hold ${range.ticker_lines_min} to ${range.ticker_lines_max} texts`);
  }
  const stories = parsed.stories;
  if (!Array.isArray(stories) || stories.length === 0) throw new Error("the reply's stories must hold at least one story");
  const seen = new Set<number>();
  return {
    ticker_lines: ticker.map((line, index) => text(line, `ticker_lines[${index}]`)),
    stories: stories.map((story, index) => decodeStory(story, `stories[${index}]`, sent, seen)),
  };
}

// The word rule of DDB-1: a word is a run of characters between white space.
export function wordCount(value: string): number {
  return value.split(/\s+/).filter((word) => word !== '').length;
}

// The words a reader sees: the ticker lines plus each story's title and what_happened.
export function visibleWords(reply: DraftReply): number {
  return wordCount([...reply.ticker_lines, ...reply.stories.flatMap((story) => [story.title, story.what_happened])].join(' '));
}

// The reading minutes of a story: the words of its title and what_happened over reading_words_per_minute of the
// settings row, rounded up, at least 1.
export function readingMinutes(value: string, wordsPerMinute: number): number {
  return Math.max(1, Math.ceil(wordCount(value) / wordsPerMinute));
}

// The next date of a run date (YYYY-MM-DD), over month and year ends.
export function nextDate(runDate: string): string {
  return new Date(Date.parse(`${runDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}
