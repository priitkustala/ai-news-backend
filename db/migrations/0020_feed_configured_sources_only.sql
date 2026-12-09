-- The feed serves an item only while its source is configured (priitkustala/ai-news#224, FEEDSRC-1).
-- seed-sources replaces app_private.sources and touches no item, and retention deletes the items of a
-- removed source only at the next ingest run and never a bookmarked one, so with the left join of 0017
-- such an item was served with source_type and source_name null. The join becomes an inner join, so an
-- item whose source has no row is not served; a source with enabled false keeps its row (source_display
-- reads every row), so its items stay served. The view of 0017 with only the join changed, the same
-- columns in the same order; no new exposure (a subset of the rows; grants and security_invoker unchanged).
set local lock_timeout = '5s';

create or replace view public.feed with (security_invoker = true) as
  select i.id, i.title, i.summary, i.source_id, s.source_type, s.name as source_name,
         i.canonical_url, i.image_url, i.category, i.importance, i.published_at,
         coalesce(s.image_policy, 'placeholder') as image_policy,
         s.community, i.post_url, i.external_url, i.author_handle, i.digest
    from public.items i
    join app_private.source_display s on s.id = i.source_id
   where i.status = 'processed' and i.is_representative and not i.arxiv_capped
   order by i.importance desc nulls last, i.published_at desc nulls last, i.id;
grant select on table public.feed to anon;
