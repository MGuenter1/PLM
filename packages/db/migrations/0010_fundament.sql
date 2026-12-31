-- AP1 Fundament: doppelte Aufrufe erkennen, Hochladen in Teilen, Meldungen an alle Serverprozesse

-- Jeder schreibende Aufruf trägt eine Kennung. Kommt dieselbe zweimal, gibt es die gespeicherte Antwort statt einer zweiten Änderung.
create table request_log (
  user_id bigint not null references app_user, request_id uuid not null, route text not null, input_print text not null, response jsonb,
  created_at timestamptz not null default now(), primary key (user_id, request_id)
);
create index on request_log (created_at);
create index on event (request_id);

create table upload (
  id uuid primary key default gen_random_uuid(), name text not null, size bigint not null check (size >= 0), sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  chunk_size int not null check (chunk_size > 0), created_by bigint not null references app_user, created_at timestamptz not null default now()
);
create index on upload (created_at);

create function notify_config() returns trigger language plpgsql as $$ begin
  if new.state = 'published' then perform pg_notify('plm_config', new.id::text); end if; return null; end $$;
create trigger config_notify after insert or update on config_release for each row execute function notify_config();

-- Benutzer, Rollen und Bereiche liegen im Arbeitsspeicher der Serverprozesse und werden bei jeder Änderung neu gelesen
create function notify_access() returns trigger language plpgsql as $$ begin perform pg_notify('plm_access', tg_table_name); return null; end $$;
create trigger user_notify after insert or update or delete on app_user for each statement execute function notify_access();
create trigger role_notify after insert or update or delete on role for each statement execute function notify_access();
create trigger role_assignment_notify after insert or update or delete on role_assignment for each statement execute function notify_access();
create trigger area_notify after insert or update or delete on area for each statement execute function notify_access();

create function notify_id() returns trigger language plpgsql as $$ begin perform pg_notify(tg_argv[0], new.id::text); return null; end $$;
create trigger job_notify after insert or update on job for each row execute function notify_id('plm_job');
create trigger notification_notify after insert on notification for each row execute function notify_id('plm_notification');
