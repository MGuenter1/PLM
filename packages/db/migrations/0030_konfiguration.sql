-- AP3 Konfigurierbare Attribute: Entwurf mit Versionsstand, Schutz vor veralteter Konfiguration, Umwandlung von Werten

alter table config_release add column base bigint references config_release;   -- veröffentlichter Stand, auf dem der Entwurf beruht
alter table config_release add column version int not null default 1;          -- steigt mit jedem Speichern des Entwurfs

-- Jeder schreibende Aufruf hält den veröffentlichten Stand fest, bis er fertig ist. Das Veröffentlichen wartet auf laufende Aufrufe
-- (pg_advisory_xact_lock 7462), danach sehen alle die neue Nummer. So prüft nie jemand mit alten Regeln und speichert unter neuen.
create function hold_config() returns bigint language plpgsql volatile as $$ begin
  perform pg_advisory_xact_lock_shared(7462);
  return (select coalesce(max(id), 0) from plm.config_release where state = 'published'); end $$;

-- Beim Veröffentlichen eines anderen Typs oder einer anderen Einheit werden vorhandene Werte umgewandelt, auch in freigegebenen Ständen:
-- der Inhalt bleibt, nur die Schreibweise ändert sich. Welche Attribute das betrifft, steht nur in dieser Transaktion in plm.convert.
create function only_converted(a jsonb, b jsonb) returns boolean language sql stable as $$
  select not exists (select 1 from (select key from jsonb_object_keys(a) key union select key from jsonb_object_keys(b) key) x
    where a -> key is distinct from b -> key and not key = any(string_to_array(coalesce(current_setting('plm.convert', true), ''), ','))) $$;
create index event_converted on event (object_type, object_id) where action = 'value_converted';

-- Wie in 0001, dazu zwei Ausnahmen je Attribut: umgewandelte Werte und berechnete Attribute.
-- Ein berechneter Wert folgt seinen Angaben. Darf eine davon nach der Freigabe geändert werden, muss er mitgehen können.
create or replace function guard_revision() returns trigger language plpgsql as $$
declare k text; begin
  if tg_op = 'DELETE' then
    if old.released_at is not null then raise exception 'Revision % war freigegeben und kann nicht gelöscht werden', old.code using errcode = 'PL001'; end if;
    return old;
  end if;
  if new.state is distinct from old.state and not exists (select 1 from plm.lifecycle_transition where from_state = old.state and to_state = new.state) then
    raise exception 'Statuswechsel von % nach % ist nicht vorgesehen', old.state, new.state using errcode = 'PL002'; end if;
  if plm.is_locked(old.state) then
    if (new.part_id, new.code, new.seq, new.name, new.names, new.released_at, new.released_by) is distinct from (old.part_id, old.code, old.seq, old.name, old.names, old.released_at, old.released_by) then
      raise exception 'Revision % ist gesperrt und unveränderlich', old.code using errcode = 'PL001'; end if;
    if new.attrs is distinct from old.attrs and not plm.only_converted(old.attrs, new.attrs) then
      for k in select key from (select key from jsonb_object_keys(old.attrs) key union select key from jsonb_object_keys(new.attrs) key) x where old.attrs -> key is distinct from new.attrs -> key loop
        if not coalesce((select editable_after_release or data_type = 'computed' from plm.attribute_def where attribute_def.key = k), false) then raise exception 'Attribut % ist nach der Freigabe gesperrt', k using errcode = 'PL001'; end if;
      end loop;
    end if;
  end if; return new; end $$;

create or replace function guard_child() returns trigger language plpgsql as $$ begin
  if tg_table_name = 'ebom_line' and tg_op = 'UPDATE' then
    if plm.only_converted(old.attrs, new.attrs) and to_jsonb(new) - 'attrs' - 'version' = to_jsonb(old) - 'attrs' - 'version' and new.attrs is distinct from old.attrs then return new; end if;
  end if;
  if exists (select 1 from plm.part_revision r where r.id in (old.revision_id, new.revision_id) and plm.is_locked(r.state)) then
    raise exception 'Die Revision ist gesperrt, Stückliste, Modell und Dokumente sind unveränderlich' using errcode = 'PL001'; end if;
  return coalesce(new, old); end $$;

create or replace function guard_design_revision() returns trigger language plpgsql as $$ begin
  if plm.is_locked(old.state) then
    if tg_op = 'DELETE' then raise exception 'Der Modellstand ist gesperrt' using errcode = 'PL001'; end if;
    if (new.design_id, new.code, new.iteration, new.file_id, new.geometry_id) is distinct from (old.design_id, old.code, old.iteration, old.file_id, old.geometry_id) or not plm.only_converted(old.attrs, new.attrs) then raise exception 'Der Modellstand ist gesperrt' using errcode = 'PL001'; end if;
  end if; return coalesce(new, old); end $$;
