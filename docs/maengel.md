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
