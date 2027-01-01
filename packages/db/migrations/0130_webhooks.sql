-- AP13 Webhooks: jede Meldung wartet hier, bis der Empfänger sie angenommen hat
alter table webhook add column allow_internal boolean not null default false, add column last_error jsonb, add column attempts int not null default 0,
  add column next_at timestamptz, add column busy_until timestamptz, add column created_by bigint references app_user, add column created_at timestamptz not null default now();
create table webhook_delivery (
  id bigint generated always as identity primary key, webhook_id bigint not null references webhook on delete cascade, event_id bigint not null, name text not null, created_at timestamptz not null default now()
);
create index webhook_delivery_open on webhook_delivery (webhook_id, id);

-- Name der Meldung nach außen. null = geht niemanden außerhalb etwas an.
create function webhook_event_name(type text, action text, after jsonb) returns text language sql immutable as $$
  select case
    when type = 'part' then case when action = 'deleted' then 'part.deleted' else 'part.changed' end
    when type = 'revision' then case
      when action = 'created' then case when after ? 'number' then 'part.created' else 'revision.created' end
      when action in ('changed', 'reverted', 'attached', 'detached', 'deleted') then 'revision.changed' else 'revision.state' end
    when type = 'ebom' then 'ebom.changed'
    when type in ('design', 'design_revision') then 'design.changed'
    when type = 'change' then case when action = 'created' then 'change.created' when action in ('changed', 'part_added', 'part_removed') then 'change.changed' else 'change.state' end
  end $$;

create function queue_webhooks() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from plm.webhook where active) then return null; end if;
  insert into plm.webhook_delivery (webhook_id, event_id, name)
    select w.id, e.id, n.name from fresh e cross join lateral (select plm.webhook_event_name(e.object_type, e.action, e.after) as name) n join plm.webhook w on w.active and n.name = any(w.events) order by e.id, w.id;
  -- Ein Auftrag je Transaktion genügt. Auf einen schon wartenden fremden ist kein Verlass: er könnte laufen, bevor diese Transaktion fertig ist.
  if found and coalesce(current_setting('plm.webhook_job', true), '') <> txid_current()::text then
    perform set_config('plm.webhook_job', txid_current()::text, true);
    insert into plm.job (kind, payload, priority) values ('webhook.deliver', '{}', 5);
  end if;
  return null;
end $$;
create trigger event_webhooks after insert on event referencing new table as fresh for each statement execute function queue_webhooks();
