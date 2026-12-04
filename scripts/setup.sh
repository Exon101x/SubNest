#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "=== SubNest Setup (Linux / macOS / WSL2) ==="

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js 20.19+ (22 LTS recommended) is not installed."
  echo "  • macOS  : brew install node@22 ffmpeg"
  echo "  • Ubuntu : curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs ffmpeg fontconfig fonts-dejavu-core fonts-liberation fonts-noto-core"
  exit 1
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "[WARN] FFmpeg is not on PATH. Install FFmpeg for audio extraction & burned-in MP4 export:"
  echo "  • macOS  : brew install ffmpeg"
  echo "  • Ubuntu : sudo apt-get install -y ffmpeg fontconfig fonts-dejavu-core fonts-liberation fonts-noto-core"
  echo "  • Fedora : sudo dnf install -y ffmpeg fontconfig dejavu-sans-fonts liberation-sans-fonts"
  echo "  • Arch   : sudo pacman -S --needed ffmpeg fontconfig ttf-dejavu ttf-liberation noto-fonts"
fi

if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  cp .env.example .env
  echo "[OK] Created .env from .env.example (edit .env to add optional TELEGRAM_BOT_TOKEN / ADMIN_PASSCODE)."
fi

echo "[1/3] Installing Node.js dependencies..."
if [ -f "package-lock.json" ]; then
  npm ci --legacy-peer-deps
else
  npm install --legacy-peer-deps
fi

echo "[2/3] Building SubNest Admin Console..."
npm run build

echo "[3/3] Running SubNest Environment Doctor..."
npm run doctor

echo "Setup complete! Launch SubNest anytime with: ./scripts/start.sh"
