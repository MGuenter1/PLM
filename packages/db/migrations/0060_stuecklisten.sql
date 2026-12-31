-- AP6 Stücklisten: Verwendung als Alternativteil finden, für Kreisprüfung und Verwendungsnachweis
create index on ebom_substitute (part_id);
create index on alignment_exception (revision_id);
create index on baseline_item (part_id);
