// The settings of the debrief day (priitkustala/ai-news#304, the added scope of 2026-12-25 on no hardcoded values;
// workspace Decisions rows 2321 and 2345): the publish hour of an approved edition, the hour a draft goes out, the
// time zone of both and the word limit of an approval stand in one settings row, and the scenarios compute every
// hour, zone, limit and date from it. No visitor reads the row (no view, no grant), so the scenarios read it by
// the backend command edition-settings, the way the seed helper calls seed. Every seed sets the run clock (the
// zone of the row), so a scenario reads the row after its seed.
import { lastJsonObject, runBackend, type CommandResult } from './backend';
import { jobSql } from './job-sql';

export type EditionSettings = { publish_time: string; draft_time: string; time_zone: string; word_limit: number };

const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$/;
const DAY_MS = 24 * 60 * 60 * 1000;

function causeOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// The one schema of the printed row: every field is required, and a missing or malformed one is refused by name.
export function parseEditionSettings(row: Record<string, unknown> | undefined): EditionSettings {
  if (row === undefined) throw new Error('edition-settings printed no JSON object as its last line.');
  const text = (name: keyof EditionSettings): string => {
    const value = row[name];
    if (typeof value !== 'string' || value === '') {
      throw new Error(`edition-settings: ${name} is missing or not a text (got ${JSON.stringify(value)}).`);
    }
    return value;
  };
  const time = (name: 'publish_time' | 'draft_time'): string => {
    const value = text(name);
    if (!TIME.test(value)) throw new Error(`edition-settings: ${name} is not HH:MM:SS (got ${JSON.stringify(value)}).`);
    return value;
  };
  const timeZone = text('time_zone');
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone });
  } catch (error) {
    throw new Error(`edition-settings: time_zone ${JSON.stringify(timeZone)} is not a time zone (${causeOf(error)}).`);
  }
  const limit = row.word_limit;
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit <= 0) {
    throw new Error(`edition-settings: word_limit is missing or not a positive whole number (got ${JSON.stringify(limit)}).`);
  }
  return { publish_time: time('publish_time'), draft_time: time('draft_time'), time_zone: timeZone, word_limit: limit };
}

// The command edition-settings with the given flags (none prints the row; --publish, --draft, --zone, --word-limit
// and --reset change it), its exit code and output left to the scenario.
export function editionSettingsCommand(flags: string[] = []): CommandResult {
  return runBackend(['edition-settings', ...flags]);
}

// The row as the command prints it with no flag; a command that fails fails the scenario in set-up.
export function editionSettings(): EditionSettings {
  const result = editionSettingsCommand();
  if (result.exitCode !== 0) {
    throw new Error(`The command edition-settings could not read the settings (exit ${result.exitCode}): ${result.stderr.trim()}`);
  }
  return parseEditionSettings(lastJsonObject(result.stdout));
}

// The date (YYYY-MM-DD) in time_zone of an instant, moved by whole days; the seed dates its editions so.
export function zoneDay(settings: EditionSettings, offset: number, at: Date = new Date()): string {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: settings.time_zone }).format(at);
  return new Date(Date.parse(`${day}T00:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);
}

// A time of the row as HH:MM, the form the messages show.
export function hourOf(time: string): string {
  return time.slice(0, 5);
}

// The local wall time of an instant in time_zone, as milliseconds of the same wall time read as UTC.
function wallTime(timeZone: string, instant: number): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((p) => p.type === type);
    if (found === undefined) throw new Error(`wallTime: the zone ${timeZone} gave no ${type}.`);
    return Number(found.value);
  };
  return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'));
}

// The instant of a time (HH:MM:SS) of a date in time_zone; the second pass settles a change of the zone's offset.
export function instantOf(settings: EditionSettings, date: string, time: string): Date {
  const wall = Date.parse(`${date}T${time}Z`);
  if (Number.isNaN(wall)) throw new Error(`instantOf: ${date} ${time} is not a date and a time.`);
  const first = wall - (wallTime(settings.time_zone, wall) - wall);
  return new Date(wall - (wallTime(settings.time_zone, first) - first));
}

// The parameters of the job's draft in the settings row (priitkustala/ai-news#304, cfg round 2, finding F-304-CFG-1;
// db/migrations/0028_draft_settings.sql), read as the job role the way the job reads them (the row is not printed by
// edition-settings, whose four keys are the frontend's contract).
export type DraftSettings = {
  first_start_minutes: number;
  draft_max_stories: number;
  completion_token_limit: number;
  ticker_lines_min: number;
  ticker_lines_max: number;
  feed_lookback_hours: number;
  reading_words_per_minute: number;
};
const DRAFT_FIELDS: (keyof DraftSettings)[] = [
  'first_start_minutes', 'draft_max_stories', 'completion_token_limit', 'ticker_lines_min', 'ticker_lines_max',
  'feed_lookback_hours', 'reading_words_per_minute',
];

// The one schema of the draft parameters: each a positive whole number, a missing or malformed one refused by name.
export function parseDraftSettings(row: Record<string, unknown> | undefined): DraftSettings {
  if (row === undefined) throw new Error('app_private.debrief_settings() gave no row of the draft parameters.');
  const settings = {} as DraftSettings;
  for (const name of DRAFT_FIELDS) {
    const value = row[name];
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`draft settings: ${name} is missing or not a positive whole number (got ${JSON.stringify(value)}).`);
    }
    settings[name] = value;
  }
  return settings;
}

// The draft parameters as the job role reads them; a failed read fails the scenario in set-up.
export async function draftSettings(): Promise<DraftSettings> {
  const result = await jobSql(`select ${DRAFT_FIELDS.join(', ')} from app_private.debrief_settings()`);
  if (result.error !== undefined) throw new Error(`The job role could not read the draft settings: ${result.error}`);
  if (result.rows.length !== 1) throw new Error(`app_private.debrief_settings() gave ${result.rows.length} rows, not one.`);
  return parseDraftSettings(result.rows[0]);
}
