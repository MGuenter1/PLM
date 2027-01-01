-- AP14 Prüfsiegel des Protokolls: jeder Abschnitt schließt an den vorigen an und nennt den Schlüssel, mit dem er gesiegelt ist.
alter table event_seal add column key_id text, add column count int not null default 0;
create unique index on event_seal (from_event);
create trigger event_seal_no_change before update or delete on event_seal for each row execute function event_is_append_only();
create trigger event_seal_no_truncate before truncate on event_seal for each statement execute function event_is_append_only();
-- Suche im Protokoll nach Person und Zeitraum
create index on event (actor_id, id desc);
create index on event (at);
-- Darf diese Person die Datei sehen? Gesucht wird nach der Prüfsumme, auch in den Stufen der 3D-Anzeige.
create index on geometry using gin (lods jsonb_path_ops);
create index on geometry (thumbnail_sha256) where thumbnail_sha256 is not null;
create index on design_revision (thumbnail_sha256) where thumbnail_sha256 is not null;
create index on file (sha256);
