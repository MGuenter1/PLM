\set ON_ERROR_STOP on
set search_path=:s;
-- Variante A: EAV (eine Zeile je Attributwert)
drop table if exists eav; create table eav(rev_id int not null, attr_id smallint not null, vtext text, vnum numeric);
insert into eav select r.id, k::smallint, case when d.type<>'num' then v end, case when d.type='num' then v::numeric end from rev r cross join lateral jsonb_each_text(r.attrs) as j(k,v) join attr_def d on d.id=k::smallint;
create index on eav(attr_id, vtext, rev_id); create index on eav(attr_id, vnum, rev_id); create index on eav(rev_id, attr_id) include(vtext, vnum);
-- Variante B: JSONB mit GIN und Ausdrucksindizes, nur für aktuelle Revisionen
create index if not exists rev_gin on rev using gin(attrs jsonb_path_ops) where latest;
create index if not exists rev_len on rev(((attrs->>'12')::numeric)) where latest;
create index if not exists rev_mass on rev(((attrs->>'3')::numeric)) where latest;
create index if not exists rev_status on rev(status) where latest;
create extension if not exists pg_trgm with schema public;
create index if not exists rev_trgm on rev using gin(search public.gin_trgm_ops) where latest;
-- Variante C: echte Spalten (eine Tabelle mit allen Attributen, nur aktuelle Revision)
drop table if exists wide;
select 'create table wide as select r.id, r.part_id, p.number, p.name, p.class_id, r.status, r.search, '||string_agg(case when type='num' then format('(r.attrs->>%L)::float8 as a%s', id::text, id) else format('r.attrs->>%L as a%s', id::text, id) end, ', ' order by id)||' from rev r join part p on p.id=r.part_id where r.latest' from attr_def \gexec
create index on wide(status); create index on wide(class_id, a11, a12); create index on wide(a3); create index on wide(a1); create index on wide using gin(search public.gin_trgm_ops); create index on wide(number);
vacuum analyze;
select relname, pg_size_pretty(pg_total_relation_size(oid)) from pg_class where relnamespace=:'s'::regnamespace and relkind='r';
