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

APP_DIR="${APP_DIR:-/volume3/education_planner/app}"
[ -d "$APP_DIR" ] || APP_DIR="/host/education_app"
BAU_DIR="$(cd "$(dirname "$0")/.." && pwd)"

cd "$BAU_DIR"

docker run --rm --user "$(id -u):$(id -g)" \
  -v "$BAU_DIR:/app" -v education_planner_node_modules:/app/node_modules \
  -w /app node:20-alpine sh -c "npm ci --no-audit --no-fund >/dev/null && npm run build && npm run build:server"

docker run --rm -v "$APP_DIR:/ziel" -v "$BAU_DIR/dist:/dist:ro" -v "$BAU_DIR/server.js:/src/server.js:ro" alpine sh -c "
  tar czf /ziel/stand-$(date +%Y%m%d-%H%M).tgz dist server.js 2>/dev/null || true
  rm -rf /ziel/dist && cp -r /dist /ziel/dist
  cp /src/server.js /ziel/server.js
  chmod -R a+rX /ziel/dist /ziel/server.js
"

echo "[deploy] Dateien kopiert nach $APP_DIR — Container liest sie direkt, kein Neustart nötig"
curl -fsS -o /dev/null -w "[deploy] live: %{http_code}\n" https://education-planner.nas-timgreen.com/api/health
