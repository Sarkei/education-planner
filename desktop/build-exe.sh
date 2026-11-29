#!/usr/bin/env bash
# Baut die Windows-App. Braucht keinen Windows-Rechner: der Container
# electronuserland/builder:wine enthält Wine und NSIS.
set -euo pipefail
HIER="$(cd "$(dirname "$0")" && pwd)"
docker run --rm -v "$HIER":/project -w /project \
  -e ELECTRON_CACHE=/root/.cache/electron \
  -e ELECTRON_BUILDER_CACHE=/root/.cache/electron-builder \
  electronuserland/builder:wine \
  bash -lc "npm install --no-audit --no-fund && npx electron-builder --win --x64"
echo "Fertig: $HIER/dist/"
