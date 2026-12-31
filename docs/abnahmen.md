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
