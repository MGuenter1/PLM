-- AP7: Ein Import legt neue Modellstände zuerst als Vorschlag an. Erst das Bestätigen macht sie zum neuesten Stand.
alter table design_revision add column pending boolean not null default false;
create index on design_revision (created_at) where pending;
-- Baugruppen haben keine eigene Form und deshalb ein eigenes Vorschaubild
alter table design_revision add column thumbnail_sha256 text references blob;
-- Sucht zu einer Form die Modelle, die sie schon verwenden
create index on design_revision (geometry_id) where geometry_id is not null;
