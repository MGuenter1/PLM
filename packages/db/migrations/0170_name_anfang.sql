-- Teile finden, deren Benennung so beginnt wie der Name aus dem CAD
create index part_revision_name_key_anfang on part_revision (plm.name_key(name) text_pattern_ops);
