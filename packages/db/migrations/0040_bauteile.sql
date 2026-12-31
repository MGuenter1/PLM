-- AP4 Bauteile und Revisionen: eindeutige Attribute, Freigabe ohne zweite Person, gleiche Namen finden, Massenänderung

-- Ein Wert eines eindeutigen Attributs gehört genau einem Bauteil. Alle Revisionen dieses Bauteils dürfen ihn tragen.
create table unique_value (
  attribute_key text not null references attribute_def, value text not null, part_id bigint not null references part on delete cascade,
  primary key (attribute_key, value)
);
create index on unique_value (part_id);

alter table area add column single_person boolean not null default false;   -- Freigabe ohne zweite Person, gilt auch für Bereiche darunter

-- „M8 × 30“ und „m8x30“ sind derselbe Name: ohne Groß- und Kleinschreibung, Leerzeichen, Umlaute und verschiedene Striche
create function name_key(name text) returns text language sql immutable parallel safe as $$
  select regexp_replace(translate(replace(lower(name), 'ß', 'ss'), '×✕–—−,äöüéèêáàâíìîóòôúùûçñ', 'xx---.aoueeeaaaiiiooouuucn'), '\s+', '', 'g') $$;
create index part_revision_name_key on part_revision (plm.name_key(name));

-- Geplante und ausgeführte Massenänderungen. `print` ist der Abdruck aller betroffenen Stände: passt er nicht mehr, gilt die Vorschau nicht mehr.
create table bulk_change (
  id uuid primary key default gen_random_uuid(), user_id bigint not null references app_user, input jsonb not null, revision_ids bigint[] not null, print text not null,
  created_at timestamptz not null default now(), request_id uuid, change_id bigint references change_order, executed_at timestamptz, undone_at timestamptz
);
create index on bulk_change (created_at);
