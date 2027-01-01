# Offene Punkte

Jedes Arbeitspaket trägt hier ein, was es bewusst offen lässt. Erledigtes wird gelöscht.

| Punkt | Entstanden in | Übernimmt |
| --- | --- | --- |
| Nach dem Veröffentlichen baut jeder Server den Filterindex neu auf, bei 100.000 Teilen rund 3 s. So lange wartet, wer gerade speichert. | AP3 | AP5 |
| Ändert sich die Benennungsregel einer Klasse, behalten vorhandene Teile ihren Namen. Neu bilden lässt er sich je Revision mit leerer Benennung, für viele Teile auf einmal fehlt das noch in der Massenänderung. Die Verwaltung weist beim Ändern und beim Veröffentlichen darauf hin. | AP3 | AP17 |
| Meterware leitet der Abgleich mit „nach Bedarf“ ab. Die Länge steht nicht verlässlich im 3D-Modell und wird von Hand eingetragen. | AP6 | AP17 |
| Wandert eine Unterbaugruppe im 3D-Modell in eine andere Baugruppe, meldet der Abgleich dort „neu“ und hier „entfallen“. Übernehmen legt die Position neu an, Alternativteile und Attribute der alten gehen dabei verloren. Wer sie behalten will, verschiebt die Position von Hand. Die Oberfläche könnte das als einen Schritt anbieten. | AP6 | AP10 |
| Der Bericht eines Imports steht kurz auf der Startseite und wird dort nur im Ganzen übernommen. Einzelne Zeilen entscheiden (`importConfirm` mit `decisions`), unsichere Treffer und Referenzen brauchen eine Seite im Arbeitsplatz. | AP7 | AP10 |
| Die Vorschau liest STEP und IGES vereinfacht: kein exaktes Messen, mehrere Körper in einer IGES-Gruppe bleiben ein Teil, höchstens 50 MB. | AP7 | AP17 |
| Nur mit selbst erzeugten Dateien geprüft. Eine echte Baugruppe aus einem CAD-System des Auftraggebers fehlt noch. | AP7 | AP17 |
| Die englische Benennung einer Revision (`names.en`) entsteht nur aus der Regel der Klasse. Im Datenblatt lässt sie sich noch nicht von Hand ändern. | AP9 | AP17 |
| Die Vorschau im Browser kennt beim STEP nur Netze an ihrem Ort, keine eigene Lage der Teile. Liest man dort eine Datei zu Modellen ein, die nicht aus der Vorschau stammen, gelten mehrfach verbaute Teile als unsicher. „Alle sind dieselben“ bestätigt sie auf einmal. Der Server erkennt sie von selbst. | AP10 | AP17 |
| Wer den Prüfauftrag bekommt, wird gesucht, aber die Auswahl zeigt alle Personen. Wer nicht freigeben darf oder selbst mitgearbeitet hat, wird erst beim Absenden mit Begründung abgelehnt. | AP12 | AP17 |
| Status und Übergänge lassen sich in der Verwaltung nicht ändern, nur über das Einlesen einer Konfiguration. Ein Fehler dort hielte jede Freigabe auf, deshalb braucht es erst eigene Prüfungen in `lint.ts`. | AP11 | AP17 |
| Der Verlauf nennt je Stand Datum, Person und Notiz. Was sich zwischen zwei Ständen geändert hat, zeigt erst der Entwurf nach dem Zurückholen. | AP11 | AP17 |
| PDF kennt nur westeuropäische Zeichen, andere werden ersetzt. | AP13 | später |
| Ein Import, der neue Teile anlegt, lässt sich nicht als Ganzes zurücknehmen. | AP13 | AP17 |
| Aus einer Excel-Datei wird nur das erste Blatt gelesen, das alte Format .xls gar nicht. | AP13 | später |
| Erklärungen einzelner Felder in der Beschreibung der Schnittstelle gibt es nur auf Deutsch. | AP13 | AP17 |
| Die Anmeldung mit Firmenkonto ist gegen einen nachgestellten Anbieter geprüft, nicht gegen einen echten (Entra ID, Keycloak, Google). | AP14 | AP17 |
| Das Protokoll wird stündlich versiegelt. Eine Änderung an Einträgen seit dem letzten Siegel und das Entfernen der jüngsten Siegel samt Einträgen fällt nur auf, wenn jemand ein Siegel außerhalb aufbewahrt. Die Seite „Protokoll“ zeigt es an, der Server schreibt es ins Log. | AP14 | AP17 |
| Unvermeidbare Hinweise auf gesperrte Teile: Lücken in fortlaufenden Nummern, „Nummer schon vergeben“ beim Anlegen, der Zähler `indexVersion`, die Anzahl betroffener Werte im Probelauf der Konfiguration. Kein Hinweis nennt Nummer, Name oder Bild. | AP14 | – |
| In Struktur und Verwendung steht ein gesperrtes Teil als Platzhalter „nicht einsehbar“ mit Position und Menge, damit Stücklisten nicht unbemerkt unvollständig sind. | AP14 | AP17 |
| Wer ein Leserecht verliert, hat schon geladene Anzeigepakete womöglich noch im Zwischenspeicher des Browsers. Gefilterte Pakete speichert der Browser nicht. | AP14 | – |
| Die Debian-Pakete in den Grundabbildern prüft die CI nicht auf Schwachstellen. `./plm auffrischen` holt die Updates, daran erinnert noch niemand. | AP15 | AP17 |
| Die Sicherung liegt lesbar in ihrem Ordner. Verschlüsseln muss der Datenträger, eine zweite Kopie an einem anderen Ort richtet der Betreiber selbst ein. | AP15 | AP17 |
| Der Umzug auf eine neue Hauptversion von PostgreSQL hat noch kein Skript. | AP15 | später |
| `deploy/plm` ist auf einem Rechner mit Ubuntu geprüft, nicht mit einem Netzlaufwerk als Ordner der Sicherung und nicht mit einem echten Let's-Encrypt-Zertifikat. | AP15 | AP17 |
| Bilder je Sekunde auf einem Büro-Laptop sind nicht gemessen, auch nicht das Zeichnen nach einem Klick. Gemessen ist ein iPhone 18 Pro mit 60 Bildern bei 10.000 und 50.000 Teilen. Die 3D-Testseite misst jeden Rechner in zwei Minuten. | AP8, AP16 | AP17 |
| Aus der Liste nimmt eine Änderung höchstens 500 Teile auf einmal auf, über die Schnittstelle 5.000. 10.000 neue Revisionen dauern auf PostgreSQL 3,9 s, andere warten dabei bis zu 0,7 s. Ein Auftrag mit Fortschritt ist dafür nicht nötig, die Grenze in der Liste ließe sich anheben. | AP12, AP16 | AP17 |
| Ändert jemand eines der ausgewählten Teile zwischen Vorschau und Ausführen, lehnt die Massenänderung alles ab. Bei 10.000 Teilen und 200 arbeitenden Personen kommt das vor. Besser wäre, die Betroffenen zu nennen und den Rest auszuführen. | AP16 | AP17 |
| Kommen alle Personen über eine gemeinsame Adresse ins Netz, nimmt der Server rund 16 Anmeldungen mit Kennwort je Sekunde an. 500 in einer Minute gehen, 500 in fünf Sekunden nicht: 392 sahen „Bitte kurz warten“. Die Grenzen zählen je Serverprozess. Mit Firmenkonto gilt das nicht. | AP14, AP16 | – |
| Bei 1 Mio. Teilen dauert der Verwendungsnachweis über alle Ebenen für das meistverbaute Teil 396 ms (85.063 Baugruppen, Ziel bei 100.000 Teilen 200 ms), und ein Server braucht 52 s zum Starten. Abhilfe: nur die oberste Ebene sofort rechnen, den Index beim Start aus einer Datei laden. | AP16 | später |
| `pg` warnt, dass gleichzeitige Abfragen in einer Transaktion ab Version 9 nicht mehr gehen. Vor dem Wechsel auf Version 9 müssen sie nacheinander laufen. | AP16 | später |
| Im Baum der EBOM steht an gesperrten Teilen kein Zeichen, nur in den Angaben rechts, in der Suche und in der Liste. | AP17 | später |
| Gespielt wurde das Review mit selbst erzeugten STEP-Dateien. Eine echte Baugruppe aus einem CAD-Programm fehlt weiter. | AP17 | Martin |
| Offene Wünsche aus dem Review stehen in `maengel.md` unter den Nummern 21, 22, 32 und 33. | AP17 | später |
