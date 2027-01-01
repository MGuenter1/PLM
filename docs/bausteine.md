# Bausteine Dritter

Erzeugt mit `npm run bausteine`, nicht von Hand ändern. Die CI prüft bei jeder Änderung und einmal in der Woche, ob die Liste stimmt und ob eine Schwachstelle bekannt ist (Quellen: npm und PyPI). Werkzeuge, die nur beim Entwickeln laufen, stehen nicht hier.

## Grundabbilder

Jedes enthält dazu Pakete von Debian. Sicherheitsupdates dafür holt `./plm auffrischen`.

| Abbild | Wofür | Lizenz |
| --- | --- | --- |
| `caddy:2` | Caddy, HTTPS vor dem Server | Apache-2.0 |
| `node:26-trixie-slim` | Node.js, führt Server und Werkzeuge aus | MIT |
| `postgres:19` | PostgreSQL, die Datenbank | PostgreSQL |
| `python:3.13-slim-trixie` | Python, führt OpenCASCADE aus | PSF-2.0 |

## JavaScript

| Paket | Fassung | Lizenz |
| --- | --- | --- |
| @electric-sql/pglite | 0.6.4 | Apache-2.0 |
| @fastify/ajv-compiler | 4.0.9 | MIT |
| @fastify/deepmerge | 3.2.4 | MIT |
| @fastify/error | 4.3.0 | MIT |
| @fastify/fast-json-stringify-compiler | 5.2.0 | MIT |
| @fastify/forwarded | 3.1.2 | MIT |
| @fastify/merge-json-schemas | 0.2.2 | MIT |
| @fastify/proxy-addr | 5.1.3 | MIT |
| @fontsource-variable/figtree | 6.0.1 | OFL-1.1 |
| @gltf-transform/core | 4.5.1 | MIT |
| @gltf-transform/extensions | 4.5.1 | MIT |
| @pinojs/redact | 0.4.0 | MIT |
| @sinclair/typebox | 0.34.52 | MIT |
| @tanstack/query-core | 5.109.0 | MIT |
| @tanstack/react-query | 5.109.0 | MIT |
| abstract-logging | 2.0.1 | MIT |
| ajv | 8.21.0 | MIT |
| ajv-formats | 3.0.1 | MIT |
| atomic-sleep | 1.0.0 | MIT |
| avvio | 9.3.1 | MIT |
| cookie | 2.0.2 | MIT |
| dequal | 2.0.3 | MIT |
| fast-decode-uri-component | 1.0.1 | MIT |
| fast-deep-equal | 3.1.5 | MIT |
| fast-json-stringify | 7.4.3 | MIT |
| fast-querystring | 1.1.2 | MIT |
| fast-uri | 3.1.9 | BSD-3-Clause |
| fast-uri | 4.2.4 | BSD-3-Clause |
| fastify | 5.12.10 | MIT |
| fastq | 1.20.5 | ISC |
| fflate | 0.8.4 | MIT |
| find-my-way | 9.11.0 | MIT |
| ipaddr.js | 2.5.0 | MIT |
| jose | 6.3.1 | MIT |
| json-schema-ref-resolver | 3.0.1 | MIT |
| json-schema-traverse | 1.1.0 | MIT |
| ktx-parse | 1.1.0 | MIT |
| light-my-request | 6.8.4 | BSD-3-Clause |
| meshoptimizer | 1.3.0 | MIT |
| oauth4webapi | 3.8.9 | MIT |
| occt-import-js | 0.0.23 | LGPL-2.1 |
| on-exit-leak-free | 2.1.2 | MIT |
| openid-client | 6.9.1 | MIT |
| pg | 8.23.1 | MIT |
| pg-cloudflare | 1.4.1 | MIT |
| pg-connection-string | 2.14.1 | MIT |
| pg-int8 | 1.0.1 | ISC |
| pg-pool | 3.14.0 | MIT |
| pg-protocol | 1.16.1 | MIT |
| pg-types | 2.2.0 | MIT |
| pgpass | 1.0.5 | MIT |
| pino | 10.4.0 | MIT |
| pino-abstract-transport | 3.0.0 | MIT |
| pino-std-serializers | 7.1.0 | MIT |
| postgres-array | 2.0.0 | MIT |
| postgres-bytea | 1.0.1 | MIT |
| postgres-date | 1.0.7 | MIT |
| postgres-interval | 1.2.0 | MIT |
| process-warning | 5.1.1 | MIT |
| property-graph | 4.1.0 | MIT |
| quick-format-unescaped | 4.0.4 | MIT |
| react | 19.3.1 | MIT |
| react-dom | 19.3.1 | MIT |
| real-require | 1.0.0 | MIT |
| require-from-string | 2.0.2 | MIT |
| ret | 0.5.1 | MIT |
| reusify | 1.1.0 | MIT |
| rfdc | 1.4.1 | MIT |
| safe-regex2 | 5.1.2 | MIT |
| safe-stable-stringify | 2.5.0 | MIT |
| scheduler | 0.28.0 | MIT |
| secure-json-parse | 4.1.1 | BSD-3-Clause |
| semver | 7.8.6 | ISC |
| set-cookie-parser | 4.1.1 | MIT |
| sonic-boom | 4.2.1 | MIT |
| split2 | 4.2.0 | ISC |
| thread-stream | 4.2.1 | MIT |
| toad-cache | 3.7.4 | MIT |
| xtend | 4.0.2 | MIT |

## Python, nur im Umwandler für 3D-Dateien

`cadquery-ocp` enthält OpenCASCADE 8.0.1 (LGPL-2.1 mit Ausnahme), unverändert und austauschbar.

| Paket | Fassung | Lizenz |
| --- | --- | --- |
| cadquery-ocp | 8.0.1.2.0 | Apache-2.0 AND LGPL-2.1-only WITH OCCT-exception-1.0 |
| cadquery-ocp-proxy | 8.0.1.2.0 | Apache-2.0 |
| vtk | 9.6.2 | BSD |
