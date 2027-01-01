# Lasttest

`scripts/lasttest.ts` lässt viele Personen gleichzeitig an einem laufenden System arbeiten. Jede hat ein eigenes Konto mit Sitzung, hört auf Live-Meldungen und benutzt denselben Zugang und dieselbe Auffrischlogik wie die Oberfläche (`apps/web/src/client`). Sie filtert, sucht beim Tippen, öffnet Datenblätter und Stücklisten, ändert Massen und Mengen.

**Nur für Testsysteme.** Das Skript legt Konten an, ändert Bauteile und verweigert sich, wenn die künstlichen Teile aus `scripts/seed.ts` fehlen.

## Ohne Docker

```
export PLM_DATABASE_URL=postgres://…
npm run seed -- 100000
PLM_DEV_LOGIN=0 npm run dev
node scripts/lasttest.ts --personen 100 --sekunden 30
```

## Am ausgelieferten System

Die Datenbank ist nur auf dem Rechner selbst erreichbar. Ihre Adresse nennt `docker inspect plm-db-1`, das Kennwort steht in `deploy/.env`.

```
node scripts/lasttest.ts --adresse https://plm.test --zertifikatEgal --personen 500 --pause 7 --sekunden 60
```

Bei vielen Personen ist der Lasterzeuger selbst beschäftigt und misst seine eigene Verspätung mit. Genaue Zeiten liefert deshalb ein zweiter, kleiner Lauf daneben: `--name mess --personen 8 --pause 0.4`.

| Angabe | Bedeutung |
| --- | --- |
| `--pause` | Sekunden zwischen zwei Handlungen einer Person, im Mittel. Eine Handlung sind ein bis vier Aufrufe |
| `--anlauf` | so lange läuft die Last, bevor gemessen wird |
| `--anmelden 60` | alle melden sich innerhalb von 60 s mit Kennwort an, sonst nichts |
| `--container`, `--verlauf` | schreibt jede Minute Aufrufe, Zeiten und Speicher des Containers in eine Datei, für lange Läufe |
| `--grenze` | endet mit einem Fehler, wenn 95 % der Filterabfragen länger brauchen |
