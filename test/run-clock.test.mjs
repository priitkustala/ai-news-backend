// The run clock of the seed (priitkustala/ai-news#304, the added scope of 2026-12-25 on no hardcoded values,
// Decisions row 2321): runClockZone chooses the fixed-offset zone in which the seed instant is SEED_HOUR_OFFSET
// hours after the publish hour. For every publish hour and every UTC hour of a day, the chosen zone is one the
// runtime accepts, lies in the range of the Etc zones, and shows the local hour publish plus the offset.
// Runs after npm run build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runClockZone, SEED_HOUR_OFFSET } from '../dist/seed-data.js';

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const pad = (n) => String(n).padStart(2, '0');

// The local hour of an instant in a zone, read by the runtime's own zone data.
function localHour(zone, instant) {
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' }).format(instant);
  return Number(hour);
}

// N hours east of UTC from the zone name; the zone database writes N hours east as Etc/GMT-N.
function hoursEast(zone) {
  const match = /^Etc\/GMT(?:([+-])([0-9]{1,2}))?$/.exec(zone);
  assert.ok(match, `${zone} is a fixed-offset zone of the zone database`);
  return match[1] === undefined ? 0 : (match[1] === '-' ? 1 : -1) * Number(match[2]);
}

const cases = HOURS.flatMap((publish) => HOURS.map((utc) => ({ publish, utc })));

test('the cases cover every publish hour and every UTC hour of a day', () => {
  assert.equal(cases.length, HOURS.length * HOURS.length);
  assert.ok(cases.length > 0);
});

test('for each UTC hour the chosen zone gives the local hour publish plus the seed hour offset', () => {
  for (const { publish, utc } of cases) {
    const now = new Date(Date.UTC(2026, 11, 26, utc, 30));
    const zone = runClockZone(`${pad(publish)}:00:00`, now);
    assert.equal(localHour(zone, now), (publish + SEED_HOUR_OFFSET) % 24, `publish ${publish}, UTC hour ${utc}: ${zone}`);
  }
});

test('every chosen zone is accepted by Intl.DateTimeFormat', () => {
  for (const { publish, utc } of cases) {
    const zone = runClockZone(`${pad(publish)}:00:00`, new Date(Date.UTC(2026, 11, 26, utc)));
    assert.doesNotThrow(() => new Intl.DateTimeFormat('en-GB', { timeZone: zone }), zone);
  }
});

test('a zone outside the range of the Etc zones never appears', () => {
  // the zone database's own range: Etc/GMT+12 (12 hours west) to Etc/GMT-14 (14 hours east)
  for (const { publish, utc } of cases) {
    const east = hoursEast(runClockZone(`${pad(publish)}:00:00`, new Date(Date.UTC(2026, 11, 26, utc))));
    assert.ok(east >= -12 && east <= 14, `publish ${publish}, UTC hour ${utc}: ${east} hours east`);
  }
});

test('a publish time that is not HH:MM is refused with its value', () => {
  assert.throws(() => runClockZone('7:00', new Date()), /"7:00" is not HH:MM/);
});
