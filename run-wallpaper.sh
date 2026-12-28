#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
pkill -f "galaxy-wallpaper" 2>/dev/null || true
exec "$DIR/wallpaper/build/galaxy-wallpaper" "$DIR/web"
