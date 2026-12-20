// A database behind its code (priitkustala/ai-news#239, settlement 194): when the code names a
// column, relation or function the database lacks (SQLSTATE 42703, 42P01 or 42883), most likely a
// migration of db/migrations is not applied yet. The commands ingest and digest then end with one
// line that keeps the database's own message and names the owner's next step, and src/cli.ts ends
// with exit code 4. Probably: a code bug that names a missing column has the same code.
const BEHIND_CODES = new Set(['42703', '42P01', '42883']);

export class SchemaBehindError extends Error {
  constructor(line: string, error: Error) {
    super(line, { cause: error });
  }
}

export function schemaBehind(error: unknown): SchemaBehindError | undefined {
  if (!(error instanceof Error)) return undefined;
  const code = (error as { code?: unknown }).code;
  if (typeof code !== 'string' || !BEHIND_CODES.has(code)) return undefined;
  return new SchemaBehindError(
    `database is behind the code: ${error.message} (SQLSTATE ${code}); probably a migration in db/migrations is not applied yet: run the workflow deploy database of priitkustala/ai-news-laptop-ingest on its main with the dry run off`,
    error,
  );
}

export async function failIfSchemaBehind<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    // Rethrows the original error when it is not a schema error (code-quality rule 3: the cause is kept).
    throw schemaBehind(error) ?? error;
  }
}
