// The line of a database behind the code (priitkustala/ai-news#239 AC-2, settlement 194):
// schemaBehind turns an error with the SQLSTATE 42703, 42P01 or 42883 into a SchemaBehindError that
// keeps the database's message and the error as its cause, and gives nothing for anything else;
// failIfSchemaBehind passes a result through and rethrows every other error as it is. No database.
// Runs after npm run build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { failIfSchemaBehind, schemaBehind, SchemaBehindError } from '../dist/ingest/schema-behind.js';

const line = (message, code) =>
  `database is behind the code: ${message} (SQLSTATE ${code}); probably a migration in db/migrations is not applied yet: run the workflow deploy database of priitkustala/ai-news-laptop-ingest on its main with the dry run off`;

const databaseError = (message, code) => Object.assign(new Error(message), { code });

for (const [code, message] of [
  ['42703', 'column "ai_only" does not exist'],
  ['42P01', 'relation "app_private.sources" does not exist'],
  ['42883', 'function app_private.t239() does not exist'],
]) {
  test(`the code ${code} gives a SchemaBehindError with the database message and the error as its cause`, () => {
    const error = databaseError(message, code);
    const behind = schemaBehind(error);
    assert.ok(behind instanceof SchemaBehindError, 'a SchemaBehindError');
    assert.equal(behind.message, line(message, code));
    assert.equal(behind.cause, error);
  });
}

for (const [name, value] of [
  ['the code 23505', databaseError('duplicate key value violates unique constraint "items_pkey"', '23505')],
  ['an Error with no code', new Error('boom')],
  ['the string boom', 'boom'],
  ['undefined', undefined],
  ['a plain object with the code 42703', { code: '42703', message: 'x' }],
]) {
  test(`${name} gives nothing`, () => {
    assert.equal(schemaBehind(value), undefined);
  });
}

test('failIfSchemaBehind returns the value of a work that resolves', async () => {
  assert.equal(await failIfSchemaBehind(async () => 'done'), 'done');
});

test('failIfSchemaBehind rethrows the same 23505 error object', async () => {
  const error = databaseError('duplicate key value violates unique constraint "items_pkey"', '23505');
  await assert.rejects(failIfSchemaBehind(async () => { throw error; }), (thrown) => {
    assert.equal(thrown, error);
    return true;
  });
});

test('failIfSchemaBehind throws a SchemaBehindError for 42703', async () => {
  const error = databaseError('column "ai_only" does not exist', '42703');
  await assert.rejects(failIfSchemaBehind(async () => { throw error; }), (thrown) => {
    assert.ok(thrown instanceof SchemaBehindError, 'a SchemaBehindError');
    assert.equal(thrown.message, line('column "ai_only" does not exist', '42703'));
    assert.equal(thrown.cause, error);
    return true;
  });
});
