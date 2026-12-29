-- The parameters of the job's draft in the settings row of the debrief day (priitkustala/ai-news#304, DDB-4, cfg
-- round 2, finding F-304-CFG-1; workspace Decisions row 2321, owner, 2026-12-25: no value is hardcoded; every value
-- that says how the product behaves is one named parameter of the one configuration place, read by every place that
-- needs it). Forward only: 0027 and every earlier file stay. The draft of src/draft/draft.ts reads these columns of
-- app_private.debrief_settings() as the job role, beside time_zone and word_limit of 0027. Their defaults are the
-- values of today:
--   first_start_minutes 30: a completed cloud run that ended longer ago belongs to an earlier start of the day;
--   draft_max_stories 20: the feed stories the draft request carries at most;
--   completion_token_limit 4000: the completion tokens the draft request allows the model;
--   ticker_lines_min 1 and ticker_lines_max 3: the ticker lines the prompt asks for and the decoder accepts;
--   feed_lookback_hours 24: the feed stories published within this many hours before now;
--   reading_words_per_minute 200: the reading minutes of a drafted story are its words over this rate, rounded up.
-- No new exposure: the grants, the row-level security and the closed access of 0027 stay (no policy, no grant of the
-- table to an app role; row 2345); nothing new in public. The function that returns the row is created again with
-- the same signature and body, so the replaced form returns the new columns too, and its grants are repeated.
set local lock_timeout = '5s';

-- (1) The new columns, each with today's value as its default and a named check that it is above zero.
alter table app_private.debrief_settings
  add column first_start_minutes integer not null default 30
    constraint debrief_settings_first_start_minutes_check check (first_start_minutes > 0),
  add column draft_max_stories integer not null default 20
    constraint debrief_settings_draft_max_stories_check check (draft_max_stories > 0),
  add column completion_token_limit integer not null default 4000
    constraint debrief_settings_completion_token_limit_check check (completion_token_limit > 0),
  add column ticker_lines_min integer not null default 1
    constraint debrief_settings_ticker_lines_min_check check (ticker_lines_min > 0),
  add column ticker_lines_max integer not null default 3
    constraint debrief_settings_ticker_lines_max_check check (ticker_lines_max > 0),
  add column feed_lookback_hours integer not null default 24
    constraint debrief_settings_feed_lookback_hours_check check (feed_lookback_hours > 0),
  add column reading_words_per_minute integer not null default 200
    constraint debrief_settings_reading_words_per_minute_check check (reading_words_per_minute > 0),
  add constraint debrief_settings_ticker_lines_check check (ticker_lines_min <= ticker_lines_max);

-- (2) The row for the rules and the job that read it, as 0027 made it; it returns every column of the row, the
-- new ones included. Create or replace keeps the grants; they are repeated as 0027 gave them.
create or replace function app_private.debrief_settings()
  returns app_private.debrief_settings
  language sql stable security definer set search_path = ''
  as $$
    select s from app_private.debrief_settings s
  $$;
revoke all on function app_private.debrief_settings() from public;
grant execute on function app_private.debrief_settings() to anon, authenticated, ingest_job;
