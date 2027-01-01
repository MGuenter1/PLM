# Betrieb: einrichten, sichern, aktualisieren

Alles läuft auf einem eigenen Rechner in Docker und wird mit einem Skript bedient: `deploy/plm`. Es gibt keinen Dienst außerhalb, alle Daten bleiben im Haus.

## Was man braucht

| | Pilot, bis 10 Personen | bis 500 Personen |
| --- | --- | --- |
| Rechner | 4 Kerne, 8 GB Arbeitsspeicher | ab 4 Kerne, 16 GB |
| Platz | 50 GB, dazu die 3D-Dateien | 200 GB, dazu die 3D-Dateien |
| Sicherung | ein **zweiter** Datenträger oder ein Netzlaufwerk, etwa dreimal so groß wie die Datenbank und einmal wie die Dateien | ebenso |

- Linux mit [Docker](https://docs.docker.com/engine/install/) samt Compose, dazu Git. Der Benutzer darf Docker benutzen.
- Zugang ins Internet beim Einrichten und Aktualisieren. Danach nur für Webhooks und die Firmenanmeldung.
- Ein Name im Netz, etwa `plm.firma.de`, der auf den Rechner zeigt. Die Ports 80 und 443 sind frei.

Ein kleiner Bestand ist auf jedem Rechner schnell. Die Angaben für 500 Personen stammen aus dem [Lasttest](lasttest.md), die Plattengrößen sind geschätzt.

## Einrichten

```sh
git clone https://github.com/MGuenter1/PLM.git plm
cd plm/deploy
./plm start
```

Das Skript fragt nach drei Dingen, erzeugt alle Kennwörter, baut das System und startet es. Ohne Rückfragen geht es so:

```sh
./plm start --adresse plm.firma.de --tls intern --sicherung /mnt/sicherung/plm
```

| Zertifikat | Wann |
| --- | --- |
| `auto` | Der Name ist aus dem Internet erreichbar. Das Zertifikat kommt von Let's Encrypt und erneuert sich selbst. |
| `intern` | Nur im Firmennetz. Das System stellt sein Zertifikat selbst aus, der Browser warnt, bis das Stammzertifikat verteilt ist: `docker compose cp web:/data/caddy/pki/authorities/local/root.crt .` |
| `eigen` | Die Firma stellt das Zertifikat. Vorher `plm.crt` und `plm.key` nach `deploy/tls` legen. |

**Danach sofort:** `deploy/.env` an einen sicheren Ort kopieren, getrennt von der Sicherung. Die Datei enthält alle Kennwörter und `PLM_SECRET`. Ohne sie lässt sich eine Sicherung auf einem neuen Rechner nicht in Betrieb nehmen.

**Erstes Konto:** `./plm konto vorname.name@firma.de "Vorname Name"` legt ein Konto mit der Rolle Administration an und gibt einen Link aus. Dort legt die Person ihr Kennwort fest. Der Link gilt einmal und nur bis zur genannten Zeit. Danach in der Verwaltung Bereiche anlegen, Personen einladen und Rollen vergeben. Wer verwaltet, darf noch keine Bauteile ändern, diese Rolle gibt man sich bei Bedarf dazu. Derselbe Befehl hilft, wenn sich niemand mehr anmelden kann.

Weitere Einstellungen stehen in `deploy/.env`, danach `./plm start` aufrufen:

| Einstellung | Bedeutung |
| --- | --- |
| `PLM_OIDC_ISSUER`, `PLM_OIDC_CLIENT_ID`, `PLM_OIDC_CLIENT_SECRET` | Anmeldung mit dem Firmenkonto. Rückadresse beim Anbieter: `https://<Adresse>/auth/oidc/callback` |
| `PLM_OIDC_LABEL` | Text auf dem Knopf für das Firmenkonto |
| `PLM_OIDC_GROUPS`, `PLM_OIDC_GROUPS_CLAIM`, `PLM_OIDC_SCOPE` | Rollen aus den Gruppen des Firmenkontos, etwa `{"PLM-Konstruktion": "designer"}`. Name der Angabe mit den Gruppen und der angeforderte Umfang, falls der Anbieter andere verlangt |
| `PLM_LOCAL_LOGIN` | `0` schaltet Kennwörter ab, dann geht nur noch das Firmenkonto |
| `PLM_SICHERUNG_TAGE` | So viele Tage zurück lässt sich jeder Zeitpunkt zurückholen, Vorgabe 30 |
| `PLM_SICHERUNG_STUNDE` | Stunde der nächtlichen Vollsicherung, Vorgabe 1 |
| `PLM_UMWANDLER_SPEICHER` | Grenze für das Umwandeln von 3D-Dateien, Vorgabe `6g` |
| `PLM_DB_PUFFER` | Arbeitsspeicher der Datenbank, beim Einrichten ein Achtel des Rechners |
| `PLM_SERVER_ZAHL` | So viele Serverprozesse laufen nebeneinander. Beim Einrichten 2 ab 4 Kernen und 8 GB, sonst 1. Jeder hält eine eigene Kopie der Indizes, bei 100.000 Bauteilen rund 500 MB. Grenzen für Anmeldeversuche zählt jeder für sich |
| `PLM_HTTP_PORT`, `PLM_HTTPS_PORT` | andere Ports als 80 und 443 |

Führt der Weg ins Internet über einen prüfenden Proxy, gehört dessen Zertifikat nach `deploy/zertifikate`.

## Sicherung

Läuft von selbst, sobald das System läuft:

- Jede Änderung der Datenbank geht sofort in den Ordner der Sicherung, hochgeladene Dateien alle 30 Sekunden.
- Jede Nacht gibt es eine Vollsicherung, die gleich nachgerechnet wird.
- Einmal im Monat holt das System die Sicherung zur Probe in eine eigene Datenbank zurück, sucht dort nach Schäden und vergleicht die Dateien. Die erste Probe läuft gleich nach dem Einrichten.
- Bleibt die Sicherung stehen, scheitert eine Probe oder wird der Platz knapp, bekommen alle mit dem Recht „System überwachen“ eine Nachricht. Der Zustand steht in der Verwaltung unter „System“.

```sh
./plm status      # was läuft, bis wann ist gesichert
./plm zeiten      # welche Zeitpunkte sich zurückholen lassen
./plm sichern     # sofort eine Vollsicherung
./plm probe       # sofort eine Probe
```

Der Ordner enthält alle Daten lesbar. Wer ihn sehen kann, sieht alles: den Zugriff beschränken und den Datenträger verschlüsseln. Gegen Brand und Erpressungssoftware hilft nur eine weitere Kopie an einem anderen Ort, auf die dieser Rechner nicht schreiben kann.

## Zurückholen

**Etwas ist versehentlich passiert:**

```sh
./plm wiederherstellen "31.01.2027 14:05"
```

Das Skript prüft zuerst, ob dieser Zeitpunkt gesichert ist, und fragt dann nach. Alles, was später eingegeben wurde, ist danach nicht mehr im System. Der heutige Stand wird vorher gesichert und lässt sich genauso zurückholen. Scheitert das Zurückholen, startet der bisherige Stand wieder. Meldungen an andere Programme (Webhooks), die zu diesem Zeitpunkt noch warteten, gehen ein zweites Mal hinaus.

**Der Rechner ist ausgefallen:** auf einem neuen Rechner

1. Docker und Git einrichten, das Repository klonen.
2. Die aufbewahrte `.env` nach `deploy/.env` kopieren. Liegt der Ordner der Sicherung woanders, `PLM_SICHERUNG_ORDNER` anpassen.
3. `./plm wiederherstellen neueste`

## Aktualisieren

```sh
./plm aktualisieren
```

Das Skript baut die neue Version, während die alte weiterläuft. Dann hält es das System kurz an, setzt einen Sicherungspunkt und startet die neue Version. Startet sie nicht, geht es von selbst zurück.

```sh
./plm zurueck       # zurück zur Version davor
./plm auffrischen   # nur Sicherheitsupdates der Grundabbilder, am besten jeden Monat
```

Hat die neue Version die Datenbank umgebaut, geht `zurueck` auf den Stand vor der Aktualisierung. Das Skript sagt vorher, ob Eingaben verloren gehen. Eine neue Hauptversion von PostgreSQL braucht einen eigenen Umzug und kommt nicht über diesen Weg.

## Wenn etwas nicht stimmt

| Anzeichen | Was tun |
| --- | --- |
| Seite nicht erreichbar | `./plm status`, dann `./plm protokoll server` und `./plm protokoll web` |
| „Die Sicherung steht still“ | `./plm protokoll sicherung`. Meist ist der Datenträger voll oder nicht eingebunden. Die Datenbank hebt bis zu 20 GB Änderungen auf und holt sie nach. |
| „Der Dienst für 3D-Dateien meldet sich nicht“ | `./plm protokoll umwandler`. Hochgeladene Dateien warten und werden nachgeholt. |
| Datenträger voll | Platz schaffen, dann `./plm start`. Alte Abbilder entfernt `docker image prune`. |

## Was wo läuft

| Dienst | Aufgabe | Zugriff |
| --- | --- | --- |
| `web` | HTTPS nach außen, packt Antworten | einziger Dienst mit offenen Ports |
| `server` | Anwendung | Datenbank, Dateien, Internet für Webhooks und Anmeldung |
| `umwandler` | liest fremde 3D-Dateien | eigener Benutzer, **kein** Internet, begrenzter Speicher |
| `sicherung` | sichert und probt | Dateien nur lesend, kein Internet |
| `db` | PostgreSQL 19 | nur im inneren Netz |

Alle Dienste außer der Datenbank laufen mit schreibgeschütztem Dateisystem und ohne besondere Rechte. Die verwendeten Bausteine stehen in [bausteine.md](bausteine.md).
