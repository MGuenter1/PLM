# PLM

Ein neues, modernes und einfach bedienbares PLM-System (Product Lifecycle Management) als Web-App.

- Bauteile mit Revisionen, Freigabe und frei konfigurierbaren Attributen
- Design-BOM und EBOM mit Abgleich
- Filter und Suche über große Teilebestände in weniger als 100 ms
- 3D-Ansicht, verknüpft mit der Stückliste

**Stand:** im Aufbau. Was gebaut wird, steht in [docs/arbeitspakete.md](docs/arbeitspakete.md), wie es zusammenpasst in [docs/technische-vorgaben.md](docs/technische-vorgaben.md).

## Auf einem eigenen Server

Braucht Linux mit Docker und Git. Ein Befehl richtet alles ein, mit HTTPS und laufender Sicherung: [Anleitung](docs/betrieb.md).

```sh
cd deploy && ./plm start
```

## Entwickeln

Benötigt Node.js ab 22.18. Eine Datenbank ist für Tests nicht nötig, sie laufen mit PostgreSQL als WebAssembly.

```sh
npm ci
npm test          # alle Tests, ohne Docker
npm run test:pg   # dieselben Tests auf PostgreSQL 19 in Docker
npm run typecheck
npm run build && npm run dev   # Server unter http://127.0.0.1:3000, ohne Docker, mit dem Beispielgetriebe SG-200
npm run dev:web                # daneben: Oberfläche mit sofortigem Nachladen unter http://127.0.0.1:5173
```

Die Vorschau ist dieselbe Anwendung ohne Server: Datenbank und Fachlogik laufen im Browser. Sie besteht nur aus Dateien und lässt sich aus jedem Ordner ausliefern.

```sh
npm run build:preview     # apps/preview/dist
npm run test:ui           # beide Fassungen im echten Browser prüfen, Bilder in test-results/bilder
```

Mit eigener Datenbank und vielen künstlichen Teilen:

```sh
export PLM_DATABASE_URL=postgres://benutzer:kennwort@127.0.0.1:5432/plm
npm run seed -- 100000
npm run dev
```

| Einstellung | Bedeutung | Vorgabe |
| --- | --- | --- |
| `PLM_DATABASE_URL` | PostgreSQL 19. Ohne Angabe läuft es eingebettet, nur zum Entwickeln | leer |
| `PLM_DATABASE_POOL` | Verbindungen zur Datenbank | 10 |
| `PLM_DATA_DIR` | Ordner für Dateien und die eingebettete Datenbank | `.data` |
| `PLM_JOBS` | Hintergrundaufträge gleichzeitig, 0 = keine | 2 |
| `PLM_DEV_LOGIN` | Mit `1` ist die Anmeldung ohne Kennwort auch bei `NODE_ENV=production` erlaubt. Nur in einem geschützten Netz. | aus |
| `PLM_SESSION_SECRET` | Schlüssel für Sitzungen. Ohne Angabe gelten sie nur bis zum Neustart. | zufällig |
| `HOST`, `PORT` | Adresse des Servers | `127.0.0.1`, `3000` |
| `PLM_CONVERTER` | Mit `extern` wandelt der Server keine 3D-Dateien um, das übernimmt der eigene Dienst | leer |
| `PLM_BACKUP` | Mit `1` gilt eine fehlende Sicherung als Störung | aus |
| `PLM_PYTHON` | Python mit `cadquery-ocp` für STEP und IGES | `python3` |

## 3D-Dateien

STL, 3MF und GLB liest Node selbst. STEP und IGES lesen zusätzlich Python ab 3.10 und OpenCASCADE, unter Linux ohne Netz und mit begrenztem Speicher:

```sh
python3 -m venv .venv && .venv/bin/pip install cadquery-ocp==8.0.1.2.0
export PLM_PYTHON=$PWD/.venv/bin/python
```

Im Betrieb läuft die Umwandlung besser als eigener Dienst mit derselben `PLM_DATABASE_URL` und demselben `PLM_DATA_DIR`. Den Server dann mit `PLM_CONVERTER=extern` starten.

```sh
npm run converter
```

Alle Daten in diesem Repository sind künstlich erzeugt.
