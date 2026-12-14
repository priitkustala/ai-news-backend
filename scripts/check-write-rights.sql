-- The write rights of the current user (priitkustala/ai-news#246, settlement 210): one row of two integers.
-- write_rights counts each right that could change the stored data of public and app_private: INSERT,
-- UPDATE, DELETE and TRUNCATE on each table, view, materialized view or foreign table; UPDATE on each
-- sequence; CREATE on either schema and on the database; the attributes superuser, create role, create
-- database and replication; and each membership in another role. relations_seen counts the tables and
-- views of the two schemas, so a check that saw nothing can be told apart from one that found nothing.
with relations as (
  select c.oid, c.relkind
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public', 'app_private')
)
select (
         (select count(*)
            from relations r
           cross join unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p(privilege)
           where r.relkind in ('r', 'p', 'v', 'm', 'f')
             and pg_catalog.has_table_privilege(r.oid, p.privilege))
       + (select count(*)
            from relations r
           -- a case, since the planner may call the function before it filters on the kind
           where case when r.relkind = 'S' then pg_catalog.has_sequence_privilege(r.oid, 'UPDATE') else false end)
       + (select count(*)
            from unnest(array['public', 'app_private']) as s(schema_name)
           where pg_catalog.has_schema_privilege(s.schema_name, 'CREATE'))
       + pg_catalog.has_database_privilege(pg_catalog.current_database(), 'CREATE')::integer
       + (select rolsuper::integer + rolcreaterole::integer + rolcreatedb::integer + rolreplication::integer
            from pg_catalog.pg_roles
           where rolname = current_user)
       + (select count(*)
            from pg_catalog.pg_auth_members m
            join pg_catalog.pg_roles r on r.oid = m.member
           where r.rolname = current_user)
       )::integer as write_rights,
       (select count(*) from relations where relkind in ('r', 'p', 'v'))::integer as relations_seen;
