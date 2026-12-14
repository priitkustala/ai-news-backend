// The write-rights check of a database login (priitkustala/ai-news#246, settlement 210): it runs
// check-write-rights.sql beside this file as the login it connects with and prints exactly one line,
// `write rights: N`, the count of rights that login holds to change the stored data of public and
// app_private. It prints no name, no address and no data.
// Input: the environment variable DATABASE_URL only, the address of the login to check; connect timeout
// 10 seconds.
// Exit codes: 0 when N is 0; 1 when N is above 0; 2 when nothing could be read (DATABASE_URL unset or
// empty, the connect or the query failed, no row, a value not a whole number, or no relation seen): then
// no write rights line is printed and the reason with the error message goes to standard error.
import fs from 'node:fs';
import pg from 'pg';

const statement = fs.readFileSync(new URL('./check-write-rights.sql', import.meta.url), 'utf8');

// Runs the statement over one client and closes it; a failed connect or query is thrown with its cause.
async function readRows(address) {
  const client = new pg.Client({ connectionString: address, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    return (await client.query(statement)).rows;
  } finally {
    await client.end();
  }
}

// The one row of the statement, read through one schema: both values whole numbers and at least one
// relation seen; anything else is thrown with the name of the field.
function writeRightsOf(rows) {
  if (rows.length !== 1) throw new Error(`the statement returned ${rows.length} rows, not one`);
  const row = rows[0];
  for (const field of ['write_rights', 'relations_seen']) {
    if (!Number.isInteger(row[field]) || row[field] < 0) throw new Error(`${field} is not a whole number`);
  }
  if (row.relations_seen === 0) throw new Error('relations_seen is 0: no table or view of public or app_private was seen');
  return row.write_rights;
}

function refuse(reason) {
  console.error(`check-write-rights: nothing read: ${reason}`);
  process.exitCode = 2;
}

async function main() {
  const address = process.env.DATABASE_URL;
  if (!address) {
    refuse('DATABASE_URL is not set');
    return;
  }
  let writeRights;
  try {
    writeRights = writeRightsOf(await readRows(address));
  } catch (error) {
    refuse(`${error.code ? `SQLSTATE ${error.code}: ` : ''}${error.message}`);
    return;
  }
  console.log(`write rights: ${writeRights}`);
  process.exitCode = writeRights === 0 ? 0 : 1;
}

await main();
