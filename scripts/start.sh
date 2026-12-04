#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [ ! -d "node_modules" ]; then
  echo "Dependencies not installed yet — running ./scripts/setup.sh first..."
  bash "$ROOT_DIR/scripts/setup.sh"
fi

if [ ! -f "dist/index.html" ]; then
  echo "Building production Admin Console..."
  npm run build
fi

export NODE_ENV="${NODE_ENV:-production}"
echo "Starting SubNest (${NODE_ENV}) on port ${PORT:-3000}..."
exec npx tsx server.ts
