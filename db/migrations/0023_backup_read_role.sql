-- The backup reading role (priitkustala/ai-news#246, Decisions row 1564): the weekly backup reads the
-- stored data with a role that cannot write, so a run needs no credential that could change the data.
-- The tables have row-level security, so the role reads past it (bypassrls); it has read rights only,
-- on the tables and sequences of public and app_private and on those the migration role creates later.
-- No login and no password here: the owner gives it a login with the backup's own secret.
set local lock_timeout = '5s';

do $$
begin
  if not exists (select from pg_roles where rolname = 'backup_reader') then
    create role backup_reader nologin noinherit bypassrls;
  end if;
end
$$;
grant usage on schema public, app_private to backup_reader;
grant select on all tables in schema public, app_private to backup_reader;
grant select on all sequences in schema public, app_private to backup_reader;
alter default privileges for role postgres in schema public, app_private
  grant select on tables to backup_reader;
alter default privileges for role postgres in schema public, app_private
  grant select on sequences to backup_reader;
