-- Whether a source is AI-only is a field of its row (priitkustala/ai-news-backend#68, SRC-2;
-- approved settlement 187 of 2026-12-09). Every post of a source with ai_only true counts as AI
-- news; a source without it keeps only titles with an AI keyword (src/process/relevance.ts). The
-- property was a list of ids in the code; as a column, adding an AI-only source is one row in
-- config/sources.json and no code change. The constant default needs no table rewrite and leaves
-- every existing row general until seed-sources loads the list.
set local lock_timeout = '5s';

alter table app_private.sources add column ai_only boolean not null default false;
