# Offene Punkte

Jedes Arbeitspaket trägt hier ein, was es bewusst offen lässt. Erledigtes wird gelöscht.

| Punkt | Entstanden in | Übernimmt |
| --- | --- | --- |
| Ob der Viewer auf dem Rechner des Auftraggebers mit 10.000 Teilen 60 Bilder je Sekunde erreicht, zeigt erst dessen Messung auf der 3D-Testseite. Im Container fehlt die Grafikkarte. | AP8 | AP8 |
| Nach dem Veröffentlichen baut jeder Server den Filterindex neu auf, bei 100.000 Teilen rund 3 s. So lange wartet, wer gerade speichert. | AP3 | AP5 |
| Der Server schickt JSON ungepackt. Eine EBOM mit 51.000 Positionen sind 3,4 MB, gepackt wäre es ein Bruchteil. | AP5 | AP16 |
| Auflösen von rund 50.000 Positionen schwankt im p95 zwischen 27 und 109 ms (Ziel 100 ms), einer von vier Läufen lag darüber. Vermutlich räumt JavaScript dann Speicher auf. | AP5 | AP16 |
| Ändert sich die Benennungsregel einer Klasse, behalten vorhandene Teile ihren Namen. Neu bilden lässt er sich je Revision mit leerer Benennung, für viele Teile auf einmal fehlt das noch in der Massenänderung. Die Verwaltung weist beim Ändern und beim Veröffentlichen darauf hin. | AP3 | AP17 |
| Meterware leitet der Abgleich mit „nach Bedarf“ ab. Die Länge steht nicht verlässlich im 3D-Modell und wird von Hand eingetragen. | AP6 | AP17 |
| Eine Baseline der Art „Freigabe“ legt noch nichts von selbst an, `createBaseline(ctx, …, 'release')` in `bom/baseline.ts` ist dafür vorbereitet. | AP6 | AP12 |
| 10.000 neue Revisionen mit zusammen 190.000 Positionen brauchen rund 9 s in einem Aufruf. Große Mengen gehören in einen Auftrag mit Fortschritt. | AP4 | AP12 |
| Wandert eine Unterbaugruppe im 3D-Modell in eine andere Baugruppe, meldet der Abgleich dort „neu“ und hier „entfallen“. Übernehmen legt die Position neu an, Alternativteile und Attribute der alten gehen dabei verloren. Wer sie behalten will, verschiebt die Position von Hand. Die Oberfläche könnte das als einen Schritt anbieten. | AP6 | AP10 |
| 10.000 neue Revisionen mit zusammen 190.000 Positionen brauchen rund 9 s in einem Aufruf. Aus der Liste nimmt eine Änderung deshalb höchstens 500 Teile auf einmal auf, über die Schnittstelle 5.000. Größere Mengen gehören in einen Auftrag mit Fortschritt. | AP4, AP12 | AP16 |
| Der Bericht eines Imports steht kurz auf der Startseite und wird dort nur im Ganzen übernommen. Einzelne Zeilen entscheiden (`importConfirm` mit `decisions`), unsichere Treffer und Referenzen brauchen eine Seite im Arbeitsplatz. | AP7 | AP10 |
| Die Vorschau liest STEP und IGES vereinfacht: kein exaktes Messen, mehrere Körper in einer IGES-Gruppe bleiben ein Teil, höchstens 50 MB. | AP7 | AP17 |
| Die Abschottung des Umwandlers sperrt Netz und fremde Prozesse und begrenzt Speicher und Zeit, aber nicht das Lesen anderer Dateien. Sie gilt nur unter Linux mit Python. Im Betrieb gehört der Dienst in einen eigenen Container mit eigenem Benutzer. | AP7 | AP16 |
| Nur mit selbst erzeugten Dateien geprüft. Eine echte Baugruppe aus einem CAD-System des Auftraggebers fehlt noch. | AP7 | AP17 |
| Die englische Benennung einer Revision (`names.en`) entsteht nur aus der Regel der Klasse. Im Datenblatt lässt sie sich noch nicht von Hand ändern. | AP9 | AP17 |
| Die Vorschau im Browser kennt beim STEP nur Netze an ihrem Ort, keine eigene Lage der Teile. Liest man dort eine Datei zu Modellen ein, die nicht aus der Vorschau stammen, gelten mehrfach verbaute Teile als unsicher. „Alle sind dieselben“ bestätigt sie auf einmal. Der Server erkennt sie von selbst. | AP10 | AP17 |
| Ob der Klick zwischen Baum und 3D-Modell auf dem Rechner des Auftraggebers unter 100 ms bleibt, hängt vom Zeichnen auf dessen Grafikkarte ab. Ohne Zeichnen sind es bis zu 20 ms, der Container hat keine Grafikkarte. | AP10 | AP17 |
| `systemStatus` nennt Indizes, Aufträge, Speicher und Aufrufe des Prozesses, der antwortet. Sicherung, Wiederherstellungsprobe und die Sicht über mehrere Server fehlen noch. | AP11 | AP15 |
| Neue Personen bekommen `email:<Adresse>` als Kennung (`subject`) und können sich so noch nicht anmelden. AP14 verbindet sie bei der ersten Anmeldung mit dem Firmenkonto. Personen, Rollen und Bereiche verwaltet `access/manage.ts`, jede Änderung steht im Protokoll. | AP11 | AP14 |
| Wer den Prüfauftrag bekommt, wird gesucht, aber die Auswahl zeigt alle Personen. Wer nicht freigeben darf oder selbst mitgearbeitet hat, wird erst beim Absenden mit Begründung abgelehnt. | AP12 | AP17 |
| Erinnerungen laufen beim Start und danach alle 24 Stunden, nicht zu einer festen Uhrzeit. In der Vorschau nur beim Öffnen. E-Mail gibt es nicht. | AP12 | AP16 |
| Status und Übergänge lassen sich in der Verwaltung nicht ändern, nur über das Einlesen einer Konfiguration. Ein Fehler dort hielte jede Freigabe auf, deshalb braucht es erst eigene Prüfungen in `lint.ts`. | AP11 | AP17 |
| Der Verlauf nennt je Stand Datum, Person und Notiz. Was sich zwischen zwei Ständen geändert hat, zeigt erst der Entwurf nach dem Zurückholen. | AP11 | AP17 |
| Ob jemand ohne Vorkenntnisse ein Attribut mit Liste, Pflicht und Bedingung in unter 2 Minuten anlegt, ist noch nicht mit einer echten Person gemessen. | AP11 | AP17 |
| PDF kennt nur westeuropäische Zeichen, andere werden ersetzt. | AP13 | später |
| Ein Import, der neue Teile anlegt, lässt sich nicht als Ganzes zurücknehmen. | AP13 | AP17 |
| Aus einer Excel-Datei wird nur das erste Blatt gelesen, das alte Format .xls gar nicht. | AP13 | später |
| Ausgegebene Dateien bleiben im Dateispeicher liegen und werden nie aufgeräumt. | AP13 | AP15 |
| Erklärungen einzelner Felder in der Beschreibung der Schnittstelle gibt es nur auf Deutsch. | AP13 | AP17 |
| Die Anmeldung mit Firmenkonto ist gegen einen nachgestellten Anbieter geprüft, nicht gegen einen echten (Entra ID, Keycloak, Google). | AP14 | AP17 |
| Grenzen für Anmeldeversuche und Anfragen zählt jeder Serverprozess für sich. Bei mehreren Servern gilt die Grenze je Server. | AP14 | AP16 |
| Das Protokoll wird stündlich versiegelt. Eine Änderung an Einträgen seit dem letzten Siegel und das Entfernen der jüngsten Siegel samt Einträgen fällt nur auf, wenn jemand ein Siegel außerhalb aufbewahrt. Die Seite „Protokoll“ zeigt es an, der Server schreibt es ins Log. | AP14 | AP17 |
| Unvermeidbare Hinweise auf gesperrte Teile: Lücken in fortlaufenden Nummern, „Nummer schon vergeben“ beim Anlegen, der Zähler `indexVersion`, die Anzahl betroffener Werte im Probelauf der Konfiguration. Kein Hinweis nennt Nummer, Name oder Bild. | AP14 | – |
| In Struktur und Verwendung steht ein gesperrtes Teil als Platzhalter „nicht einsehbar“ mit Position und Menge, damit Stücklisten nicht unbemerkt unvollständig sind. | AP14 | AP17 |
| Wer ein Leserecht verliert, hat schon geladene Anzeigepakete womöglich noch im Zwischenspeicher des Browsers. Gefilterte Pakete speichert der Browser nicht. | AP14 | – |
| Die Schlüssel der Webhooks stehen lesbar in der Datenbank, weil der Server damit unterschreibt. Verschlüsseln braucht einen Schlüssel außerhalb der Datenbank. | AP13 | AP14 |
| Programme können sich noch nicht mit einem eigenen Zugang anmelden (`token*`). Die Seite „Schnittstelle“ sagt das, den Satz dann ändern (`api.basic5`). | AP13 | AP14 |
| Erklärungen einzelner Felder in der Beschreibung der Schnittstelle gibt es nur auf Deutsch. | AP13 | AP17 |
| Die Debian-Pakete in den Grundabbildern prüft die CI nicht auf Schwachstellen. `./plm auffrischen` holt die Updates, daran erinnert noch niemand. | AP15 | AP17 |
| Die Sicherung liegt lesbar in ihrem Ordner. Verschlüsseln muss der Datenträger, eine zweite Kopie an einem anderen Ort richtet der Betreiber selbst ein. | AP15 | AP17 |
| Der Umzug auf eine neue Hauptversion von PostgreSQL hat noch kein Skript. | AP15 | später |
| `deploy/plm` ist auf einem Rechner mit Ubuntu geprüft, nicht mit einem Netzlaufwerk als Ordner der Sicherung und nicht mit einem echten Let's-Encrypt-Zertifikat. | AP15 | AP17 |
