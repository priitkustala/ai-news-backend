-- The edition store accepts the edits and approval of the owner, and the drafts of the job only
-- (priitkustala/ai-news#301, DDB-1; the approved settlement 261 of 2026-12-21; the workspace decisions
-- W-03, W-09, W-13 and W-14). The store of 0019 gets exactly two writers.
-- A new exposure, named for the owner: for the signed-in owner only, the read of every edition and story
-- (drafts included), the insert, update and delete of the stories of a draft, the update of ticker_lines
-- of a draft, and the two calls approve_edition and edition_back_to_draft; for the job role, the read of
-- editions and the insert of a draft edition and of the stories of a draft, no update and no delete.
-- Nothing new for the guest role. The columns, the constraints, the time rule
-- app_private.edition_is_published and the read policies of 0019 stay as they are; every new policy a
-- client role reaches requires app_private.is_owner() as a top-level conjunct, so the owner-only check
-- of 0019 stays unchanged.
--
-- W-03: only the owner corrects a draft and approves it; an approved edition is read only.
-- W-09: the approval is checked in the database: a lead story, no empty text, at most 400 words.
-- W-13: the job adds drafts and nothing else; it cannot approve.
-- W-14: an approval is taken back only before 07:00 Europe/Tallinn of the edition's date.
set local lock_timeout = '5s';

-- (1) Is this edition a draft? The write policies of the owner and the job read it.
create function app_private.edition_is_draft(edition_id uuid)
  returns boolean
  language sql stable security definer set search_path = ''
  as $$
    select exists (select 1 from public.editions e where e.id = edition_id and e.status = 'draft')
  $$;
revoke all on function app_private.edition_is_draft(uuid) from public;
grant execute on function app_private.edition_is_draft(uuid) to authenticated, ingest_job;

-- (2) The signed-in role: the owner reads everything and writes a draft only.
grant update (ticker_lines) on table public.editions to authenticated;
grant insert, update, delete on table public.edition_stories to authenticated;
create policy editions_owner_read on public.editions for select to authenticated
  using (app_private.is_owner());
create policy edition_stories_owner_read on public.edition_stories for select to authenticated
  using (app_private.is_owner());
create policy editions_owner_update on public.editions for update to authenticated
  using (app_private.is_owner() and app_private.edition_is_draft(id))
  with check (app_private.is_owner() and app_private.edition_is_draft(id));
create policy edition_stories_owner_insert on public.edition_stories for insert to authenticated
  with check (app_private.is_owner() and app_private.edition_is_draft(edition_id));
create policy edition_stories_owner_update on public.edition_stories for update to authenticated
  using (app_private.is_owner() and app_private.edition_is_draft(edition_id))
  with check (app_private.is_owner() and app_private.edition_is_draft(edition_id));
create policy edition_stories_owner_delete on public.edition_stories for delete to authenticated
  using (app_private.is_owner() and app_private.edition_is_draft(edition_id));

-- (3) The job role: it reads editions and adds a draft and its stories; nothing else.
grant select on table public.editions to ingest_job;
grant insert (edition_date, status, ticker_lines) on table public.editions to ingest_job;
grant insert on table public.edition_stories to ingest_job;
create policy editions_job_read on public.editions for select to ingest_job
  using (true);
create policy editions_job_insert on public.editions for insert to ingest_job
  with check (status = 'draft');
create policy edition_stories_job_insert on public.edition_stories for insert to ingest_job
  with check (app_private.edition_is_draft(edition_id));

-- (4) The owner approves a draft; the database checks it first, and the first failure changes nothing.
create function public.approve_edition(edition_id uuid)
  returns void
  language plpgsql security definer set search_path = ''
  as $$
  declare
    story_position integer;
    empty_field text;
    words bigint;
  begin
    if not app_private.is_owner() then
      raise exception 'Only the owner may change an edition.' using errcode = '42501';
    end if;
    perform 1 from public.editions e where e.id = approve_edition.edition_id for update;
    if not found then
      raise exception 'No edition with this id.' using errcode = 'P0002';
    end if;
    if not exists (select 1 from public.edition_stories s
                    where s.edition_id = approve_edition.edition_id and s.position = 1) then
      raise exception 'A lead story is missing. Make one story the lead before approving.';
    end if;
    -- a text is empty when it holds no character but white space; the first empty field is the one of the
    -- lowest position, and within a story Title, What happened, Why it matters, Your move in that order
    select s.position, f.name into story_position, empty_field
      from public.edition_stories s
      cross join lateral (values (1, 'Title', s.title),
                                 (2, 'What happened', s.what_happened),
                                 (3, 'Why it matters', s.why_it_matters),
                                 (4, 'Your move', s.your_move)) as f(priority, name, body)
     where s.edition_id = approve_edition.edition_id and f.body !~ '\S'
     order by s.position, f.priority
     limit 1;
    if empty_field is not null then
      raise exception 'Story % has an empty %. Fill it in before approving.', story_position, empty_field;
    end if;
    -- the words a reader sees: every ticker line, and each story title and What happened; a word is a
    -- run of characters between white space
    select coalesce((select sum((select count(*) from regexp_matches(t.line, '\S+', 'g')))
                       from public.editions e, unnest(e.ticker_lines) as t(line)
                      where e.id = approve_edition.edition_id), 0)
         + coalesce((select sum((select count(*) from regexp_matches(s.title, '\S+', 'g'))
                              + (select count(*) from regexp_matches(s.what_happened, '\S+', 'g')))
                       from public.edition_stories s
                      where s.edition_id = approve_edition.edition_id), 0)
      into words;
    if words > 400 then
      raise exception 'This edition has % words; the limit is 400. Shorten or remove a story before approving.', words;
    end if;
    update public.editions e set status = 'approved' where e.id = approve_edition.edition_id;
  end;
  $$;

-- (5) The owner takes an approval back to draft, only before 07:00 Europe/Tallinn of the date.
create function public.edition_back_to_draft(edition_id uuid)
  returns void
  language plpgsql security definer set search_path = ''
  as $$
  declare
    day date;
  begin
    if not app_private.is_owner() then
      raise exception 'Only the owner may change an edition.' using errcode = '42501';
    end if;
    select e.edition_date into day from public.editions e where e.id = edition_back_to_draft.edition_id for update;
    if not found then
      raise exception 'No edition with this id.' using errcode = 'P0002';
    end if;
    if now() >= (day + time '07:00') at time zone 'Europe/Tallinn' then
      raise exception 'An approved edition can go back to draft only before 07:00 of its date.';
    end if;
    update public.editions e set status = 'draft' where e.id = edition_back_to_draft.edition_id;
  end;
  $$;

-- (6) The two calls: the signed-in role only; the owner check is inside each.
revoke all on function public.approve_edition(uuid) from public, anon, ingest_job;
revoke all on function public.edition_back_to_draft(uuid) from public, anon, ingest_job;
grant execute on function public.approve_edition(uuid) to authenticated;
grant execute on function public.edition_back_to_draft(uuid) to authenticated;
