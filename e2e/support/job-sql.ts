// One SQL statement as the job role (priitkustala/ai-news#301, DDB-1): the edition scenarios make their
// drafts the way the job does. It connects as the job role only, with the connection setting the job
// commands use (DATABASE_URL, src/db.ts), never as the migration role or a role that bypasses
// row-level security. One connection per call, opened and closed here; every statement is parameterised.
import pg from 'pg';
import { requireEnv } from './env';

export type JobSqlResult = { rows: Record<string, unknown>[]; error: string | undefined };

export async function jobSql(text: string, values: unknown[] = []): Promise<JobSqlResult> {
  const client = new pg.Client({
    connectionString: requireEnv('DATABASE_URL', "the job role's connection setting of the job commands (src/db.ts)"),
    application_name: 'ai-news-e2e-job-sql',
    connectionTimeoutMillis: 10_000,
  });
  await client.connect();
  try {
    const result = await client.query(text, values);
    return { rows: result.rows as Record<string, unknown>[], error: undefined };
  } catch (error) {
    // A refusal by the database is the result a scenario asserts on, so its message is returned.
    return { rows: [], error: error instanceof Error ? error.message : String(error) };
  } finally {
    await client.end();
  }
}
