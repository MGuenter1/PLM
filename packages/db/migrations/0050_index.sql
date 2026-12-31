-- AP5 Filter- und Strukturindex: alles melden, was die Anzeige eines Bauteils ändert, ohne das Bauteil selbst anzufassen
create index if not exists change_item_part on change_item (part_id);
create index if not exists revision_design_model on revision_design (design_revision_id);

create function notify_parts_of_change() returns trigger language plpgsql as $$
declare c bigint; p bigint; begin
  if tg_table_name = 'change_item' then perform pg_notify('plm_part', 'change_item:' || coalesce(new.part_id, old.part_id)); return null; end if;
  c := new.id;
  for p in select part_id from plm.change_item where change_id = c union select part_id from plm.part_revision where change_id = c loop perform pg_notify('plm_part', 'change_order:' || p); end loop;
  return null; end $$;
create trigger change_item_notify after insert or delete on change_item for each row execute function notify_parts_of_change();
create trigger change_state_notify after update of state on change_order for each row when (old.state is distinct from new.state) execute function notify_parts_of_change();

-- Vorschaubild und 3D-Modell entstehen erst nach dem Bauteil
create function notify_parts_of_model() returns trigger language plpgsql as $$
declare p bigint; begin
  if tg_table_name = 'geometry' then
    for p in select distinct r.part_id from plm.design_revision d join plm.revision_design x on x.design_revision_id = d.id join plm.part_revision r on r.id = x.revision_id where d.geometry_id = new.id loop perform pg_notify('plm_part', 'geometry:' || p); end loop;
  -- Ein eigenes Vorschaubild gibt es erst ab 0070, deshalb über den Namen der Spalte. Die Bedingung am Auslöser könnte sie noch nicht nennen.
  elsif (new.geometry_id, new.file_id, to_jsonb(new) ->> 'thumbnail_sha256') is distinct from (old.geometry_id, old.file_id, to_jsonb(old) ->> 'thumbnail_sha256') then
    for p in select distinct r.part_id from plm.revision_design x join plm.part_revision r on r.id = x.revision_id where x.design_revision_id = new.id loop perform pg_notify('plm_part', 'design_revision:' || p); end loop;
  end if;
  return null; end $$;
create trigger geometry_notify after update of thumbnail_sha256 on geometry for each row when (old.thumbnail_sha256 is distinct from new.thumbnail_sha256) execute function notify_parts_of_model();
create trigger design_revision_notify after update on design_revision for each row execute function notify_parts_of_model();
