# Regeln für die Arbeit an diesem Repository

Ausführlich in `docs/technische-vorgaben.md`, Aufteilung der Arbeit in `docs/arbeitspakete.md`. Sprache in Doku, Kommentaren, Oberfläche und Commits: Deutsch. Bezeichner im Code: Englisch.

## Befehle

- `npm ci`, `npm run typecheck`, `npm test` (PGlite, ohne Docker), `npm run test:pg` (PostgreSQL 19 in Docker, vorher `dockerd` starten)
- `npm run dev` startet den Server mit eingebetteter Datenbank und Beispielgetriebe, `npm run seed -- 100000` füllt eine PostgreSQL-Datenbank, `npm run licenses` prüft Lizenzen
- `npm run build && npm run build:preview && npm run build:demo && npm run test:ui` prüft Server, Vorschau und 3D-Viewer im echten Browser, `npm run size` die Größe beim Start (höchstens 250 kB gepackt)
- `node scripts/measure-structure.ts` misst nach `npm run build` den Arbeitsplatz mit 10.000 Einbauorten und 50.000 Zeilen im Browser
- `npm run bench:index` misst Filter- und Strukturindex an der Datenbank aus `PLM_DATABASE_URL` gegen die Zielwerte
- `npm run bausteine` schreibt `docs/bausteine.md` neu, nötig nach jeder neuen oder geänderten Abhängigkeit, mit `-- --pruefen` sucht es Schwachstellen
- `node scripts/abnahme-betrieb.ts 1000` prüft die Auslieferung in Docker: einrichten, Totalausfall, Zeitpunkt zurückholen, aktualisieren und zurück. Braucht rund drei Minuten
- `node scripts/lasttest.ts` lässt viele Personen gleichzeitig arbeiten, Anleitung in `docs/lasttest.md`. Die CI prüft bei jeder Änderung die Zielwerte mit 100.000 Bauteilen und 100 Personen
- `node scripts/measure-browser.ts --adresse https://… --zertifikatEgal` misst am laufenden Testsystem App-Start, Filter und Struktur im Browser, mit `--bremse 4 --netz 20` auf einem langsamen Rechner
- Einzelner Test: `npx vitest run packages/db/test/regeln.test.ts`

## Grundsätze

1. PostgreSQL ist die einzige Quelle. Indizes im Arbeitsspeicher sind Kopien.
2. `packages/core` kennt weder Node noch Browser. Es wird ohne DOM und ohne Node-Typen geprüft und bekommt alles über `Ctx`.
3. Die Oberfläche spricht nur über `Client.call(...)` mit den Routen aus `packages/contracts`. Änderungen am Vertrag sind eigene, kleine Pull Requests.
4. Fertig heißt: läuft auf dem Server und in der Vorschau.
5. Nichts geschieht still. Ableiten, Abgleichen, Massenänderung, Einlesen und Zusammenführen zeigen zuerst eine Vorschau.

## Zwei Zugänge

- `apps/server` bietet jede Route aus dem Vertrag von selbst über HTTP an, `apps/preview/src/rpc.ts` dieselben Routen im Browser. Eine neue Route braucht dort keinen Code.
- Jede neue Route bekommt einen Test in `e2e/contract`, der über beide Zugänge läuft.
- Fehler kommen in der Oberfläche immer als `ClientError` mit `problem` an.

## Datenbank

- Migrationen in `packages/db/migrations`, nur vorwärts, nie eine zusammengeführte ändern. Nummern je Paket: AP1 `0010–0019`, AP3 `0030–0039`, AP4 `0040–0049` und so weiter.
- SQL nur mit Parametern. JSON-Werte immer als `JSON.stringify(wert)` übergeben, sonst verhalten sich `pg` und PGlite verschieden.
- Beide Umsetzungen liefern `bigint` und `numeric` als Zahl, `date` als `JJJJ-MM-TT` und Zeitpunkte als ISO 8601.
- PGlite hat nur eine Verbindung. In einer Transaktion immer das übergebene `db` benutzen, sonst wartet der Aufruf ewig.

## Fachlogik

- Eine Route umsetzen: Handler in `packages/core/src/<Ordner>/index.ts` eintragen. Eingaben sind dort schon umgewandelt und geprüft, das Recht der Route auch. Rechte am Bereich prüft der Handler mit `demand(ctx, recht, bereich)`.
- Schreibende Routen laufen vollständig in einer Transaktion und sind über `X-Request-Id` wiederholbar. Immer `ctx.db` benutzen und jede Änderung mit `record(...)` und `requestId` festhalten: daraus frischt der Verteiler die Indizes auf, bevor die Antwort hinausgeht.
- Fehler als `ProblemError('conflict', …)` werfen. Meldungen der Datenbank übersetzt `toProblem`, Einzelheiten gehören nie in die Antwort.
- Gesperrte Bereiche: in Listen als `hidden` ohne Nummer und Namen, einzeln als `not_found`. Prüfen mit `canSee`.
- Bauteile und Revisionen nur über `createParts`, `createRevisions`, `moveRevisions`, `writeParts` und `writeRevisions` ändern. Sie arbeiten mit Listen und führen Protokoll, eindeutige Werte und Zeiger mit.
- `missing` zählt alles, was bis zur Freigabe fehlt. „Zur Prüfung geben“ verlangt dasselbe (`goalOf`).
- Ein eigener Eintrag einer Klasse ersetzt den geerbten vollständig. Bei Fehlern in Attributen ist `path` der Schlüssel des Attributs.
- Konfiguration ändern nur über Entwurf, Probelauf und Veröffentlichen (`packages/core/src/config`). Neue Prüfungen am Entwurf gehören in `lint.ts`, Auswirkungen auf vorhandene Werte in `dry-run.ts`. Beides nutzt die Verwaltung im Browser über `@plm/core/config-draft`, soweit es keine Datenbank braucht.
- Ein Wert in `attrs` kann nach einem Typwechsel einen anderen Typ haben als sein Attribut. Vor dem Rechnen `typeof` prüfen.
- Werte aus `attrs` nach Schlüssel nur mit `scopeOf` oder `Object.hasOwn` lesen.
- 3D-Beispieldaten in `packages/testdata/assets` erzeugt `packages/testdata/scripts/sg200-assets.ts` aus einem Modell in OpenCASCADE: STEP, Anzeigepakete in drei Stufen, Vorschaubilder, eine Datei wie aus Blender. Nie von Hand ändern, die Prüfsummen stehen in `index.json`.
- Stücklisten ändern immer über `editSheets` oder `editEbom` in `packages/core/src/bom`, nie mit eigenem SQL: nur dort laufen Kreisprüfung, Protokoll und Rückgängig. Der Kern des Abgleichs (`bom/align.ts`) ist reine Rechnung, neue Regeln bekommen dort zuerst ein Beispiel in `abgleich-kern.test.ts`.
- Änderungen laufen nur über `packages/core/src/changes`: `edit.ts` (Entwurf), `flow.ts` (Prüfung und Freigabe, alles in einer Transaktion), `read.ts`. Wer mitgearbeitet hat, sagt `ownWork`. Eine Revision in einer offenen Änderung geht nicht einzeln weiter.
- Benachrichtigungen nur mit `notify(ctx, [...])` aus `changes/notify.ts`: es lässt die auslösende Person und alle ohne Leserecht weg. Tägliches gehört in `changes/reminders.ts` und muss wiederholbar sein.
- Ein Punkt in `missing` nennt `partId` und `attributeKey`, `MissingLink` macht daraus den Link zum Feld (`?feld=`).
- `workbench()` aus `@plm/testdata/workbench` beschreibt kleine Produkte mit EBOM, Design-BOM und Zuordnung in wenigen Zeilen.
- Tests: `startSystem()` aus `@plm/testdata/testing` liefert ein laufendes System mit dem Getriebe SG-200 auf beiden Datenbanken.

## Anmeldung, Rechte, Protokoll

- Anmeldung im Server: `accounts.ts` (Konten und Sitzungen), `oidc.ts` (Firmenkonto), `admin.ts` (erstes Konto). Ohne Einrichtung gibt es nur außerhalb des Betriebs die Auswahl einer Person. Freigaben verlangen einen frischen Nachweis (`access/signature.ts`).
- `dispatch.ts` nimmt Attribute ohne Leserecht aus jeder Antwort (`access/redact.ts`). Einträge des Protokolls gehen nur durch `presentEvents`, Dateien nur nach `fileAccess` hinaus, Meldungen über ein anderes Teil nennen es mit `nameFor`.
- `ctx.vault` versiegelt das Protokoll und verschlüsselt Geheimnisse in der Datenbank. Der Schlüssel ist `PLM_SECRET`, ohne ihn sind alte Siegel und Webhook-Schlüssel verloren.
- Eine neue Route braucht einen Eintrag in `e2e/contract/rechte.test.ts` mit allen Rollen. Kann sie Teile nennen, gehört sie auch in `geheim.test.ts`.

## Einlesen und Ausgeben

- `packages/core/src/io`: `table.ts` ist das gemeinsame Bild einer Tabelle, `csv.ts`, `xlsx.ts` und `pdf.ts` kennen nur Formate, `cells.ts` stellt Werte dar und liest sie. Was `render` schreibt, muss `parse` wieder als denselben Wert lesen: eine neue Sorte von Attribut bekommt dort beides und ein Beispiel in der Rundreise in `tabellen.test.ts`.
- `tableImport` schreibt erst mit dem `token` eines Prüflaufs. Geschrieben wird nur über `createParts`, `writeParts`, `writeRevisions` und `editSheets`. Fehler nennen Zeile und Spalte der Datei, mehrdeutige Zahlen wie „1.234“ werden gemeldet und nie geraten.
- Zur Oberfläche gehören `features/io`: `TablePage` liest ein, `ExportDialog` gibt aus. In der Vorschau bietet er die Tabelle zum Kopieren an.
- Eine neue Route braucht einen Eintrag in `ABOUT` (`packages/contracts/src/openapi.ts`), daraus entstehen die Seite „Schnittstelle“ und `/api/openapi.json`. Dazu gehört ein Aufruf mit `show(...)` in `scripts/beispiele.ts`: `npm run beispiele` schreibt damit die Beispiele in `packages/contracts/src/examples.ts` neu, auch nach jeder Änderung am Vertrag.
- Webhooks füllt der Auslöser `event_webhooks` aus dem Protokoll. Eine neue Art von Meldung gehört in `webhook_event_name()` (neue Migration) und in `WebhookEvent`. Verschickt wird nur über `apps/server/src/webhook.ts`, dort stehen die Sperren für das eigene Netz.
- `PLM_TEST_PG=… node scripts/measure-import.ts 20000` misst Einlesen und Ausgeben.

## 3D-Dateien

- `packages/convert` liest Netzformate und bereitet auf, im Server und im Browser gleich. STEP und IGES lesen `apps/converter/python/occt.py` (Server) und `read/simple-cad.ts` (Vorschau).
- Fremde Dateien öffnet nur der abgeschottete Kindprozess aus `apps/converter`, nie der Server selbst. Erwartete Fehler sind `FileError` mit verständlichem Text.
- Ein Import legt nur einen Vorschlag an, erst `importConfirm` ändert etwas. Neue Regeln zum Wiedererkennen gehören in `design/match.ts` mit Beispiel in `match.test.ts`.
- Gleiche Formen in anderer Lage findet `packages/convert/src/twins.ts`, gespiegelte zählen nicht. Ob daraus ein Bauteil mit mehreren Einbauorten wird, entscheidet `design/combine.ts` am Namen: neue Regeln dort zuerst mit Beispiel in `gleiche-formen.test.ts`.
- Tests mit OpenCASCADE brauchen `PLM_PYTHON`, ohne werden sie übersprungen. In der CI laufen sie immer.

- Normteile unter alten Namen („DIN 912 - M8 x 35“) erkennt `design/standard.ts`, gleichwertige DIN- und ISO-Normen stehen in `index-store/fold.ts`. STEP mit Umlauten aus alten Programmen wandeln `as_utf8` (Server) und `asUtf8` (Vorschau) um.

## Indizes

- Filter- und Strukturindex teilen sich einen Speicher (`packages/core/src/index-store`). Neue Angaben je Teil: Spalte in `kinds.ts`, Abfrage in `load.ts`, Auslöser für `plm_part` in einer Migration, Vergleich in `index-sql.test.ts`.
- Baselines lädt `structure.prepare(rule)`. Für `rule` in der Eingabe einer Route geschieht das von selbst, sonst vorher aufrufen.

## Betrieb

- `deploy/plm` bedient das System, `docs/betrieb.md` ist die Anleitung dazu. Beides zusammen ändern.
- `apps/backup` schreibt den Ordner der Sicherung. Was zurückgeholt wird und was weg darf, entscheidet reine Rechnung in `repository.ts`, neue Regeln dort zuerst mit Beispiel in `sicherung.test.ts`.
- Störungen erkennt `packages/core/src/system/trouble.ts`. Dieselbe Liste steht auf der Seite „System“ und geht einmal als Benachrichtigung hinaus.
- Es laufen meist zwei Serverprozesse (`PLM_SERVER_ZAHL`), jeder mit eigenen Indizes. Ein Browser bleibt über das Cookie `plm_server` bei einem. Nichts nur im Arbeitsspeicher eines Prozesses merken, was ein anderer wissen muss.
- Eine neue Einstellung des Servers gehört in `deploy/compose.yaml`, sonst kommt sie im Betrieb nie an.
- Im Betrieb ist das Dateisystem schreibgeschützt: schreiben nur nach `PLM_DATA_DIR` und `/tmp`. Der Umwandler und die Sicherung haben kein Internet.

## Oberfläche

- Bausteine und Farben liegen in `packages/ui`. Die Seite `/bausteine` zeigt jeden in allen Zuständen, `e2e/bausteine.spec.ts` prüft sie auf Barrierefreiheit und Tastatur, `e2e/tempo.spec.ts` das Rollen. Ein neuer Baustein kommt auf die Seite und in den Test.
- Listen und Bäume mit `Table`: `row(i)` liefert die Zeile oder undefined, solange sie lädt, `columns` immer mit `useMemo`. Attribute eingeben mit `AttributeField`, Rückmeldung mit Rückgängig über `useToasts().show({ text, undo })`, Spalten mit `Split`.
- Texte, die ein Baustein selbst mitbringt, stehen in `packages/ui/src/texts.ts`.
- Farben nur über die Variablen aus `style.css`, dort gibt es hell und dunkel zugleich.
- Seiten liegen in `apps/web/src/features/<Bereich>`, eingetragen in `app.tsx`. Große Pakete wie den 3D-Viewer erst beim Öffnen der Seite nachladen (`lazy`).
- Daten holen mit `useCall(thema, route, eingabe)`. Das Thema (`part`, `config`, `job`, `notification`) sagt, welche Live-Meldung die Daten auffrischt. Wann, entscheidet `client/refresh.ts`: Eigenes sofort, sichtbare Teile nach rund 2 s, alles andere nach etwa 30 s. Nie auf jede Meldung hin alles neu laden, bei 500 Personen legt das den Server lahm. Eine schreibende Route ohne Wirkung auf Bauteile gehört dort in `NO_PARTS`.
- Der Arbeitsplatz Struktur (`features/structure`) hat eine Auswahl für Baum, 3D-Modell und Angaben (`useWorkspace`). Jede Änderung läuft über `edits`, dort stehen Rückmeldung, Rückgängig und Fehler. Rechnen mit großen Bäumen gehört ohne React nach `forest.ts`. Zeilen zieht man mit `move` an `Table`, daneben braucht es immer einen Weg mit der Tastatur.
- Ob ein Teil gesperrt ist oder ausläuft, zeigt überall `UsageMark` aus `features/parts/mark.tsx`. Ein Auswahlfeld neben anderen bekommt eine Überschrift und einen Ausweg, im Arbeitsplatz mit `Swapping`.
- Jeder Text steht in `src/texts/de.ts` und `en.ts`, die des Arbeitsplatzes in `structure.ts`, damit sie erst mit ihm laden. Attribute, Klassen und Listen bringen ihre Namen aus der Konfiguration mit.
- Verweise nur mit `Link` und `router.go`. In einem Artifact kommen in der Adresse nur Buchstaben, Ziffern und Bindestriche durch, das regelt `hashRouter`.
- In der Vorschau gehen Herunterladen, `alert` und `confirm` nicht. Rückfragen stehen in der Seite.
- Jede Seite setzt ihren Titel mit `useTitle` und hat genau eine `h1`. Befehle für Strg+K meldet sie mit `useCommands` an, die Liste mit `useMemo`. Hell und dunkel schaltet `theme.ts` über `data-theme`.
- Kommentare an einer Stelle im 3D-Modell zeigt `features/structure/comments.tsx`, der Link dorthin ist `struktur/<Teil>?kommentar=<Nummer>`.
- Die Verwaltung (`features/admin`) ändert die Konfiguration nur über `store.edit(s => …)` aus `useDraft()`. Das speichert von selbst, führt gleichzeitige Änderungen zusammen (`config/merge.ts`) und liefert Rückgängig. Rechnen am Entwurf gehört ohne React nach `model.ts`, Texte nach `texts/admin.ts`. Ein neues Feld der Konfiguration braucht einen Namen in `changes.tsx` (`field.*`).
- Angaben an Bauteil und Revision speichert `saveValues` aus `features/parts/edit.ts`, im Datenblatt über `useSaver`: führt gleichzeitige Änderungen zusammen, fragt bei derselben Angabe nach und bietet Rückgängig an. Nie `partPatch` oder `revisionPatch` von Hand.
- `?teile=20000` in der Adresse der Vorschau füllt sie zum Messen.
- `e2e/durchlauf.spec.ts` geht einen Auftrag mit zwei Personen und echter Anmeldung durch alle Ansichten. Ein neuer Schritt im Ablauf gehört dort hinein.
- Eine neue Seite bekommt einen Test in `e2e/preview.spec.ts` (Struktur: `e2e/struktur.spec.ts`, Änderungen: `e2e/aenderungen.spec.ts`, Verwaltung: `e2e/verwaltung.spec.ts`, Helfer in `e2e/hilfe.ts`) und Bilder in hell und dunkel.

## Pull Requests

- Klein halten, Squash-Merge, nur bei grüner CI zusammenführen. Kein Test wird abgeschaltet, um grün zu werden.
- Neue Abhängigkeit nur mit Begründung in der Pull Request und erlaubter Lizenz (MIT, ISC, BSD, Apache-2.0, 0BSD, MPL-2.0).
- Das Repository ist öffentlich: keine Zugangsdaten, keine Personen- oder Kundendaten, keine Lizenzdatei.
