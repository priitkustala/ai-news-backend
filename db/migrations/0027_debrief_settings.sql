-- The settings of the debrief day (priitkustala/ai-news#304, DDB-4, the section Added scope, 2026-12-25 of the
-- item: no hardcoded values; workspace Decisions rows 1124, 2125, 2321, 2322 and 2345). Forward only: 0019, 0025
-- and 0026 stay. Row 2321 (owner, 2026-12-25): no value is hardcoded; the publish hour of an approved edition,
-- the hour a draft goes out, the time zone of both and the word limit of an approval are read from one row,
-- app_private.debrief_settings, and every rule that needs them reads it. Its defaults are the values of today:
-- an approved edition out at 07:00 (row 1124), a draft at 12:00 (row 2125), both Europe/Tallinn, at most 400
-- words. Row 2345 (owner, 2026-12-26): no visitor reads the settings; no view of the row is made and neither
-- the guest role nor the signed-in role gets a grant on the table. Only the migration role, the table owner,
-- reads and changes it directly (the command edition-settings, box only); a change in production is a new
-- migration. The frontend keeps its own copy of the four values in its build.
-- No new exposure: nothing new in public; the replaced functions keep their signatures and grants, and the
-- owner-only check of 0019 reads the same policies.
set local lock_timeout = '5s';

-- (1) The one row of settings.
create table app_private.debrief_settings (
  id boolean primary key default true constraint debrief_settings_one_row check (id),
  publish_time time not null default '07:00',
  draft_time time not null default '12:00',
  time_zone text not null default 'Europe/Tallinn',
  word_limit integer not null default 400,
  constraint debrief_settings_hours_check check (publish_time < draft_time),
  constraint debrief_settings_word_limit_check check (word_limit > 0)
);

-- An unknown time zone is refused with its name: the time of now in that zone is evaluated on every write.
create function app_private.debrief_settings_check_zone()
  returns trigger
  language plpgsql set search_path = ''
  as $$
  begin
    perform now() at time zone new.time_zone;
    return new;
  end;
  $$;
revoke all on function app_private.debrief_settings_check_zone() from public;
create trigger debrief_settings_check_zone before insert or update on app_private.debrief_settings
  for each row execute function app_private.debrief_settings_check_zone();

insert into app_private.debrief_settings default values;

-- Closed to every role; the backup reading role of 0023 keeps its read of every table of app_private, so the
-- weekly backup holds the row. Row-level security with no policy: no app role reads or writes the table.
revoke all on table app_private.debrief_settings from public, anon, authenticated, ingest_job, backup_reader;
grant select on table app_private.debrief_settings to backup_reader;
alter table app_private.debrief_settings enable row level security;

-- (2) The row for the rules that read it. The publish rule runs with the rights of the reader, so the roles that
-- execute app_private.edition_is_published (0019) and app_private.edition_is_draft (0025) execute this one; it
-- stays in app_private, which the REST interface does not show, so no visitor reads the row through it.
create function app_private.debrief_settings()
  returns app_private.debrief_settings
  language sql stable security definer set search_path = ''
  as $$
    select s from app_private.debrief_settings s
  $$;
revoke all on function app_private.debrief_settings() from public;
grant execute on function app_private.debrief_settings() to anon, authenticated, ingest_job;

-- (3) The time rule of 0026 reads the row: an approved edition is out at publish_time of its date, a draft at
-- draft_time, both in time_zone. Create or replace keeps the grants of 0019.
create or replace function app_private.edition_is_published(status text, edition_date date)
  returns boolean
  language sql stable
  as $$
    select (status = 'approved' and now() >= (edition_date + s.publish_time) at time zone s.time_zone)
        or (status = 'draft' and now() >= (edition_date + s.draft_time) at time zone s.time_zone)
      from app_private.debrief_settings() s
  $$;

-- (4) The approval of 0025 with only the limit and its message read from word_limit. Create or replace keeps
-- the grants of 0025.
create or replace function public.approve_edition(edition_id uuid)
  returns void
  language plpgsql security definer set search_path = ''
  as $$
  declare
    story_position integer;
    empty_field text;
    words bigint;
    settings app_private.debrief_settings;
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
    select * into settings from app_private.debrief_settings();
    if words > settings.word_limit then
      raise exception 'This edition has % words; the limit is %. Shorten or remove a story before approving.', words, settings.word_limit;
    end if;
    update public.editions e set status = 'approved' where e.id = approve_edition.edition_id;
  end;
  $$;

-- (5) The take-back of 0025 with only the hour, the zone and the message read from publish_time and time_zone.
-- Create or replace keeps the grants of 0025.
create or replace function public.edition_back_to_draft(edition_id uuid)
  returns void
  language plpgsql security definer set search_path = ''
  as $$
  declare
    day date;
    settings app_private.debrief_settings;
  begin
    if not app_private.is_owner() then
      raise exception 'Only the owner may change an edition.' using errcode = '42501';
    end if;
    select e.edition_date into day from public.editions e where e.id = edition_back_to_draft.edition_id for update;
    if not found then
      raise exception 'No edition with this id.' using errcode = 'P0002';
    end if;
    select * into settings from app_private.debrief_settings();
    if now() >= (day + settings.publish_time) at time zone settings.time_zone then
      raise exception 'An approved edition can go back to draft only before % of its date.', to_char(settings.publish_time, 'HH24:MI');
    end if;
    update public.editions e set status = 'draft' where e.id = edition_back_to_draft.edition_id;
  end;
  $$;
