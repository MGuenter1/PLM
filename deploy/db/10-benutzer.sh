#!/bin/bash
# Läuft einmal beim Anlegen der Datenbank: ein Benutzer für das System, einer für die Sicherung
set -euo pipefail
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -v plm="$PLM_DB_KENNWORT" -v sicherung="$PLM_SICHERUNG_KENNWORT" <<'SQL'
create role plm login password :'plm';
create role plm_sicherung login replication password :'sicherung' in role plm, pg_monitor;
create database plm owner plm;
\c plm
grant execute on function pg_create_restore_point(text), pg_control_system(), pg_control_checkpoint() to plm_sicherung;
SQL
echo 'host replication plm_sicherung all scram-sha-256' >> "$PGDATA/pg_hba.conf"
