\set ON_ERROR_STOP on
set search_path=:s;
-- Design-Struktur: jedes verbaute Exemplar ist eine Position; Verknüpfung zur EBOM-Zeile; rund 3 % Abweichungen
drop table if exists design_occ;
create table design_occ(id bigint generated always as identity, parent_rev int not null, child_part int not null, ebom_line bigint, tx real, ty real, tz real, reference boolean not null default false);
insert into design_occ(parent_rev, child_part, ebom_line, tx, ty, tz, reference)
select e.parent_rev, e.child_part, case when h % 100 < 1 then null else e.id end, random()*1000, random()*1000, random()*1000, false
from ebom e join part p on p.latest_rev=e.parent_rev cross join lateral generate_series(1, least(e.qty,16)::int + case when hashint8(e.id) % 100 = 7 then 1 else 0 end) g cross join lateral (select abs(hashint8(e.id*31+g)) h) x
where hashint8(e.id) % 100 <> 3;
create index on design_occ(parent_rev) include(child_part, ebom_line, reference); create index on design_occ(ebom_line); create index on design_occ(child_part);
alter table design_occ add primary key(id);
vacuum analyze design_occ;
select count(*) from design_occ;
