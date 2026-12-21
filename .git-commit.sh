#!/bin/sh
set -e
apk add --no-cache git >/dev/null 2>&1
cd /repo
git add -A
git -c user.name="Tim Nagraszus" -c user.email="nagraszust@gmail.com" commit --no-verify -q -m "Education 3.6.0: Fallback-Geheimnisse entfernt (requireEnv), Theme-Scaffold auf hell vereinheitlicht"
git log --oneline -1
git rev-parse --short HEAD
git status --short | head -3
