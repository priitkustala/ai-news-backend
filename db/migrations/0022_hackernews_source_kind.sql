-- A source can be the 30 top stories of the Hacker News API, the source kind `hackernews`
-- (priitkustala/ai-news-backend#70; approved settlement 192 of 2026-12-10): the job reads the API's
-- top-stories list and its items, never a page of the site, and hands each story with a link to the
-- feed path every source uses. The kind's check sources_source_type_check (0016) is replaced under
-- the same name with the fourth kind, so the check keeps one name.
set local lock_timeout = '5s';

alter table app_private.sources
  drop constraint sources_source_type_check,
  add constraint sources_source_type_check check (source_type in ('feed', 'reddit', 'page', 'hackernews'));
