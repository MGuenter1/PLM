# Arbeitspakete

17 Pakete in 5 Wellen, je Paket ein Thread. Eine Welle startet, wenn die vorige zusammengeführt und die CI auf dem Hauptstand grün ist. Vor Beginn lesen: `technische-vorgaben.md`, `packages/contracts/src/index.ts` (Vertrag), `packages/core/src/runtime.ts`, `packages/db/migrations/0001_schema.sql`, dazu den genannten Abschnitt im [Konzept](https://claude.ai/artifact/69u9CnVTGo156x15aBX7fW).

| Paket | Welle | Baut auf | Effort |
| --- | --- | --- | --- |
| AP1 Fundament | 0 | – | xhigh |
| AP2 Design-System und App-Rahmen | 1 | AP1 | high |
| AP3 Konfigurierbare Attribute | 1 | AP1 | xhigh |
| AP4 Bauteile und Revisionen | 1 | AP1 | xhigh |
| AP5 Filter- und Strukturindex | 1 | AP1 | xhigh |
| AP6 Stücklisten und Abgleich | 1 | AP1 | max |
| AP7 Design-BOM und 3D-Aufbereitung | 1 | AP1 | xhigh |
| AP8 3D-Viewer mit 60 Bildern/s | 1 | AP1 | max |
| AP9 Ansicht Bauteile | 2 | AP2, AP3, AP4, AP5 | high |
| AP10 Ansicht Struktur | 2 | AP2, AP5, AP6, AP7, AP8 | xhigh |
| AP11 Verwaltung | 2 | AP2, AP3 | high |
| AP12 Änderungen und Freigabe | 2 | AP2, AP4, AP6 | high |
| AP13 Import und Export | 2 | AP2, AP4, AP6 | medium |
| AP14 Anmeldung, Rechte, Protokoll | 3 | Welle 2 | xhigh |
| AP15 Betrieb und Auslieferung | 3 | AP1, AP7 | medium |
| AP16 Gesamt- und Lasttest | 3 | Welle 2 | high |
| AP17 Ingenieur-Review und Optimierung | 4 | alle | max |

**Sofort starten:** AP1 und der erste Schritt von AP8. Die 3D-Testseite braucht nichts vom Fundament, und die Messung des Auftraggebers darauf ist die einzige Angabe, die von außen kommt.

**Kritischer Weg:** AP1, AP6, AP10, AP14, AP17. **Wird das Nutzungslimit knapp,** in Welle 1 zuerst AP2, AP4, AP5, AP6, AP8 und in Welle 2 zuerst AP9, AP10. AP13 und AP15 vertragen am ehesten Aufschub.

**Jede Übergabe enthält:** zusammengeführte PRs, grüne CI, Ergebnis jeder Abnahme mit Zahl oder Bildschirmfoto, offene Punkte in `docs/offene-punkte.md`.

---

## Welle 0

### AP1 Fundament

**Liefert**
- Repository nach dem Aufbau in den Vorgaben, `CLAUDE.md` mit den Regeln in Kurzform, CI mit Typprüfung, Tests auf PGlite und PostgreSQL 19, Bündelgröße.
- `packages/contracts`, `packages/db` mit Migration 0001, `runtime.ts`, Routenverteiler, der jede Route aus `contracts.ts` prüft, ausführt und Fehler in `Problem` übersetzt. Pfad- und Abfragewerte kommen als Text an und werden mit `Value.Convert` umgewandelt. Zwei Adapter: HTTP in `apps/server` und direkt im Browser in `apps/preview`.
- Grundlage der Konfiguration: Laden, `validateAttrs`, `missingFor`, Ausdruckssprache, Benennung. Startkatalog mit etwa 16 Klassen und 45 Attributen für den Maschinenbau.
- `record(...)` für das Protokoll, `Actor` mit den fünf Grundrollen, Anmeldung vorerst über eine Benutzerauswahl nur für Entwicklung.
- Dateispeicher (Ordner und Browser), Hochladen in Teilen, Auftragstabelle mit einem Beispielauftrag, Live-Meldungen.
- `packages/testdata`: Getriebe SG-200 aus der Mini-Demo als Bauteile, Design-BOM, EBOM mit fünf absichtlichen Abweichungen und Szene; Generator nach `messungen/gen.js`.
- Vorschau als Ordner, veröffentlicht als Artifact.

**Abnahme**
- `npm ci && npm test` läuft in einem frischen Container ohne Docker durch.
- Alle 34 Regeltests aus `test.sql` bestehen auf beiden Datenbanken.
- `configGet`, `partGet` und ein Hochladen laufen über beide Adapter mit denselben Tests.
- Die Vorschau öffnet sich im Artifact und zeigt Daten aus PGlite. Vorlage und Stolpersteine: `vorschau-probe/` und Abschnitt 10 der Vorgaben.

**Hinweis:** Das Gerüst als erste PR in den Hauptstand bringen, dann in kleinen Schritten ausbauen. Alles, was Welle 1 braucht, muss vor deren Start stehen.

---

## Welle 1

### AP2 Design-System und App-Rahmen

**Konzept:** Bedienoberfläche, Zielbilder. **Liefert**
- Farben, Schrift und Abstände der Mini-Demo als Variablen, hell und dunkel. Schrift Figtree wird mitgeliefert, nicht nachgeladen.
- Bausteine: Knopf, Eingaben passend zu allen zwölf Attributtypen, Auswahl mit Suche, Tabelle mit fester Kopfzeile, Spaltenwahl und virtuellem Rollen, Baum-Tabelle, Reiter, Dialog, Seitenblatt, Menü, Hinweis, Statuskennzeichen, Rückgängig-Leiste, leere und fehlerhafte Zustände, geteilte Spalten mit verschiebbarer Grenze.
- Rahmen: Navigation, Strg+K-Suche, Benachrichtigungsglocke, Sprach- und Farbumschalter, Fehlerseite, Adressen.

**Abnahme**
- Vorschauseite zeigt jeden Baustein in allen Zuständen, hell und dunkel, mit Bildschirmfotos.
- Tabelle und Baum rollen mit 50.000 Zeilen ohne ausgelassene Bilder (p95 unter 16,7 ms im Test ohne Grafikkarte dokumentieren).
- Automatische Prüfung auf Barrierefreiheit ohne Befund, vollständige Bedienung per Tastatur getestet.

### AP3 Konfigurierbare Attribute

**Konzept:** Konfigurierbare Attribute. **Routen:** `draft*`, `configReleases`, `configRestore`. **Liefert**
- Entwurf, Probelauf gegen alle vorhandenen Revisionen, Veröffentlichen in einer Transaktion, Zurücknehmen, Ausgeben und Einlesen als Datei.
- Erkennen gefährlicher Änderungen: neue Pflicht, engere Grenzen, Typwechsel mit Umwandlungsbericht, entfernte Listeneinträge, die noch verwendet werden.
- Vererbung über Klassen, bedingte Sichtbarkeit, berechnete Attribute mit Neuberechnung nach Formeländerung als Auftrag.
- Schlüssel sind unveränderlich, Stilllegen statt Löschen.

**Abnahme**
- Neues Attribut an der Klasse Schraube: nach dem Veröffentlichen in höchstens 5 s in jedem Serverprozess sichtbar, pflegbar und filterbar, ohne Neustart.
- Probelauf über 100.000 Teile unter 10 s, Ergebnis stimmt mit einer unabhängigen SQL-Abfrage überein.
- Zurücknehmen stellt den vorigen Stand vollständig her, Werte bleiben erhalten.

### AP4 Bauteile und Revisionen

**Konzept:** Bauteile anlegen und pflegen, Revisionen und Freigabe. **Routen:** `part*`, `revision*`, `attachment*`, `duplicates`, `namePreview`, `bulk*`. **Liefert**
- Anlegen, Kopieren, Ändern, Löschen, Zusammenführen, Ersetzen, Nutzungsstatus, Nummernkreise. Lücken nach einem Abbruch sind erlaubt, doppelte Nummern nie.
- Revisionen mit Statuswechseln und allen Freigabeprüfungen, Vergleich zweier Revisionen, Verlauf.
- Dublettensuche nach Name, Norm mit Maßen und Formkennung.
- Massenänderung mit Vorschau, Merkmal für unveränderte Grundlage, neue Revisionen gebündelt in einer Änderung, Rückgängig.

**Abnahme**
- Tests für jede Regel des Abschnitts, auch für gleichzeitiges Ändern durch zwei Benutzer (`conflict` mit aktuellem Stand).
- 200 gleichzeitige Anlagen erzeugen 200 verschiedene Nummern.
- Massenänderung an 10.000 Teilen unter 2 s mit vollständigem Protokoll.

### AP5 Filter- und Strukturindex

**Konzept:** Filter und Suche, Systemarchitektur. **Vorlage:** `messungen/colindex.js`, `messungen/bom.js`. **Routen:** `partsQuery`, `partsRows`, `partsMatch`, `partsValues`, `suggest`. **Liefert**
- Spaltenindex für alle Attributtypen und Systemfelder, Trefferzahlen je Attribut ohne die eigene Einschränkung, Textsuche mit Teilwörtern und gleichgesetzten Zeichen (`x` und `×`, Umlaute), Sortieren, Kriterium „verbaut in“.
- Strukturindex: Auflösen nach allen fünf Ansichtsregeln, Verwendungsnachweis über alle Ebenen, Kreisprüfung.
- Nachführen über `plm_part` in Bündeln, Neuaufbau ohne Unterbrechung, nächtlicher Vergleich mit SQL.
- Rechte: Ergebnisse und Zahlen nur aus sichtbaren Bereichen.

**Abnahme**
- Ergebnis gleich einer SQL-Abfrage für 500 zufällige Filter und 200 zufällige Strukturen, je Ansichtsregel.
- `partsMatch` und `partsValues` liefern Filter und Farben für eine Szene mit 10.000 Teilen in unter 50 ms.
- 100.000 Teile: Filter mit 9 Trefferzahlen p95 unter 20 ms, Auflösen von 50.000 Positionen unter 100 ms, Aufbau unter 5 s.
- Eine Änderung ist nach höchstens 50 ms in allen Prozessen im Ergebnis.

### AP6 Stücklisten und Abgleich

**Konzept:** Design-BOM und EBOM. **Routen:** `ebom*`, `whereUsed`, `bomCompare`, `baseline*`, `alignment*`. **Liefert**
- EBOM bearbeiten in Schritten mit Rückgängig, Positionsnummern, Alternativteile, Kreisprüfung, Mengenübersicht, Massenberechnung mit Kennzeichnung fehlender Werte.
- Ableitung aus der Design-BOM in den sechs Schritten des Konzepts, als Vorschlag.
- Abgleich mit fünf Abweichungsarten, Vorschlag je Zeile, begründete Ausnahmen, die bei Änderung wieder erscheinen.
- Vergleich EBOM gegen EBOM, Design gegen Design, Design gegen EBOM. Baselines. Einfrieren bei der Freigabe.

**Abnahme**
- Mindestens 40 Tests mit kleinen, von Hand geprüften Beispielen: Gliederungsbaugruppen, Referenzgeometrie, Meterware, Alternativteile, gleiche Teile in zwei Positionen, verschobene Unterbaugruppe.
- Zufallstest: Ableiten, dann Abgleich ergibt keine Abweichung; jede eingestreute Abweichung wird mit richtiger Art gefunden.
- 10.000 EBOM-Zeilen gegen 44.000 Positionen p95 unter 500 ms.

### AP7 Design-BOM und 3D-Aufbereitung

**Konzept:** Design-BOM und EBOM, 3D-Visualisierung. **Vorlage:** `messungen/conv.py`, `mkstep.py`, `opt.mjs`. **Routen:** `design*`, `import*`, `scene`, `features`. **Liefert**
- Design-BOM von Hand: Modelle und Baugruppen anlegen, Positionen einfügen, verschieben, ersetzen, entfernen, als Referenzgeometrie kennzeichnen, mit Bauteilen verknüpfen. Alles mit Rückgängig und nur im Modellstand in Arbeit.
- Dienst, der Aufträge abholt: STEP, IGES, GLB/glTF, STL, 3MF. Struktur, Namen, Farben, Einheiten, Lage, Formkennung, Volumen, exakte Merkmale, drei Detailstufen, Kanten, Vorschaubild.
- Erneuter Import mit Wiedererkennung in der Reihenfolge Kennung, Name und Bauteil, Form, Lage; Bericht mit unsicheren Treffern und Bestätigung.
- Blender: eigenes Feld „Teilenummer“ (auch `part_number`, `plm_part`) verknüpft mit dem Bauteil.
- Abschottung: eigener Prozess ohne Netz, Grenzen für Zeit, Speicher und Dateigröße, verständliche Fehlermeldung.
- Ersatz in der Vorschau mit `occt-import-js`.

**Zuerst:** Eine einfache Baugruppe mit Claude 3D Builds erzeugen oder vom Auftraggeber erbitten, als STEP ausgeben und prüfen, ob Struktur und Namen enthalten sind. Ergebnis im Konzept nachtragen.

**Abnahme**
- Je Format mindestens zwei Beispieldateien, Volumen auf 0,5 % genau, Anzahl und Namen der Positionen exakt.
- 1.000 verbaute Teile in höchstens 5 s, 1.000 verschiedene Formen in höchstens 40 s auf 4 Kernen.
- Zweiter Import mit 5 % geänderten Positionen: alle unveränderten Zuordnungen bleiben, keine falsche ohne Kennzeichnung „unsicher“.
- Eine von Hand angelegte Design-BOM ohne 3D-Datei nimmt später eine STEP-Datei auf, ohne Zuordnungen zu verlieren.
- Eine kaputte, eine leere und eine übergroße Datei enden mit klarer Meldung, der Dienst läuft weiter.

### AP8 3D-Viewer mit 60 Bildern/s

**Konzept:** 3D-Visualisierung, Abschnitt „Von 44 auf 60 Bilder pro Sekunde“. **Vertrag:** `Viewer` in `runtime.ts`, `Scene` und `Pack` in `contracts.ts`. **Liefert**
1. **Zuerst die Testseite:** derselbe Aufbau wie `bench(10000)` im Prototyp, dazu Schalter für jede Maßnahme einzeln und einen Knopf, der alles nacheinander misst und einen kurzen Bericht zum Kopieren ausgibt. Als Artifact veröffentlichen und den Auftraggeber um die Messung bitten. Dieser Schritt beginnt zeitgleich mit AP1 und braucht nur three.js. Danach ohne Warten weiterarbeiten.
2. Zeichnen: indizierte und für den Zwischenspeicher sortierte Netze, Bündel statt einzelner Zeichenbefehle mit Teilenummer je Eckpunkt und einer Zustandstextur (Farbe, sichtbar, gewählt, Lage), Detailstufe nach Bildpunkt-Abweichung, Überspringen verdeckter und winziger Teile in Bewegung, einfaches Licht und geringere Auflösung in Bewegung, Regler auf 16,7 ms, volle Güte im Stand.
3. Funktionen des Vertrags: Auswahl in beide Richtungen, ausblenden, isolieren, durchscheinend, einfärben, drei Schnitte mit Deckflächen, Explosion, Messen mit Fang auf Kanten und Kreise, Vergleich zweier Stände, Kommentarpunkte, Bild ausgeben.
4. Laden in Paketen, große Teile zuerst, Abbruch beim Wechsel, Freigabe des Grafikspeichers.

**Abnahme**
- Testseite auf dem Rechner des Auftraggebers: mindestens 60 Bilder/s im selben Test, der 44 ergab. Bis das Ergebnis vorliegt, bleibt der Punkt offen und wird so berichtet.
- Zielzahlen der Vorgaben für Zeichenbefehle und Dreiecke, im Test nachgezählt.
- Klick in 10.000 Teilen trifft das richtige Teil, unter 50 ms. Auswahl von außen im nächsten Bild sichtbar.
- Ergebnisse der Messfunktion stimmen bei STEP auf 0,001 mm mit den Merkmalen überein.
- Bilder mit Vergleichsfotos geprüft (Software-Darstellung im Container genügt für Richtigkeit, nicht für Geschwindigkeit).

---

## Welle 2

### AP9 Ansicht Bauteile

**Konzept:** Bauteile anlegen und pflegen, Filter und Suche, Zielbilder. **Liefert** Bauteilliste mit Filterspalte, Trefferzahlen, Spaltenwahl, gespeicherten Ansichten und Massenänderung; Datenblatt mit Attributen, Revisionen, EBOM, Verwendung, 3D-Bild, Dokumenten, Verlauf und Kommentaren; Anlegen mit Dublettenhinweis; Vergleich zweier Revisionen; Startseite mit eigener Arbeit.

**Abnahme:** Neues Teil in unter 30 s und ähnliches in unter 10 s, mit Ablauftest belegt. Filterklick bis Anzeige p95 unter 100 ms in der Vorschau mit 20.000 Teilen. Konflikt beim gleichzeitigen Ändern wird verständlich gelöst.

### AP10 Ansicht Struktur

**Konzept:** Design-BOM und EBOM, Bedienoberfläche, Zielbilder. **Liefert** den Arbeitsplatz mit Baum, 3D und Angaben; Reiter Design-BOM, EBOM und Abgleich; Bearbeiten der EBOM in der Zeile, per Ziehen und Einfügen aus Excel; Bearbeiten der Design-BOM von Hand samt Kennzeichnung als Referenz; Ableitung mit Vorschau; Abgleich mit Übernehmen, Begründen und Rückgängig; Ansichtsregel, Vergleich, Einfärben nach Attribut, Filter in 3D; Hochladen einer 3D-Datei mit Fortschritt und Bestätigung unsicherer Treffer.

**Abnahme:** Klick im Baum bis Markierung in 3D unter 100 ms und umgekehrt bei 10.000 Teilen. Stückliste mit 50.000 Zeilen in unter 1 s bedienbar. Vom STEP bis zur bestätigten EBOM des SG-200 als Ablauftest ohne Umweg.

### AP11 Verwaltung

**Konzept:** Konfigurierbare Attribute, Zielbilder. **Liefert** Klassenbaum, Attributliste, Bearbeiten eines Attributs mit lebender Formularvorschau, Wertelisten mit Einlesen aus Excel, Probelauf mit Beispielteilen, Veröffentlichen mit Notiz, Verlauf und Zurücknehmen, Nummernkreise, Benutzer, Rollen und Bereiche, Zustand des Systems.

**Abnahme:** Ein Attribut mit Liste, Pflicht ab Freigabe und Bedingung entsteht in unter 2 Minuten, ohne Hilfe zu lesen. Gefährliche Änderungen sind vor dem Veröffentlichen unübersehbar.

### AP12 Änderungen und Freigabe

**Konzept:** Revisionen und Freigabe, Rollen und Rechte. **Routen:** `change*`, `comment*`, `notification*`, `subscribe`, `workList`. **Liefert** Logik und Ansicht: Änderung mit betroffenen Teilen, Auswirkung über den Verwendungsnachweis, Prüfauftrag, Bestätigung mit erneuter Anmeldung, gemeinsame Freigabe aller Revisionen in einer Transaktion, Schnellweg für eine einzelne Revision, Kommentare mit 3D-Bezug, Benachrichtigungen, Erinnerungen vor Ablauf eines Datums. Bis AP14 fertig ist, bestätigt ein Platzhalter die erneute Anmeldung.

**Abnahme:** Freigabe einer Baugruppe mit 200 Teilen ganz oder gar nicht. Niemand kann die eigene Arbeit freigeben, solange das Vier-Augen-Prinzip gilt. Jede fehlende Angabe ist mit einem Klick erreichbar.

### AP13 Import und Export

**Konzept:** Schnittstellen und Datenübernahme. **Routen:** `tableImport`, `exportStart`, `webhook*`. **Liefert** Excel- und CSV-Import für Bauteile und EBOM mit vorgeschlagener Zuordnung, Prüflauf und Fehlerliste je Zeile; Ausgabe als Excel, CSV und PDF, ein- und mehrstufig; Webhooks mit Signatur und Wiederholung, Adressen im internen Netz nur nach Freigabe durch die Administration; lesbare Beschreibung der Schnittstelle aus `contracts.ts`.

**Abnahme:** 20.000 Zeilen in unter 60 s. Ausgeben und wieder einlesen ergibt „keine Änderung“. Umlaute, deutsches Dezimalkomma und Datumsformate richtig.

---

## Welle 3

### AP14 Anmeldung, Rechte, Protokoll

**Konzept:** Rollen, Rechte und Nachvollziehbarkeit, Betrieb und Sicherheit. **Routen:** `user*`, `role*`, `area*`, `token*`, `audit*`, dazu `/auth/*`. **Liefert** OpenID Connect mit Zuordnung von Gruppen zu Rollen, eigene Konten für kleine Teams, Sitzungen und Zugangsschlüssel für Skripte (Tabellen für Konten und Sitzungen in eigener Migration), Bereiche und „nicht einsehbar“, Schreib- und Leserechte je Attribut, Prüfsiegel des Protokolls, Schutz gegen übliche Webangriffe, Ratenbegrenzung, Sicherheitsköpfe.

**Abnahme:** Für jede der Routen und jede Rolle ein automatischer Test „darf“ und „darf nicht“. Kein Weg verrät Nummer, Name, Anzahl oder Bild eines gesperrten Teils, auch nicht Suche, Export, Live-Meldung, Datei-Link und Fehlermeldung. Eine nachträgliche Änderung am Protokoll wird gefunden.

### AP15 Betrieb und Auslieferung

**Konzept:** Betrieb und Sicherheit. **Route:** `systemStatus`. **Liefert** Docker Compose mit einem Befehl, Grundeinrichtung, laufende Sicherung mit Wiederherstellung auf einen Zeitpunkt, monatliche Probe, Aktualisierung mit Rückweg, Überwachungsseite, Liste der Bausteine Dritter mit Schwachstellenprüfung, Anleitung auf Deutsch.

**Abnahme:** Frischer Server bis zur Anmeldung nach Anleitung. Wiederherstellung auf einen Zeitpunkt vorgeführt, Datenverlust höchstens 5 Minuten, Dauer gemessen.

### AP16 Gesamt- und Lasttest

**Liefert** durchgehende Abläufe über alle Ansichten, Lasttest mit 500 Benutzern und 100.000 Teilen, Test mit 1 Mio. Teilen, Messung von Startzeit, Klick bis 3D und Rollen im Browser, Langzeitlauf über eine Stunde, Vergleich der Indizes mit der Datenbank unter Last. Trägt alle Zahlen in das Konzept ein, Abschnitt Performance.

**Abnahme:** Alle Zielwerte des Konzepts belegt oder mit Ursache und Plan offen benannt. Kein Anstieg des Speicherbedarfs im Langzeitlauf.

---

## Welle 4

### AP17 Ingenieur-Review und Optimierung

Der Thread arbeitet wie ein Konstrukteur, der das System zum ersten Mal sieht, in der Vorschau und auf dem Server. Erst die Aufgaben lösen, dann den Code ansehen.

**Prüfaufgaben**
1. Eine Zylinderschraube M8×30 suchen, die es schon gibt. Dann eine M8×32 anlegen, die es nicht gibt.
2. Eine Wellendichtung nach Innendurchmesser, Temperatur und Werkstoff finden.
3. Eine Baugruppe als STEP hochladen und bis zur bestätigten EBOM bringen.
4. Einen neuen Stand derselben Baugruppe laden, in dem zwei Teile verschoben, eines ersetzt und vier Schrauben neu sind.
5. Ein freigegebenes Teil ändern: neue Revision, Grund, Zeichnung, Prüfung, Freigabe.
6. Herausfinden, in welchen Endprodukten ein gesperrtes Lager steckt, und es überall ersetzen.
7. Als Administrator das Attribut „Beschichtung“ mit Liste und Bedingung einführen und an 500 Teilen setzen.
8. Den Stand eines Produkts vom vorigen Monat mit dem heutigen vergleichen, in Liste und 3D.
9. Den Abstand zweier Bohrungen und den Durchmesser einer Welle messen, dann einen Schnitt durch das Lager legen.
10. Eine Teileliste aus Excel übernehmen, die Fehler enthält.
11. Eine Stückliste für den Einkauf ausgeben, summiert über alle Ebenen.
12. Mit zwei Benutzern gleichzeitig dieselbe EBOM bearbeiten.

**Je Aufgabe:** Zeit, Klicks, Fehler, Stellen des Zögerns, Bildschirmfoto. **Dazu prüfen:** fachliche Richtigkeit an von Hand gerechneten Beispielen, Fachsprache, Verhalten bei falscher Bedienung, Aussehen neben den Zielbildern, Zielwerte.

**Befunde:** `docs/maengel.md` mit Stufe kritisch (falsches Ergebnis, Datenverlust, Sackgasse), störend (Umweg, unklar, langsam) oder Wunsch. Kritische und störende beheben, jeweils mit Test. Dann eine neue Runde mit frischem Blick und anderen Beispieldaten.

**Ende:** eine Runde ohne kritischen und mit höchstens drei störenden Befunden. Danach Bericht im Konzept nachtragen und dem Auftraggeber die Vorschau übergeben.
