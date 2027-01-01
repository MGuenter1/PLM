# Drei Abbilder aus einer Datei: server, umwandler und sicherung. Gebaut wird auf dem eigenen Server mit deploy/plm.
ARG NODE=node:26-trixie-slim
ARG POSTGRES=postgres:19
ARG PYTHON=python:3.13-slim-trixie

FROM ${NODE} AS quelle
# Eigene Zertifikate der Firma, falls der Weg ins Netz über einen prüfenden Proxy führt. Der Ordner ist sonst leer.
COPY deploy/zertifikate/ /usr/local/share/ca-certificates/firma/
RUN cat /usr/local/share/ca-certificates/firma/*.crt > /firma.pem 2>/dev/null || true
# Node braucht diese eine Bibliothek, die anderen Grundabbildern fehlt
RUN mkdir /zu-node && cp -L /usr/lib/*/libatomic.so.1 /zu-node/
ENV NODE_EXTRA_CA_CERTS=/firma.pem npm_config_update_notifier=false npm_config_fund=false
WORKDIR /plm
COPY package.json package-lock.json .npmrc ./
COPY packages packages
COPY apps apps

FROM quelle AS oberflaeche
RUN npm ci --no-audit && npm run build

FROM quelle AS laufzeit
RUN npm ci --omit=dev --no-audit -w @plm/server -w @plm/converter -w @plm/backup \
 && rm -rf apps/web apps/preview packages/ui apps/*/test packages/*/test && find node_modules -xtype l -delete

FROM ${NODE} AS server
ENV NODE_ENV=production PLM_DATA_DIR=/daten PLM_CONVERTER=extern HOST=0.0.0.0 NODE_EXTRA_CA_CERTS=/firma.pem
WORKDIR /plm
COPY --from=laufzeit /firma.pem /firma.pem
COPY --from=laufzeit /plm ./
COPY --from=oberflaeche /plm/apps/web/dist apps/web/dist
# Dateien gehören der Gruppe 999, damit Umwandler und Sicherung mit je eigenem Benutzer darauf zugreifen
RUN groupadd -g 999 dateien && mkdir /daten && chown 1000:999 /daten && chmod 2770 /daten
USER 1000:999
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=120s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:3000/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["sh", "-c", "umask 007 && exec node --disable-warning=ExperimentalWarning apps/server/src/main.ts"]
ARG FASSUNG=unbekannt
ENV PLM_VERSION=${FASSUNG}

FROM ${PYTHON} AS umwandler
ENV PIP_DISABLE_PIP_VERSION_CHECK=1 PIP_NO_CACHE_DIR=1 PIP_ROOT_USER_ACTION=ignore
COPY --from=laufzeit /firma.pem /firma.pem
COPY deploy/umwandler.txt /umwandler.txt
# OpenCASCADE verlangt beim Laden diese Bibliotheken, auch wenn nichts gezeichnet wird. Alles kommt über HTTPS.
RUN cat /etc/ssl/certs/ca-certificates.crt /firma.pem > /tmp/alle.pem \
 && sed -i 's|http://|https://|' /etc/apt/sources.list.d/debian.sources && apt-get -o Acquire::https::CAInfo=/tmp/alle.pem update \
 && apt-get -o Acquire::https::CAInfo=/tmp/alle.pem install -y --no-install-recommends libgl1 libx11-6 libxrender1 libexpat1 libfontconfig1 && rm -rf /var/lib/apt/lists/* \
 && PIP_CERT=/tmp/alle.pem pip install --no-deps -r /umwandler.txt && python3 -I -c 'import OCP.STEPCAFControl' && rm /tmp/alle.pem
COPY --from=quelle /usr/local/bin/node /usr/local/bin/node
COPY --from=quelle /zu-node/ /usr/local/lib/
RUN ldconfig && node --version
ENV NODE_ENV=production PLM_DATA_DIR=/daten PLM_PYTHON=/usr/local/bin/python3
WORKDIR /plm
COPY --from=laufzeit /plm ./
RUN groupadd -g 999 dateien && useradd -u 1001 -g 999 -M umwandler && mkdir /daten && chown 1000:999 /daten && chmod 2770 /daten
USER 1001:999
CMD ["sh", "-c", "umask 007 && exec node --disable-warning=ExperimentalWarning apps/converter/src/main.ts"]
ARG FASSUNG=unbekannt
ENV PLM_VERSION=${FASSUNG}

FROM ${POSTGRES} AS sicherung
COPY --from=quelle /usr/local/bin/node /usr/local/bin/node
COPY --from=quelle /zu-node/ /usr/local/lib/
RUN ldconfig && node --version
WORKDIR /plm
COPY --from=laufzeit /plm ./
RUN mkdir /daten /sicherung /probe && chown 1000:999 /daten && chmod 2770 /daten && chown postgres:postgres /sicherung /probe
ENV NODE_ENV=production
USER postgres
ENTRYPOINT ["node", "--disable-warning=ExperimentalWarning", "apps/backup/src/main.ts"]
CMD ["dienst"]
