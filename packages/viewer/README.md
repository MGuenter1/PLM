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

| Schnitt | `engine/engine.ts`, `engine/shaders.ts` | je Bildpunkt zählen, in welchem Teil die Ebene steckt, dann die Deckfläche genau in der Ebene schraffieren |
| Standbild | `engine/targets.ts` | im Stand bis zu 24 versetzte Aufnahmen mitteln, dazu weiche Schatten in Ecken |

## Benutzen

```ts
const viewer = createViewer(canvas, { theme: 'light' });
await viewer.load(scene, { fetchPack: sha => fetch(client.fileUrl(sha)).then(r => r.arrayBuffer()), fetchFeatures: id => client.call('features', { id, body: {} }) });
```

In React nimmt `@plm/viewer/react` das Anlegen und Aufräumen ab. Dort mit `lazy` nachladen, damit der Start klein bleibt.

- `load` lädt große Teile zuerst, zeigt jedes Paket sofort und setzt alle Zustände zurück. Ein neues `load` bricht das alte ohne Fehler ab.
- `section`: Sichtbar bleibt die Seite `normal · punkt ≤ offset`, in mm der Szene.
- `place` und `markers` rechnen in mm des getroffenen Teils. Punkte wandern so mit dem Teil mit.
- `measure` misst immer die wahre Lage, auch in der Explosionsansicht. `exact` ist nur mit Merkmalen aus der Datei wahr, sonst ist der Wert aus dem Netz geschätzt und trägt „≈“. Winkel liegen zwischen 0 und 90 Grad. `radius` liefert den Radius.
- `compare`: Die geladene Szene ist der neuere Stand. Neu ist grün, entfallen rot, verschoben oder geändert gelb, der Rest durchscheinend.
- Der Speicher der Grafikkarte ist je nach Rechner auf 128, 256 oder 768 MB begrenzt. Reicht das nicht, laden kleine Teile gröber.
- Die Qualitätsstufe des Reglers merkt sich der Browser unter `plm.3d.stufe`.
- Entzieht der Browser die Grafikkarte, baut sich die Ansicht danach selbst wieder auf.

Bedienung: links ziehen dreht um den gegriffenen Punkt, rechts oder mit Umschalttaste verschiebt, das Rad zoomt zum Zeiger, Doppelklick und F passen ein, Esc hebt auf.

## Merkmale für exaktes Messen

`Features.faces[].triangles` zählt Dreiecke in der Reihenfolge des Pakets der Stufe 0, `Features.edges[].segments` Strecken in `<n>:edges`. Die Dreiecke einer Fläche müssen also beieinander bleiben, der Umwandler darf sie nicht über Flächen hinweg sortieren.

## Vorführseite und Vergleichsbilder

`npm run demo:dev -w @plm/viewer` zeigt eine kleine Baugruppe mit bekannten Maßen. `e2e/viewer.spec.ts` vergleicht dieselbe Seite mit den Bildern in `e2e/vergleich`. Nach einer gewollten Änderung: `npm run build:demo && npx playwright test --project viewer --update-snapshots`, die neuen Bilder ansehen und mit einchecken.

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
