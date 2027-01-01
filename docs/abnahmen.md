# Abnahmen

Was je Arbeitspaket verlangt war und womit es belegt ist. Jedes Paket ergänzt seinen Abschnitt.

## AP1 Fundament, 31.12.2026

| Abnahme | Beleg |
| --- | --- |
| `npm ci && npm test` ohne Docker | Frischer Klon von `main`, ohne Zugriff auf Docker: 190 von 190 Tests in 22 s einschließlich Installation. Dasselbe in der CI mit Node 22 und 26 |
| 34 Regeltests auf beiden Datenbanken | `packages/db/test/regeln.test.ts`: 34 von 34 auf PGlite und auf PostgreSQL 19.0 |
| `configGet`, `partGet` und Hochladen über beide Zugänge | `e2e/contract/adapter.test.ts`: dieselben 9 Prüfungen über HTTP und direkt im Browser, 18 von 18 |
| Vorschau im Artifact mit Daten aus PGlite | Dort geprüft: startet ohne Fehler, zeigt 2.038 Bauteile, hell und dunkel. Dazu 5 Browsertests in `e2e/preview.spec.ts` |

| Weitere Zahlen | Wert |
| --- | --- |
| Beim Start geladen | 116,4 kB gepackt, erlaubt 250 kB |
| Vorschau, erster Start mit Anlegen der Daten | 3,9 s, danach 1,9 s, Container ohne Grafikkarte |
| Generator auf PostgreSQL 19 | 100.000 Teile in 20 s, 1 Mio. Teile in 4 min (2,3 GB) |

## AP8 3D-Viewer, 31.12.2026

| Abnahme | Beleg |
| --- | --- |
| 60 Bilder je Sekunde auf dem Rechner des Auftraggebers | **Offen**, seine Messung auf der 3D-Testseite fehlt noch. Im Container gibt es keine Grafikkarte |
| Höchstens 200 Zeichenbefehle, 3,3 Mio. Dreiecke im Stand, 2,5 Mio. in Bewegung | `packages/viewer/test/zeichenliste.test.ts`, 10.000 Teile: 13 Befehle und 1,5 Mio. im Stand, 9 und 1,2 Mio. in Bewegung. Die Vorgabe von 16,7 ms je Bild hängt an der offenen Messung |
| Klick in 10.000 Teilen trifft in unter 50 ms | `packages/viewer/test/auswahl.test.ts`: im Mittel 0,2 ms, längstens 2,5 ms. Trefferprobe gegen jedes einzelne Dreieck |
| Auswahl von außen im nächsten Bild | `e2e/viewer.spec.ts`, im Browser an den Farben des ersten Bilds geprüft |
| Messen auf 0,001 mm genau | `packages/viewer/test/messen.test.ts`: Körper mit bekannten Merkmalen, Abweichung unter 0,0005 mm. **Offen:** dieselbe Prüfung mit Merkmalen aus STEP, sobald AP7 sie liefert |
| Bilder mit Vergleichsbildern geprüft | 12 Bilder in `e2e/vergleich`, hell und dunkel, auch vom Getriebe SG-200. Dazu Maus, Tastatur, Kommentarpunkte, Bildausgabe und Verlust der Grafikkarte |
## AP5 Filter- und Strukturindex, 31.12.2026

Gemessen mit `npm run bench:index` auf 4 Kernen im Container, PostgreSQL 19, 100.038 Teile, 149.194 Revisionen, 423.945 EBOM-Zeilen. Vier Läufe, angegeben ist das p95 vom besten bis zum schlechtesten Lauf. Die Zeiten gelten für die Rechnung im Server, ohne Netz.

| Abnahme | Ziel | Ergebnis |
| --- | --- | --- |
| 500 zufällige Filter gleichen SQL | alle | alle: Treffer, Reihenfolge und Trefferzahlen (`packages/core/test/index-sql.test.ts`), dazu zwei weitere Zufallsfolgen mit `PLM_TEST_SEED` |
| 200 zufällige Strukturen je Ansichtsregel gleichen SQL | alle | alle, für alle fünf Regeln, ein Teil davon mit gesperrten Bereichen. Dazu die Verwendung aller Teile und die Kreisprüfung |
| `partsMatch` und `partsValues` für 10.000 Teile | 50 ms | 5 bis 6 ms |
| Filter mit 9 Trefferzahlen | 20 ms | 11 bis 18 ms über alle Fälle. Der teuerste Fall (Text „e“ mit 100.037 Treffern, zweifach sortiert) lag bei 11 bis 20 ms |
| 50.000 Positionen auflösen | 100 ms | 27 bis 98 ms in drei Läufen, in einem Lauf 109 ms bei einer der vier Regeln |
| Aufbau beider Indizes | 5 s | 2,4 bis 3,1 s, 144 MB |
| Änderung in allen Prozessen | 50 ms | 19 bis 20 ms, längstens 25 ms, mit zwei Instanzen und eigenen Verbindungen in einem Prozess |

Ohne Zielwert: 10.000 Änderungen auf einmal sind nach 0,8 bis 0,9 s in beiden Instanzen sichtbar. Beide teilen sich dabei einen Prozessorkern. Der nächtliche Vergleich mit der Datenbank dauert rund 7 s.
## AP2 Design-System und App-Rahmen, 31.12.2026

| Abnahme | Beleg |
| --- | --- |
| Galerie zeigt jeden Baustein in allen Zuständen, hell und dunkel | Seite `/bausteine`, Bilder: [hell](bilder/ap2-bausteine-hell.png), [dunkel](bilder/ap2-bausteine-dunkel.png), [Rahmen](bilder/ap2-rahmen.png). `e2e/bausteine.spec.ts` macht sie bei jedem Lauf neu |
| Tabelle und Baum rollen mit 50.000 Zeilen ohne ausgelassene Bilder | `e2e/tempo.spec.ts`, Container ohne Grafikkarte, Rechenzeit je Bild p95, höchstens 16,7 ms: Tabelle 4,6 ms beim langsamen und 7,8 ms beim schnellen Rollen, Baum 4,7 ms und 10,0 ms. 0 von 180 Bildern verspätet, keine leeren Zeilen. Über mehrere Läufe höchstens 13,6 ms |
| Automatische Prüfung auf Barrierefreiheit ohne Befund | axe mit WCAG 2.2 AA und Empfehlungen, hell und dunkel: alle Bausteine, geöffnete Fenster und die mit Bild geprüften Seiten des Rahmens |
| Alles mit der Tastatur bedienbar | `e2e/bausteine.spec.ts` für die Bausteine, `e2e/preview.spec.ts` für die Suche mit Strg+K |

| Weitere Zahlen | Wert |
| --- | --- |
| Beim Start geladen | 138,5 kB gepackt, erlaubt 250 kB |

## AP3 Konfigurierbare Attribute, 31.12.2026

Gemessen mit `scripts/measure-config.ts`: zwei Serverprozesse an einem PostgreSQL 19 mit 100.038 Teilen und 149.194 Revisionen, 4 Kerne.

| Abnahme | Beleg |
| --- | --- |
| Neues Attribut an der Klasse Schraube, höchstens 5 s bis überall sichtbar, pflegbar und filterbar | An der Zylinderschraube: sichtbar in beiden Prozessen nach 0,1 s, im zweiten Prozess eingetragen und in beiden gefiltert nach 3,3 s, ohne Neustart. Fast die ganze Zeit braucht der Neuaufbau des Filterindex. Dazu ein Test mit zwei Prozessen in `packages/core/test/draft.test.ts` |
| Probelauf über 100.000 Teile unter 10 s, gleich einer unabhängigen Abfrage | 2,8 bis 3,9 s für 8 Änderungen auf einmal. Alle 8 Befunde stimmen genau mit SQL überein, zum Beispiel 31.781 Teile über der neuen Höchstlänge. Dieselbe Prüfung mit 11 Befunden läuft als Test auf beiden Datenbanken |
| Zurücknehmen stellt den vorigen Stand her, Werte bleiben | Konfiguration und Prüfsumme über alle Werte gleich wie vorher, der Wert des zurückgenommenen Attributs bleibt. Auch nach Typwechsel: aus „012“ wird 12 und wieder „012“, belegt in `draft.test.ts` |

## AP6 Stücklisten und Abgleich, 31.12.2026

| Abnahme | Beleg |
| --- | --- |
| Mindestens 40 Tests mit kleinen, von Hand geprüften Beispielen | 94 Tests auf PGlite und PostgreSQL 19: 30 für den Kern des Abgleichs (`abgleich-kern.test.ts`), 21 für Ableiten, Begründen und Freigabe (`abgleich.test.ts`), 27 für Bearbeiten und Verwendung (`stuecklisten.test.ts`), 16 für Mengen, Masse, Vergleich und Baselines (`stuecklisten-auswertung.test.ts`), alle in `packages/core/test`. Dazu 9 Vertragstests über beide Zugänge |
| Gliederungsbaugruppen, Referenzgeometrie, Meterware, Alternativteile, gleiche Teile in zwei Positionen, verschobene Unterbaugruppe | Jeder Fall hat eigene Beispiele mit Datenbank in `abgleich.test.ts`. Gliederungen, Meterware, Alternativteile und geteilte Positionen prüft zusätzlich der Test des Kerns. Am Getriebe SG-200 findet der Abgleich genau die fünf eingebauten Abweichungen |
| Ableiten, dann Abgleich ergibt keine Abweichung | `abgleich-zufall.test.ts`: 24 zufällige Produkte mit je vier Baugruppen und verschachtelten Gliederungen, danach stimmt auch jede Menge mit einer unabhängigen Zählung überein |
| Jede eingestreute Abweichung wird mit der richtigen Art gefunden | Derselbe Test, Änderungen an EBOM und 3D-Modell: jede Art mehr als 30-mal, nichts übersehen und nichts zu viel gemeldet. Dazu 3.000 zufällige Paare für den Kern |
| 10.000 EBOM-Zeilen gegen 44.000 Positionen, p95 unter 500 ms | 10.559 Zeilen gegen 45.898 Einbauorte in 541 Baugruppen: p95 339 ms. Alles in einer flachen Baugruppe mit 10.000 Zeilen: p95 473 ms. Je 100 Durchläufe |

Gemessen mit `scripts/measure-bom.ts` auf PostgreSQL 19.0, 4 Kerne, nur Serverseite. Weitere Zahlen an demselben Produkt, je 30 Durchläufe, p95:

| Vorgang | Wert |
| --- | --- |
| Vergleich Design gegen EBOM, alle Ebenen | 484 ms |
| Vergleich EBOM gegen EBOM, alle Ebenen | 285 ms |
| Mengenübersicht mit Masse, 7.020 verschiedene Teile | 99 ms |
| Verwendung eines Teils bis zum Produkt | 9 ms |
## AP4 Bauteile und Revisionen, 31.12.2026

Gemessen mit `scripts/measure-parts.ts` an einem PostgreSQL 19 mit 100.038 Teilen, `fsync` an, 4 Kerne.

| Abnahme | Beleg |
| --- | --- |
| Tests für jede Regel, auch gleichzeitige Änderung durch zwei Personen | `parts`, `revisions`, `bulk`, `combine` und `numbers` in `packages/core/test`, auf PGlite und PostgreSQL 19. Wer zu spät speichert, bekommt `conflict` mit dem aktuellen Stand |
| 200 gleichzeitige Anlagen ergeben 200 verschiedene Nummern | 200 von 200, zusammen in 3,2 s. Auch dann, wenn von Hand vergebene Nummern dazwischenliegen |
| Massenänderung über 10.000 Teile unter 2 s, mit vollständigem Protokoll | 1,7 s für Angaben am Bauteil, 1,8 s für Angaben an der Revision, je 10.000 Einträge im Protokoll. Vorschau 0,6 und 1,2 s, Rückgängig 1,8 und 2,1 s |

| Weitere Zahlen | Wert |
| --- | --- |
| 10.000 neue Revisionen auf einmal, fast alle Baugruppen mit zusammen 189.747 Positionen | 9,1 s, Rückgängig 7,9 s. Das Ziel von 2 s gilt nur für direkte Änderungen |

## AP7 Design-BOM und 3D-Aufbereitung, 01.01.2027

Gemessen mit `apps/converter` auf 4 Kernen mit OpenCASCADE 8.0.1. Alle Beispieldateien sind selbst erzeugt (`apps/converter/test/beispiele.py`, `docs/messungen/mkstep.py`), eine Baugruppe aus einem fremden CAD-System war nicht dabei.

| Abnahme | Beleg |
| --- | --- |
| Je Format zwei Dateien, Volumen auf 0,5 %, Anzahl und Namen exakt | `apps/converter/test/umwandler.test.ts` mit `halter` und `rolle` als STEP, IGES, GLB, STL und 3MF. STEP und IGES weichen weniger als 0,0001 % ab, Netzformate weniger als 0,5 %. STL kennt keine Namen, IGES nur, wenn sie in der Datei stehen |
| 1.000 verbaute Teile in höchstens 5 s | 4,1 s bei 100 Formen |
| 1.000 verschiedene Formen in höchstens 40 s | 20,1 s |
| Zweiter Import mit 5 % geänderten Positionen | `packages/core/test/match.test.ts`: alle unveränderten Zuordnungen bleiben, nichts Falsches gilt als sicher, je Art von Kennung und Name, zusätzlich mit 150 Zufallsfolgen. Getriebe SG-200 noch einmal eingelesen: 76 von 76 wiedererkannt, 0 unsicher |
| Design-BOM von Hand nimmt später STEP auf | `packages/core/test/import.test.ts`, „ohne Zuordnungen zu verlieren“ |
| Kaputte, leere und übergroße Datei | Klare Meldung je Fall, auch bei Zeitüberschreitung. Im Lauf über HTTP mit eigenem Dienst lief der nächste Import danach normal |
| Abschottung | Test in `umwandler.test.ts`: kein Netz, Speicher begrenzt, eigener Prozess je Datei |
| Ersatz in der Vorschau | `e2e/preview.spec.ts` liest alle fünf Formate im Browser und übernimmt eine Design-BOM, `packages/convert/test/simple-cad.test.ts` prüft Namen, Anzahl und Volumen auf 0,5 % |
| Exaktes Messen mit echten STEP-Merkmalen | `apps/converter/test/messen.test.ts`: Zylinderstift 8 × 30 und Lager 6205 aus dem SG-200 auf 0,001 mm. Dabei fiel auf, dass der Viewer verdeckte Kanten fing, das ist behoben |

![Einlesen in der Vorschau](bilder/ap7-einlesen.png)

Die Szene einer Baugruppe mit 50.501 Knoten baut der Server in rund 0,2 s aus PostgreSQL auf (8 Läufe, 176 bis 296 ms, 20 Formen). Ein Zwischenspeicher lohnt sich dafür nicht.

## AP9 Ansicht Bauteile, 01.01.2027

Gemessen in der Vorschau im Chromium ohne Grafikkarte, 4 Kerne.

| Abnahme | Beleg |
| --- | --- |
| Neues Teil in unter 30 s, ähnliches in unter 10 s | Ablauftest in `e2e/preview.spec.ts`: Zahnrad über Strg+K, Klasse und drei Maße in 9,6 s, Kopie mit anderer Zähnezahl in 2,3 s. Getippt wird mit 130 ms je Taste und 0,6 s Pause davor, Mausklicks laufen ohne Pause. Ein Mensch, der das Formular zum ersten Mal sieht, braucht länger |
| Filterklick bis Anzeige p95 unter 100 ms, Vorschau mit 20.000 Teilen | `e2e/tempo.spec.ts`: 20.038 Teile, 60 Klicks mit je einer neuen Abfrage, vom Klick bis zum gemalten Bild. Mitte 20 ms, p95 27 ms, höchstens 34 ms |
| Konflikt beim gleichzeitigen Ändern wird verständlich gelöst | `e2e/server.spec.ts` mit zwei angemeldeten Personen: wer später speichert, sieht beide Werte und den Namen der anderen Person und entscheidet. Verschiedene Angaben laufen ohne Rückfrage zusammen, geprüft über beide Zugänge in `e2e/contract/bauteilansicht.test.ts` |

![Datenblatt](bilder/ap9-datenblatt.png)
![Gleichzeitiges Ändern](bilder/ap9-konflikt.png)
![Liste mit Filtern](bilder/ap9-liste.png)
![Massenänderung](bilder/ap9-massenaenderung.png)

## AP10 Ansicht Struktur

| Abnahme | Nachweis |
| --- | --- |
| Klick im Baum bis zur Markierung in 3D unter 100 ms bei 10.000 Teilen | 4 ms, bis zum nächsten Bild höchstens 19 ms. Ohne das Zeichnen selbst, siehe unten |
| Umgekehrt: Klick in 3D bis zur markierten Zeile | Mitte 13 ms, 95 % unter 20 ms. Ohne das Zeichnen selbst, siehe unten |
| Stückliste mit 50.000 Zeilen in unter 1 s bedienbar | Mitte 371 ms, höchstens 410 ms vom Klick bis zur bedienbaren Liste. Alles aufklappen rund 10 ms |
| Vom STEP bis zur bestätigten EBOM des SG-200 ohne Umweg | `e2e/server.spec.ts`: Datei ablegen, Ergebnis prüfen, übernehmen, der Abgleich öffnet sich, alle Vorschläge ansehen und übernehmen, „stimmen überein“. Derselbe Weg in der Vorschau mit `rolle.step` in `e2e/struktur.spec.ts` |
| Baum, 3D und Angaben mit einer Auswahl | `e2e/struktur.spec.ts`, „Eine Auswahl gilt …“, in beide Richtungen und nach dem Neuladen |
| EBOM in der Zeile, per Ziehen, mit der Tastatur und aus Excel | `e2e/struktur.spec.ts`, „EBOM in der Zeile …“. Lesen der eingefügten Zeilen: `apps/web/test/lines.test.ts` |
| Design-BOM von Hand, Referenz | `e2e/struktur.spec.ts`, „Design-BOM von Hand …“ |
| Abgleich mit Übernehmen, Begründen und Rückgängig | `e2e/struktur.spec.ts`, „Abgleich: …“, an den fünf eingebauten Abweichungen des SG-200 |
| Ansichtsregel, Vergleich, Einfärben, Filter in 3D | `e2e/struktur.spec.ts`, „Ansichtsregel …“ |
| Hochladen mit Fortschritt, unsichere Treffer | Seite „3D-Datei einlesen“, einzeln oder alle auf einmal |

Gemessen mit `scripts/measure-structure.ts` im Chromium des Containers gegen den Server mit eingebetteter Datenbank. Dort zeichnet der Prozessor statt einer Grafikkarte, mit dem Zeichnen dauert ein Klick deshalb rund 320 ms. Der Viewer zeichnet die 10.000 Teile mit 8 Aufrufen. Wie schnell das auf einer echten Grafikkarte geht, zeigt erst die Messung auf dem Rechner des Auftraggebers.

Bilder in hell und dunkel, jedes auf Barrierefreiheit geprüft: `struktur`, `einfuegen`, `design-bom`, `abgleich`, `vorschlaege`, `filter-farben`, `vergleich`, `einlesen` (in der CI unter „bilder“).
## AP12 Änderungen und Freigabe, 01.01.2027

| Abnahme | Beleg |
| --- | --- |
| Freigabe einer Baugruppe mit 200 Teilen ganz oder gar nicht | `packages/core/test/changes.test.ts`: Störung beim letzten der 200 Teile und eine fehlende Angabe bei einem einzigen Teil. Beide Male bleiben alle 200 Revisionen in Prüfung, ohne Eintrag im Protokoll und ohne Entscheidung. Danach gehen alle 200 gemeinsam, mit Baseline der Baugruppe: 0,12 s auf PostgreSQL 19, 0,16 s auf PGlite |
| Niemand kann die eigene Arbeit freigeben, solange das Vier-Augen-Prinzip gilt | Abgelehnt wird, wer die Änderung angelegt, bearbeitet, eingereicht oder verantwortet hat, und wer an irgendeiner der Revisionen gearbeitet hat. Der Umweg über die einzelne Revision ist zu, solange sie in einer offenen Änderung steht. Geprüft in `changes.test.ts`, `revisions.test.ts` und über beide Zugänge in `e2e/contract/aenderungen.test.ts`. Verzichtet ein Bereich auf die zweite Person, steht das im Protokoll |
| Jede fehlende Angabe ist mit einem Klick erreichbar | `e2e/aenderungen.spec.ts` klickt in der Änderung jeden Punkt an: bei einer Angabe steht der Cursor danach im richtigen Feld, bei Abweichungen öffnet sich die Struktur. Jeder Punkt nennt Teil, Revision und Attribut (`changes.test.ts`) |

Im Browser geprüft sind außerdem der Weg aus der Bauteilliste in eine Änderung, Prüfung, Freigabe durch eine zweite Person, Benachrichtigung, das Ablösen durch einen Nachfolger und ein Kommentar an einer Stelle im 3D-Modell, den man vom Datenblatt aus wiederfindet. Die Bestätigung mit erneuter Anmeldung ist bis AP14 ein Häkchen mit dem Namen der angemeldeten Person.

![Änderung mit offenen Punkten](bilder/ap12-aenderung.png)
![Gemeinsam freigeben](bilder/ap12-freigeben.png)
![Kommentar am 3D-Modell](bilder/ap12-kommentar.png)

## AP11 Verwaltung, 01.01.2027

| Abnahme | Beleg |
| --- | --- |
| Attribut mit Liste, Pflicht ab Freigabe und Bedingung in unter 2 Minuten | `e2e/verwaltung.spec.ts`, erste Abnahme: 12 Schritte auf einer Seite, ohne Wechsel zur Werteliste. Der Browsertest braucht dafür 3,5 s ohne Denkpausen. Von Hand in der Vorschau brauchte der Auftraggeber 20 s (01.01.2027) |
| Ohne Hilfe zu lesen | Jede Art hat eine Erklärung mit Beispiel, Bedingungen sind Auswahlfelder statt Formeln, die Vorschau zeigt das Formular sofort. Der Auftraggeber kam in der Vorschau ohne Rückfrage zurecht |
| Gefährliche Änderungen sind vor dem Veröffentlichen unübersehbar | Zweite Abnahme: Modul von Zahl auf Ganze Zahl. Der Probelauf startet von selbst, zeigt die Zahl der betroffenen Teile groß, jeden Wert vorher und nachher und Beispielteile. Der Knopf ist rot und gesperrt, bis das Häkchen sitzt |
| Fehler verhindern das Veröffentlichen | „Fehler im Entwurf …“, mit Sprung zur Stelle |
| Wertelisten aus Excel, CSV und Zwischenablage | „Werteliste: …“ und `apps/web/test/verwaltung.test.ts`, mit Vorschau und Rückgängig |
| Verlauf und Zurücknehmen | „Klasse: Benennung …“: veröffentlichen, alten Stand als Entwurf zurückholen |
| Nummernkreise, Personen, Rollen, Bereiche, Zustand | „Alle übrigen Seiten“, „Personen, Rollen und Bereiche ändern“, Routen in `e2e/contract/verwaltung.test.ts` über beide Zugänge |
| Läuft auf Server und Vorschau | `e2e/server.spec.ts`, „Verwaltung: …“ |
| Gleichzeitiges Arbeiten am Entwurf | `verwaltung.test.ts`, „Gleichzeitig arbeiten“: verschiedene Stellen werden zusammengeführt, dieselbe Stelle gemeldet |
| Hell, dunkel, schmal, barrierefrei | 16 Ansichten in hell und dunkel, jede mit axe geprüft, eine davon 390 Punkte breit |

![Attribut anlegen mit lebender Vorschau](bilder/ap11-attribut.png)

![Gefährliche Änderung im Probelauf](bilder/ap11-gefahr.png)

![Werte aus einer Tabelle einlesen](bilder/ap11-einlesen.png)

## AP13 Import und Export, 01.01.2027

| Abnahme | Beleg |
| --- | --- |
| 20.000 Zeilen in unter 60 s | `scripts/measure-import.ts` auf PostgreSQL 19, Prüflauf und Einlesen zusammen: 20.000 neue Bauteile 4,2 s, 20.000 geänderte 2,6 s, Stückliste mit 20.000 Zeilen in zwei Ebenen 2,6 s |
| Ausgeben und wieder einlesen ergibt „keine Änderung“ | Dieselbe Messung: 20.000 von 20.000 unverändert, für Bauteile und Stückliste. Jede Art von Attribut in `packages/core/test/tabellen.test.ts`, im Browser `e2e/tabellen.spec.ts` und mit echter Excel-Datei `e2e/server-tabellen.spec.ts` |
| Umlaute, Dezimalkomma, Datumsformate | `packages/core/test/tabellen-dateien.test.ts` und `tabellen.test.ts`: CSV in UTF-8 und Windows-1252, „1.234,5“ und „1234.5“, Tage als 31.01.2027, 2027-01-31 und Excel-Datum. Mehrdeutiges wie „1.234“ wird gemeldet, nie geraten |
| Zuordnung, Prüflauf, Fehlerliste je Zeile | Vorschlag aus den Überschriften, jede Änderung daran prüft neu. Ohne den Abdruck des Prüflaufs schreibt der Server nichts |
| Excel, CSV und PDF, ein- und mehrstufig | Bauteilliste, Stückliste und Vergleich. In der Vorschau als Tabelle zum Kopieren, weil dort nichts heruntergeladen werden kann |
| Webhooks mit Signatur und Wiederholung | `apps/server/test/webhook.test.ts`: Signatur nachgerechnet, Ausfall und Wiederholung, Reihenfolge |
| Adressen im eigenen Netz nur nach Freigabe | Derselbe Test: abgelehnt ohne Freigabe, auch wenn ein Name dorthin zeigt. Freigeben kann nur, wer `user.manage` hat |
| Lesbare Beschreibung der Schnittstelle | Seite „Schnittstelle“ und `/api/openapi.json`, beides aus dem Vertrag. `packages/contracts/test/openapi.test.ts` |
| Läuft auf Server und Vorschau | `e2e/contract/tabellen.test.ts` über beide Zugänge, dazu die beiden Browsertests. Ansichten in hell und dunkel mit axe geprüft |

![Bauteile einlesen mit Fehlerliste](bilder/ap13-einlesen.png)
![Liste in der Vorschau kopieren](bilder/ap13-ausgeben.png)
![Beschreibung der Schnittstelle](bilder/ap13-schnittstelle.png)
![Webhooks](bilder/ap13-webhooks.png)

## AP14 Anmeldung, Rechte, Protokoll, 01.01.2027

| Abnahme | Beleg |
| --- | --- |
| Jede Route, jede Rolle: „darf“ und „darf nicht“ | `e2e/contract/rechte.test.ts`: 95 Routen mit sechs Personen (Konstruktion, Stückliste, Freigabe, Verwaltung, Leser, eine Person nur für den Bereich Getriebe), über beide Zugänge, zusammen 198 Tests. Eine neue Route ohne Eintrag lässt den Test scheitern |
| Kein Weg verrät ein gesperrtes Teil | `e2e/contract/geheim.test.ts` über beide Zugänge: ein Teil mit auffälliger Nummer und Namen, danach jede Antwort auf beides durchsucht, auch Suche, Zählungen, Export, Verlauf, Benachrichtigung, Live-Meldung und Fehler. Datei-Links und Bilder in `apps/server/test/dateien.test.ts` |
| Nachträgliche Änderung am Protokoll wird gefunden | `packages/core/test/protokoll.test.ts`: 12 Arten von Manipulation direkt in der Datenbank, alle gefunden. Dazu lehnt die Datenbank Ändern und Löschen ab |
| Schreib- und Leserechte je Attribut | `rechte.test.ts`: fehlt das Leserecht, fehlt der Wert in jeder Antwort, auch in Verlauf und Export |
| Firmenkonto, eigene Konten, Sitzungen, Zugangsschlüssel | `apps/server/test/anmeldung.test.ts`, im Browser `e2e/konten.spec.ts`: Einladung, Kennwort, Firmenkonto, Freigabe mit erneuter Anmeldung, Ende der Sitzung. Der Anbieter des Firmenkontos ist nachgestellt |
| Schutz gegen Webangriffe, Ratenbegrenzung, Sicherheitsköpfe | `anmeldung.test.ts` |
| Bedienung | `e2e/verwaltung.spec.ts`: Zugang anlegen und sperren, Protokoll filtern und Siegel prüfen. Alle Ansichten in hell und dunkel mit axe geprüft |

![Protokoll mit geprüftem Siegel](bilder/ap14-protokoll.png)

![Link für eine neue Person](bilder/ap14-link.png)
## AP15 Betrieb und Auslieferung, 01.01.2027

Belegt mit `scripts/abnahme-betrieb.ts` am echten System in Docker. Die CI wiederholt den Ablauf bei jeder Änderung mit 1.000 Bauteilen und einer STEP-Datei. Die Zahlen hier stammen aus einem Lauf mit 100.000 Bauteilen (Datenbank 256 MB) auf 4 Kernen.

| Abnahme | Beleg |
| --- | --- |
| Frischer Server bis zur Anmeldung nach Anleitung | `./plm start` richtet mit einem Befehl alles ein, auf einem leeren Rechner der CI in 113 s samt Herunterladen und Bauen. Dann `./plm konto`, Kennwort über den Link festlegen, anmelden: 1 s später am leeren System angemeldet |
| Wiederherstellung auf einen Zeitpunkt vorgeführt | Ein Teil vor und eines nach dem gewählten Zeitpunkt angelegt: danach ist das erste da und das zweite weg. 15 s nicht erreichbar |
| Datenverlust höchstens 5 Minuten | Datenbank während laufender Eingaben hart beendet, alle Daten und Dateien gelöscht: 0 von 98 Änderungen der letzten 12 s verloren, die jüngste war 0,2 s alt. Hochgeladene Dateien gehen alle 30 s mit |
| Dauer gemessen | Nach dem Totalausfall antwortet das System 15 s nach dem Befehl wieder. Das Ziel aus dem Konzept ist eine Stunde. Mit einer größeren Datenbank und langsamerem Datenträger dauert es entsprechend länger |
| Monatliche Probe | Läuft von selbst, holt zurück, sucht mit `pg_amcheck` nach Schäden und rechnet Dateien nach: 1,9 s |
| Aktualisierung mit Rückweg | Neue Version mit Umbau der Datenbank: 9 s nicht erreichbar. `./plm zurueck` stellt Version und Datenbank wieder her. Eine Version, die nicht startet, geht von selbst zurück |
| Überwachung | Seite „System“ mit Sicherung, Diensten und Störungen, Benachrichtigung bei dringenden: `packages/core/test/betrieb.test.ts` |
| Liste der Bausteine Dritter mit Schwachstellenprüfung | [bausteine.md](bausteine.md), in der CI bei jeder Änderung und jeden Montag. Debian-Pakete der Grundabbilder sind nicht dabei |

Sicherung und Daten lagen bei diesen Läufen auf demselben Datenträger. Ein Netzlaufwerk ist noch nicht gemessen.

![Zustand des Systems im Betrieb](bilder/ap15-system.png)

## AP16 Gesamt- und Lasttest, 01.01.2027

Gemessen am ausgelieferten System in Docker mit Anmeldung, Rechten und HTTPS: 100.038 Bauteile, zwei Serverprozesse. Datenbank, Server und Lasterzeuger teilten sich 4 Kerne. Angegeben ist die Zeit, unter der 95 % der Aufrufe lagen. Wiederholen: [lasttest.md](lasttest.md).

| Zielwert | Ziel | Server bei 500 Personen | Im Browser, in Klammern mit vierfach gebremstem Prozessor und 20 ms Netz |
| --- | --- | --- | --- |
| Filtern in 100.000 Bauteilen | 100 ms | 24 ms | 38 ms, Mitte 30 ms (245 ms, Mitte 96 ms) |
| Ebene der Stückliste aufklappen | 50 ms | 27 ms | 20 ms (42 ms) |
| Änderung speichern | 100 ms | 44 ms, Menge in der Stückliste 63 ms | |
| Stückliste mit 50.000 Zeilen öffnen | 1 s | ganzes Produkt mit rund 70.000 Positionen 183 ms | 397 ms |
| Verwendungsnachweis | 200 ms | 33 ms | |
| Design-BOM und EBOM abgleichen, 10.000 Zeilen | 1 s | ohne Last 339 ms, siehe AP6 | |
| 10.000 Bauteile auf einmal ändern | 2 s | ohne Last 1,7 bis 1,8 s, siehe AP4 | |
| App öffnen, bis sie bedienbar ist | 1,5 s | | 167 ms beim ersten Besuch, danach 77 ms (571 ms und 328 ms) |
| Klick in der Stückliste bis Markierung in 3D | 100 ms | | höchstens 20 ms ohne das Zeichnen, siehe AP10 |
| Erstes 3D-Bild bei 1.000 Teilen | 2 s | | 1,2 s, gezeichnet ohne Grafikkarte, Viewer mitgeladen |
| 10.000 Teile drehen | 60 Bilder/s | | 60 auf einem iPhone 18 Pro, siehe AP8 |

**Nicht belegt:** Bilder je Sekunde und Zeichnen nach einem Klick auf einem Büro-Laptop. Die Ursache ist die fehlende Grafikkarte der Testumgebung. Der gebremste Prozessor ahmt einen schwachen Rechner nur nach: dort lag das Filtern in der Mitte unter 100 ms, im 95-%-Wert darüber.

| Abnahme | Beleg |
| --- | --- |
| Durchgehender Ablauf über alle Ansichten | `e2e/durchlauf.spec.ts`: zwei Personen mit echter Anmeldung, vom neuen Bauteil über Stückliste, 3D-Modell, Änderung und Freigabe mit Kennwort bis zur Ausgabe |
| 500 Personen gleichzeitig | rund 250 Aufrufe je Sekunde ohne Systemfehler, das 1,5-Fache der Annahme im Konzept. Bei 442 Aufrufen je Sekunde steigen die Zeiten auf 200 bis 350 ms |
| Morgendliche Anmeldung | 500 Personen in 60 s: alle angemeldet, 95 % unter 643 ms |
| Kein Anstieg des Speichers im Langzeitlauf | 500 Personen über eine Stunde, 577.000 Aufrufe, rund 160 je Sekunde, kein Systemfehler. Speicher je Serverprozess im Mittel von sechs Abschnitten zu 10 Minuten: 361, 399, 376, 342, 374, 379 MB und 391, 359, 373, 364, 371, 390 MB. Die Datenbank wuchs von 501 auf 613 MB, ihr Zwischenspeicher füllt sich, und fiel danach auf 441 MB. Die Zeiten dieses Laufs (Filtern 122 ms, in der Mitte 10 ms) belegen keinen Zielwert, weil auf demselben Rechner zugleich Tests und Bauläufe liefen |
| Indizes und Datenbank unter Last gleich | 11 vollständige Vergleiche während dieser Stunde, jeweils alle 100.038 Teile, keine Abweichung. Verglichen hat ein dritter Serverprozess, der wie die beiden anderen mitlief |
| 1 Mio. Teile (1,49 Mio. Revisionen, 4,2 Mio. Positionen) | Filter 28 bis 50 ms, schlechtester Suchtext 147 ms, 58.127 Positionen auflösen 83 ms, 10.000 Änderungen 1,3 s. Verwendungsnachweis im Regelfall 136 ms, für das meistverbaute Teil über alle Ebenen 396 ms. Start 52 s, 914 MB je Serverprozess |
| Jede Änderung wird gemessen | CI-Auftrag „Zielwerte“: 100.000 Bauteile, alle Zielwerte des Servers mit dreifacher Toleranz für den langsamen CI-Rechner, danach 100 Personen gleichzeitig |

Diese Fehler hat der Test gefunden, alle sind behoben:

- Mit echter Anmeldung ließ sich keine Änderung freigeben, der Nachweis der Person wurde doppelt eingelöst.
- Jeder Browser lud nach jeder fremden Änderung alles neu. Bei 500 Personen waren das 494 zusätzliche Abfragen je Sekunde und Antwortzeiten von 10 bis 30 s.
- Die Übersicht brauchte 53 ms für die eigene Arbeit, weil ein Index fehlte. Jetzt 0,02 ms in der Datenbank.
- Zwei Serverprozesse richteten beim ersten gemeinsamen Start den Startkatalog doppelt ein.

## AP17 Ingenieur-Review, 01.01.2027

Drei Runden am Server mit echter Anmeldung, je mit anderen Daten und Rollen. Alle Befunde stehen in [maengel.md](maengel.md).

| Runde | kritisch | störend | Wunsch | Stand |
| --- | --- | --- | --- | --- |
| 1, Baugruppe „Spindelbock“, zwölf Aufgaben | 4 | 16 | 2 | kritisch und störend behoben |
| 2, „Spannvorrichtung SV-7“, Normteile, alte Umlaute, Excel | 0 | 9 | 2 | störend behoben |
| 3, Änderung mit Rückgabe, Stücklistenpflege, Verwaltung, nur lesen | 0 | 3 | 0 | störend behoben |

Ziel war eine Runde ohne kritische und mit höchstens drei störenden Befunden. Fachlich nachgerechnet: Gesamtmasse des Getriebes 36,567 kg, Gesamtbedarf und Masse der Vorrichtung (4 × 1,85 kg + 0,124 kg = 7,524 kg), Kante 120 mm, Höhe 74 mm und Radius 4,5 mm im 3D-Modell.
