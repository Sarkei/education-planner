#!/usr/bin/env bash
#
# Deploy Education Planner.
#
# Besonderheit dieser App: Frontend und Server werden **nicht** aus dem Image genommen,
# sondern als Dateien eingebunden (`/volume3/education_planner/app/{dist,server.js}`).
# Ein Image-Build allein ändert also nichts — gebaut und kopiert wird hier.
#
# Rollback: das Skript legt vorher ein tgz des alten Stands daneben.

set -euo pipefail

# Zielpfad ist der **Host**-Pfad: den loest der Docker-Daemon auf, nicht diese Shell.
# Im Agent-Container ist /volume3 nicht sichtbar — eine Pruefung mit `-d` schluege fehl
# und ein Ausweichpfad wie /host/education_app schriebe still ins falsche Verzeichnis
# (genau das ist am 12.12.2026 passiert).
APP_DIR="${APP_DIR:-/volume3/education_planner/app}"
BAU_DIR="$(cd "$(dirname "$0")/.." && pwd)"

cd "$BAU_DIR"

docker run --rm --user "$(id -u):$(id -g)" \
  -v "$BAU_DIR:/app" -v education_planner_node_modules:/app/node_modules \
  -w /app node:20-alpine sh -c "npm ci --no-audit --no-fund >/dev/null && npm run build && npm run build:server"

docker run --rm -v "$APP_DIR:/ziel" -v "$BAU_DIR/dist:/dist:ro" -v "$BAU_DIR/server.js:/src/server.js:ro" alpine sh -c "
  tar czf /ziel/stand-$(date +%Y%m%d-%H%M).tgz dist server.js 2>/dev/null || true
  # Kein 'rm -rf /ziel/dist': der laufende Container haelt dieses Verzeichnis als
  # Bind-Mount. Wird es geloescht, bleibt im Container der alte (geloeschte) Inode
  # haengen und er antwortet auf alles mit 404 — bis zum Neustart. Am 12.12.2026
  # genau so passiert. Deshalb: Inhalt leeren, nicht Verzeichnis entfernen.
  mkdir -p /ziel/dist
  find /ziel/dist -mindepth 1 -delete
  cp -a /dist/. /ziel/dist/
  cp /src/server.js /ziel/server.js
  chmod -R a+rX /ziel/dist /ziel/server.js
"

echo "[deploy] Dateien kopiert nach $APP_DIR"

# `dist/` liest der Container direkt von der Platte, `server.js` dagegen nur beim
# Start: der Prozess ist `node server.js`. Ohne Neustart antwortet weiter der alte
# Server — am 14.12.2026 hat genau das einen mehrzeiligen PDF-Text zu einer Zeile
# gemacht, weil die alte Fassung Zeilenumbrüche zusammengezogen hat.
echo "[deploy] Neustart education-planner (server.js wird nur beim Start gelesen)"
docker restart education-planner >/dev/null

for _ in $(seq 1 25); do
  if curl -fsS -o /dev/null https://education-planner.nas-timgreen.com/api/health; then break; fi
  sleep 1
done
curl -fsS -o /dev/null -w "[deploy] live: %{http_code}\n" https://education-planner.nas-timgreen.com/api/health
