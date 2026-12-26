// 304-CFG-0 (@surface-api, project api): priitkustala/ai-news#304 (DDB-4), the section Added scope, 2026-12-25 on
// no hardcoded values (workspace Decisions rows 2321 and 2345), acceptance 1 and 5: the publish hour, the draft
// hour, the time zone and the word limit of the debrief day stand in one settings row with today's values as its
// defaults, and the command edition-settings prints the row as one JSON object on its last line. This is the one
// test file that writes the default values; every other scenario reads them from the row.
// Given the settings row of the local stack, when edition-settings --reset runs and then edition-settings with no
// flag, then each call exits 0 and the printed row holds exactly publish_time 07:00:00, draft_time 12:00:00,
// time_zone Europe/Tallinn and word_limit 400; the scenario seeds again after it, so the run clock stands.
import { test, expect } from '@playwright/test';
import { runMarker } from '../../support/env';
import { seed } from '../../support/job';
import { lastJsonObject } from '../../support/backend';
import { editionSettingsCommand, parseEditionSettings } from '../../support/edition-settings';

test.afterEach(() => {
  seed('radarnik-edition', runMarker());
});

test(
  '304-CFG-0: the settings row of the debrief day holds the defaults of today after a reset',
  { tag: ['@journey-edition', '@surface-api', '@story-304', '@CFG-0'] },
  async () => {
    // The commands take seconds each on the local stack
    test.setTimeout(120_000);
    // Given: the settings row of the local stack
    // When: edition-settings --reset, then edition-settings with no flag
    const reset = editionSettingsCommand(['--reset']);
    expect(reset.exitCode, `edition-settings --reset exits 0 (stderr: ${reset.stderr.trim()})`).toBe(0);
    const read = editionSettingsCommand();
    expect(read.exitCode, `edition-settings exits 0 (stderr: ${read.stderr.trim()})`).toBe(0);

    // Then: the printed row holds exactly the defaults
    const row = parseEditionSettings(lastJsonObject(read.stdout));
    expect(row, 'the settings row after the reset').toEqual({
      publish_time: '07:00:00',
      draft_time: '12:00:00',
      time_zone: 'Europe/Tallinn',
      word_limit: 400,
    });
    expect(parseEditionSettings(lastJsonObject(reset.stdout)), 'the reset prints the row it set').toEqual(row);
  },
);
