set search_path = plm, public;
insert into unit(code,dimension,label,factor) values ('Stk','count','{"de":"Stück"}',1), ('mm','length','{"de":"Millimeter"}',0.001), ('kg','mass','{"de":"Kilogramm"}',1);
insert into number_scheme values ('part','{"de":"Bauteile"}','{seq:6}',100000);
insert into part_class(key,label,kind,number_scheme,revision_scheme) values ('mechanik','{"de":"Mechanik"}','component','part','letters'), ('baugruppe','{"de":"Baugruppe"}','assembly','part','letters');
insert into value_list values ('werkstoff','{"de":"Werkstoffe"}'); insert into value_list_item(list_key,key,label) values ('werkstoff','s235jr','{"de":"S235JR"}');
insert into attribute_def(key,label,data_type,list_key,state) values ('werkstoff','{"de":"Werkstoff"}','list','werkstoff','active');
insert into attribute_def(key,label,data_type,unit,state) values ('laenge','{"de":"Länge"}','number','mm','active');
insert into attribute_def(key,label,data_type,editable_after_release,state) values ('sap_nummer','{"de":"SAP-Nummer"}','text',true,'active');
insert into app_user(subject,display_name) values ('test','Test'); insert into area(key,name) values ('a','{"de":"Getriebe"}');
insert into part(number,class_key,base_unit,area_id,created_by) values ('100000','baugruppe','Stk',1,1),('100001','mechanik','Stk',1,1);
insert into part_revision(part_id,code,seq,state,name,attrs,created_by) values (1,'A',1,'in_work','Getriebe','{}',1),(2,'A',1,'in_work','Halter','{"werkstoff":"s235jr","laenge":40}',1);
insert into ebom_line(revision_id,find_no,child_part_id,quantity,unit) values (1,10,2,4,'Stk');
insert into alignment(revision_id,position_path,line_uid,created_by) select 1, array[gen_random_uuid()], line_uid, 1 from ebom_line;
insert into event(actor_id,object_type,object_id,part_id,action) values (1,'part','2',2,'created');
create function t(label text, q text, want text) returns text language plpgsql as $$ declare n bigint; begin execute q; get diagnostics n = row_count; return case when want='ok' and n > 0 then 'OK    ' else 'FEHLER' end || ' ' || label; exception when others then return case when want=sqlstate then 'OK    ' else 'FEHLER' end || ' ' || label || ' [' || sqlstate || '] ' || sqlerrm; end $$;
insert into design(number,name,kind,area_id,created_by) values ('D-1','Halter','part',1,1),('D-2','Getriebe','assembly',1,1);
insert into design_revision(design_id,code,iteration,state,created_by) values (1,'A',1,'in_work',1),(2,'A',1,'in_work',1);
insert into design_position(parent_revision_id,name,child_design_id,transform) values (2,'Halter:1',1,'{1,0,0,0,1,0,0,0,1,0,0,0}');
insert into revision_design values (1,2),(2,1);
insert into approval(revision_id,target_state,assignee_id) values (2,'released',1);
insert into baseline(name,kind,root_revision_id,rule,created_by) values ('Auslieferung 1','milestone',1,'latest',1); insert into baseline_item values (1,1,1),(1,2,2);
select t('zweite offene Revision verboten','insert into plm.part_revision(part_id,code,seq,state,name,created_by) values (2,''B'',2,''in_work'',''Halter'',1)','23505')
union all select t('Prüfung überspringen verboten','update plm.part_revision set state=''released'', released_at=now(), released_by=1 where id=2','PL002')
union all select t('zur Prüfung geben','update plm.part_revision set state=''in_review'' where id in (1,2)','ok')
union all select t('Freigabe möglich','update plm.part_revision set state=''released'', released_at=now(), released_by=1 where id in (1,2)','ok')
union all select t('Freigabe entscheiden','update plm.approval set decision=''approved'', decided_by=1, decided_at=now()','ok')
union all select t('Entscheidung unveränderlich','update plm.approval set decision=''rejected''','PL001')
union all select t('freigegebene Revision löschen verboten','delete from plm.part_revision where id=2','PL001')
union all select t('Bauteil mit freigegebener Revision löschen verboten','delete from plm.part where id=2','PL001')
union all select t('Modell einer freigegebenen Revision tauschen verboten','delete from plm.revision_design where revision_id=2','PL001')
union all select t('Modellstand freigeben','update plm.design_revision set state=''released''','ok')
union all select t('Lage im freigegebenen Modellstand gesperrt','update plm.design_position set name=''x''','PL001')
union all select t('freigegebener Modellstand gesperrt','update plm.design_revision set attrs=''{"x":1}''','PL001')
union all select t('freigegebenes Attribut gesperrt','update plm.part_revision set attrs=attrs||''{"laenge":41}'' where id=2','PL001')
union all select t('SAP-Nummer nach Freigabe änderbar','update plm.part_revision set attrs=attrs||''{"sap_nummer":"4711"}'' where id=2','ok')
union all select t('Name nach Freigabe gesperrt','update plm.part_revision set name=''X'' where id=2','PL001')
union all select t('Stückliste nach Freigabe gesperrt','update plm.ebom_line set quantity=5','PL001')
union all select t('Zeile löschen nach Freigabe gesperrt','delete from plm.ebom_line','PL001')
union all select t('neue Revision nach Freigabe möglich','insert into plm.part_revision(part_id,code,seq,state,name,created_by) values (2,''B'',2,''in_work'',''Halter'',1)','ok')
union all select t('Protokoll unveränderlich','update plm.event set action=''x''','P0001')
union all select t('Menge 0 verboten','insert into plm.ebom_line(revision_id,find_no,child_part_id,quantity,unit) values ((select id from plm.part_revision where part_id=2 and code=''B''),10,1,0,''Stk'')','23514')
union all select t('Attributschlüssel mit Leerzeichen verboten','insert into plm.attribute_def(key,label,data_type) values (''a b'',''{}'',''text'')','23514')
union all select t('Listenattribut ohne Liste verboten','insert into plm.attribute_def(key,label,data_type) values (''farbe'',''{}'',''list'')','23514')
union all select t('zurückziehen möglich','update plm.part_revision set state=''withdrawn'' where id=1','ok')
union all select t('zurückgezogene Stückliste bleibt gesperrt','delete from plm.ebom_line where revision_id=1','PL001')
union all select t('zurückgezogene Revision nicht wieder freigebbar','update plm.part_revision set state=''released'' where id=1','PL002')
union all select t('zweiter Konfigurationsentwurf verboten','insert into plm.config_release(snapshot) values (''{}''),(''{}'')','23505')
union all select t('Zeile in offener Revision anlegen','insert into plm.ebom_line(revision_id,find_no,child_part_id,quantity,unit) values ((select id from plm.part_revision where part_id=2 and code=''B''),10,1,1,''Stk'')','ok')
union all select t('Zeile in gesperrte Revision verschieben verboten','update plm.ebom_line set revision_id=1, find_no=20 where revision_id=(select id from plm.part_revision where part_id=2 and code=''B'')','PL001')
union all select t('Alternativteil nach Freigabe gesperrt','insert into plm.ebom_substitute(line_id,part_id) select id, 2 from plm.ebom_line where revision_id=1','PL001')
union all select t('Alternativteil in offener Revision möglich','insert into plm.ebom_substitute(line_id,part_id) select id, 2 from plm.ebom_line where revision_id=(select id from plm.part_revision where part_id=2 and code=''B'')','ok')
union all select t('Begründung nach Freigabe gesperrt','insert into plm.alignment_exception(revision_id,deviation,basis,reason,decided_by) values (2,''quantity'',''{}'',''Ersatz'',1)','PL001')
union all select t('Baseline unveränderlich','update plm.baseline_item set revision_id=(select id from plm.part_revision where part_id=2 and code=''B'') where part_id=2','PL001')
union all select t('Baseline löschen verboten','delete from plm.baseline','PL001')
union all select t('Protokoll leeren verboten','truncate plm.event','P0001');
