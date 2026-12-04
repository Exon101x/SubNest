# Self-Hosting & Production Deployment Guide

This guide covers deploying **SubNest** on Linux VPS servers, bare-metal hosts, or Docker containers with HTTPS, WebSocket streaming (`/ws`), and console security.

---

## 1. System Requirements

### Minimum (Standard Models: Tiny / Base)
- **CPU**: 2 vCPU
- **RAM**: 2 GB
- **Disk**: 5 GB free (OS + Node + cached weights + temporary media)
- **Software**: Node.js `>= 20.19` (Node 22 LTS recommended), `ffmpeg` + `ffprobe` (compiled with `libass`, `libfreetype`, `libx264`)

### Recommended (High-Scale Models: Small / Medium / Large v3 Turbo)
- **CPU**: 4–8 vCPU (AVX2 / ARM Neon accelerates ONNX CPU inference significantly)
- **RAM**: 4–8 GB (or 12–16 GB if running `onnx-community/whisper-large-v3-ONNX` 1.55B)
- **Disk**: 15–20 GB free

---

## 2. Installing Host Dependencies

### Ubuntu / Debian

```bash
# 1. Install FFmpeg, Fontconfig, and standard caption fonts
sudo apt-get update
sudo apt-get install -y ffmpeg fontconfig fonts-dejavu-core fonts-liberation fonts-noto-core

# 2. Verify libass support for burned-in MP4 subtitles
ffmpeg -filters 2>/dev/null | grep -E " ass | subtitles "

# 3. Refresh font cache
fc-cache -fv
```

### macOS (Homebrew)

```bash
brew install node@22 ffmpeg
```

---

## 3. Environment Configuration

Create a `.env` file in the project root (never commit `.env` to Git):

```env
PORT=3000
TELEGRAM_BOT_TOKEN=123456789:ABCdefGHIjklMNOpqrsTUVwxyz
ADMIN_PASSCODE=choose-a-strong-passcode-here
APP_URL=https://subnest.yourdomain.com
```

### Security Best Practices

- **Always set `ADMIN_PASSCODE`** on internet-facing deployments. When set in `.env`, the server enforces Bearer session tokens on every `/api/*` and `/ws` connection with per-IP login rate limiting.
- **Keep `TELEGRAM_BOT_TOKEN` server-side only**. Never embed bot tokens in frontend code or Git repositories.
- **Restrict Telegram Access (Optional)**: Add your personal or group numeric chat IDs under **Bot Setup → Allowed Telegram Chat IDs** to make your bot private.
- **Enable Auto-Delete Source Media**: Keep *Auto-delete raw source media after processing* enabled in **Bot Setup** unless you specifically need post-completion MP4 re-burning or model re-runs.

---

## 4. Running with `systemd` (Ubuntu / Debian)

Build the production frontend bundle first:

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

Enable and start the service:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now subnest
sudo journalctl -u subnest -f
```

> **Note**: Persist `/opt/subnest/.sublocal-data` across deployments so your cached Whisper ONNX weights, custom model registry, and job history survive restarts.

---

## 5. Docker & Docker Compose

### Sample `Dockerfile`

```dockerfile
FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    fontconfig \
    fonts-dejavu-core \
    fonts-liberation \
    fonts-noto-core \
    ca-certificates \
  && fc-cache -fv \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

EXPOSE 3000
ENV NODE_ENV=production
CMD ["npx", "tsx", "server.ts"]
```

### Sample `docker-compose.yml`

```yaml
services:
  subnest:
    build: .
    container_name: subnest
    restart: unless-stopped
    ports:
      - "127.0.0.1:3000:3000"
    env_file:
      - .env
    volumes:
      - subnest_data:/app/.sublocal-data

volumes:
  subnest_data:
```

---

## 6. Reverse Proxy with WebSocket Support (`/ws`)

SubNest pushes real-time worker progress, CPU/RAM metrics, and log streams over `/ws`. Make sure your reverse proxy upgrades WebSocket connections and allows large media uploads (up to `100 MB`).

### Nginx

```nginx
server {
    listen 443 ssl http2;
    server_name subnest.yourdomain.com;

    client_max_body_size 110M;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 600s;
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

Caddy handles TLS and WebSocket upgrades automatically:

```caddyfile
subnest.yourdomain.com {
    request_body {
        max_size 110MB
    }
    reverse_proxy 127.0.0.1:3000
}
```

---

## 7. Operational Checks

- **Verify health & auth state**: `curl -s http://127.0.0.1:3000/api/auth/status`
- **Verify Telegram polling**: Open **Bot Setup** in the console and confirm *Server Secret: Detected* and *Polling State: Active*.
- **Monitor host load**: The console header automatically surfaces a high-load warning above `85%` CPU or RAM, and **Memory Guard** throttles new worker dispatches automatically.
