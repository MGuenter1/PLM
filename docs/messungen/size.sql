set search_path=s100k;
-- Wie viele Zeilen hat die voll aufgelöste EBOM je Produkt (oberste Ebene)?
with recursive t as (
  select e.child_part, p.latest_rev as rev, 1 as lvl, e.parent_rev as root from ebom e join part p on p.id=e.child_part where e.parent_rev in (select latest_rev from part where id<=60)
  union all
  select e.child_part, p.latest_rev, t.lvl+1, t.root from t join ebom e on e.parent_rev=t.rev join part p on p.id=e.child_part)
select root,count(*) n,max(lvl) d from t group by 1 order by 2 desc limit 8;
