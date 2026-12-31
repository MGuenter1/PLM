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
