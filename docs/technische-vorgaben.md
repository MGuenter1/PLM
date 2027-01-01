# Technische Vorgaben

Gilt für jedes Arbeitspaket. Bei Widerspruch gewinnt: das Wort des Auftraggebers im Thread, dann das [Konzept](https://claude.ai/artifact/69u9CnVTGo156x15aBX7fW), dann diese Datei, dann eigene Vorlieben.

## 1. Grundsätze

1. **PostgreSQL ist die einzige Quelle.** Spaltenindex und Strukturindex sind Kopien im Arbeitsspeicher und jederzeit neu aufbaubar. Geschrieben wird nur in die Datenbank.
2. **Fachlogik kennt weder Node noch Browser.** `packages/core` importiert kein `pg`, kein `fs`, kein DOM. Sie bekommt alles über `Ctx` (siehe `runtime.ts`). Nur so läuft dieselbe Logik auf dem Server, in der Vorschau und in den Tests.
3. **Nur die Routen aus `contracts.ts`.** Die Oberfläche spricht ausschließlich über `Client.call(...)`. Fehlt etwas, gibt es eine kleine, eigene Pull Request am Vertrag, danach geht es weiter.
4. **Fertig heißt: auf dem Server und in der Vorschau.** Ausnahmen sind nur STEP-Umwandlung mit OpenCASCADE, Firmenanmeldung, Webhooks und Sicherung.
5. **Nichts geschieht still.** Ableitung, Abgleich, Massenänderung, Einlesen und Zusammenführen zeigen zuerst eine Vorschau.

## 2. Aufbau des Repositorys

| Ordner | Inhalt | Gehört zu |
| --- | --- | --- |
| `packages/contracts` | `src/index.ts` (in den Unterlagen `contracts.ts`): Typen, Prüfschemata, Routen | AP1, Änderungen über kleine PR |
| `packages/db` | Migrationen, Adapter `pg` und `PGlite`, Startdaten | AP1, Migrationen je Paket |
| `packages/testdata` | Beispielbestand SG-200, Generator für 1.000 bis 1 Mio. Teile, STEP- und GLB-Beispiele | AP1 |
| `packages/core/src/runtime.ts` | innere Schnittstellen | AP1 |
| `packages/core/src/config` | Prüfung, Formeln, Entwurf, Probelauf, Veröffentlichung | AP1 Grundlage, AP3 Rest |
| `packages/core/src/parts` | Bauteile, Revisionen, Lebenszyklus, Dubletten, Massenänderung | AP4 |
| `packages/core/src/index-parts`, `index-structure` | Spaltenindex, Strukturindex | AP5 |
| `packages/core/src/bom` | EBOM, Ableitung, Abgleich, Vergleich, Baselines | AP6 |
| `packages/core/src/design` | Import, Wiedererkennung, Szene | AP7 |
| `packages/core/src/changes` | Änderungen, Freigabe, Kommentare, Benachrichtigungen | AP12 |
| `packages/core/src/io` | Excel, CSV, PDF | AP13 |
| `packages/core/src/access` | Rollen, Bereiche, Protokollsiegel | AP1 Grundlage, AP14 Rest |
| `packages/ui` | Design-System, Vorschauseite aller Bausteine | AP2 |
| `packages/viewer` | 3D-Viewer ohne React, dazu eine dünne React-Hülle | AP8 |
| `apps/web` | Rahmen, Navigation, Suche (AP2); `src/features/parts` (AP9), `structure` (AP10), `admin` (AP11), `changes` (AP12), `io` (AP13) | je Ordner |
| `apps/server` | Fastify, HTTP-Adapter, Live-Meldungen, Dateien, Aufträge | AP1, Anmeldung AP14 |
| `apps/converter` | Python-Dienst mit OpenCASCADE | AP7 |
| `apps/preview` | Vorschau: dieselbe Oberfläche, Logik und PGlite im Browser | AP1 |
| `e2e` | Playwright-Abläufe, Lasttest, Zielwerte | AP16, jedes Paket liefert eigene Abläufe zu |
| `apps/backup` | Sicherung, Wiederherstellung, Probe | AP15 |
| `deploy` | Docker Compose und `plm`, das Skript zum Bedienen. Anleitung in `docs/betrieb.md` | AP15 |
| `docs` | dieser Ordner, Entscheidungen, Mängelliste | alle |

Ein Paket ändert fremde Ordner nur, wenn es ohne nicht geht, und dann in einer eigenen kleinen PR.

## 3. Werkzeuge und geprüfte Versionen

TypeScript 7.1.2 (strict, `noUncheckedIndexedAccess`), React 19.3.1, Vite 8.4.6, Fastify 5.12.10, TypeBox 0.34.52, Kysely 0.29.10 oder reines SQL, pg 8.23.1, PGlite 0.6.4, three 0.188.0, three-mesh-bvh 0.10.1, TanStack Virtual 3.15.6, TanStack Query 5.109.0, Radix 1.10.1, ExcelJS 4.4.0, openid-client 6.9.1, Vitest 5.1.2, Playwright 1.66.1, cadquery-ocp 8.0.1.2.0 (OpenCASCADE 8.0.1), Node 26 LTS (muss auch mit 22 laufen, das ist die Fassung im Container).

npm-Workspaces, kein weiterer Paketmanager. Neue Abhängigkeit nur mit Begründung in der PR. Erlaubte Lizenzen: MIT, ISC, BSD, Apache-2.0, 0BSD, MPL-2.0; LGPL nur für OpenCASCADE; OFL-1.1 nur für Schriften (Figtree über `@fontsource-variable/figtree` 6.0.1).

## 4. Datenbank

- `packages/db/migrations/0001_schema.sql` ist das Grundschema. Weitere Migrationen tragen einen Nummernkreis je Paket: AP3 `0030–0039`, AP4 `0040–0049`, AP5 `0050–0059` und so weiter. Nur vorwärts, nie eine zusammengeführte Migration ändern.
- Jeder Test läuft gegen PGlite, die CI zusätzlich gegen PostgreSQL 19 als Dienst. Nichts verwenden, was eine von beiden nicht kann.
- **Schreiben:** immer in `db.tx`. Reihenfolge: Version prüfen, Regeln prüfen, schreiben, `record(...)` für das Protokoll. `update … where id = $1 and version = $2 returning version`; keine Zeile heißt `conflict` mit dem aktuellen Stand in `current`.
- **Fehlercodes:** `PL001` → `locked`, `PL002` → `transition`, `23505` → `duplicate`, `23514` und `23503` → `validation`. Nie eine Datenbankmeldung an den Benutzer durchreichen.
- Schreibende Aufrufe tragen eine `X-Request-Id`. Kommt dieselbe zweimal, entsteht nichts doppelt.
- SQL nur mit Parametern. Attributschlüssel in SQL nur, wenn sie in `attribute_def` stehen.

## 5. Fachregeln, die mehrere Pakete betreffen

**Attribute.** Werte liegen in `attrs`, leere Werte fehlen ganz. `validateAttrs(config, classKey, attrs, stage)` liefert Feldfehler, `missingFor(config, revision, state)` die fehlenden Angaben. Beide laufen im Browser und auf dem Server. Formeln, Sichtbarkeit und Benennung nutzen dieselbe kleine Ausdruckssprache mit eigenem Parser: Rechenarten, Vergleiche, `and or not`, `if min max round concat`. Kein `eval`.

**Ansichtsregeln.**
- `latest`: höchste `seq`, die nicht verworfen ist.
- `released`: gültige freigegebene Revision; gibt es keine, die neueste mit deutlichem Status.
- `date:X`: jüngste Revision mit `released_at ≤ X` und `valid_from` leer oder `≤ X`, sofern nicht vorher zurückgezogen.
- `as_released`: folgt `child_revision_id` der eingefrorenen Zeilen; bei einer Wurzel in Arbeit wie `latest`.
- `baseline:N`: Revisionen aus `baseline_item`, sonst wie `released`.

**Freigabe.** Prüfen, `child_revision_id` aller EBOM-Zeilen auf die jetzt gültige freigegebene Revision setzen, Status wechseln, `released_revision_id` am Bauteil setzen, Vorgänger auf `superseded`. Alles in einer Transaktion und in dieser Reihenfolge, denn danach sperrt die Datenbank Stückliste, Alternativteile, Zuordnung, Begründungen, Dokumente und Modell.

**Modellstände.** Eine neue 3D-Datei oder eine neue Revision erzeugt einen neuen Modellstand. Änderungen von Hand wirken auf den Modellstand in Arbeit. `position_uid` bleibt dabei immer erhalten.

**Design-BOM zu EBOM.**
- Referenzgeometrie samt Unterbau zählt nie.
- Eine Design-Baugruppe ohne zugeordnetes Bauteil ist reine Gliederung und wird aufgelöst.
- `position_path` ist der Pfad stabiler `position_uid` ab der Baugruppe, die zur EBOM gehört.
- Mengenvergleich nur bei der Einheit `Stk`. Bei Länge, Masse oder Volumen zählt nur, ob Geometrie vorhanden ist.
- Eine Ausnahme speichert in `basis` die beiden verglichenen Werte. Ändert sich einer, ist sie `stale` und erscheint wieder.

**Rechte.** Jede Route nennt ihr Recht. Der Handler prüft zusätzlich `actor.can(recht, bereich)` für jedes betroffene Objekt. Teile in nicht sichtbaren Bereichen kommen als `hidden: true` ohne Nummer, Name und Attribute zurück, und sie fehlen in Trefferzahlen und Suche.

## 6. 3D

- Einheit mm, Z nach oben, rechtshändig, auch in Anzeigepaketen. glTF-Eingaben (m, Y oben) rechnet der Import um.
- Anzeigepaket: GLB, quantisiert und mit meshopt komprimiert, Aufbau siehe `Pack` in `contracts.ts`. Je Form ein Netz je Stufe und ein Kantennetz. Baugruppen und Lagen stehen in `Scene`, nicht im GLB.
- `geometry.lods` nennt je Stufe Paket, Stelle der Form im Paket (`at`), Dreiecke und Abweichung. Die Farbe eines Teils steht als `color` in `design_revision.attrs`. Beispiel: `packages/testdata/assets/index.json`.
- Drei Stufen. Die Abweichung je Stufe wird gemessen und in `Shape.deviation` geschrieben, nicht angenommen.
- Der Viewer zeichnet direkt mit WebGL 2, ohne three.js: Bündel, Dreiecksstreifen und Zustände je Teil brauchen eigene Grafikprogramme. Begründung in `packages/viewer/README.md`. Andere Pakete benutzen nur `Viewer` aus `runtime.ts`.
- Zielzahlen für den 10.000er-Test: höchstens 200 Zeichenbefehle, 3,3 Mio. Dreiecke im Stand, 2,5 Mio. in Bewegung, p95 der Bildzeit 16,7 ms.

## 7. Oberfläche

- Nur Bausteine aus `packages/ui`. Fehlt einer, kommt er dort hinein.
- Alle Texte über Wörterbücher `de.ts` und `en.ts`, vom Compiler auf Vollständigkeit geprüft. Deutsche Texte in einfachen Sätzen, Fehlermeldungen sagen, was zu tun ist.
- Jede Ansicht hat eine Adresse, die Filter, Auswahl, Revision und Blickwinkel enthält.
- Jede Ansicht hat Zustände für leer, laden, Fehler und keine Berechtigung. Ladeanzeige erst nach 200 ms.
- Listen und Bäume ab 100 Zeilen virtuell zeichnen.
- Vollständig per Tastatur, sichtbarer Fokus, Kontrast nach WCAG 2.2 AA, Farbe nie allein.
- Umkehrbare Aktionen ohne Rückfrage, dafür mit „Rückgängig“.

## 8. Zielwerte, die jede PR einhält

Mit 100.000 Teilen und PostgreSQL 19 in der CI, p95: Filter 100 ms, Ebene aufklappen 50 ms, Stückliste mit 50.000 Zeilen 300 ms auf dem Server, Verwendungsnachweis 200 ms, Abgleich mit 10.000 Zeilen 500 ms, Änderung speichern 100 ms. Bündelgröße der Oberfläche beim Start höchstens 250 kB gzip ohne 3D. Die Messskripte liegen in `messungen/`.

## 9. Tests und Pull Requests

- Regeln der Fachlogik mit Unit-Tests, jede Route mit einem Vertragstest über beide Adapter, jede Ansicht mit einem Ablauf und einem Bildschirmfoto hell und dunkel.
- Kein Test wird abgeschaltet oder übersprungen, um grün zu werden.
- **Hilfen im Container:** Chrome liegt unter `/usr/bin/google-chrome`, Playwright unter `/opt/node-tools/node_modules/playwright-core`. WebGL läuft dort nur in Software, mit `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` (Vorlage `zielbilder/shot.cjs`). Für PostgreSQL 19 erst `dockerd` im Hintergrund starten, dann `docker run -d -p 5439:5432 -e POSTGRES_PASSWORD=test postgres:19`.
- Zweige `apNN/kurzbeschreibung`, kleine PRs, Squash-Merge. Vor dem Zusammenführen auf den Hauptstand aktualisieren. Konflikte in `package-lock.json` durch erneutes `npm install` lösen.
- Zusammenführen nur bei grüner CI. Der Auftraggeber hat das Zusammenführen durch Claude in diesem Repository erlaubt; die Nachricht dazu hängt der Koordinator an.
- Einstellungen des Repositorys (Schutz des Hauptstands, Geheimnisse) kann Claude nicht ändern. Die Regel „nur bei grüner CI“ hält deshalb jeder Thread selbst ein.
- **Keine Lizenzdatei anlegen,** solange der Auftraggeber nicht entschieden hat, ob das System verkauft wird. Eine einmal erteilte freie Lizenz lässt sich nicht zurücknehmen.
- **Das Repository ist öffentlich.** Keine Zugangsdaten, keine Personendaten, keine Kundendaten, nur künstliche Beispieldaten. Keine Marken oder Bilder anderer Hersteller.

## 10. Vorschau

`npm run build:preview` erzeugt einen Ordner mit `index.html`, relativen Pfaden und ohne Zugriff auf fremde Adressen. PGlite läuft in einem Worker, Daten bleiben im Browser. Beispielbestand: etwa 2.000 Teile und das Getriebe SG-200 mit 3D-Modell. STEP liest dort `occt-import-js` mit Hinweis auf die Grenzen. Am Ende jeder Welle wird die Vorschau veröffentlicht, damit der Auftraggeber sie ausprobieren kann.

**In der echten Artifact-Ansicht geprüft** (Vorlage: `vorschau-probe/`):
- PGlite läuft auf der Seite, im Worker und im Worker mit IndexedDB, Start in 1,6 bis 2,2 s. IndexedDB und OPFS sind da, `SharedArrayBuffer` nicht. Nichts verwenden, was Threads in WebAssembly braucht.
- Dateien mit den Endungen `.data` und `.tar.gz` lehnt der Dienst ab (HTTP 415). Deshalb `pglite.data` (gzip, dann Base64) und `pg_trgm.tar.gz` (Base64) beim Bauen in je ein `.js`-Modul packen und zur Laufzeit als `fsBundle` und als Erweiterung mit Blob-Adresse in `bundlePath` übergeben.
- `pglite.wasm` und `initdb.wasm` bleiben eigene Dateien, geladen mit `WebAssembly.compileStreaming` und übergeben als `pgliteWasmModule` und `initdbWasmModule`.
- Grenzen je Veröffentlichung: 256 Dateien, 32 MB je Datei, 64 MB zusammen. Größere 3D-Pakete vorher teilen.
- WebGL lässt sich im Container nicht prüfen, dort fehlt die Grafikkarte. 3D-Bilder zur Kontrolle mit Software-Darstellung in einem lokalen Chromium erzeugen.
