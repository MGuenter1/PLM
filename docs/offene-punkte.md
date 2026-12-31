# Offene Punkte

Jedes Arbeitspaket trägt hier ein, was es bewusst offen lässt. Erledigtes wird gelöscht.

| Punkt | Entstanden in | Übernimmt |
| --- | --- | --- |
| `index-parts/simple.ts` und `index-structure/simple.ts` sind einfache Fassungen für einige Tausend Teile. Die Schnittstellen `PartIndex` und `StructureIndex` bleiben. | AP1 | AP5 |
| `uploadStart` sagt mit der Prüfsumme, ob ein Inhalt schon da ist. Wer die Prüfsumme kennt, kann das auch bei Dateien erfahren, die er nicht öffnen darf. | AP1 | AP14 |
| Live-Meldungen nennen geänderte Teile nur mit ihrer Nummer im System und gehen an alle Angemeldeten, auch bei gesperrten Bereichen. | AP1 | AP14 |
| In einem Artifact lässt sich nichts herunterladen. Ausgaben brauchen dort einen anderen Weg, zum Beispiel Kopieren oder eine Ansicht zum Drucken. | AP1 | AP13 |
| Die Vorschau hält Teile einer laufenden Übertragung nur im Arbeitsspeicher. Nach dem Neuladen beginnt das Hochladen von vorn. | AP1 | AP7 |
| Ob der Viewer auf dem Rechner des Auftraggebers mit 10.000 Teilen 60 Bilder je Sekunde erreicht, zeigt erst dessen Messung auf der 3D-Testseite. Im Container fehlt die Grafikkarte. | AP8 | AP8 |
| `scene` baut die Szene bei jedem Aufruf neu, je Ebene mit wenigen Abfragen. Für Baugruppen mit Zehntausenden Teilen braucht es einen Zwischenspeicher. | AP1 | AP7 |
| Baugruppen haben noch kein eigenes Vorschaubild, nur einzelne Teile. `scripts/picture.ts` in `packages/testdata` zeichnet Bilder ohne Grafikkarte und taugt als Vorlage. | AP1 | AP7 |
| Exaktes Messen ist mit Beispielkörpern bekannter Maße geprüft. Merkmale aus echten STEP-Dateien liefert erst der Umwandler, dann gehört eine Messung am Getriebe SG-200 dazu. Dreiecke einer Fläche müssen im Paket der Stufe 0 beieinander bleiben, siehe `packages/viewer/README.md`. | AP8 | AP7 |
| Der Viewer ist noch auf keiner Seite der App eingebaut. `@plm/viewer/react` ist die Hülle dafür. | AP8 | AP10 |
