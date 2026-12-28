#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${1:-8765}"

if ! curl -s "http://127.0.0.1:${PORT}/" >/dev/null 2>&1; then
  nohup "$DIR/run-web.sh" "$PORT" >/dev/null 2>&1 &
  sleep 0.6
fi

exec prime-run google-chrome-stable \
  --ozone-platform=x11 \
  --use-gl=angle \
  --use-angle=gl \
  --user-data-dir="/tmp/chrome-galaxy-dgpu" \
  --ignore-gpu-blocklist \
  --enable-webgl \
  "http://127.0.0.1:${PORT}/"
