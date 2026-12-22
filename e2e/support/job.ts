// The job's published interface: the `ingest` command with a run date, `--dry-run` and
// `--runner` (Locked, Architecture; priitkustala/ai-news-backend#86), the seed of the local test environment (Locked, Local test
// environment), the measurement script (AC-25; its --sample-dir option and the draw of a
// sample folder, priitkustala/ai-news#75) and the repository scan (AC-20).
// Output shapes: tests/README-testids.md, Named commands and outputs.
import { lastJsonObject, runBackend, type CommandResult } from './backend';

export type SourceError = { source_id: string; error: string };
export type Rejected = { source_id: string; reason: string };
export type JobRequest = { source_id: string; source_type: string; host: string };
export type RunReport = {
  run_id?: string;
  run_date?: string;
  status?: string;
  dry_run?: boolean;
  fetched_count?: number;
  processed_count?: number;
  item_count?: number;
  source_errors?: SourceError[];
  rejected?: Rejected[];
  requests?: JobRequest[];
};

export type IngestResult = CommandResult & { report: RunReport | undefined; log: string };

// runner (priitkustala/ai-news-backend#86): passes --runner with its value; absent, the command's default (cloud).
export function ingest(runDate: string, options: { dryRun?: boolean; runner?: string } = {}): IngestResult {
  const args = ['ingest', runDate, ...(options.dryRun ? ['--dry-run'] : []), ...(options.runner === undefined ? [] : ['--runner', options.runner])];
  const result = runBackend(args);
  return {
    ...result,
    report: lastJsonObject(result.stdout) as RunReport | undefined,
    log: `${result.stdout}\n${result.stderr}`,
  };
}

// Loads the fixture set of one coverage row (its Given) with the run marker in the
// names it creates; prints the fixture manifest as its last line. Isolation (round 19
// F6): each set is a complete Given: the seed resets the run records, the source
// configuration and the stored items of the local database to the base seed plus that
// set, so what a scenario sees is its own set whatever ran before it; scenarios run one at
// a time (the staged proposal workers 1 in pull-requests.md). The manifest echoes
// fixture_set and run, so a scenario never runs on another scenario's set. A seed that
// cannot load the set is a set-up failure, never a pass.
export function seed(fixtureSet: string, run: string): Record<string, unknown> {
  const result = runBackend(['seed', fixtureSet, run]);
  if (result.exitCode !== 0) {
    throw new Error(
      `The seed command could not load fixture set ${fixtureSet} (exit ${result.exitCode}): ${result.stderr.trim()}`,
    );
  }
  const manifest = lastJsonObject(result.stdout) ?? {};
  if (manifest.fixture_set !== fixtureSet || manifest.run !== run) {
    throw new Error(`The seed manifest does not echo fixture set ${fixtureSet} and run ${run}: ${JSON.stringify(manifest)}`);
  }
  return manifest;
}

// The summary commands of priitkustala/ai-news-backend#37: summaries-pending prints one JSON object per
// line for each item without a usable summary (id, title, link, source_name, category, feed_text);
// summaries-apply reads JSON lines of id and text on standard input and prints applied, skipped and
// refused. A line of summaries-pending that is not a JSON object fails the scenario.
export type PendingResult = CommandResult & { rows: Record<string, unknown>[] };

export function summariesPending(limit?: number): PendingResult {
  const result = runBackend(['summaries-pending', ...(limit === undefined ? [] : ['--limit', String(limit)])]);
  const rows = result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const value: unknown = JSON.parse(line);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('summaries-pending printed a line that is not a JSON object.');
    }
    return value as Record<string, unknown>;
  });
  return { ...result, rows };
}

export type ApplyResult = CommandResult & { report: Record<string, unknown> | undefined };

export function summariesApply(lines: Record<string, unknown>[]): ApplyResult {
  const input = lines.map((line) => JSON.stringify(line)).join('\n');
  const result = runBackend(['summaries-apply'], {}, input === '' ? '' : `${input}\n`);
  return { ...result, report: lastJsonObject(result.stdout) };
}

// The article digest of priitkustala/ai-news-backend#55: digest takes no argument; `env` sets DIGEST_API_KEY
// and the test-only DIGEST_API_BASE (the fixture server's stand-in for the model vendor). Its last line is
// the digest report: status, reason, pending, stored, article_skipped, invalid.
export type DigestResult = CommandResult & { report: Record<string, unknown> | undefined };

export function digest(env: Record<string, string>): DigestResult {
  const result = runBackend(['digest'], env);
  return { ...result, report: lastJsonObject(result.stdout) };
}

// The Daily debrief draft of priitkustala/ai-news#302 (DDB-2): draft takes one run date and drafts the edition of
// the next date; `env` sets DIGEST_API_KEY and the test-only DIGEST_API_BASE as for digest. Standard error carries
// one line starting draft: <next date>:; the last line of standard output is the draft report.
export type DraftResult = CommandResult & { report: Record<string, unknown> | undefined };

export function draft(runDate: string, env: Record<string, string>): DraftResult {
  const result = runBackend(['draft', runDate], env);
  return { ...result, report: lastJsonObject(result.stdout) };
}

export type MeasureResult = CommandResult & { report: Record<string, unknown> | undefined };

// With no arguments, exactly the measure command of AC-25; #75 passes --sample-dir <folder>.
export function measure(args: string[] = []): MeasureResult {
  const result = runBackend(['measure', ...args]);
  return { ...result, report: lastJsonObject(result.stdout) };
}

export type DrawResult = CommandResult & { report: Record<string, unknown> | undefined };

// The draw of a sample folder (#75): draw-sample --sources <file> --out <folder>.
export function drawSample(args: string[]): DrawResult {
  const result = runBackend(['draw-sample', ...args]);
  return { ...result, report: lastJsonObject(result.stdout) };
}

export type ScanReport = {
  scanned?: { path: string; files: number }[];
  secret_matches?: number;
  client_keys?: string[];
};

export type ScanResult = CommandResult & { report: ScanReport | undefined };

export function scanSecrets(paths: string[]): ScanResult {
  const result = runBackend(['scan-secrets', ...paths]);
  return { ...result, report: lastJsonObject(result.stdout) as ScanReport | undefined };
}
