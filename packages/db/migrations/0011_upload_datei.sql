-- Ein wiederholter Abschluss desselben Hochladens liefert dieselbe Datei statt eines Fehlers
alter table upload add column file_id bigint references file;
