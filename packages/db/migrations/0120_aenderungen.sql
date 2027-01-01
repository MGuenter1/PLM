-- AP12 Änderungen und Freigabe: Erinnerungen nur einmal je Datum, offene Entscheidungen und eigene Arbeit schnell finden

-- `subject` ist „part:17“ oder „change:4“. Ein neues Datum führt zu einer neuen Erinnerung.
create table reminder (subject text not null, key text not null, due date not null, created_at timestamptz not null default now(), primary key (subject, key, due));

create index approval_open_revision on approval (revision_id) where decision is null;
create index approval_change on approval (change_id);
create index change_order_state on change_order (state, id desc);
create index event_actor on event (actor_id, id desc);
create index comment_part on comment (part_id, id);
create index subscription_part on subscription (part_id);
