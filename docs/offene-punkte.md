# Offene Punkte

Jedes Arbeitspaket trägt hier ein, was es bewusst offen lässt. Erledigtes wird gelöscht.

| Punkt | Entstanden in | Übernimmt |
| --- | --- | --- |
| `uploadStart` sagt mit der Prüfsumme, ob ein Inhalt schon da ist. Wer die Prüfsumme kennt, kann das auch bei Dateien erfahren, die er nicht öffnen darf. | AP1 | AP14 |
| Live-Meldungen nennen geänderte Teile nur mit ihrer Nummer im System und gehen an alle Angemeldeten, auch bei gesperrten Bereichen. | AP1 | AP14 |
| In einem Artifact lässt sich nichts herunterladen. Ausgaben brauchen dort einen anderen Weg, zum Beispiel Kopieren oder eine Ansicht zum Drucken. | AP1 | AP13 |
| Ob der Viewer auf dem Rechner des Auftraggebers mit 10.000 Teilen 60 Bilder je Sekunde erreicht, zeigt erst dessen Messung auf der 3D-Testseite. Im Container fehlt die Grafikkarte. | AP8 | AP8 |
| Der Viewer ist noch auf keiner Seite der App eingebaut. `@plm/viewer/react` ist die Hülle dafür. | AP8 | AP10 |
| Nach dem Veröffentlichen baut jeder Server den Filterindex neu auf, bei 100.000 Teilen rund 3 s. So lange wartet, wer gerade speichert. | AP3 | AP5 |
| Nach einem Typwechsel können Werte stehen bleiben, die nicht zum neuen Typ passen, zum Beispiel „Halle 3“ in einer Zahl. Der Filterindex muss sie wie leere Werte behandeln, Masken müssen sie anzeigen. | AP3 | AP5, AP9 |
| Der Server schickt JSON ungepackt. Eine EBOM mit 51.000 Positionen sind 3,4 MB, gepackt wäre es ein Bruchteil. | AP5 | AP16 |
| Auflösen von rund 50.000 Positionen schwankt im p95 zwischen 27 und 109 ms (Ziel 100 ms), einer von vier Läufen lag darüber. Vermutlich räumt JavaScript dann Speicher auf. | AP5 | AP16 |
| Nach einem Typwechsel können Werte stehen bleiben, die nicht zum neuen Typ passen, zum Beispiel „Halle 3“ in einer Zahl. Filter zählen sie als leer, Masken müssen sie anzeigen. | AP3 | AP9 |
| Ändert sich die Benennungsregel einer Klasse, behalten vorhandene Teile ihren Namen. Neu bilden lässt er sich je Revision mit leerer Benennung, für viele Teile auf einmal fehlt das noch in der Massenänderung. Die Verwaltung sollte darauf hinweisen. | AP3 | AP4, AP11 |
| Die Glocke zeigt `payload.text` (`de`, `en`) und führt mit `partId` zum Teil. Der Vertrag beschreibt den Inhalt einer Benachrichtigung noch nicht, und außer den Beispieldaten legt noch nichts welche an. | AP2 | AP12 |
| Bereich „Änderungen“ zeigt nur einen Hinweis. | AP2 | AP12 |
| Meterware leitet der Abgleich mit „nach Bedarf“ ab. Die Länge steht nicht verlässlich im 3D-Modell und wird von Hand eingetragen. | AP6 | AP17 |
| Wandert eine Unterbaugruppe im 3D-Modell in eine andere Baugruppe, meldet der Abgleich dort „neu“ und hier „entfallen“. Übernehmen legt die Position neu an, Alternativteile und Attribute der alten gehen dabei verloren. Wer sie behalten will, verschiebt die Position von Hand. Die Oberfläche könnte das als einen Schritt anbieten. | AP6 | AP10 |
| Eine Baseline der Art „Freigabe“ legt noch nichts von selbst an, `createBaseline(ctx, …, 'release')` in `bom/baseline.ts` ist dafür vorbereitet. | AP6 | AP12 |
| Eine Freigabe zählt die laufende Anmeldung als Unterschrift. `access/signature.ts` ist die Stelle für den frischen Nachweis. | AP4 | AP14 |
| 10.000 neue Revisionen mit zusammen 190.000 Positionen brauchen rund 9 s in einem Aufruf. Große Mengen gehören in einen Auftrag mit Fortschritt. | AP4 | AP12 |
| Verweist ein Attribut auf ein Teil, das später zusammengeführt wird, zeigt es weiter auf die alte Nummer. Die Oberfläche sollte über `mergedInto` zum verbliebenen Teil führen. | AP4 | AP9 |
| Beim Ersetzen bleiben Baugruppen in Bereichen, die man nicht sehen darf, unverändert und werden nicht genannt. | AP4 | AP9 |
| Der Bericht eines Imports steht kurz auf der Startseite und wird dort nur im Ganzen übernommen. Einzelne Zeilen entscheiden (`importConfirm` mit `decisions`), unsichere Treffer und Referenzen brauchen eine Seite im Arbeitsplatz. | AP7 | AP10 |
| Die Vorschau liest STEP und IGES vereinfacht: kein exaktes Messen, mehrere Körper in einer IGES-Gruppe bleiben ein Teil, höchstens 50 MB. | AP7 | AP17 |
| Die Abschottung des Umwandlers sperrt Netz und fremde Prozesse und begrenzt Speicher und Zeit, aber nicht das Lesen anderer Dateien. Sie gilt nur unter Linux mit Python. Im Betrieb gehört der Dienst in einen eigenen Container mit eigenem Benutzer. | AP7 | AP16 |
| Nur mit selbst erzeugten Dateien geprüft. Eine echte Baugruppe aus einem CAD-System des Auftraggebers fehlt noch. | AP7 | AP17 |
