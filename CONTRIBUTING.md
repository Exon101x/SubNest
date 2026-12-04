# Contributing to SubNest

Thank you for contributing to **SubNest**! Bug fixes, Whisper ONNX optimizations, cross-platform improvements, notebook refinements, and documentation updates are all welcome.

Maintainer: **Exon101x** — [**GitHub**](https://github.com/Exon101x) · [**Telegram**](https://t.me/Exon101x)

---

## 1. Local Development Setup

```bash
git clone https://github.com/Exon101x/subnest.git
cd subnest
npm install
cp .env.example .env
npm run doctor
npm run dev
```

The development server starts on `http://localhost:3000` with Vite middleware mounted inside Express (`server.ts`), WebSocket broadcasting on `/ws`, and health checks at `/api/health`.

### Useful Scripts

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start Express + Vite dev server (`tsx server.ts`) on port `3000`. |
| `npm run doctor` | Cross-OS environment readiness check (Node, FFmpeg, `libass`, fonts, dirs, RAM). |
| `npm run lint` | Run strict TypeScript checking (`tsc --noEmit`). |
| `npm run build` | Build the production React 19 Admin Console into `dist/`. |
| `npm start` | Start the production server (`node server.ts`; use `npm run start:tsx` on Node 20.19). |

---

## 2. Repository Structure

```text
├── server.ts                          # Express API, /api/health, Multer uploads, WebSocket /ws, auth
├── server/
│   ├── jobManager.ts                  # Multi-task worker pool, fair scheduler, Memory Guard, retry & restyle
│   ├── whisperEngine.ts               # Local @huggingface/transformers ONNX loader, VAD, bisection & checkpoints
│   ├── mediaProcessor.ts              # Cross-OS FFmpeg probing, streaming PCM conditioning & ASS burn-in
│   ├── subtitleFormatters.ts          # Cue cleanup, smart wrapping, SRT / WebVTT / ASS / TXT / JSON emitters
│   ├── enginePrimitives.ts            # Fair queue primitives & capacity error types
│   ├── telegramBot.ts                 # Direct HTTPS Telegram long-polling & callback router
│   ├── telegramUi.ts                  # Telegram HTML cards & compact <=64B inline keyboards
│   └── storage.ts                     # Coalesced atomic persistence & externalized per-job segments
├── src/
│   ├── shared/                        # Shared frontend/backend TypeScript contracts, models & style presets
│   ├── components/                    # Admin Console views, drawers, live Telegram & 16:9 style previews
│   ├── hooks/                         # REST + WebSocket real-time state & theme hooks
│   └── lib/                           # API client, formatters & ETR speed estimator
├── notebooks/                         # Dedicated Google Colab & Kaggle cloud test notebooks (.ipynb)
├── scripts/                           # Cross-OS setup/start scripts (Linux/macOS/Windows) & doctor CLI
├── docs/                              # Cloud Notebooks, Self-Hosting, Whisper Models & Styling guides
├── Dockerfile & docker-compose.yml    # Multi-stage production container + optional Cloudflare Tunnel profile
└── .github/                           # Cross-OS GitHub Actions CI workflow & issue/PR templates
```

---

## 3. Engineering Guidelines

1. **100% Local Processing**: Do not add mandatory external cloud AI APIs or paid transcription services. Inference and FFmpeg rendering must stay on-device.
2. **Cross-Platform Portability**: Avoid OS-specific shell assumptions. Use `path.join`/`path.resolve`, respect `SUBNEST_DATA_DIR`, `SUBNEST_CACHE_DIR`, `FFMPEG_PATH`, and `FFPROBE_PATH`, and keep Windows/macOS/Linux compatibility intact.
3. **Telegram 64-Byte Callback Limit**: Any new inline keyboard button in `server/telegramUi.ts` must keep `callback_data` strictly `<= 64` UTF-8 bytes (verified automatically by GitHub CI).
4. **Security First**:
   - Protect state-mutating and inspection endpoints behind `requireAdminAuth` (only `/api/health` and `/api/auth/*` remain public).
   - Never hardcode or commit `.env`, `.sublocal-data/`, `.whisper-cache/`, or bot tokens.
5. **Console Design Parity**: Preserve crisp Light and Dark mode styling, tabular numerals (`tabular-nums`), and single-line controls.

---

## 4. Pull Request Checklist

- [ ] `npm run lint` passes with zero errors.
- [ ] `npm run build` compiles cleanly.
- [ ] Tested affected flows (console UI, local upload, subtitle styling, Telegram bot cards, Docker, or notebooks).
- [ ] Updated relevant docs in `README.md` or `docs/` if configuration or commands changed.
