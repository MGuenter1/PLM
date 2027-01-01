-- AP16 Lasttest: die Startseite fragt bei jedem Öffnen nach den eigenen offenen Revisionen. Ohne diesen Index liest sie dafür alle.
create index part_revision_own_open on part_revision (created_by) where state = 'in_work';
