<div align="center">

<p align="center">
  <img src="./docs/assets/subnest-banner.jpg" alt="SubNest — Local Whisper ONNX, FFmpeg & Telegram Bot Banner" width="840" />
</p>

# SubNest

**100% Local On-Device Whisper ONNX + FFmpeg Subtitle Generator & Telegram Bot**

Run multilingual Whisper transcription, custom-styled subtitle generation, and burned-in MP4 video rendering on **any machine**—Linux, macOS, Windows, Docker, ARM64, Google Colab, or Kaggle—with zero third-party AI APIs.

<br />

[![Open in Google Colab](https://img.shields.io/badge/Try_Free-Google_Colab-F9AB00?style=for-the-badge&logo=googlecolab&logoColor=white)](https://colab.research.google.com/github/Exon101x/subnest/blob/main/notebooks/SubNest_Google_Colab.ipynb)
[![Run on Kaggle](https://img.shields.io/badge/Try_Free-Kaggle_Notebook-20BEFF?style=for-the-badge&logo=kaggle&logoColor=white)](./docs/CLOUD_NOTEBOOKS.md)
[![Setup From Scratch](https://img.shields.io/badge/Setup-From_Scratch-15803D?style=for-the-badge&logo=bookstack&logoColor=white)](./docs/SETUP_FROM_SCRATCH.md)
[![Docker Ready](https://img.shields.io/badge/Run_Anywhere-Docker_Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white)](./docs/DEPLOYMENT.md)
[![Chat on Telegram](https://img.shields.io/badge/Telegram-@Exon101x-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/Exon101x)
[![Follow on GitHub](https://img.shields.io/badge/GitHub-Exon101x-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Exon101x)

<br />

![Node.js 20.19+ / 22 LTS](https://img.shields.io/badge/Node.js-20.19%2B_%7C_22_LTS-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![Platforms](https://img.shields.io/badge/OS-Linux_%7C_macOS_%7C_Windows_%7C_Docker-0F172A?style=flat-square)
![React 19](https://img.shields.io/badge/Console-React_19-149ECA?style=flat-square&logo=react&logoColor=white)
![Light & Dark Mode](https://img.shields.io/badge/UI-Light_%26_Dark_Mode-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white)
![MIT License](https://img.shields.io/badge/License-MIT-15803D?style=flat-square)

<br />

[Screenshots](#screenshots) · [Try on Colab / Kaggle](#try-free-in-the-cloud-colab--kaggle) · [Run on Any Machine](#run-on-any-machine) · [Features](#key-features) · [Whisper Models](#built-in-whisper-onnx-models) · [Telegram Bot](#telegram-bot-commands) · [Documentation](#documentation)

</div>

---

## Overview

**SubNest** pairs a real-time web Administrator Console (with Light & Dark themes) with an interactive Telegram bot. Streaming audio conditioning, quantized ONNX Whisper inference, cue optimization, and FFmpeg subtitle burn-in all execute locally on your host hardware—with optional automatic source-media purging after each job completes.

---

## Screenshots

### Multi-Device Auto-Fit (Mobile · Tablet · Desktop PC)

SubNest automatically adapts across smartphones (`< 768px` with hamburger slide-out drawer & stacked cards), tablets (`768px–1023px` with a compact `68px` icon rail & hover labels), and desktop / widescreen PCs (`1024px+` with the full `240px` sidebar):

| Mobile (`< 768px` · Hamburger Drawer) | Tablet (`768px–1023px` · Compact Icon Rail) | Desktop PC (`1024px+` · Full Sidebar) |
| :---: | :---: | :---: |
| <img src="./docs/screenshots/device-mobile.jpg" alt="SubNest Mobile Phone View" width="210" /> | <img src="./docs/screenshots/device-tablet.jpg" alt="SubNest Tablet View with Compact Icon Rail" width="320" /> | <img src="./docs/screenshots/device-desktop.jpg" alt="SubNest Desktop PC View" width="380" /> |

### Console Views & Telegram Bot

| Admin Console · Queue & Monitor (Light Mode) | Bot Setup & Live Telegram Preview (Dark Mode) |
| :---: | :---: |
| ![SubNest Admin Console Light Mode](./docs/screenshots/console-light.jpg) | ![SubNest Bot Setup Dark Mode](./docs/screenshots/console-dark-bot.jpg) |

| Subtitle Style Studio (16:9 Live Preview) | Telegram Bot Interactive Cards |
| :---: | :---: |
| ![SubNest Subtitle Style Studio](./docs/screenshots/style-studio.jpg) | ![SubNest Telegram Bot Cards](./docs/screenshots/telegram-bot-cards.jpg) |

---

## Documentation

| Guide | What You'll Learn | Link |
| :--- | :--- | :---: |
| **Complete Setup From Scratch** | Zero-to-running step-by-step walkthrough for fresh Windows, macOS, Linux, Docker, and cloud setups (with BotFather & troubleshooting). | [**Start Here →**](./docs/SETUP_FROM_SCRATCH.md) |
| **Cloud Notebooks (Colab & Kaggle)** | Launch SubNest for free in Google Colab or Kaggle with Cloudflare Quick Tunnel, Secrets, Drive caching, and headless smoke tests. | [**Open Guide →**](./docs/CLOUD_NOTEBOOKS.md) |
| **Self-Hosting & Any-Machine Setup** | Linux, macOS, Windows PowerShell, WSL2, Raspberry Pi/ARM64, Docker Compose, Cloudflare Tunnel, `systemd`, and Nginx/Caddy `/ws` proxying. | [**Open Guide →**](./docs/DEPLOYMENT.md) |
| **Whisper Models** | Standard & high-scale models (`Small`, `Medium`, `Large v3 Turbo`), custom Hugging Face ONNX repos, quantization (`q8`/`q4`/`fp32`), and RAM tuning. | [**Open Guide →**](./docs/WHISPER_MODELS.md) |
| **Subtitle Styling & Engine** | Subtitle Style Studio, 4-tab Telegram `/style`, Quick Restyle, streaming hard-task engine, VAD overlap, checkpoint resume, and CPS balancing. | [**Open Guide →**](./docs/SUBTITLE_STYLING.md) |
| **Contributing** | Repository layout, `npm run doctor`, cross-OS CI checks, and pull request workflow. | [**Read Guidelines →**](./CONTRIBUTING.md) |

---

## Try Free in the Cloud (Colab & Kaggle)

Test both the live **Admin Console** and your **Telegram Bot** without installing anything locally. Both dedicated notebooks spin up a zero-signup **Cloudflare Quick Tunnel** (`https://*.trycloudflare.com`) with native WebSocket support:

| Platform | Best For | Notebook |
| :--- | :--- | :---: |
| **Google Colab** | Fastest 1-click launch + optional **Google Drive** persistence for cached ONNX weights | [**Open in Colab →**](https://colab.research.google.com/github/Exon101x/subnest/blob/main/notebooks/SubNest_Google_Colab.ipynb) |
| **Kaggle Notebooks** | **~30 GB free RAM** — run `whisper-medium` & `whisper-large-v3-turbo` + built-in API smoke test | [**Open Kaggle Notebook →**](./notebooks/SubNest_Kaggle.ipynb) |

> Need step-by-step screenshots, Secrets instructions, or troubleshooting? [**Read the Cloud Notebooks Guide →**](./docs/CLOUD_NOTEBOOKS.md)

---

## Run on Any Machine

SubNest runs natively on **Linux (x64 & ARM64)**, **macOS (Intel & Apple Silicon)**, **Windows 10/11**, **WSL2**, and **Docker**:

| Platform | One-Command Setup & Launch | Notes |
| :--- | :--- | :--- |
| **Docker (Any OS)** | `docker compose up -d --build` | Bundles Node 22, FFmpeg (`libass`), Noto/DejaVu/Liberation fonts, health checks, and persistent volumes. Add `--profile tunnel` for an instant Cloudflare URL. |
| **Linux / macOS / WSL2** | `bash scripts/setup.sh && bash scripts/start.sh` | Verifies Node/FFmpeg/fonts, creates `.env`, builds the UI, runs `npm run doctor`, and starts SubNest. |
| **Windows (PowerShell)** | `.\scripts\setup.ps1; .\scripts\start.ps1` | Native PowerShell setup with `winget` hints, Windows-safe FFmpeg process control, and custom `FFMPEG_PATH` support. |
| **Manual / Dev Mode** | `npm install && cp .env.example .env && npm run dev` | Hot Express + Vite dev server on port `3000`. |

Run the built-in cross-platform diagnostic on any machine anytime:

```bash
npm run doctor
```

Once running, [**Open the SubNest Console**](http://localhost:3000) in your browser (or verify `GET /api/health`).

### Environment Variables (`.env`)

| Variable | Required | Default | Description |
| :--- | :---: | :---: | :--- |
| `TELEGRAM_BOT_TOKEN` | Optional | *(empty)* | Bot token from [**@BotFather**](https://t.me/BotFather). Leave blank for **Local Test Mode** (browser upload & mic recorder work immediately). |
| `ADMIN_PASSCODE` | Optional | *(empty)* | Locks the Admin Console, `/api/*`, and `/ws` with Bearer sessions & rate limiting. |
| `PORT` / `HOST` | Optional | `3000` / `0.0.0.0` | HTTP & WebSocket listen port and bind interface. |
| `MAX_UPLOAD_MB` | Optional | `512` | Max console upload size in MB (`50`–`2048`). |
| `SUBNEST_DATA_DIR` | Optional | `.sublocal-data` | Custom storage path for jobs, settings, uploads, and outputs (e.g. Google Drive or Docker volume). |
| `SUBNEST_CACHE_DIR` | Optional | `.whisper-cache` | Custom storage path for downloaded Whisper ONNX model weights. |
| `FFMPEG_PATH` / `FFPROBE_PATH` | Optional | `ffmpeg` / `ffprobe` | Explicit binary paths for portable Windows/Conda FFmpeg installs. |

---

## Key Features

- **100% On-Device Inference** — Runs quantized ONNX Whisper models via [**Transformers.js**](https://huggingface.co/docs/transformers.js) and native [**FFmpeg**](https://ffmpeg.org/) directly on your CPU with zero external AI API keys.
- **Hard-Task Streaming Backend** — Disk-backed 16 kHz PCM extraction with speech-band conditioning (`highpass` / `lowpass` / `dynaudnorm`), adaptive noise-floor VAD with `0.45s` overlap continuity, per-window retry & automatic bisection, JSONL crash-resume checkpoints, LRU idle ONNX model eviction, and support for files up to **512 MB** (configurable to 2 GB) and **240 minutes**.
- **High-Scale & Custom Whisper Models** — Ships with 5 built-in multilingual models from fast **Whisper Tiny (39M)** up to flagship **Whisper Large v3 Turbo (809M)**, plus one-click registration for custom Hugging Face ONNX repos such as [**Distil-Whisper Large v3**](https://huggingface.co/Xenova/distil-whisper-large-v3), [**Whisper Large v3 ONNX**](https://huggingface.co/onnx-community/whisper-large-v3-ONNX), or [**Whisper Small English**](https://huggingface.co/Xenova/whisper-small.en).
- **Rich Telegram Bot UX & Flows** — Home card with 4 one-tap presets (`Fast Voice`, `Accurate Video`, `High-Scale ★`, `Burned MP4`), tabbed `/model` picker for all models + **all 15 languages**, full 4-tab `/style` studio (presets, typography, 9-point placement, colors & backdrop), non-destructive job receipt navigation, one-tap **Retry** on failed jobs, and **Quick Restyle & Re-send** on completed jobs.
- **Multi-Format Styled Outputs** — Generates **SRT**, **WebVTT** (with `::cue` CSS styling), **ASS** (full typography, outline, shadow, alignment & margins), **Plain Text**, **Timestamped JSON**, and **Burned-in MP4** video.
- **Modern Admin Console (Light & Dark Mode)** — Real-time WebSocket queue telemetry, live interactive Telegram UI Preview, job history & subtitle inspector, upload/mic studio, custom model manager, and persistent Light/Dark toggle.
- **Privacy & Security** — Optional `ADMIN_PASSCODE` console lock with brute-force rate limiting, Telegram chat ID allowlist, public `/api/health` readiness probe, and automatic source media deletion after processing.

---

## Built-In Whisper ONNX Models

| Model ID | Tier | Parameters | Quantization | Est. Disk | Min RAM | Best For |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `whisper-tiny` | Standard | 39M | `q8` | ~42 MB | 0.5 GB | Instant voice notes & low-RAM hosts |
| `whisper-base` | Standard | 74M | `q8` | ~77 MB | 0.8 GB | Everyday clips & balanced speed/accuracy |
| `whisper-small` | High-Scale | 244M | `q8` | ~250 MB | 1.5 GB | Podcasts, interviews, noisy audio |
| `whisper-medium` | High-Scale | 769M | `q8` | ~770 MB | 3.0 GB | Multilingual accuracy & domain terms |
| `whisper-large-v3-turbo` | High-Scale | 809M | `q4` | ~850 MB | 4.0 GB | Flagship transcription quality (Colab/Kaggle ready) |
| *Custom ONNX* | Custom | Varies | `q8`/`q4`/`fp32` | Up to 12 GB | 0.5–64 GB | Any compatible ONNX Whisper repository |

> Want to add custom models or tune Memory Guard? [**Read the Whisper Models Guide →**](./docs/WHISPER_MODELS.md)

---

## Telegram Bot Commands

| Command | Action |
| :--- | :--- |
| `/start` | Home card with active settings and 4 one-tap presets (`Fast Voice`, `Accurate Video`, `High-Scale ★`, `Burned MP4`). |
| `/format` | Inline toggles for `SRT`, `WebVTT`, `ASS`, `Plain Text`, `JSON`, `Burned MP4`, plus format-only quick bundles. |
| `/style` | Full 4-tab subtitle studio: **Presets + Reset**, **Type & Wrap**, **9-Point Position & Margin**, and **Colors & Backdrop**. |
| `/model` | Tabbed picker for all Standard, High-Scale (`★`), and Custom (`✦`) ONNX models, plus all **15 supported languages**. |
| `/status` | Live job list, queue depth, one-tap cancel for active jobs, and one-tap **Retry** for failed jobs. |
| `/cancel` | Immediately cancels your latest active or queued job and cleans temporary buffers. |
| `/help` | Shows supported media formats, Telegram's 20 MB Bot API limit, max duration, and quick links. |

> Completed job cards also include **Quick Restyle** (re-export & re-send styled files without re-running Whisper) and non-destructive settings buttons that preserve job receipts.

---

## Architecture

<details>
<summary><strong>View System Architecture Diagram</strong></summary>

```text
┌────────────────────────────────────────────────────────────────────────────┐
│  Google Colab · Kaggle · Docker · Linux · macOS · Windows · ARM64         │
│  (Cloudflare Quick Tunnel or Reverse Proxy -> http://0.0.0.0:3000)        │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     │
┌──────────────────────────────┐     │  HTTPS Long-Polling       ┌──────────────────────────┐
│        Telegram Users        │ ◄───┼─────────────────────────► │   server/telegramBot.ts  │
│  (Video / Audio / Commands)  │     │                           │   server/telegramUi.ts   │
└──────────────────────────────┘     │                           └────────────┬─────────────┘
                                     ▼                                        │
┌──────────────────────────────┐  REST /api/* + /api/health + WS /ws          ▼
│  React 19 Admin Console      │ ◄─────────────────────────────► ┌──────────────────────────┐
│  (Vite + Tailwind CSS v4)    │                                 │   server.ts (Express)    │
│  Queue · History · Style     │                                 │   server/jobManager.ts   │
│  Bot Setup · Activity Logs   │                                 └────────────┬─────────────┘
└──────────────────────────────┘                                              │
                                       ┌──────────────────────────────────────┴────────────────────────────┐
                                       ▼                                                                   ▼
                        ┌─────────────────────────────┐                                     ┌─────────────────────────────┐
                        │   server/whisperEngine.ts   │                                     │   server/mediaProcessor.ts  │
                        │  @huggingface/transformers  │                                     │  Streaming 16kHz PCM + VAD  │
                        │  LRU Cache · Checkpoints    │                                     │  Cross-OS FFmpeg · ASS Burn │
                        └─────────────────────────────┘                                     └─────────────────────────────┘
```

</details>

---

## Credits

<div align="center">

Built and maintained by **Exon101x** · Released under the [**MIT License**](./LICENSE)

<br />

[![Message on Telegram](https://img.shields.io/badge/Message_on_Telegram-@Exon101x-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/Exon101x)
[![View GitHub Profile](https://img.shields.io/badge/GitHub_Profile-Exon101x-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Exon101x)
[![Cloud Notebooks Guide](https://img.shields.io/badge/Cloud-Colab_%26_Kaggle-F9AB00?style=for-the-badge&logo=googlecolab&logoColor=white)](./docs/CLOUD_NOTEBOOKS.md)
[![Contributing Guide](https://img.shields.io/badge/Contribute-Guidelines-2563EB?style=for-the-badge&logo=git&logoColor=white)](./CONTRIBUTING.md)

<br />

Powered by open-source local tooling:
[**Transformers.js**](https://huggingface.co/docs/transformers.js) · [**ONNX Runtime**](https://onnxruntime.ai/) · [**OpenAI Whisper**](https://github.com/openai/whisper) · [**FFmpeg**](https://ffmpeg.org/)

</div>
