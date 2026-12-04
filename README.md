<div align="center">

# SubNest

**100% Local On-Device Whisper ONNX + FFmpeg Subtitle Generator & Telegram Bot**

Run multilingual Whisper transcription, custom-styled subtitle generation, and burned-in MP4 video rendering directly on your own hardware — with zero third-party AI APIs.

<br />

[![Chat on Telegram](https://img.shields.io/badge/Telegram-@Exon101x-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/Exon101x)
[![Follow on GitHub](https://img.shields.io/badge/GitHub-Exon101x-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Exon101x)
[![Whisper Models Guide](https://img.shields.io/badge/Models-Whisper_ONNX-2563EB?style=for-the-badge&logo=huggingface&logoColor=white)](./docs/WHISPER_MODELS.md)
[![Subtitle Studio Guide](https://img.shields.io/badge/Studio-Styling_Guide-0F172A?style=for-the-badge&logo=ffmpeg&logoColor=white)](./docs/SUBTITLE_STYLING.md)
[![Deployment Guide](https://img.shields.io/badge/Deploy-Self--Hosting-15803D?style=for-the-badge&logo=docker&logoColor=white)](./docs/DEPLOYMENT.md)

<br />

![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![React 19](https://img.shields.io/badge/Console-React_19-149ECA?style=flat-square&logo=react&logoColor=white)
![Tailwind CSS v4](https://img.shields.io/badge/UI-Light_%26_Dark_Mode-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white)
![On-Device Privacy](https://img.shields.io/badge/Inference-100%25_Local-0F172A?style=flat-square)

<br />

[Features](#key-features) · [Whisper Models](#built-in-whisper-onnx-models) · [Quick Start](#quick-start) · [Telegram Commands](#telegram-bot-commands) · [Documentation](#documentation) · [Credits](#credits)

</div>

---

## Overview

**SubNest** pairs a real-time web Administrator Console (with light and dark themes) with an interactive Telegram bot. Audio extraction, quantized ONNX Whisper inference, cue optimization, and FFmpeg subtitle burn-in all execute locally on your host machine, with optional automatic source-media purging after each job completes.

---

## Documentation

| Guide | What You'll Learn | Link |
| :--- | :--- | :---: |
| **Whisper Models** | Standard & high-scale models (`Small`, `Medium`, `Large v3 Turbo`), custom Hugging Face ONNX repos, quantization (`q8`/`q4`/`fp32`), and RAM tuning. | [**Open Guide →**](./docs/WHISPER_MODELS.md) |
| **Subtitle Styling & Engine** | Subtitle Style Studio, Telegram `/style` controls, presets, ASS/WebVTT/MP4 rendering, hallucination cleanup, CPS balancing, and instant restyling. | [**Open Guide →**](./docs/SUBTITLE_STYLING.md) |
| **Self-Hosting & Deployment** | Linux/macOS prerequisites, FFmpeg & Fontconfig setup, `systemd`, Docker Compose, Nginx/Caddy `/ws` proxying, and passcode security. | [**Open Guide →**](./docs/DEPLOYMENT.md) |
| **Contributing** | Repository layout, dev scripts, architecture conventions, and pull request workflow. | [**Read Guidelines →**](./CONTRIBUTING.md) |

---

## Key Features

- **100% On-Device Inference** — Runs quantized ONNX Whisper models via [Transformers.js](https://huggingface.co/docs/transformers.js) and native [FFmpeg](https://ffmpeg.org/) directly on your CPU with zero external API keys.
- **High-Scale & Custom Whisper Models** — Ships with 5 built-in multilingual models from fast **Whisper Tiny (39M)** up to flagship **Whisper Large v3 Turbo (809M)**, plus one-click registration for custom Hugging Face ONNX repos such as [Distil-Whisper Large v3](https://huggingface.co/Xenova/distil-whisper-large-v3), [Whisper Large v3 ONNX](https://huggingface.co/onnx-community/whisper-large-v3-ONNX), or [Whisper Small English](https://huggingface.co/Xenova/whisper-small.en).
- **Multi-Format Styled Outputs** — Generates **SRT**, **WebVTT** (with `::cue` CSS styling), **ASS** (full typography, outline, shadow, alignment & margins), **Plain Text**, **Timestamped JSON**, and **Burned-in MP4** video.
- **Subtitle Style Studio & Telegram `/style`** — Customize font family, size, weight, text/outline colors, 9-point placement, safe margins, background box opacity, and line-wrapping limits from the live 16:9 web preview or inside Telegram.
- **Instant Post-Completion Restyling** — Change colors, fonts, alignment, or re-burn MP4 videos on finished jobs without re-running Whisper transcription.
- **Subtitle Engine Optimizations** — Adaptive RMS speech-energy windowing to skip long silences, hallucination phrase filtering, consecutive duplicate cue cleanup, smart line wrapping, and CPS reading-speed balancing.
- **Multi-Task Worker Pool & Memory Guard** — Configurable 1–4 concurrent workers, fair per-chat round-robin scheduling, exponential-backoff retries, live ETR countdowns, and automatic RAM throttling.
- **Modern Admin Console (Light & Dark Mode)** — Real-time WebSocket queue telemetry, job history & subtitle inspector, upload/mic test studio, custom model manager, and persistent Light/Dark theme toggle.
- **Privacy & Access Control** — Optional `ADMIN_PASSCODE` console lock with brute-force rate limiting, Telegram chat ID allowlist, and automatic source media deletion after processing.

---

## Built-In Whisper ONNX Models

| Model ID | Tier | Parameters | Quantization | Est. Disk | Min RAM | Best For |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `whisper-tiny` | Standard | 39M | `q8` | ~42 MB | 0.5 GB | Instant voice notes & low-RAM hosts |
| `whisper-base` | Standard | 74M | `q8` | ~77 MB | 0.8 GB | Everyday clips & balanced speed/accuracy |
| `whisper-small` | High-Scale | 244M | `q8` | ~250 MB | 1.5 GB | Podcasts, interviews, noisy audio |
| `whisper-medium` | High-Scale | 769M | `q8` | ~770 MB | 3.0 GB | Multilingual accuracy & domain terms |
| `whisper-large-v3-turbo` | High-Scale | 809M | `q4` | ~850 MB | 4.0 GB | Flagship transcription quality |
| *Custom ONNX* | Custom | Varies | `q8`/`q4`/`fp32` | Up to 12 GB | 0.5–64 GB | Any compatible ONNX Whisper repository |

> Want to add your own model or tune Memory Guard? [**Read the Whisper Models Guide →**](./docs/WHISPER_MODELS.md)

---

## Quick Start

### 1. Prerequisites

- [**Node.js 22+**](https://nodejs.org/) (or 20.19+) and `npm`
- [**FFmpeg & FFprobe**](https://ffmpeg.org/download.html) on your `PATH` with `libass` / `libfreetype` support (for burned-in MP4 captions)
- Standard system fonts (`DejaVu Sans`, `Liberation Sans`, `Noto Sans`) for crisp subtitle rendering

```bash
node -v && ffmpeg -version && ffprobe -version
```

### 2. Clone & Install

```bash
git clone https://github.com/Exon101x/subnest.git
cd subnest
npm install
```

### 3. Configure Environment

Create your local environment file from the template:

```bash
cp .env.example .env
```

| Variable | Required | Description |
| :--- | :---: | :--- |
| `TELEGRAM_BOT_TOKEN` | Optional | Bot token from [**@BotFather**](https://t.me/BotFather). Leave blank to use **Local Test Mode** (browser upload & mic recorder work immediately). |
| `ADMIN_PASSCODE` | Optional | Passcode to lock the Admin Console and `/api/*` routes. Can also be managed inside **Bot Setup**. |
| `APP_URL` | Optional | Public URL where your SubNest instance is deployed. |
| `PORT` | Optional | HTTP & WebSocket port (defaults to `3000`). |

### 4. Run SubNest

**Development (Express + WebSocket + Vite on port 3000):**

```bash
npm run dev
```

**Production build & start:**

```bash
npm run build
npm start
```

Once running, [**Open the SubNest Console**](http://localhost:3000) in your browser.

---

## Telegram Bot Commands

| Command | Action |
| :--- | :--- |
| `/start` | Opens the SubNest home card with active settings and one-tap presets (`Fast Voice`, `Accurate Video`, `Burned MP4`). |
| `/format` | Inline toggles for `SRT`, `WebVTT`, `ASS`, `Plain Text`, `JSON`, and `Burned-in MP4`. |
| `/style` | Customize preset (`Classic`, `Cinema`, `Creator Box`, `Minimal`), text color, size, placement, and box backdrop. |
| `/model` | Switch between standard, high-scale (`★`), and custom ONNX Whisper models, plus spoken language. |
| `/status` | Live progress bar (`▓▓▓▓▓░░░░░`) for your latest job with one-tap refresh and cancel buttons. |
| `/cancel` | Immediately cancels your active or queued job and cleans temporary buffers. |
| `/help` | Shows supported media formats, Telegram's 20 MB Bot API limit, and local privacy info. |

---

## Architecture & Local Storage

<details>
<summary><strong>View System Architecture Diagram</strong></summary>

```text
┌──────────────────────────────┐        HTTPS Long-Polling        ┌──────────────────────────┐
│        Telegram Users        │ ◄──────────────────────────────► │   server/telegramBot.ts  │
│  (Video / Audio / Commands)  │                                  │   server/telegramUi.ts   │
└──────────────────────────────┘                                  └────────────┬─────────────┘
                                                                               │
┌──────────────────────────────┐     REST /api/* + WebSocket /ws               ▼
│  React 19 Admin Console      │ ◄──────────────────────────────► ┌──────────────────────────┐
│  (Vite + Tailwind CSS v4)    │                                  │   server.ts (Express)    │
│  Queue · History · Style     │                                  │   server/jobManager.ts   │
│  Bot Setup · Activity Logs   │                                  └────────────┬─────────────┘
└──────────────────────────────┘                                               │
                                                    ┌──────────────────────────┴──────────────────────────┐
                                                    ▼                                                     ▼
                                     ┌─────────────────────────────┐                       ┌─────────────────────────────┐
                                     │   server/whisperEngine.ts   │                       │      server/ffmpeg.ts       │
                                     │  @huggingface/transformers  │                       │  PCM Extract · Probe · Burn │
                                     │  Standard / High-Scale ONNX │                       │  Styled ASS / VTT / MP4     │
                                     └─────────────────────────────┘                       └─────────────────────────────┘
```

</details>

<details>
<summary><strong>View Local Data Directory Layout (<code>.sublocal-data/</code>)</strong></summary>

All runtime state stays local inside `.sublocal-data/` (excluded from Git):

- `.sublocal-data/settings.json` — Persisted bot settings, subtitle styles, worker pool limits, and custom Whisper model registry
- `.sublocal-data/jobs.json` — Job queue & history metadata
- `.sublocal-data/models-cache/` — Locally downloaded ONNX Whisper weights
- `.sublocal-data/jobs/<jobId>/` — Generated `.srt`, `.vtt`, `.ass`, `.txt`, `.json`, and burned `.mp4` outputs

</details>

---

## Credits

<div align="center">

Built and maintained by **Exon101x**

<br />

[![Message on Telegram](https://img.shields.io/badge/Message_on_Telegram-@Exon101x-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/Exon101x)
[![View GitHub Profile](https://img.shields.io/badge/GitHub_Profile-Exon101x-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Exon101x)
[![Contributing Guide](https://img.shields.io/badge/Contribute-Guidelines-2563EB?style=for-the-badge&logo=git&logoColor=white)](./CONTRIBUTING.md)

<br />

Powered by open-source local tooling:
[**Transformers.js**](https://huggingface.co/docs/transformers.js) · [**ONNX Runtime**](https://onnxruntime.ai/) · [**OpenAI Whisper**](https://github.com/openai/whisper) · [**FFmpeg**](https://ffmpeg.org/)

</div>
