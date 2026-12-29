// `seed <fixture-set> <run-marker>`: resets the run records, the source configuration (with
// the local test flag of withheld Reddit credentials, S-07), the stored items, the bookmarks
// and the push subscriptions to the base seed plus the named
// fixture set, and prints the fixture manifest as the last line (tests/README-testids.md,
// Isolation). Runs with the migration role: the seed is the local environment's set-up, not
// the job.
import { requireEnv, UsageError } from './env.js';
import { inTransaction, withClient, type Client } from './db.js';
import { fixtureSet, fixtureSetNames, type FixtureSet } from './seed-data.js';
import { latestRunId, storeOtherShare } from './ingest/other-share.js';
import { readSourceRecord } from './sources/record.js';
import { setRunClock } from './edition-settings.js';

const RUN_MARKER = /^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/;

// The seeded window's Other share is stored on the set's latest completed run, the way a run
// stores its own, with `windowEnd` (the time the set was built at) as the window's end.
export async function loadSet(client: Client, set: FixtureSet, windowEnd: Date = new Date()): Promise<void> {
  await inTransaction(client, async () => {
    await client.query('delete from public.bookmarks');
    await client.query('delete from public.push_subscriptions');
    await client.query('delete from public.ingestion_runs');
    await client.query('delete from public.items');
    await client.query('delete from public.editions');
    await client.query('delete from app_private.sources');
    await client.query('delete from app_private.reddit_credentials_withheld');
    if (set.reddit_credentials_withheld) await client.query('insert into app_private.reddit_credentials_withheld default values');
    for (const [index, entry] of set.sources.entries()) {
      const s = readSourceRecord(entry, index, 'seed');
      await client.query(
        `insert into app_private.sources (id, name, feed_url, source_type, community, default_categories, image_policy, display_policy, source_weight, ai_only, content_review)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [s.id, s.name, s.feed_url, s.source_type, s.community, s.default_categories,
          s.image_policy, s.display_policy, s.source_weight, s.ai_only, s.content_review],
      );
    }
    for (const i of set.items) {
      await client.query(
        `insert into public.items (id, canonical_url, source_id, title, published_at, image_url, summary, category, status,
                                   category_method, relevance_method, ai_relevant, processing_version, fetched_at,
                                   raw, post_url, external_url, author_handle, digest, digest_method, digest_attempts)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'seed', 'seed', true, 'seed', coalesce($10::timestamptz, now()),
                 $11, $12, $13, $14, $15, $16, $17)`,
        [i.id, i.canonical_url, i.source_id, i.title, i.published_at, i.image_url, i.summary, i.category, i.status, i.fetched_at ?? null,
          i.raw ?? null, i.post_url ?? null, i.external_url ?? null, i.author_handle ?? null,
          i.digest ?? null, i.digest ? 'model' : null, i.digest_attempts ?? 0],
      );
    }
    for (const e of set.editions ?? []) {
      const edition = await client.query<{ id: string }>(
        'insert into public.editions (edition_date, status, ticker_lines) values ($1, $2, $3) returning id',
        [e.edition_date, e.status, e.ticker_lines],
      );
      for (const s of e.stories) {
        await client.query(
          `insert into public.edition_stories (edition_id, position, title, category, what_happened, why_it_matters, your_move,
                                               source_name, original_url, published_on, reading_minutes)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [edition.rows[0].id, s.position, s.title, s.category, s.what_happened, s.why_it_matters, s.your_move,
            s.source_name, s.original_url, s.published_on, s.reading_minutes],
        );
      }
    }
    for (const r of set.runs) {
      await client.query(
        'insert into public.ingestion_runs (run_date, status, started_at, ended_at) values ($1, $2, $3, $4)',
        [r.run_date, r.status, r.started_at, r.ended_at],
      );
    }
    const latest = await latestRunId(client);
    if (latest) await storeOtherShare(client, latest, windowEnd);
  });
}

export async function seed(name: string, run: string): Promise<Record<string, unknown>> {
  if (!fixtureSetNames().includes(name)) {
    throw new UsageError(`Unknown fixture set ${name}. Known sets: ${fixtureSetNames().join(', ')}.`);
  }
  if (!RUN_MARKER.test(run)) throw new UsageError(`The run marker ${JSON.stringify(run)} must be letters, digits and hyphens.`);
  const now = new Date();
  const fixtures = requireEnv('FIXTURE_FEED_BASE_URL');
  // Every seed sets the run clock of the debrief settings (priitkustala/ai-news#304), and the set dates its editions
  // in the zone it chose, so the scenarios run at any hour.
  return withClient('MIGRATION_DATABASE_URL', async (client) => {
    const timeZone = await setRunClock(client, now);
    const set = fixtureSet(name, { run, fixtures, now, timeZone });
    await loadSet(client, set, now);
    return set.manifest;
  });
}
