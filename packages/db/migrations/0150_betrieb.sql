-- AP15 Betrieb: Lebenszeichen der Prozesse, Stand der Sicherung und gemeldete Störungen

-- Jeder Server und jeder Umwandler meldet sich einmal in der Minute. Beim geordneten Beenden verschwindet die Zeile.
create table server_process (
  id uuid primary key, kind text not null check (kind in ('server','converter')), name text not null, version text not null, started_at timestamptz not null, seen_at timestamptz not null default now(),
  calls int not null default 0, errors int not null default 0, p95_ms double precision not null default 0, memory_bytes bigint not null default 0
);

-- Schreibt nur der Dienst für die Sicherung. beat_at ist sein Zeitstempel in der Datenbank selbst: nach einer Wiederherstellung zeigt er, wie weit sie reicht.
create table backup_state (
  only_one boolean primary key default true check (only_one), beat_at timestamptz not null default now(), secured_at timestamptz, base_at timestamptz, restorable_from timestamptz, free_bytes bigint, error jsonb
);
create table backup_run (
  id bigint generated always as identity primary key, kind text not null check (kind in ('base','test','restore')), started_at timestamptz not null, finished_at timestamptz not null default now(), ok boolean not null, loss_seconds double precision, note jsonb
);
create index on backup_run (kind, id desc);

-- Was gerade gemeldet ist. Die Zeile verschwindet, sobald die Störung vorbei ist, erst dann wird sie wieder gemeldet.
create table system_alert (code text primary key, since timestamptz not null default now());
