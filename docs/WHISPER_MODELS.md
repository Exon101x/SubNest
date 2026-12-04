# Whisper ONNX Models Guide

SubNest runs speech recognition **100% locally** using `@huggingface/transformers` (ONNX Runtime). You can switch seamlessly between fast lightweight models, built-in **high-scale models**, and **custom Hugging Face ONNX Whisper repositories** without leaving the Admin Console or Telegram.

---

## 1. Built-In Model Catalog

SubNest ships with 5 pre-configured multilingual Whisper ONNX models spanning standard and high-scale tiers:

| Model ID | Display Name | Hugging Face Repo | Tier | Params | Default Quant | Est. Disk | Min RAM |
| :--- | :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| `whisper-tiny` | Whisper Tiny | `Xenova/whisper-tiny` | Standard | 39M | `q8` | ~42 MB | 0.5 GB |
| `whisper-base` | Whisper Base | `Xenova/whisper-base` | Standard | 74M | `q8` | ~77 MB | 0.8 GB |
| `whisper-small` | Whisper Small | `Xenova/whisper-small` | High-Scale | 244M | `q8` | ~250 MB | 1.5 GB |
| `whisper-medium` | Whisper Medium | `Xenova/whisper-medium` | High-Scale | 769M | `q8` | ~770 MB | 3.0 GB |
| `whisper-large-v3-turbo` | Whisper Large v3 Turbo | `onnx-community/whisper-large-v3-turbo` | High-Scale | 809M | `q4` | ~850 MB | 4.0 GB |

### Choosing the Right Tier

- **Standard (`whisper-tiny`, `whisper-base`)**: Ideal for 1–2 vCPU VPS servers, instant voice-note captions, and high concurrency (2–4 worker slots).
- **High-Scale (`whisper-small`, `whisper-medium`, `whisper-large-v3-turbo`)**: Recommended for podcasts, technical talks, accented speech, noisy audio, and non-English languages where word-error rate matters most.

---

## 2. Adding Custom High-Scale Whisper Models

You can register up to **12 custom Hugging Face ONNX Whisper repositories** directly from the Admin Console or REST API.

### Via Admin Console

1. Open **Bot Setup → Local Whisper ONNX Models**.
2. Click **Add High-Scale Model**.
3. Either click one of the verified **one-tap templates** or fill in your own repository details:
   - **Distil-Whisper Large v3 (English Fast)** — `Xenova/distil-whisper-large-v3` (`q8`, ~760 MB, 3.5 GB RAM)
   - **Whisper Large v3 (Full Flagship)** — `onnx-community/whisper-large-v3-ONNX` (`q4`, ~1550 MB, 6.0 GB RAM)
   - **Whisper Small English (`.en`)** — `Xenova/whisper-small.en` (`q8`, ~250 MB, 1.5 GB RAM)
4. Click **Register Model**.

Once registered, the model immediately becomes available in:
- **Bot Setup → Default Whisper Model**
- **Upload Media Drawer → Local Whisper Model**
- **Subtitle Inspector → Re-run Model**
- **Telegram Bot `/model` inline keyboard** (marked with `★`)

### Via REST API

```bash
curl -X POST http://localhost:3000/api/models/custom \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <SESSION_TOKEN>" \
  -d '{
    "repoId": "onnx-community/whisper-large-v3-ONNX",
    "label": "Whisper Large v3 (Full Flagship)",
    "dtype": "q4",
    "approxSizeMb": 1550,
    "minRamGb": 6.0
  }'
```

To remove a custom model:

```bash
curl -X DELETE http://localhost:3000/api/models/custom/whisper-large-v3-onnx \
  -H "Authorization: Bearer <SESSION_TOKEN>"
```

> If a removed custom model was currently selected as the server default or by any Telegram chat, SubNest automatically resets those references to `whisper-base`.

### Compatible Repository Requirements

Custom models must be valid **Hugging Face Transformers.js ONNX Whisper** repositories (`owner/repo-name` format) containing an `onnx/` folder with encoder/decoder ONNX weights and tokenizer config files (for example, repositories under `Xenova/*` or `onnx-community/*`).

---

## 3. Quantization Modes (`q8`, `q4`, `fp32`)

SubNest supports per-model quantization selection:

| Quantization | Precision | Memory & Disk | Notes |
| :--- | :--- | :--- | :--- |
| `q8` | 8-bit integer | Medium | Best speed/accuracy balance for Tiny, Base, Small, Medium, and Distil-Large. |
| `q4` | 4-bit quantized | Compact | Recommended for 800M–1.55B parameter Large v3 models on CPU servers. |
| `fp32` | 32-bit float | Largest (~4x `q8`) | Highest numeric precision; requires substantial RAM and disk space. |

**Automatic Fallback**: If a repository does not publish `q4` or `fp32` ONNX weights, `server/whisperEngine.ts` automatically falls back to `q8` (or the repository's default ONNX weights) so preloads and jobs recover cleanly.

---

## 4. Preloading, Caching & Hardware Tuning

- **Local Disk Cache**: Weights are downloaded once and cached under `.sublocal-data/models-cache/`. After preloading, transcription works completely offline.
- **Preload Before Peak Traffic**: Click **Preload** (or **Verify / Warm**) next to any high-scale model in **Bot Setup** to download weights ahead of time with live percentage progress instead of waiting on the first Telegram upload.
- **Recommended Concurrency & Memory Guard Settings**:

| Server RAM | Recommended Models | Worker Slots (`maxConcurrentJobs`) | Memory Guard Threshold |
| :--- | :--- | :---: | :---: |
| 2 GB | `whisper-tiny`, `whisper-base` | `1`–`2` | `85%` |
| 4 GB | `whisper-small`, `whisper-medium` | `1`–`2` | `85%` |
| 8 GB | `whisper-large-v3-turbo`, `distil-large-v3` | `1`–`2` | `80%`–`85%` |
| 16 GB+ | `whisper-large-v3-ONNX` (1.55B) | `2`–`3` | `85%` |

When host memory usage exceeds your configured **Memory Guard (%)**, SubNest pauses dispatching additional worker slots until active jobs finish and memory drops back into safe range.

---

## 5. Troubleshooting Model Downloads

- **Preload failed with 404 or missing ONNX files**: Verify the Hugging Face slug contains an `onnx/` directory compatible with `@huggingface/transformers` (e.g., `onnx-community/whisper-large-v3-ONNX`, not PyTorch-only `openai/whisper-large-v3`).
- **Out-of-memory kills (`SIGKILL`) on Large models**: Reduce **Worker Slots** to `1`, switch the model quantization from `fp32`/`q8` to `q4`, or add 4 GB+ of Linux swap space.
- **Slow first run**: The first inference downloads weights to `.sublocal-data/models-cache/` and initializes the ONNX graph; subsequent runs reuse the warm in-memory pipeline.
