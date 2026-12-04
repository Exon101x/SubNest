# Contributing to SubNest

Thank you for your interest in contributing to **SubNest**! Whether you are fixing a bug, optimizing local Whisper ONNX inference, improving subtitle formatting, or expanding documentation, pull requests are welcome.

Maintainer: **Exon101x** — [GitHub](https://github.com/Exon101x) · [Telegram](https://t.me/Exon101x)

---

## 1. Local Development Setup

```bash
git clone https://github.com/Exon101x/subnest.git
cd subnest
npm install
cp .env.example .env
npm run dev
```

The development server starts on `http://localhost:3000` with Vite middleware mounted inside Express (`server.ts`) and WebSocket broadcasting on `/ws`.

### Useful Scripts

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start Express + Vite dev server via `tsx server.ts` on port `3000`. |
| `npm run lint` | Run TypeScript strict type checking (`tsc --noEmit`). |
| `npm run build` | Compile the production React client bundle into `dist/`. |
| `npm start` | Run the production server (`node server.ts`). |

---

## 2. Repository Structure

```text
├── server.ts                       # Express HTTP API, Multer uploads, WebSocket /ws, auth middleware
├── server/
│   ├── jobManager.ts               # Multi-task worker pool, fair scheduler, Memory Guard, custom models
│   ├── whisperEngine.ts            # Local @huggingface/transformers ONNX loader & adaptive windowing
│   ├── ffmpeg.ts                   # Media probing, 16kHz PCM extraction & ASS MP4 burn-in
│   ├── subtitleFormatter.ts        # Cue cleanup, CPS balancing, SRT / WebVTT / ASS / TXT / JSON emitters
│   ├── telegramBot.ts              # Direct HTTPS Telegram long-polling & callback router
│   ├── telegramUi.ts               # Telegram HTML cards & inline keyboards (/start, /format, /style, /model)
│   ├── storage.ts                  # JSON persistence in .sublocal-data/
│   └── auth.ts                     # Scrypt passcode hashing, Bearer sessions & login rate limiter
├── src/
│   ├── shared/
│   │   ├── types.ts                # Shared frontend/backend TypeScript contracts
│   │   ├── whisperModels.ts        # Built-in & high-scale model catalog + repo slug validation
│   │   └── subtitleStyles.ts       # Subtitle presets, validation & style helpers
│   ├── components/                 # Admin Console views, drawers, live preview canvases & footer
│   ├── hooks/useConsoleStore.ts    # REST + WebSocket real-time state store
│   └── lib/                        # API client, formatters & ETR speed estimator
└── docs/                           # Documentation suite (Whisper models, Styling, Deployment)
```

---

## 3. Coding & Design Guidelines

1. **100% Local Processing**: Do not introduce mandatory external cloud AI APIs or paid third-party transcription services. Core transcription and rendering must remain fully on-device.
2. **Type Safety**: Keep shared contracts in `src/shared/` and ensure `npm run lint` passes with zero errors.
3. **Security First**:
   - Protect all state-mutating and inspection endpoints behind `requireAdminAuth`.
   - Validate and sanitize user inputs (especially Hugging Face repo slugs, file paths, and subtitle colors/styles).
   - Never commit `.env`, `.sublocal-data/`, or real bot tokens.
4. **Console UI Aesthetic**: Preserve the crisp light technical console design (`#F8FAFC` / `#FFFFFF` / `#E2E8F0` / `#0F172A` / `#2563EB`), tabular numerals (`tabular-nums`), and single-line action controls.

---

## 4. Pull Request Checklist

- [ ] Code builds cleanly (`npm run build`) and passes type checking (`npm run lint`).
- [ ] Tested affected flows (local media upload, subtitle rendering, custom model registration, or Telegram bot cards).
- [ ] Updated relevant documentation in `README.md` or `docs/` if behavior or configuration changed.
- [ ] Kept commits focused with clear, descriptive messages.
