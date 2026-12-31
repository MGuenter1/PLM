# 3D-Viewer

Zeichnet Baugruppen mit mehr als 10.000 Teilen im Browser. Ziel: 60 Bilder je Sekunde beim Drehen, volle Güte im Stand.

## Warum ohne three.js

Der Prototyp zeichnete mit three.js und kam auf dem Rechner des Auftraggebers auf 44 Bilder je Sekunde. Jedes Teil war ein eigener Zeichenbefehl mit allen Dreiecken. Der Viewer spricht deshalb direkt mit WebGL 2:

- three.js zeichnet keine Dreiecksstreifen und kann je Zeichenbefehl keinen eigenen Versatz angeben. Beides braucht das Bündeln.
- Licht, Schnitte, Zustände und Auswahl wären ohnehin eigene Grafikprogramme.
- Der Viewer bleibt klein und lädt schneller.

Andere Pakete merken davon nichts. Sie benutzen nur `Viewer` aus `@plm/core/runtime`. three.js 0.170 dient allein der Testseite als Vergleich.

## So wird gezeichnet

| Schritt | Datei | Was geschieht |
| --- | --- | --- |
| Netz | `mesh/weld.ts`, `mesh/levels.ts` | gleiche Ecken zusammenlegen, drei Detailstufen mit gemessener Abweichung |
| Streifen | `mesh/strip.ts`, `mesh/encode.ts` | ein Streifen je Form und Stufe, 8 Byte je Ecke, aufgefüllt auf eine von 53 Längen |
| Speicher | `engine/shapes.ts`, `engine/parts.ts` | jede Form einmal im Grafikspeicher, dazu je Teil Lage, Farbe und Zustand |
| Auswahl je Bild | `engine/draw-list.ts` | Sichtkegel, Größe in Bildpunkten, Detailstufe. Teile gleicher Streifenlänge gehen in einen Zeichenbefehl |
| Verdecktes | `engine/occlusion.ts` | je Teil gemerkt, aus welchen Richtungen es von außen zu sehen ist |
| Licht | `engine/studio.ts` | vorberechnetes Studio, ein Lesezugriff je Bildpunkt |
| Auflösung | `engine/targets.ts` | in Bewegung wird ein Ausschnitt gezeichnet und hochskaliert |
| Regler | `engine/governor.ts` | hält 60 Bilder je Sekunde: erst Auflösung senken, dann Feinheit |

## 3D-Testseite

`npm run bench:dev -w @plm/viewer` startet sie, `npm run bench:build -w @plm/viewer` baut sie nach `dist/bench`. Sie misst mit 10.000 Teilen den Zeichenweg des Prototyps und dann jede Maßnahme einzeln.

Nachgezählt in `test/zeichenliste.test.ts`, Bildbereich 1.200 × 900, dieselbe Kamerafahrt:

| 10.000 Teile | Zeichenbefehle | Dreiecke |
| --- | ---: | ---: |
| Prototyp | 10.000 | 8,8 Mio. |
| im Stand, 1 Bildpunkt Abweichung | 13 | 1,5 Mio. |
| in Bewegung, 2 Bildpunkte Abweichung | 9 | 1,2 Mio. |
| Vorgabe | 200 | 3,3 und 2,5 Mio. |

Die Bildrate lässt sich nur auf einem Rechner mit Grafikkarte messen, im Container und in der CI nicht.
