-- AP14 Anmeldung: eigene Konten, Sitzungen, Einladungen und frische Nachweise für Freigaben.
-- Alles Geheime liegt nur als Prüfsumme hier. Wer die Datenbank liest, kann sich damit nicht anmelden.
create table account (user_id bigint primary key references app_user on delete cascade, password_hash text not null, changed_at timestamptz not null default now());
create table session (
  id bigint generated always as identity primary key, token_hash text not null unique, user_id bigint not null references app_user on delete cascade,
  method text not null check (method in ('password', 'oidc')), created_at timestamptz not null default now(), seen_at timestamptz not null default now(), expires_at timestamptz not null
);
create index on session (user_id);
-- Link zum Festlegen des Kennworts, je Person gilt nur der letzte
create table invite (user_id bigint primary key references app_user on delete cascade, token_hash text not null unique, created_by bigint references app_user, created_at timestamptz not null default now(), expires_at timestamptz not null);
create table sign_proof (token_hash text primary key, user_id bigint not null references app_user on delete cascade, method text not null check (method in ('password', 'oidc')), created_at timestamptz not null default now(), expires_at timestamptz not null, used_at timestamptz);
-- Rollen aus Gruppen des Firmenkontos werden bei jeder Anmeldung abgeglichen, von Hand vergebene nie
alter table role_assignment add column from_group boolean not null default false;

-- Beendete Sitzungen und gesperrte Zugangsschlüssel gelten sofort auf allen Serverprozessen
create function notify_session() returns trigger language plpgsql as $$ begin perform pg_notify('plm_session', tg_table_name); return null; end $$;
create trigger session_notify after delete on session for each statement execute function notify_session();
create trigger api_token_notify after update of revoked_at or delete on api_token for each statement execute function notify_session();
