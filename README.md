# PLM

Ein neues, modernes und einfach bedienbares PLM-System (Product Lifecycle Management) als Web-App.

- Bauteile mit Revisionen, Freigabe und frei konfigurierbaren Attributen
- Design-BOM und EBOM mit Abgleich
- Filter und Suche über große Teilebestände in weniger als 100 ms
- 3D-Ansicht, verknüpft mit der Stückliste

**Stand:** im Aufbau. Was gebaut wird, steht in [docs/arbeitspakete.md](docs/arbeitspakete.md), wie es zusammenpasst in [docs/technische-vorgaben.md](docs/technische-vorgaben.md).

## Loslegen

Benötigt Node.js ab 22.18. Eine Datenbank ist für Tests nicht nötig, sie laufen mit PostgreSQL als WebAssembly.

```sh
npm ci
npm test          # alle Tests, ohne Docker
npm run test:pg   # dieselben Tests auf PostgreSQL 19 in Docker
npm run typecheck
```

Alle Daten in diesem Repository sind künstlich erzeugt.
