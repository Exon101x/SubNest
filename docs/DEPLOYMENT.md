# Any-Machine Setup & Self-Hosting Deployment Guide

Run **SubNest** reliably on **Linux (x64 / ARM64)**, **macOS (Intel / Apple Silicon)**, **Windows 10/11**, **WSL2**, **Docker / Docker Compose**, or production Linux servers with HTTPS and WebSocket (`/ws`) streaming.

> First time setting up a brand-new PC, Mac, or Linux machine? [**Follow the Complete Setup Guide From Scratch →**](./SETUP_FROM_SCRATCH.md)  
> Or test free in your browser without installing anything: [**Google Colab & Kaggle Cloud Guide →**](./CLOUD_NOTEBOOKS.md)

---

## 1. System Requirements

### Minimum (Standard Models: Tiny / Base)
- **CPU**: 2 vCPU (x86_64 or ARM64)
- **RAM**: 2 GB
- **Disk**: 5 GB free
- **Software**: Node.js `>= 20.19` (Node 22 LTS recommended), `ffmpeg` + `ffprobe` (compiled with `libass`, `libfreetype`, `libx264`)

### Recommended (High-Scale Models: Small / Medium / Large v3 Turbo)
- **CPU**: 4–8 vCPU (AVX2 on x86_64 or Neon on Apple Silicon / ARM64)
- **RAM**: 4–8 GB (or 12–16 GB for custom `whisper-large-v3-ONNX` 1.55B)
- **Disk**: 15–20 GB free

---

## 2. Quick Setup by Operating System

### Option A — Docker & Docker Compose *(Easiest on Any OS)*

SubNest ships with a hardened multi-stage [`Dockerfile`](../Dockerfile) (non-root user, FFmpeg with `libass`, DejaVu/Liberation/Noto caption fonts, and automatic `/api/health` checks) and [`docker-compose.yml`](../docker-compose.yml):

```bash
git clone https://github.com/Exon101x/subnest.git
cd subnest
cp .env.example .env
# Edit .env to add optional TELEGRAM_BOT_TOKEN and ADMIN_PASSCODE

docker compose up -d --build
```

**Want an instant public HTTPS URL with zero domain setup?** Launch the optional bundled Cloudflare Quick Tunnel sidecar:

```bash
docker compose --profile tunnel up -d --build
docker compose logs -f cloudflared
```

> **Tip**: Always set `ADMIN_PASSCODE` in `.env` before starting the `--profile tunnel` sidecar.

---

### Option B — Linux (Ubuntu / Debian / Fedora / Arch / WSL2 / Raspberry Pi ARM64)

1. Install Node.js 22 LTS, FFmpeg, and standard caption fonts:

```bash
# Ubuntu / Debian / WSL2 / Raspberry Pi OS (64-bit)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs ffmpeg fontconfig fonts-dejavu-core fonts-liberation fonts-noto-core
fc-cache -fv

# Fedora / RHEL
sudo dnf install -y nodejs ffmpeg fontconfig dejavu-sans-fonts liberation-sans-fonts google-noto-sans-fonts

# Arch / Manjaro
sudo pacman -S --needed nodejs npm ffmpeg fontconfig ttf-dejavu ttf-liberation noto-fonts
```

2. Run SubNest's one-command setup and launcher:

```bash
git clone https://github.com/Exon101x/subnest.git
cd subnest
bash scripts/setup.sh
bash scripts/start.sh
```

---

### Option C — macOS (Apple Silicon M1–M4 & Intel)

```bash
brew install node@22 ffmpeg

git clone https://github.com/Exon101x/subnest.git
cd subnest
bash scripts/setup.sh
bash scripts/start.sh
```

---

### Option D — Windows 10 / 11 (Native PowerShell)

1. Install Node.js 22 LTS and FFmpeg via `winget` (then open a new PowerShell window so `PATH` refreshes):

```powershell
winget install OpenJS.NodeJS.LTS
winget install Gyan.FFmpeg
```

2. Clone and launch with SubNest's PowerShell scripts:

```powershell
git clone https://github.com/Exon101x/subnest.git
cd subnest
.\scripts\setup.ps1
.\scripts\start.ps1
```

> If you use a portable FFmpeg build instead of `PATH`, set `FFMPEG_PATH` and `FFPROBE_PATH` in `.env` (for example `FFMPEG_PATH="C:\tools\ffmpeg\bin\ffmpeg.exe"`).

---

## 3. Environment Configuration & Diagnostics

Verify your host anytime with the cross-platform Environment Doctor:

```bash
npm run doctor
```

It checks Node.js version, CPU/RAM tier recommendations, FFmpeg + `libass` filter availability, FFprobe, writable data/cache directories, production build status, and auth configuration.

### Supported `.env` Variables

```env
PORT=3000
HOST=0.0.0.0
TELEGRAM_BOT_TOKEN=123456789:ABCdefGHIjklMNOpqrsTUVwxyz
ADMIN_PASSCODE=choose-a-strong-passcode-here
APP_URL=https://subnest.yourdomain.com
MAX_UPLOAD_MB=512
SUBNEST_DATA_DIR=
SUBNEST_CACHE_DIR=
FFMPEG_PATH=
FFPROBE_PATH=
```

### Security Best Practices

- **Always set `ADMIN_PASSCODE`** on public hosts, VPS servers, or Cloudflare tunnels. SubNest enforces Bearer session tokens on `/api/*` and `/ws` with per-IP login rate limiting while keeping `GET /api/health` lightweight for monitors.
- **Keep `TELEGRAM_BOT_TOKEN` server-side only**—never commit `.env` to Git.
- **Restrict Telegram Access *(Optional)***: Add numeric chat IDs under **Bot Setup → Allowed Telegram Chat IDs**.
- **Auto-Delete Source Media**: Keep *Auto-delete raw source media after processing* enabled unless you need post-completion MP4 re-burning or one-tap failed-job retries.

---

## 4. Production Linux Service (`systemd`)

```bash
npm ci
npm run build
```

Create `/etc/systemd/system/subnest.service`:

```ini
[Unit]
Description=SubNest Local Whisper & FFmpeg Subtitle Server
After=network.target

[Service]
Type=simple
User=subnest
WorkingDirectory=/opt/subnest
EnvironmentFile=/opt/subnest/.env
Environment=NODE_ENV=production
ExecStart=/usr/bin/npx tsx server.ts
Restart=on-failure
RestartSec=5
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
```

Enable and monitor:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now subnest
sudo journalctl -u subnest -f
```

> Persist both `SUBNEST_DATA_DIR` (default `.sublocal-data/`) and `SUBNEST_CACHE_DIR` (default `.whisper-cache/`) across upgrades so job history and ONNX weights remain intact.

---

## 5. Reverse Proxy with WebSocket Support (`/ws`)

SubNest streams live worker progress, CPU/RAM metrics, and log lines over `/ws` and supports large local uploads up to `MAX_UPLOAD_MB` (default `512 MB`).

### Nginx

```nginx
server {
    listen 443 ssl http2;
    server_name subnest.yourdomain.com;

    client_max_body_size 520M;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 1800s;
    }

    location /ws {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
    }
}
```

### Caddy

```caddyfile
subnest.yourdomain.com {
    request_body {
        max_size 520MB
    }
    reverse_proxy 127.0.0.1:3000
}
```

---

## 6. Operational Health Checks

- **Public health probe**: `curl -s http://127.0.0.1:3000/api/health`
- **Auth & passcode status**: `curl -s http://127.0.0.1:3000/api/auth/status`
- **Verify Telegram polling**: Open **Bot Setup** in the Console and confirm *Server Secret: Detected* and *Polling State: Active*.
- **Memory Guard & LRU Cache**: SubNest automatically pauses new worker dispatches above your **Memory Guard (%)** threshold and evicts idle ONNX model sessions to keep RAM steady during multi-hour workloads.
