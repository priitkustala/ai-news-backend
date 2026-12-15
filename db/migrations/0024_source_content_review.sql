-- A community story is shown only when its article passes a content review (priitkustala/ai-news#249,
-- CR-1; workspace Decisions row 1586, approved settlement 215 of 2026-12-15). Whether a source's stories
-- need the review is a field of its row: content_review true marks a community source (hacker-news and
-- lobsters-ai in config/sources.json), whose titles do not tell AI news from anything else. The feed
-- serves a story of a marked source only while it holds a digest the app wrote from the article page
-- itself: not none, and not a digest from the title and feed text alone, which src/digest/digest.ts ends
-- with the mark [...]. The constant default needs no table rewrite and leaves every existing row
-- unmarked until seed-sources loads the list. source_display gains the column at its end, so that the
-- feed can read it with the guest's rights; app_private is not served by the REST interface, so this is
-- no new exposure. The feed keeps the columns of 0020 in their order, its joins and its order by, and
-- only shows fewer rows; security_invoker and the grants are repeated unchanged.
set local lock_timeout = '5s';

alter table app_private.sources add column content_review boolean not null default false;

create or replace view app_private.source_display as
  select id, name, source_type, image_policy, community, content_review
    from app_private.sources;
grant select on table app_private.source_display to anon, authenticated;

create or replace view public.feed with (security_invoker = true) as
  select i.id, i.title, i.summary, i.source_id, s.source_type, s.name as source_name,
         i.canonical_url, i.image_url, i.category, i.importance, i.published_at,
         coalesce(s.image_policy, 'placeholder') as image_policy,
         s.community, i.post_url, i.external_url, i.author_handle, i.digest
    from public.items i
    join app_private.source_display s on s.id = i.source_id
   where i.status = 'processed' and i.is_representative and not i.arxiv_capped
     and (not s.content_review or (i.digest is not null and right(i.digest, 5) <> '[...]'))
   order by i.importance desc nulls last, i.published_at desc nulls last, i.id;
grant select on table public.feed to anon;
