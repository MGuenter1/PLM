# Mängel aus dem Ingenieur-Review (AP17)

Zwölf Aufgaben aus `arbeitspakete.md`, gespielt am Server mit echter Anmeldung und eigenen Beispieldaten. **Kritisch**: falsches Ergebnis, Datenverlust oder Sackgasse. **Störend**: Umweg, unklar oder langsam. **Wunsch**: wäre schön.

## Runde 1, 01.01.2027

Baugruppe „Spindelbock“ aus zwei selbst erzeugten STEP-Ständen, 3.000 Bauteile, Getriebe SG-200.

| Nr. | Stufe | Befund | Stand |
| --- | --- | --- | --- |
| 1 | kritisch | Ändern zwei Personen die Menge derselben Position, überschreibt die zweite die erste ohne Hinweis | behoben, `durchlauf.spec.ts` |
| 2 | kritisch | Beim Einlesen legt eine doppelte Zeile zwei gleiche Bauteile an, ohne Warnung | behoben, `tabellen.test.ts` |
| 3 | kritisch | „In Baugruppen ersetzen“ bricht ganz ab, sobald eine Baugruppe in Prüfung oder gesperrt ist. Eine Auswahl gibt es nicht | behoben, was ausgelassen wird, steht in der Vorschau, `combine.test.ts` |
| 4 | kritisch | „Gesamtbedarf und Masse“ lässt sich weder ausgeben noch kopieren, Lieferant und Bestellnummer fehlen. Der Einkauf kommt nicht weiter | behoben, `tabellen.test.ts`, `tabellen.spec.ts` |
| 5 | störend | „M8 x 35“ mit Leerzeichen findet auch Scheiben und andere Schrauben | behoben, `suche-namen.test.ts` |
| 6 | störend | „DIN 912“ findet nichts, obwohl ISO 4762 dieselbe Schraube ist | behoben, `suche-namen.test.ts` |
| 7 | störend | Fehlt ein Maß, heißt ein Teil „50××132“ oder „16×90× – PTFE“ | behoben für neue Namen, `suche-namen.test.ts` |
| 8 | störend | Zahlenfilter nur mit Schieber, ein genauer Wert wie 40 mm lässt sich nicht eintippen | behoben, `preview.spec.ts` |
| 9 | störend | Ein Filter aus „Weitere Filter“ erscheint unter dem sichtbaren Bereich | behoben, `preview.spec.ts` |
| 10 | störend | STEP einlesen: Schrauben und Lager werden als „Fertigungsteil“ vorgeschlagen | behoben: Klasse aus dem Namen, `import.test.ts` |
| 11 | störend | STEP einlesen: vorhandene Teile mit gleichwertiger Benennung („M5x16“ und „M5×16 – 8.8“) werden nicht vorgeschlagen | behoben, `import.test.ts` |
| 12 | störend | Gesperrte Teile sehen in Suche, Auswahl, Liste und Datenblatt aus wie freigegebene | behoben, `tabellen.spec.ts` |
| 13 | störend | Verwendung mit 96 Zeilen lässt sich nicht auf Endprodukte beschränken | behoben: „Nur Endprodukte“ |
| 14 | störend | Der Vergleich bietet nur Revisionen und Baselines an, keinen Stichtag | behoben, `struktur.spec.ts` |
| 15 | störend | Messen nennt bei Bohrungen den Radius statt Ø | behoben |
| 16 | störend | Der Schnitt nimmt zuerst die abgewandte Hälfte weg, scheinbar geschieht nichts. Die Lage in mm fehlt | behoben, `struktur.spec.ts` |
| 17 | störend | Tabelle einlesen: „Bereich fehlt“ steht bei jeder Zeile, statt dass einer vorgewählt ist | behoben: zuletzt benutzter Bereich |
| 18 | störend | Tabelle einlesen: „Gewicht“ und „Ø“ werden nicht erkannt, übergangene Spalten fallen nicht auf | behoben, `tabellen.test.ts` |
| 19 | störend | Nach dem Einlesen stehen die vergebenen Nummern nicht im Ergebnis | behoben, `tabellen.test.ts` |
| 20 | störend | Benennung im Datenblatt beim Bearbeiten abgeschnitten, „Nichts Ähnliches gefunden“ steht schon vor der ersten Eingabe | behoben |
| 21 | Wunsch | „Steht in keiner Stückliste“ erwähnt nicht, dass das Teil in einem 3D-Modell verbaut ist | offen |
| 22 | Wunsch | Masse aus Volumen und Dichte vorschlagen, alte Werkstoffnamen wie „St37“ erkennen | offen |

Ohne Befund: Anlegen mit Hinweis auf ähnliche Teile, EBOM aus STEP, neuer 3D-Stand, neue Revision bis Freigabe, neues Attribut mit Massenänderung, Abstand 120 mm und Radius 4,5 mm auf die Stelle genau, Massen gleich der Handrechnung (36,567 kg).

## Runde 2, 01.01.2027

Andere Daten: „Spannvorrichtung SV-7“ mit 3 und danach 4 Spanneinheiten, Normteile mit alten Bezeichnungen, Umlaute aus einem alten CAD-Programm, eine Excel-Liste mit eigenen Spaltennamen.

| Nr. | Stufe | Befund | Stand |
| --- | --- | --- | --- |
| 23 | störend | STEP einlesen: „DIN 912 - M8 x 35“ und „Scheibe ISO 7089 8“ schlagen das vorhandene Normteil nicht vor | behoben, `suche-namen.test.ts` |
| 24 | störend | STEP aus älteren Programmen mit Umlauten der Codepage von Windows: Namen werden unlesbar | behoben, `umwandler.test.ts`, `simple-cad.test.ts` |
| 25 | störend | „Masse gesamt“ steht ohne ≈, obwohl Teile ohne Masse fehlen | behoben, `tabellen.spec.ts` |
| 26 | störend | Lostippen auf einer geschlossenen Auswahl tut nichts, das Zeichen geht verloren | behoben, `bausteine.spec.ts` |
| 27 | störend | Die Zeichnung von Rev. A hängt nach „Neue Revision“ ohne Hinweis an Rev. B. So kann Rev. B mit alter Zeichnung freigegeben werden | behoben: Kennzeichen „aus Rev. A“, `revisions.test.ts` |
| 28 | störend | „Durch anderes Teil ersetzen“ öffnet ein namenloses zweites Auswahlfeld direkt unter „Alternativteil hinzufügen“, ohne Abbrechen | behoben, `struktur.spec.ts` |
| 29 | störend | Verlauf nennt ein angehängtes Dokument zweimal, als geänderte Benennung | behoben, `preview.spec.ts` |
| 30 | störend | Die Werkzeugleiste im 3D-Modell bricht um, sobald ein Teil gewählt ist, und verdeckt mehr vom Modell | behoben |
| 31 | störend | Einlesen meldet „10 neu“, die Liste zeigt 9 Modelle: gezählt sind Einbauorte | behoben, `preview.spec.ts` |
| 32 | Wunsch | „scheibe 8“ findet auch M16, weil die Norm eine 8 enthält. Treffer nach Maß sollten vorn stehen | offen |
| 33 | Wunsch | Zwei Modellstände derselben Revision lassen sich nicht vergleichen | offen |

Ohne Befund: EBOM aus STEP und zweiter Stand (3 auf 4 Stück), Gesamtbedarf mit vier Spanneinheiten, Masse gleich der Handrechnung (4 × 1,85 kg + 0,124 kg = 7,524 kg), Excel-Liste mit Warnung vor doppelter Zeile, Prüfung und Freigabe durch eine zweite Person, Ersetzen und Rückgängig, Kante 120 mm und Höhe 74 mm wie im Modell, Schnitt, Suche nach DIN und Maß.

## Runde 3, 01.01.2027

Andere Rollen und Wege: Änderung mit Rückgabe und gemeinsamer Freigabe, Stücklistenpflege, Verwaltung, nur lesen.

| Nr. | Stufe | Befund | Stand |
| --- | --- | --- | --- |
| 34 | störend | Wer eine Änderung prüft, sieht dort nicht, was sich an den Teilen geändert hat, und muss sich über das Datenblatt zum Vergleich durchklicken | behoben: „Vergleichen“ an jedem Teil, `aenderungen.spec.ts` |
| 35 | störend | „Hinzufügen“ in der EBOM öffnet die Suche, doch getippte Zeichen gehen verloren. Dem Feld für die Menge fehlt die Beschriftung | behoben, `struktur.spec.ts` |
| 36 | störend | Verwaltung, Attribute: Die Umschaltung „In Gebrauch, Ohne Klasse, Stillgelegt“ ist gestaucht und abgeschnitten | behoben, `verwaltung.spec.ts` |

Ohne Befund: Rückgabe mit Grund, erneute Prüfung, gemeinsame Freigabe und Ablösung der alten Revision, Vergleich, neues Attribut, Anzeige nur mit Leserecht.

**Ergebnis:** kein kritischer und drei störende Befunde, alle behoben. Damit ist das Ende der Runden erreicht (höchstens drei störende). Offen sind nur Wünsche: 21, 22, 32 und 33.
