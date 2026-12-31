-- PLM-System: Datenbankschema (Entwurf 3, geprüft mit PostgreSQL 19 und PGlite)
-- Regeln: technische Schlüssel (key) sind unveränderlich, Beschriftungen frei änderbar.
-- Jede änderbare Zeile trägt "version" für optimistisches Sperren. Beschriftungen sind {"de": "...", "en": "..."}.
create schema plm;
set search_path = plm, public;
create extension if not exists pg_trgm with schema public;

-- ---------- Konfiguration ----------
create table unit (
  code text primary key, dimension text not null, label jsonb not null,
  factor double precision not null default 1, shift double precision not null default 0   -- Basiswert = Wert * factor + shift
);
create table value_list (key text primary key, label jsonb not null, active boolean not null default true, version int not null default 1);
create table value_list_item (
  list_key text not null references value_list, key text not null, label jsonb not null, sort int not null default 0,
  parent_key text, color text, active boolean not null default true, primary key (list_key, key)
);
create table attribute_group (key text primary key, label jsonb not null, sort int not null default 0);
create table attribute_def (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,62}$'),
  label jsonb not null, help jsonb, group_key text references attribute_group, sort int not null default 0,
  scope text[] not null default '{revision}' check (scope <@ array['part','revision','design','ebom_line','change']),
  data_type text not null check (data_type in ('text','longtext','number','integer','boolean','date','list','multilist','reference','link','range','computed')),
  list_key text references value_list, ref_target text check (ref_target in ('part','design','user')),
  unit text references unit, decimals smallint, min_value double precision, max_value double precision, max_length int, pattern text,
  is_unique boolean not null default false,
  filterable boolean not null default true, facet boolean not null default false,
  editable_after_release boolean not null default false,
  origin text not null default 'manual' check (origin in ('manual','cad','erp','computed')),
  formula text, visible_if text, read_roles text[], write_roles text[], remind_days int,   -- leere Rollenliste = alle, die das Bauteil sehen bzw. ändern dürfen
  state text not null default 'draft' check (state in ('draft','active','retired')), version int not null default 1,
  check ((data_type in ('list','multilist')) = (list_key is not null)),
  check ((data_type = 'computed') = (formula is not null))
);
create table lifecycle_state (
  key text primary key, label jsonb not null, color text not null, sort int not null,
  editable boolean not null, released boolean not null, final boolean not null default false
);
create table lifecycle_transition (
  from_state text not null references lifecycle_state, to_state text not null references lifecycle_state, label jsonb not null,
  permission text not null, comment_required boolean not null default false, second_person boolean not null default false,
  signature boolean not null default false, checks text[] not null default '{}', primary key (from_state, to_state)
);
create table number_scheme (key text primary key, label jsonb not null, pattern text not null, next_value bigint not null default 1);
create table revision_scheme (key text primary key, label jsonb not null, alphabet text not null);   -- A..Y ohne I,O,Q,S,X,Z bzw. Ziffern
create table part_class (
  key text primary key, parent_key text references part_class, label jsonb not null, icon text, sort int not null default 0,
  kind text not null default 'component' check (kind in ('component','assembly','standard','raw','consumable','software')),
  selectable boolean not null default true, default_unit text references unit, name_rule text,
  number_scheme text not null references number_scheme, revision_scheme text not null references revision_scheme,
  active boolean not null default true, version int not null default 1
);
create table class_attribute (
  class_key text not null references part_class, attribute_key text not null references attribute_def,
  required_from text references lifecycle_state, default_value jsonb, allowed text[], min_value double precision, max_value double precision,
  sort int not null default 0, primary key (class_key, attribute_key)
);
create table config_release (   -- Entwurf und veröffentlichte Stände der gesamten Konfiguration; attribute_def, part_class usw. enthalten immer den veröffentlichten Stand
  id bigint generated always as identity primary key, state text not null default 'draft' check (state in ('draft','published')), note text not null default '', snapshot jsonb not null,
  check_report jsonb, created_by bigint, created_at timestamptz not null default now(), published_by bigint, published_at timestamptz, check ((state = 'published') = (published_at is not null))
);
create unique index one_config_draft on config_release (state) where state = 'draft';

-- ---------- Benutzer, Bereiche, Rechte ----------
create table app_user (id bigint generated always as identity primary key, subject text not null unique, display_name text not null, email text, locale text not null default 'de', active boolean not null default true, settings jsonb not null default '{}', last_login_at timestamptz);
create table area (id bigint generated always as identity primary key, key text not null unique, name jsonb not null, parent_id bigint references area, restricted boolean not null default false, active boolean not null default true);
create table role (key text primary key, label jsonb not null, permissions text[] not null);
create table role_assignment (id bigint generated always as identity primary key, user_id bigint not null references app_user, role_key text not null references role, area_id bigint references area, unique nulls not distinct (user_id, role_key, area_id));   -- area_id leer = alle Bereiche

create table api_token (id bigint generated always as identity primary key, user_id bigint not null references app_user, name text not null, token_hash text not null unique, expires_at timestamptz, last_used_at timestamptz, revoked_at timestamptz, created_by bigint not null references app_user, created_at timestamptz not null default now());   -- Zugang für Skripte und ERP, gespeichert wird nur der Hash

-- ---------- Bauteile ----------
create table part (
  id bigint generated always as identity primary key, number text not null unique, class_key text not null references part_class,
  base_unit text not null references unit, area_id bigint not null references area,
  usage_state text not null default 'active' check (usage_state in ('active','phase_out','blocked')), replaced_by bigint references part, predecessor_id bigint references part, merged_into bigint references part,
  latest_revision_id bigint, released_revision_id bigint, attrs jsonb not null default '{}',
  created_by bigint not null references app_user, created_at timestamptz not null default now(), version int not null default 1,
  check (replaced_by is distinct from id)
);
create table change_order (
  id bigint generated always as identity primary key, number text not null unique, title text not null, description text not null default '', reason_key text,
  state text not null default 'draft' check (state in ('draft','in_review','approved','implemented','rejected','cancelled')),
  area_id bigint not null references area, owner_id bigint not null references app_user, attrs jsonb not null default '{}', due_on date, effective_on date,
  created_by bigint not null references app_user, created_at timestamptz not null default now(), closed_at timestamptz, version int not null default 1
);
create table part_revision (
  id bigint generated always as identity primary key, part_id bigint not null references part on delete cascade,
  code text not null, seq int not null, state text not null references lifecycle_state, name text not null, names jsonb not null default '{}',
  attrs jsonb not null default '{}', reason text, change_id bigint references change_order, valid_from date,
  released_at timestamptz, released_by bigint references app_user, superseded_at timestamptz, withdrawn_at timestamptz,
  created_by bigint not null references app_user, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version int not null default 1,
  unique (part_id, seq), unique (part_id, code)
);
alter table part add foreign key (latest_revision_id) references part_revision deferrable initially deferred;
alter table part add foreign key (released_revision_id) references part_revision deferrable initially deferred;
create index on part (latest_revision_id); create index on part (released_revision_id); create index on part (class_key); create index on part (area_id);
create index on part_revision (part_id, released_at desc); create index on part_revision (updated_at); create index on part_revision (change_id);
create unique index one_open_revision on part_revision (part_id) where state in ('in_work','in_review');   -- höchstens eine offene Revision je Bauteil
create index part_revision_name_trgm on part_revision using gin (name public.gin_trgm_ops);

create table change_item (
  change_id bigint not null references change_order on delete cascade, part_id bigint not null references part,
  action text not null check (action in ('new','revise','replace','withdraw')), from_revision_id bigint references part_revision, to_revision_id bigint references part_revision,
  note text, primary key (change_id, part_id)
);
create table approval (
  id bigint generated always as identity primary key, revision_id bigint references part_revision on delete cascade, change_id bigint references change_order on delete cascade,
  target_state text not null, step int not null default 1, role_key text references role, assignee_id bigint references app_user,
  decision text check (decision in ('approved','rejected')), decided_by bigint references app_user, decided_at timestamptz, comment text, signature jsonb,
  check (num_nonnulls(revision_id, change_id) = 1)
);
create index on approval (assignee_id) where decision is null;

-- ---------- EBOM ----------
create table ebom_line (
  id bigint generated always as identity primary key, revision_id bigint not null references part_revision on delete cascade,
  line_uid uuid not null default gen_random_uuid(),                     -- bleibt über Revisionen gleich, Grundlage für Vergleich und Zuordnung
  find_no int not null check (find_no > 0), child_part_id bigint not null references part,
  child_revision_id bigint references part_revision,                    -- leer = nach Ansichtsregel; bei Freigabe eingefroren
  quantity numeric(14,4) check (quantity > 0), as_required boolean not null default false, unit text not null references unit,
  origin text not null default 'manual' check (origin in ('design','manual')), geometry_expected boolean not null default true,
  attrs jsonb not null default '{}', variant_condition text, effective_from date, effective_to date, version int not null default 1,
  unique (revision_id, line_uid), unique (revision_id, find_no) deferrable initially deferred, check (as_required or quantity is not null)
);
create index on ebom_line (child_part_id) include (revision_id, quantity);
create table ebom_substitute (line_id bigint not null references ebom_line on delete cascade, part_id bigint not null references part, rank int not null default 1, primary key (line_id, part_id));
create table baseline (id bigint generated always as identity primary key, name text not null, kind text not null check (kind in ('release','milestone')), root_revision_id bigint not null references part_revision, rule text not null, note text, created_by bigint not null references app_user, created_at timestamptz not null default now());
create table baseline_item (baseline_id bigint not null references baseline on delete cascade, part_id bigint not null references part, revision_id bigint not null references part_revision, primary key (baseline_id, part_id));

-- ---------- Dateien und Geometrie ----------
create table blob (sha256 text primary key check (sha256 ~ '^[0-9a-f]{64}$'), size bigint not null, media_type text not null, created_at timestamptz not null default now());
create table file (id bigint generated always as identity primary key, sha256 text not null references blob, name text not null, format text not null, source_system text, uploaded_by bigint not null references app_user, uploaded_at timestamptz not null default now());
create table attachment (id bigint generated always as identity primary key, revision_id bigint not null references part_revision on delete cascade, file_id bigint not null references file, kind text not null check (kind in ('drawing','specification','certificate','image','other')), title text not null, sort int not null default 0);
create table geometry (
  id bigint generated always as identity primary key, shape_hash text not null unique,        -- gleiche Form wird nur einmal gespeichert
  lods jsonb not null default '[]',                                                            -- [{"level":0,"sha256":"…","triangles":1234,"bytes":5678}]
  thumbnail_sha256 text references blob, bbox double precision[] check (cardinality(bbox) = 6), volume double precision, area double precision, centroid double precision[],
  exact boolean not null, features jsonb                                                       -- exakte Kreise, Ebenen, Kanten zum Messen; nur bei STEP/IGES
);
create index on geometry (volume, area);

-- ---------- Design-BOM ----------
create table design (id bigint generated always as identity primary key, number text not null unique, name text not null, kind text not null check (kind in ('part','assembly')), area_id bigint not null references area, created_by bigint not null references app_user, created_at timestamptz not null default now(), latest_revision_id bigint, reserved_by bigint references app_user, reserved_at timestamptz, version int not null default 1);
create table design_revision (
  id bigint generated always as identity primary key, design_id bigint not null references design on delete cascade, code text not null, iteration int not null, state text not null references lifecycle_state,
  file_id bigint references file, geometry_id bigint references geometry, attrs jsonb not null default '{}', import_report jsonb,
  created_by bigint not null references app_user, created_at timestamptz not null default now(), version int not null default 1, unique (design_id, code, iteration)
);
alter table design add foreign key (latest_revision_id) references design_revision deferrable initially deferred;
create table design_position (
  id bigint generated always as identity primary key, parent_revision_id bigint not null references design_revision on delete cascade,
  position_uid uuid not null default gen_random_uuid(),                 -- bleibt bei erneutem Import gleich
  source_ref text, name text not null, child_design_id bigint not null references design, child_revision_id bigint references design_revision,
  transform double precision[] not null check (cardinality(transform) = 12), is_reference boolean not null default false, sort int not null default 0,
  unique (parent_revision_id, position_uid)
);
create index on design_position (child_design_id);
create table part_design (part_id bigint not null references part on delete cascade, design_id bigint not null references design, role text not null default 'primary' check (role in ('primary','alternative','simplified')), primary key (part_id, design_id));
create unique index one_primary_design on part_design (part_id) where role = 'primary';
create index on part_design (design_id);
create table revision_design (revision_id bigint not null references part_revision on delete cascade, design_revision_id bigint not null references design_revision, primary key (revision_id, design_revision_id));   -- welcher Modellstand eine Bauteilrevision beschreibt

-- ---------- Zuordnung Design-BOM zu EBOM ----------
create table alignment (
  revision_id bigint not null references part_revision on delete cascade, position_path uuid[] not null,   -- Pfad stabiler Positions-IDs ab der Design-Baugruppe
  line_uid uuid not null, created_by bigint not null references app_user, created_at timestamptz not null default now(), primary key (revision_id, position_path),
  foreign key (revision_id, line_uid) references ebom_line (revision_id, line_uid) on delete cascade
);
create index on alignment (revision_id, line_uid);
create table alignment_exception (
  id bigint generated always as identity primary key, revision_id bigint not null references part_revision on delete cascade, line_uid uuid, position_path uuid[],
  deviation text not null check (deviation in ('only_design','only_ebom','quantity','other_part')), basis jsonb not null, reason text not null, decided_by bigint not null references app_user, decided_at timestamptz not null default now()
);

-- ---------- Protokoll, Aufträge, Zusammenarbeit ----------
create table event (
  id bigint generated always as identity primary key, at timestamptz not null default now(), actor_id bigint references app_user, request_id uuid,
  object_type text not null, object_id text not null, part_id bigint, action text not null, before jsonb, after jsonb, change_id bigint, note text
);
create index on event (part_id, id desc); create index on event (object_type, object_id, id desc);
create table event_seal (id bigint generated always as identity primary key, from_event bigint not null, to_event bigint not null, hash text not null, previous_hash text, sealed_at timestamptz not null default now());
create function event_is_append_only() returns trigger language plpgsql as $$ begin raise exception 'Das Protokoll ist unveränderlich'; end $$;
create trigger event_no_change before update or delete on event for each row execute function event_is_append_only();
create trigger event_no_truncate before truncate on event for each statement execute function event_is_append_only();
create table job (
  id bigint generated always as identity primary key, kind text not null, payload jsonb not null, state text not null default 'waiting' check (state in ('waiting','running','done','failed')),
  priority int not null default 0, attempts int not null default 0, run_after timestamptz not null default now(), locked_at timestamptz, progress real, step text, result jsonb, error jsonb, created_by bigint references app_user, created_at timestamptz not null default now(), finished_at timestamptz
);
create index on job (priority desc, id) where state = 'waiting';
create table saved_view (id bigint generated always as identity primary key, owner_id bigint not null references app_user, name text not null, target text not null check (target in ('parts','structure')), definition jsonb not null, shared text not null default 'private' check (shared in ('private','area','all')), area_id bigint references area, version int not null default 1);
create table comment (id bigint generated always as identity primary key, part_id bigint not null references part, revision_id bigint references part_revision on delete cascade, parent_id bigint references comment, body text not null, anchor jsonb, author_id bigint not null references app_user, created_at timestamptz not null default now(), resolved_at timestamptz);
create table subscription (user_id bigint not null references app_user, part_id bigint not null references part on delete cascade, primary key (user_id, part_id));
create table notification (id bigint generated always as identity primary key, user_id bigint not null references app_user, kind text not null, payload jsonb not null, created_at timestamptz not null default now(), read_at timestamptz);
create index on notification (user_id, id desc) where read_at is null;
create table webhook (id bigint generated always as identity primary key, url text not null, secret text not null, events text[] not null, active boolean not null default true, last_status int, last_at timestamptz);

-- Änderungen an Bauteilen sofort an alle Serverprozesse melden (Filter- und Strukturindex)
create function notify_part() returns trigger language plpgsql as $$
declare p bigint; begin
  if tg_table_name = 'part' then p := coalesce(new.id, old.id);
  elsif tg_table_name in ('part_revision','part_design') then p := coalesce(new.part_id, old.part_id);
  else select part_id into p from plm.part_revision where id = coalesce(new.revision_id, old.revision_id); end if;
  if p is not null then perform pg_notify('plm_part', tg_table_name || ':' || p); end if; return null; end $$;
create trigger part_notify after insert or update or delete on part for each row execute function notify_part();
create trigger revision_notify after insert or update or delete on part_revision for each row execute function notify_part();
create trigger ebom_notify after insert or update or delete on ebom_line for each row execute function notify_part();
create trigger part_design_notify after insert or update or delete on part_design for each row execute function notify_part();
create trigger revision_design_notify after insert or update or delete on revision_design for each row execute function notify_part();

-- Freigegebene Stände sind unveränderlich, auch bei Fehlern in der Anwendung. PL001 = gesperrter Stand, PL002 = unzulässiger Statuswechsel
create function is_locked(state_key text) returns boolean language sql stable as $$ select released or final from plm.lifecycle_state where key = state_key $$;
create function guard_revision() returns trigger language plpgsql as $$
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
    for k in select key from (select key from jsonb_object_keys(old.attrs) key union select key from jsonb_object_keys(new.attrs) key) x where old.attrs -> key is distinct from new.attrs -> key loop
      if not coalesce((select editable_after_release from plm.attribute_def where attribute_def.key = k), false) then raise exception 'Attribut % ist nach der Freigabe gesperrt', k using errcode = 'PL001'; end if;
    end loop;
  end if; return new; end $$;
create trigger revision_guard before update or delete on part_revision for each row execute function guard_revision();
create function guard_child() returns trigger language plpgsql as $$ begin
  if exists (select 1 from plm.part_revision r where r.id in (old.revision_id, new.revision_id) and plm.is_locked(r.state)) then
    raise exception 'Die Revision ist gesperrt, Stückliste, Modell und Dokumente sind unveränderlich' using errcode = 'PL001'; end if;
  return coalesce(new, old); end $$;
create trigger ebom_guard before insert or update or delete on ebom_line for each row execute function guard_child();
create trigger attachment_guard before insert or update or delete on attachment for each row execute function guard_child();
create trigger alignment_guard before insert or update or delete on alignment for each row execute function guard_child();
create trigger revision_design_guard before insert or update or delete on revision_design for each row execute function guard_child();
create trigger alignment_exception_guard before insert or update or delete on alignment_exception for each row execute function guard_child();
create function guard_substitute() returns trigger language plpgsql as $$ begin
  if exists (select 1 from plm.ebom_line l join plm.part_revision r on r.id = l.revision_id where l.id in (old.line_id, new.line_id) and plm.is_locked(r.state)) then
    raise exception 'Die Revision ist gesperrt, Alternativteile sind unveränderlich' using errcode = 'PL001'; end if;
  return coalesce(new, old); end $$;
create trigger substitute_guard before insert or update or delete on ebom_substitute for each row execute function guard_substitute();
create function guard_baseline() returns trigger language plpgsql as $$ begin raise exception 'Eine Baseline ist unveränderlich' using errcode = 'PL001'; end $$;
create trigger baseline_guard before update or delete on baseline for each row execute function guard_baseline();
create trigger baseline_item_guard before update or delete on baseline_item for each row execute function guard_baseline();
create function guard_design_revision() returns trigger language plpgsql as $$ begin
  if plm.is_locked(old.state) then
    if tg_op = 'DELETE' then raise exception 'Der Modellstand ist gesperrt' using errcode = 'PL001'; end if;
    if (new.design_id, new.code, new.iteration, new.file_id, new.geometry_id, new.attrs) is distinct from (old.design_id, old.code, old.iteration, old.file_id, old.geometry_id, old.attrs) then raise exception 'Der Modellstand ist gesperrt' using errcode = 'PL001'; end if;
  end if; return coalesce(new, old); end $$;
create trigger design_revision_guard before update or delete on design_revision for each row execute function guard_design_revision();
create function guard_position() returns trigger language plpgsql as $$ begin
  if exists (select 1 from plm.design_revision r where r.id in (old.parent_revision_id, new.parent_revision_id) and plm.is_locked(r.state)) then raise exception 'Der Modellstand ist gesperrt' using errcode = 'PL001'; end if;
  return coalesce(new, old); end $$;
create trigger design_position_guard before insert or update or delete on design_position for each row execute function guard_position();
create function guard_approval() returns trigger language plpgsql as $$ begin
  if old.decided_at is not null then raise exception 'Eine getroffene Entscheidung ist unveränderlich' using errcode = 'PL001'; end if; return coalesce(new, old); end $$;
create trigger approval_guard before update or delete on approval for each row execute function guard_approval();

-- ---------- Grundausstattung ----------
insert into lifecycle_state values
 ('in_work','{"de":"In Arbeit","en":"In work"}','amber',1,true,false,false), ('in_review','{"de":"In Prüfung","en":"In review"}','blue',2,false,false,false),
 ('released','{"de":"Freigegeben","en":"Released"}','green',3,false,true,false), ('superseded','{"de":"Abgelöst","en":"Superseded"}','grey',4,false,true,true),
 ('withdrawn','{"de":"Zurückgezogen","en":"Withdrawn"}','red',5,false,false,true);
insert into lifecycle_transition values
 ('in_work','in_review','{"de":"Zur Prüfung geben","en":"Submit for review"}','revision.submit',false,false,false,'{required_attributes,children_released,alignment_clean}'),
 ('in_review','in_work','{"de":"Zurückweisen","en":"Return"}','revision.release',true,false,false,'{}'),
 ('in_review','released','{"de":"Freigeben","en":"Release"}','revision.release',false,true,true,'{required_attributes,children_released,alignment_clean}'),
 ('in_work','withdrawn','{"de":"Verwerfen","en":"Discard"}','part.edit',true,false,false,'{}'),
 ('released','withdrawn','{"de":"Zurückziehen","en":"Withdraw"}','revision.release',true,false,true,'{}'),
 ('released','superseded','{"de":"Ablösen","en":"Supersede"}','system',false,false,false,'{}');
insert into revision_scheme values ('letters','{"de":"Buchstaben","en":"Letters"}','ABCDEFGHJKLMNPRTUVWY'), ('numbers','{"de":"Zahlen","en":"Numbers"}','0123456789');
insert into role values
 ('reader','{"de":"Leser","en":"Reader"}','{read,comment}'),
 ('designer','{"de":"Konstruktion","en":"Design"}','{read,comment,part.edit,design.edit,revision.submit,change.edit}'),
 ('bom','{"de":"Stückliste","en":"BOM"}','{read,comment,part.edit,ebom.edit,revision.submit,change.edit}'),
 ('approver','{"de":"Freigabe","en":"Approval"}','{read,comment,revision.release,change.approve}'),
 ('admin','{"de":"Administration","en":"Administration"}','{read,comment,config.manage,user.manage,system.operate}');
