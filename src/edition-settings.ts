// `edition-settings [--publish HH:MM] [--draft HH:MM] [--zone <zone>] [--word-limit <n>] | --reset`: the settings
// row of the debrief day (priitkustala/ai-news#304, the added scope of 2026-12-25 on no hardcoded values; workspace
// Decisions rows 2321 and 2345; db/migrations/0027_debrief_settings.sql). With no flag it prints the row; a flag
// changes that field first, and --reset sets every field to its column default. It always prints the row as one
// JSON object on the last line, with publish_time and draft_time as HH:MM:SS and word_limit a number: the frontend
// compares its own copy of the four values with this output, so the form is a contract. No visitor reads the row,
// so the command connects as seed does, with the migration role (the table owner, box only). The run clock that
// every seed sets is here too.
import { UsageError } from './env.js';
import { inTransaction, withClient, type Client } from './db.js';
import { runClockZone } from './seed-data.js';

export type EditionSettings = { publish_time: string; draft_time: string; time_zone: string; word_limit: number };

// The changes of one call: each field absent keeps its value; reset sets every field to its column default.
export type SettingsChange =
  | { reset: true }
  | { reset: false; publish_time?: string; draft_time?: string; time_zone?: string; word_limit?: number };

const USAGE = 'edition-settings takes no flag, --reset alone, or any of --publish HH:MM, --draft HH:MM, --zone <zone> and --word-limit <n>, each once.';
const HOUR = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const WHOLE = /^[1-9][0-9]*$/;

// The one schema of the flags: each flag at most once with its value; a missing or malformed value is refused by
// the name of its flag.
const FLAGS: Record<string, (value: string) => Partial<Record<keyof EditionSettings, string | number>>> = {
  '--publish': (value) => ({ publish_time: hour('--publish', value) }),
  '--draft': (value) => ({ draft_time: hour('--draft', value) }),
  '--zone': (value) => ({ time_zone: value }),
  '--word-limit': (value) => {
    if (!WHOLE.test(value) || !Number.isSafeInteger(Number(value))) throw new UsageError(`edition-settings: --word-limit takes a positive whole number, not ${JSON.stringify(value)}.`);
    return { word_limit: Number(value) };
  },
};

function hour(flag: string, value: string): string {
  if (!HOUR.test(value)) throw new UsageError(`edition-settings: ${flag} takes a time as HH:MM, not ${JSON.stringify(value)}.`);
  return value;
}

export function parseSettingsFlags(args: string[]): SettingsChange {
  if (args.length === 1 && args[0] === '--reset') return { reset: true };
  const change: SettingsChange = { reset: false };
  for (let at = 0; at < args.length; at += 2) {
    const read = Object.hasOwn(FLAGS, args[at]) ? FLAGS[args[at]] : undefined;
    if (read === undefined) throw new UsageError(USAGE);
    const value = args[at + 1];
    if (value === undefined || value === '') throw new UsageError(`edition-settings: ${args[at]} takes a value.`);
    const field = read(value);
    if (Object.keys(field).some((key) => key in change)) throw new UsageError(USAGE);
    Object.assign(change, field);
  }
  return change;
}

const ROW = `to_char(publish_time, 'HH24:MI:SS') as publish_time, to_char(draft_time, 'HH24:MI:SS') as draft_time, time_zone, word_limit`;

// The one row, or an error naming it when the statement found none (the migration 0027 inserts it).
function oneRow(rows: EditionSettings[]): EditionSettings {
  if (rows.length !== 1) throw new Error(`app_private.debrief_settings holds ${rows.length} rows; the migration 0027 inserts exactly one.`);
  return rows[0];
}

export async function readSettings(client: Client): Promise<EditionSettings> {
  return oneRow((await client.query<EditionSettings>(`select ${ROW} from app_private.debrief_settings`)).rows);
}

// Every column of the row back to its default: the four printed ones and the parameters of the draft of
// db/migrations/0028_draft_settings.sql, which this command does not print (the four keys are the frontend's contract).
async function resetSettings(client: Client): Promise<EditionSettings> {
  const result = await client.query<EditionSettings>(
    `update app_private.debrief_settings
        set publish_time = default, draft_time = default, time_zone = default, word_limit = default,
            first_start_minutes = default, draft_max_stories = default, completion_token_limit = default,
            ticker_lines_min = default, ticker_lines_max = default, feed_lookback_hours = default,
            reading_words_per_minute = default
      returning ${ROW}`,
  );
  return oneRow(result.rows);
}

// One statement, so the check that the publish hour comes before the draft hour reads both new values.
async function changeSettings(client: Client, change: SettingsChange): Promise<EditionSettings> {
  if (change.reset) return resetSettings(client);
  const result = await client.query<EditionSettings>(
    `update app_private.debrief_settings
        set publish_time = coalesce($1::time, publish_time), draft_time = coalesce($2::time, draft_time),
            time_zone = coalesce($3::text, time_zone), word_limit = coalesce($4::integer, word_limit)
      returning ${ROW}`,
    [change.publish_time ?? null, change.draft_time ?? null, change.time_zone ?? null, change.word_limit ?? null],
  );
  return oneRow(result.rows);
}

export async function editionSettings(change: SettingsChange): Promise<EditionSettings> {
  return withClient('MIGRATION_DATABASE_URL', async (client) => {
    if (!change.reset && Object.keys(change).length === 1) return readSettings(client);
    return changeSettings(client, change);
  });
}

// The run clock of every seed: the defaults of every column but the zone (the parameters of the draft included), and the fixed-offset zone in which the
// seed instant is the seed hour offset after the publish hour (runClockZone). Returns the zone the seed dates
// its editions in.
export async function setRunClock(client: Client, now: Date): Promise<string> {
  return inTransaction(client, async () => {
    const defaults = await resetSettings(client);
    const zone = runClockZone(defaults.publish_time, now);
    await client.query('update app_private.debrief_settings set time_zone = $1', [zone]);
    return zone;
  });
}
