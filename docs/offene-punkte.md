# Offene Punkte

Jedes Arbeitspaket trägt hier ein, was es bewusst offen lässt. Erledigtes wird gelöscht.

| Punkt | Entstanden in | Übernimmt |
| --- | --- | --- |
| `index-parts/simple.ts` und `index-structure/simple.ts` sind einfache Fassungen für einige Tausend Teile. Die Schnittstellen `PartIndex` und `StructureIndex` bleiben. | AP1 | AP5 |
| `uploadStart` sagt mit der Prüfsumme, ob ein Inhalt schon da ist. Wer die Prüfsumme kennt, kann das auch bei Dateien erfahren, die er nicht öffnen darf. | AP1 | AP14 |
| Live-Meldungen nennen geänderte Teile nur mit ihrer Nummer im System und gehen an alle Angemeldeten, auch bei gesperrten Bereichen. | AP1 | AP14 |
| Personen erscheinen im Vertrag nur als Nummer (`createdBy`, `releasedBy`). Das Datenblatt zeigt sie deshalb noch nicht. Es fehlt eine Route, die allen Angemeldeten Nummer und Namen liefert. | AP1 | AP2 |
| In einem Artifact lässt sich nichts herunterladen. Ausgaben brauchen dort einen anderen Weg, zum Beispiel Kopieren oder eine Ansicht zum Drucken. | AP1 | AP13 |
| Die Vorschau hält Teile einer laufenden Übertragung nur im Arbeitsspeicher. Nach dem Neuladen beginnt das Hochladen von vorn. | AP1 | AP7 |
| Ob der Viewer auf dem Rechner des Auftraggebers mit 10.000 Teilen 60 Bilder je Sekunde erreicht, zeigt erst dessen Messung auf der 3D-Testseite. Im Container fehlt die Grafikkarte. | AP8 | AP8 |
