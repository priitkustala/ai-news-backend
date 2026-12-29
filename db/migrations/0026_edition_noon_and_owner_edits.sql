-- A draft goes out at noon, and the owner corrects any edition (priitkustala/ai-news#304, DDB-4, the section
-- Added scope of the item; workspace Decisions row 2125, owner, 2026-12-23). Forward only: 0019 and 0025 stay.
-- Point 1: an edition still a draft at 12:00 Europe/Tallinn of its date is published with its drafted content.
-- Point 2: an approved edition is still published at 07:00 Europe/Tallinn of its date, or at once when later.
-- Point 3: the owner changes the stories and the ticker lines of any edition, a past date and an approved
--          edition included; readers read the change from then on.
-- No new exposure: the grants, the job policies, approve_edition, edition_back_to_draft and the read
-- policies stay as they are; the four owner write policies lose only their draft condition and keep
-- app_private.is_owner() as their condition, so the owner-only check of 0019 stays unchanged.
set local lock_timeout = '5s';

-- (1) Points 1 and 2: the time rule of 0019 gains the noon of a draft; create or replace keeps its grants.
create or replace function app_private.edition_is_published(status text, edition_date date)
  returns boolean
  language sql stable
  as $$
    select (status = 'approved' and now() >= (edition_date + time '07:00') at time zone 'Europe/Tallinn')
        or (status = 'draft' and now() >= (edition_date + time '12:00') at time zone 'Europe/Tallinn')
  $$;

-- (2) Point 3: the owner writes every edition, not only a draft.
drop policy editions_owner_update on public.editions;
create policy editions_owner_update on public.editions for update to authenticated
  using (app_private.is_owner())
  with check (app_private.is_owner());
drop policy edition_stories_owner_insert on public.edition_stories;
create policy edition_stories_owner_insert on public.edition_stories for insert to authenticated
  with check (app_private.is_owner());
drop policy edition_stories_owner_update on public.edition_stories;
create policy edition_stories_owner_update on public.edition_stories for update to authenticated
  using (app_private.is_owner())
  with check (app_private.is_owner());
drop policy edition_stories_owner_delete on public.edition_stories;
create policy edition_stories_owner_delete on public.edition_stories for delete to authenticated
  using (app_private.is_owner());
