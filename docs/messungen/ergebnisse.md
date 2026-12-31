# Messergebnisse

Gemessen am 31. Dezember 2026 in einem Container mit 4 Prozessorkernen und 15 GB Speicher, PostgreSQL 19.0, Node 22. Alle Daten sind künstlich erzeugt (`gen.js`). Angaben sind p95, also der Wert, den 95 % der Aufrufe unterschreiten. Zeiten für Netz und Anzeige im Browser sind nicht enthalten.

## Bestand

| | Klein | Groß |
| --- | --- | --- |
| Bauteile | 100.000 | 1.000.000 |
| Revisionen | 213.724 | 2.135.400 |
| EBOM-Positionen | 602.495 | 6.032.546 |
| Attribute | 44 | 44 |

## Filter: eine Seite Treffer und 9 Trefferlisten

| Speicherform | 100.000 | 1.000.000 |
| --- | --- | --- |
| Eine Zeile je Wert (EAV) | 527 ms | 6.439 ms |
| JSONB mit GIN-Index | 592 ms | 8.641 ms |
| Eigene Tabellenspalten | 91 ms | 1.266 ms |
| **Spaltenindex im Arbeitsspeicher** | **6,8 ms** | **86 ms** |
| Spaltenindex mit allen 47 Trefferlisten | 35 ms | 381 ms |
| Aufbau des Spaltenindex | 0,9 s, 67 MB | 9,9 s, 690 MB |

Skripte: `variants.sql`, `colindex.js`, `filter.js`. Rohdaten: `filter1m.log`.

## Stücklisten

| Vorgang | 100.000 | 1.000.000 |
| --- | --- | --- |
| Größtes Produkt öffnen, Strukturindex | 71 ms, 58.749 Positionen, 0,43 MB | 133 ms, 56.994 Positionen, 0,57 MB |
| Dasselbe nur mit SQL | 203 ms | 239 ms |
| Erste Ebene | 1,4 ms | 1,5 ms |
| Stand zum Stichtag, SQL | 192 ms | 173 ms |
| Verwendung direkt, häufigstes Teil | 26 ms | 41 ms |
| Verwendung bis zum Endprodukt, Strukturindex | 2,5 ms | 8,7 ms |
| Dasselbe nur mit SQL | 223 ms | 2.240 ms |
| Abgleich 10.013 EBOM-Zeilen gegen 44.380 Positionen | 24 ms | nicht gemessen |
| Abgleich 49.818 EBOM-Zeilen gegen 224.310 Positionen | 121 ms | nicht gemessen |
| 10.000 Teile ändern, mit Protokoll | 678 ms | 635 ms |
| Aufbau des Strukturindex | 0,8 s, 5 MB | 4,7 s, 54 MB |

Skript: `bom.js`, `design.sql`. Rohdaten: `bom100k.log`, `bom1m.log`. „Öffnen“ ist die Summe aus Auflösen, Packen und Komprimieren.

## 500 Benutzer gleichzeitig

Zwei Serverprozesse, Datenbank und Lasterzeuger teilten sich dieselben 4 Kerne. 169 Aufrufe je Sekunde, kein Fehler.

| Aufruf | p95 |
| --- | --- |
| Filtern | 20 ms |
| Ebene einer Stückliste | 18,5 ms |
| Bauteil öffnen | 19 ms |
| Ändern und speichern | 28,8 ms |
| Änderung in allen Prozessen sichtbar | 3,2 ms |

Skripte: `api.js`, `load.js`.

## Umwandlung von STEP

| Datei | OpenCASCADE auf dem Server | WebAssembly wie im Prototyp |
| --- | --- | --- |
| 1.000 verbaute Teile, 100 Formen | 2,1 s | 29,1 s |
| 1.000 verschiedene Formen, 50,6 MB | 18,8 s | 103,3 s |

Die Anzeigedatei der zweiten Baugruppe schrumpft mit meshopt von 40,8 auf 3,5 MB bei 1,15 Mio. Dreiecken. Der WebAssembly-Lauf teilte sich den Rechner mit anderen Aufgaben, sein Wert ist eher zu hoch. Skripte: `mkstep.py`, `conv.py`, `wasm.js`, `opt.mjs`.

## 3D-Test mit 10.000 Teilen (`bench(10000)` im Prototyp)

Rechner des Auftraggebers: 44 Bilder/s, also 22,7 ms je Bild. Ziel: 60 Bilder/s, also 16,7 ms. Die Last ist nachgerechnet, nicht gemessen (`load.mjs`):

| Je Bild | Prototyp | Ziel im neuen Viewer |
| --- | --- | --- |
| Zeichenbefehle | 10.000 | höchstens 200, erwartet etwa 100 |
| Dreiecke | 8,8 Mio. | 3,3 Mio. bei 1 Bildpunkt Abweichung, 2,45 Mio. bei 2, 3,6 Mio. bei 0,5 |
| Eckpunkte | 26,3 Mio. | höchstens 5,9 Mio. |

## Datenbank im Browser (PGlite 0.6.4)

In der echten Artifact-Ansicht: Start auf der Seite 2,2 s, im Worker 1,6 s, im Worker mit IndexedDB 2,0 s, alle Regeltests bestanden. In Node: Start 1,7 s, Schema 0,2 s, 20.000 Teile anlegen 1,9 s.

## Nicht gemessen

- Bildrate des neuen Viewers. Im Container fehlt die Grafikkarte.
- Startzeit, Klick bis 3D und erstes 3D-Bild. Dafür braucht es die Oberfläche.
- Vergleich mit Teamcenter und 3DEXPERIENCE. Dafür braucht es Zugang zu einer Installation.
