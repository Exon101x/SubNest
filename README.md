# SubNest

**100% Local On-Device Whisper ONNX + FFmpeg Subtitle Generator & Telegram Bot**

SubNest is a self-hosted media subtitling platform with a real-time web Administrator Console and an interactive Telegram bot. Audio extraction, multilingual Whisper ONNX speech recognition, subtitle formatting, and burned-in MP4 video rendering all execute **locally on your own hardware**—with zero third-party AI APIs and optional automatic source-media purging.

Created & maintained by **Exon101x** — [Telegram (`@Exon101x`)](https://t.me/Exon101x) · [GitHub (`Exon101x`)](https://github.com/Exon101x)

---

## Documentation Index

| Document | Description |
| :--- | :--- |
| **[Whisper Models Guide](./docs/WHISPER_MODELS.md)** | Standard, high-scale (`Small`, `Medium`, `Large v3 Turbo`), and custom Hugging Face ONNX models, quantization (`q8`/`q4`/`fp32`), RAM sizing, and Memory Guard tuning. |
| **[Subtitle Styling & Engine Guide](./docs/SUBTITLE_STYLING.md)** | Subtitle Style Studio, Telegram `/style` menu, presets, ASS/WebVTT/MP4 rendering, hallucination filtering, CPS reading-speed balancing, and instant post-completion restyling. |
| **[Self-Hosting & Deployment Guide](./docs/DEPLOYMENT.md)** | Linux/macOS prerequisites, FFmpeg & Fontconfig setup, `systemd`, Docker Compose, Nginx/Caddy WebSocket (`/ws`) proxying, and passcode hardening. |
| **[Contributing Guide](./CONTRIBUTING.md)** | Repository structure, development scripts, architecture conventions, and pull request checklist. |

---

## Key Features

- **100% On-Device Inference**: Runs quantized ONNX Whisper weights via `@huggingface/transformers` + native `ffmpeg` / `ffprobe` directly on your server CPU.
- **High-Scale & Custom Whisper Models**: Ships with 5 built-in multilingual models—from ultra-fast **Whisper Tiny (39M)** up to flagship **Whisper Large v3 Turbo (809M)**—plus an Admin Console & REST API workflow to register any compatible Hugging Face ONNX Whisper repository (e.g., `Xenova/distil-whisper-large-v3`, `onnx-community/whisper-large-v3-ONNX`, `Xenova/whisper-small.en`).
- **Multi-Format Styled Outputs**: Generates **SRT**, **WebVTT** (with `::cue` CSS styling), **ASS** (full SubStation Alpha typography, outline, shadow, alignment & margins), **Plain Text**, **Timestamped JSON**, and **Burned-in MP4** video.
- **Subtitle Style Studio & Telegram `/style`**: Customize font family, size, weight, text/outline colors, 9-point placement, safe margins, background box opacity, and line-wrapping limits from either the web console (with live 16:9 canvas preview) or directly inside Telegram.
- **Instant Post-Completion Restyling**: Update subtitle colors, fonts, alignment, or re-burn MP4 videos on completed jobs without re-running Whisper transcription.
- **Subtitle Engine Optimizations**:
  - Adaptive RMS speech-energy windowing to skip long silence gaps.
  - Hallucination phrase filtering and consecutive duplicate cue cleanup.
  - Smart line wrapping and reading-speed (CPS) cue duration balancing.
- **Multi-Task Worker Pool**: Configurable 1–4 concurrent worker slots, fair per-chat round-robin scheduling, exponential-backoff retries, live ETR countdowns, and a host **Memory Guard** that throttles new jobs when RAM exceeds your threshold.
- **Interactive Telegram Bot**: Direct HTTPS long-polling with one-tap presets, live progress cards (`▓▓▓▓▓░░░░░`), inline format/style/model switchers, and automatic delivery of generated subtitle files or burned videos.
- **Privacy & Access Control**: Optional `ADMIN_PASSCODE` console lock (with per-IP brute-force rate limiting), optional Telegram chat ID allowlist, and automatic deletion of raw source media immediately after processing.

---

## Architecture Overview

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

---

## Built-In Whisper ONNX Models

| Model ID | Tier | Parameters | Quantization | Est. Disk | Min RAM | Best For |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `whisper-tiny` | Standard | 39M | `q8` | ~42 MB | 0.5 GB | Instant voice notes & low-RAM hosts |
| `whisper-base` | Standard | 74M | `q8` | ~77 MB | 0.8 GB | Everyday clips & balanced speed/accuracy |
| `whisper-small` | High-Scale | 244M | `q8` | ~250 MB | 1.5 GB | Podcasts, interviews, noisy audio |
| `whisper-medium` | High-Scale | 769M | `q8` | ~770 MB | 3.0 GB | Multilingual accuracy & domain terms |
| `whisper-large-v3-turbo` | High-Scale | 809M | `q4` | ~850 MB | 4.0 GB | Flagship transcription quality |
| *Custom ONNX* | Custom | Varies | `q8`/`q4`/`fp32` | Up to 12 GB | 0.5–64 GB | Any Transformers.js ONNX Whisper repo |

See **[docs/WHISPER_MODELS.md](./docs/WHISPER_MODELS.md)** for full details on registering custom models such as `Xenova/distil-whisper-large-v3` or `onnx-community/whisper-large-v3-ONNX`.

---

## Quick Start

### 1. Prerequisites

- **Node.js 22+** (or 20.19+) and `npm`
- **FFmpeg & FFprobe** installed on your system `PATH` with `libass` / `libfreetype` support (required for burned-in MP4 subtitles)
- Standard system fonts (`DejaVu Sans`, `Liberation Sans`, `Noto Sans`, etc.) for accurate burned-in caption typography

Verify your environment:

```bash
node -v
ffmpeg -version
ffprobe -version
```

### 2. Clone & Install

```bash
git clone https://github.com/Exon101x/subnest.git
cd subnest
npm install
```

### 3. Configure Environment

Copy `.env.example` to `.env` and fill in your secrets:

```bash
cp .env.example .env
```

| Variable | Required | Description |
| :--- | :---: | :--- |
| `TELEGRAM_BOT_TOKEN` | Optional | Bot token from `@BotFather`. Leave blank to run in **Local Test Mode** (browser upload & mic recorder work immediately). |
| `ADMIN_PASSCODE` | Optional | Passcode required to unlock the Admin Console and `/api/*` endpoints. Can also be configured at runtime inside **Bot Setup**. |
| `APP_URL` | Optional | Public URL where your SubNest instance is hosted. |
| `PORT` | Optional | Server port (defaults to `3000`). |

### 4. Run SubNest

**Development mode (Vite middleware + Express + WebSocket on port 3000):**

```bash
npm run dev
```

**Production build & start:**

```bash
npm run build
npm start
```

Open `http://localhost:3000` in your browser to access the SubNest Administrator Console.

---

## Telegram Bot Commands

| Command | Description |
| :--- | :--- |
| `/start` | Opens the SubNest home card with active settings and one-tap presets (`Fast Voice`, `Accurate Video`, `Burned MP4`). |
| `/format` | Inline toggles for `SRT`, `WebVTT`, `ASS`, `Plain Text`, `JSON`, and `Burned-in MP4`. |
| `/style` | Customize subtitle design preset (`Classic`, `Cinema`, `Creator Box`, `Minimal`), text color, size, placement, and box backdrop. |
| `/model` | Switch between standard, high-scale, and custom ONNX Whisper models (`★` marks high-scale models) and select spoken language. |
| `/status` | Live progress card for your latest job with one-tap refresh and cancel actions. |
| `/cancel` | Immediately cancels your active or queued job and cleans temporary buffers. |
| `/help` | Shows supported audio/video formats, Telegram's 20 MB Bot API limit, and privacy info. |

---

## Local Data Storage

All runtime state is stored locally in `.sublocal-data/` (excluded from Git):

- `.sublocal-data/settings.json` — Persisted bot settings, subtitle styles, worker pool limits, and custom Whisper model registry
- `.sublocal-data/jobs.json` — Job queue & history metadata
- `.sublocal-data/models-cache/` — Locally downloaded ONNX Whisper weights
- `.sublocal-data/jobs/<jobId>/` — Generated `.srt`, `.vtt`, `.ass`, `.txt`, `.json`, and burned `.mp4` outputs

---

## License & Credits

- **Developer**: **Exon101x**
- **Telegram**: [https://t.me/Exon101x](https://t.me/Exon101x)
- **GitHub**: [https://github.com/Exon101x](https://github.com/Exon101x)

Powered by open-source local tooling: `@huggingface/transformers`, ONNX Runtime, OpenAI Whisper weights, and FFmpeg.
