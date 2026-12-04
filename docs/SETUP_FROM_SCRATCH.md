<p align="center">
  <img src="./assets/subnest-banner.jpg" alt="SubNest — Local Whisper ONNX, FFmpeg & Telegram Bot" width="760" />
</p>

# Complete Setup Guide From Scratch

A step-by-step zero-to-running handbook for installing, configuring, verifying, and using **SubNest** on a brand-new machine—whether you are on **Windows**, **macOS**, **Linux / WSL2 / Raspberry Pi**, **Docker**, or trying it free in the cloud on **Google Colab / Kaggle**.

<div align="center">

[![Windows Setup](#21-windows-10--11-fresh-pc)](./SETUP_FROM_SCRATCH.md#21-windows-10--11-fresh-pc)
[![macOS Setup](#22-macos-apple-silicon--intel)](./SETUP_FROM_SCRATCH.md#22-macos-apple-silicon--intel)
[![Linux Setup](#23-linux-ubuntu--debian--fedora--arch--wsl2--arm64)](./SETUP_FROM_SCRATCH.md#23-linux-ubuntu--debian--fedora--arch--wsl2--arm64)
[![Docker Setup](#24-docker--docker-compose-any-os-zero-host-deps)](./SETUP_FROM_SCRATCH.md#24-docker--docker-compose-any-os-zero-host-deps)
[![Colab & Kaggle](./CLOUD_NOTEBOOKS.md)](./CLOUD_NOTEBOOKS.md)

</div>

---

## Visual Overview — What You Are Setting Up

### Responsive Multi-Device Console (Mobile · Tablet · Desktop PC)

Access your SubNest Admin Console comfortably from any screen size—phones use a clean hamburger slide-out drawer with stacked job cards, tablets (`768px–1023px`) show a compact icon rail with hover labels, and PCs (`1024px+`) show the full sidebar and multi-column workspace:

| Mobile (`< 768px`) | Tablet (`768px–1023px`) | Desktop PC (`1024px+`) |
| :---: | :---: | :---: |
| <img src="./screenshots/device-mobile.jpg" alt="SubNest Mobile Phone View" width="210" /> | <img src="./screenshots/device-tablet.jpg" alt="SubNest Tablet View with Compact Icon Rail" width="320" /> | <img src="./screenshots/device-desktop.jpg" alt="SubNest Desktop PC View" width="380" /> |

### Console Modules & Telegram Bot

| Admin Console · Queue & Monitor (Light Mode) | Bot Setup & Live Telegram Preview (Dark Mode) |
| :---: | :---: |
| ![SubNest Admin Console Light Mode](./screenshots/console-light.jpg) | ![SubNest Bot Setup Dark Mode](./screenshots/console-dark-bot.jpg) |

| Subtitle Style Studio (16:9 Live Preview) | Telegram Bot Interactive Cards |
| :---: | :---: |
| ![SubNest Subtitle Style Studio](./screenshots/style-studio.jpg) | ![SubNest Telegram Bot Cards](./screenshots/telegram-bot-cards.jpg) |

---

## Step 1 — Create a Telegram Bot *(Optional)*

> **Skip this step** if you only want **Local Test Mode** (browser file upload & live microphone transcription work immediately without a Telegram token).

1. Open Telegram and message [**@BotFather**](https://t.me/BotFather).
2. Send `/newbot` and follow the prompts:
   - Choose a display name (e.g., `My SubNest Bot`).
   - Choose a unique username ending in `bot` (e.g., `my_subnest_bot`).
3. Copy the HTTP API token BotFather gives you (format: `123456789:ABCdefGHIjklMNOpqrsTUVwxyz`).
4. *(Optional — Private Allowlist)* If you only want yourself to use the bot, message [**@userinfobot**](https://t.me/userinfobot) on Telegram and note your numeric Chat ID (e.g., `987654321`).

> **Security Rule**: Never paste your bot token into public code, screenshots, or Git commits. It goes only inside your local `.env` file (or Colab/Kaggle Secrets).

---

## Step 2 — Install Prerequisites on Your Machine

Pick **one** of the 5 environments below.

### 2.1 Windows 10 / 11 (Fresh PC)

Open **Windows Terminal (PowerShell)** and install Git, Node.js 22 LTS, and FFmpeg using `winget`:

```powershell
winget install Git.Git
winget install OpenJS.NodeJS.LTS
winget install Gyan.FFmpeg
```

**Close and reopen PowerShell** so your updated `PATH` takes effect, then verify:

```powershell
git --version
node -v
ffmpeg -version
ffprobe -version
```

> **Tip**: If PowerShell blocks `.ps1` scripts on your PC, allow locally downloaded scripts for your user once:
> ```powershell
> Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
> ```

---

### 2.2 macOS (Apple Silicon & Intel)

1. If you do not have [**Homebrew**](https://brew.sh/) installed yet, install it in Terminal:

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

2. Install Git, Node.js 22 LTS, and FFmpeg:

```bash
brew install git node@22 ffmpeg
```

3. Verify all tools:

```bash
git --version && node -v && ffmpeg -version && ffprobe -version
```

---

### 2.3 Linux (Ubuntu / Debian / Fedora / Arch / WSL2 / ARM64)

Run the commands matching your Linux distribution:

**Ubuntu / Debian / WSL2 / Raspberry Pi OS (64-bit):**
```bash
sudo apt-get update
sudo apt-get install -y git curl ffmpeg fontconfig fonts-dejavu-core fonts-liberation fonts-noto-core
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
fc-cache -fv
```

**Fedora / RHEL:**
```bash
sudo dnf install -y git curl nodejs ffmpeg fontconfig dejavu-sans-fonts liberation-sans-fonts google-noto-sans-fonts
fc-cache -fv
```

**Arch / Manjaro:**
```bash
sudo pacman -S --needed git curl nodejs npm ffmpeg fontconfig ttf-dejavu ttf-liberation noto-fonts
fc-cache -fv
```

Verify installation (including `libass` subtitle burn-in support):

```bash
node -v && ffmpeg -version | head -n 1 && ffmpeg -filters 2>/dev/null | grep -E " ass | subtitles "
```

---

### 2.4 Docker & Docker Compose *(Any OS, Zero Host Deps)*

If you use [**Docker Desktop**](https://www.docker.com/products/docker-desktop/) (Windows/macOS) or Docker Engine (Linux), you do **not** need to install Node.js, FFmpeg, or fonts on your host machine—the SubNest Docker image bundles everything pre-configured.

Verify Docker is ready:

```bash
docker --version && docker compose version
```

---

### 2.5 Free Cloud Testing (Google Colab / Kaggle)

No local install required at all! Follow the [**Cloud Notebooks Guide →**](./CLOUD_NOTEBOOKS.md) to launch SubNest inside [**Google Colab**](https://colab.research.google.com/github/Exon101x/subnest/blob/main/notebooks/SubNest_Google_Colab.ipynb) or [**Kaggle Notebooks**](../notebooks/SubNest_Kaggle.ipynb) with an instant Cloudflare Quick Tunnel URL.

---

## Step 3 — Clone & Configure SubNest

### 3.1 Clone the Repository

```bash
git clone https://github.com/Exon101x/subnest.git
cd subnest
```

### 3.2 Create Your `.env` File

Copy the included template:

**Linux / macOS / WSL2:**
```bash
cp .env.example .env
```

**Windows PowerShell:**
```powershell
Copy-Item .env.example .env
```

Open `.env` in any text editor and pick the starter configuration that fits your setup:

**Profile A — Local Test Mode (Browser Upload & Mic Only):**
```env
PORT="3000"
HOST="0.0.0.0"
MAX_UPLOAD_MB="512"
```

**Profile B — Live Telegram Bot + Passcode-Protected Admin Console:**
```env
PORT="3000"
HOST="0.0.0.0"
TELEGRAM_BOT_TOKEN="123456789:ABCdefGHIjklMNOpqrsTUVwxyz"
ADMIN_PASSCODE="choose-a-strong-passcode"
MAX_UPLOAD_MB="512"
```

**Profile C — Custom Storage Paths or Portable Windows FFmpeg:**
```env
PORT="3000"
HOST="0.0.0.0"
SUBNEST_DATA_DIR="D:\SubNest\data"
SUBNEST_CACHE_DIR="D:\SubNest\whisper-cache"
FFMPEG_PATH="C:\tools\ffmpeg\bin\ffmpeg.exe"
FFPROBE_PATH="C:\tools\ffmpeg\bin\ffprobe.exe"
```

---

## Step 4 — Install, Build & Run Diagnostics

Run the automated setup script for your machine:

- **Linux / macOS / WSL2:**
  ```bash
  bash scripts/setup.sh
  ```
- **Windows PowerShell:**
  ```powershell
  .\scripts\setup.ps1
  ```
- **Docker (Any OS):**
  ```bash
  docker compose up -d --build
  ```

### Verify Host Readiness with `npm run doctor`

Non-Docker users automatically see the **SubNest Environment Doctor** output at the end of setup (you can also run `npm run doctor` anytime):

```text
SubNest Environment Doctor
────────────────────────────────────────────────────────────────────────
[OK  ] Node.js Runtime     v22.x (your-os/arch)
[OK  ] CPU & Memory        4 cores · 8.0 GB total · Up to Large v3 Turbo (809M)
[OK  ] FFmpeg              ffmpeg version ...
[OK  ] Burned MP4 Filters  libass / subtitles filter available
[OK  ] FFprobe             ffprobe version ...
[OK  ] Data Directory      /path/to/.sublocal-data
[OK  ] Whisper Cache       /path/to/.whisper-cache
[OK  ] Production Build    dist/index.html present
[OK  ] Runtime Mode        Telegram Bot + Console · Passcode: Enabled
────────────────────────────────────────────────────────────────────────
Environment ready (0 warning(s)).
```

If every line shows `[OK]` (or only harmless warnings), you are ready to launch!

---

## Step 5 — Start SubNest & Run Your First Job

### 5.1 Launch the Server

| Mode | Command |
| :--- | :--- |
| **Linux / macOS / WSL2 (Production)** | `bash scripts/start.sh` |
| **Windows PowerShell (Production)** | `.\scripts\start.ps1` |
| **Developer Hot Mode (Any OS)** | `npm run dev` |
| **Docker (Background)** | `docker compose up -d` |
| **Docker + Instant Public URL** | `docker compose --profile tunnel up -d` |

Verify the live health probe:

```bash
curl http://127.0.0.1:3000/api/health
# Expected: {"ok":true,"service":"subnest","version":"1.0.0",...}
```

### 5.2 Configure the Admin Console

1. Open [**http://localhost:3000**](http://localhost:3000) in your browser.
2. If you set `ADMIN_PASSCODE`, enter it on the unlock screen.
3. Click the **Sun / Moon** icon in the top header anytime to switch between **Light Mode** and **Dark Mode**.
4. Open **Bot Setup**:
   - Confirm **Server Secret: Detected** and **Polling State: Active** (if you added `TELEGRAM_BOT_TOKEN`).
   - Test all Telegram bot screens right inside the **Live Telegram UI Preview** card.
   - Under **Local Whisper ONNX Models**, click **Preload** next to `Whisper Base` or a High-Scale model (`Whisper Small`, `Whisper Medium`, `Whisper Large v3 Turbo`) to cache weights offline ahead of time.
   - *(Optional)* Add your numeric Chat ID to **Allowed Telegram Chat IDs** to lock the bot to private chats.
5. Open **Subtitle Style**:
   - Pick a preset (**Classic Broadcast**, **Cinema Gold**, **Creator Box**, **Minimal Clean**) or fine-tune font, size, color, box opacity, 9-point placement, and line wrapping on the live 16:9 preview.
   - Click **Save as Server Default**.

### 5.3 Test Transcription

- **Via Admin Console**: Click **Upload Media** in the top-right corner, drop any video or audio file (or record from your microphone), pick a Whisper model & formats (`SRT`, `VTT`, `ASS`, `Burned MP4`), and watch live worker progress on **Queue & Monitor**.
- **Via Telegram Bot**: Open your bot in Telegram and send `/start`:
  - Tap a preset (`Fast Voice`, `Accurate Video`, `High-Scale ★`, or `Burned MP4`).
  - Use `/model` to browse all standard/high-scale/custom models and all 15 languages.
  - Use `/style` to open the 4-tab design & 9-point placement studio.
  - Send any voice note, audio clip, or video (up to 20 MB via Telegram Bot API) and receive live progress cards + subtitle files.
  - Tap **Quick Restyle** on any completed job card to change caption styling and re-send files without re-running Whisper!

---

## Step 6 — Optional: Share Safely Over HTTPS

### Quick Temporary HTTPS Link (Cloudflare Quick Tunnel — Zero Account)

**With Docker:**
```bash
# Make sure ADMIN_PASSCODE is set in .env first!
docker compose --profile tunnel up -d
docker compose logs -f cloudflared
```

**Without Docker (Linux / macOS / Windows):**
Install [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) and run:
```bash
cloudflared tunnel --no-autoupdate --url http://127.0.0.1:3000
```
Copy the printed `https://*.trycloudflare.com` link—both the Admin Console and live `/ws` WebSocket telemetry work over HTTPS immediately.

### Permanent VPS Hosting (Domain + SSL + `systemd`)
Follow the production Linux/Nginx/Caddy instructions in the [**Self-Hosting & Deployment Guide →**](./DEPLOYMENT.md).

---

## Step 7 — Beginner Troubleshooting

| Problem | Cause & Fix |
| :--- | :--- |
| **`node: command not found`** | Restart your terminal after installing Node.js 22 LTS, or verify `node -v` is `>= 20.19.0`. |
| **`FFmpeg not found`** | Install FFmpeg (`winget install Gyan.FFmpeg` / `brew install ffmpeg` / `apt install ffmpeg`) and reopen your terminal, or set `FFMPEG_PATH` & `FFPROBE_PATH` in `.env`. |
| **PowerShell says script execution is disabled** | Run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once in PowerShell, then re-run `.\scripts\setup.ps1`. |
| **Port `3000` is already in use (`EADDRINUSE`)** | Change `PORT="3001"` in `.env` and restart SubNest. |
| **Telegram error `409 Conflict`** | Another instance (local, Docker, Colab, or Kaggle) is polling the same `TELEGRAM_BOT_TOKEN`. Stop the other instance so only one poller runs per token. |
| **Burned-in MP4 fails with filter error** | Run `npm run doctor` to confirm your FFmpeg build includes `libass` / `subtitles` filters and standard system fonts (`DejaVu Sans`, `Liberation Sans`, `Noto Sans`). |
| **First transcription takes longer than usual** | SubNest downloads the ONNX model weights once into `.whisper-cache/` (or `SUBNEST_CACHE_DIR`). Every job after that starts immediately from disk. |
| **Out of memory on Large Whisper models** | Set **Worker Slots** to `1` in **Bot Setup**, pick `q4` quantization, or test high-scale models on **Kaggle** (~30 GB free RAM). |

---

## Next Guides

- [**Cloud Notebooks (Google Colab & Kaggle) →**](./CLOUD_NOTEBOOKS.md)
- [**Whisper Models & Custom ONNX Guide →**](./WHISPER_MODELS.md)
- [**Subtitle Styling & Hard-Task Engine →**](./SUBTITLE_STYLING.md)
- [**Production Self-Hosting & Reverse Proxy →**](./DEPLOYMENT.md)
