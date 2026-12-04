# Whisper ONNX Models Guide

SubNest runs speech recognition **100% locally** using `@huggingface/transformers` (ONNX Runtime). Switch seamlessly between fast lightweight models, built-in **high-scale models**, and **custom Hugging Face ONNX Whisper repositories** from the Admin Console or Telegram `/model`.

---

## 1. Built-In Model Catalog

SubNest ships with 5 pre-configured multilingual Whisper ONNX models spanning Standard and High-Scale tiers:

| Model ID | Display Name | Hugging Face Repo | Tier | Params | Default Quant | Est. Disk | Min RAM |
| :--- | :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| `whisper-tiny` | Whisper Tiny | `Xenova/whisper-tiny` | Standard | 39M | `q8` | ~42 MB | 0.5 GB |
| `whisper-base` | Whisper Base | `Xenova/whisper-base` | Standard | 74M | `q8` | ~77 MB | 0.8 GB |
| `whisper-small` | Whisper Small | `Xenova/whisper-small` | High-Scale (`★`) | 244M | `q8` | ~250 MB | 1.5 GB |
| `whisper-medium` | Whisper Medium | `Xenova/whisper-medium` | High-Scale (`★`) | 769M | `q8` | ~770 MB | 3.0 GB |
| `whisper-large-v3-turbo` | Whisper Large v3 Turbo | `onnx-community/whisper-large-v3-turbo` | High-Scale (`★`) | 809M | `q4` | ~850 MB | 4.0 GB |

### Choosing the Right Tier

- **Standard (`whisper-tiny`, `whisper-base`)**: Best for low-RAM hosts (2 GB), instant voice-note captions, and high concurrency (2–4 worker slots).
- **High-Scale (`whisper-small`, `whisper-medium`, `whisper-large-v3-turbo`)**: Best for podcasts, interviews, technical terms, noisy recordings, and multilingual accuracy. On Telegram, tap **High-Scale ★** directly from `/start` or browse all models under `/model`.

---

## 2. Adding Custom High-Scale Whisper Models

Register up to **12 custom Hugging Face ONNX Whisper repositories** directly from the Admin Console or REST API.

### Via Admin Console

1. Open **Bot Setup → Local Whisper ONNX Models**.
2. Click **Add High-Scale Model**.
3. Pick one of the verified **one-tap templates** or enter your own repository details:
   - **Distil-Whisper Large v3 (English Fast)** — `Xenova/distil-whisper-large-v3` (`q8`, ~760 MB, 3.5 GB RAM)
   - **Whisper Large v3 (Full Flagship)** — `onnx-community/whisper-large-v3-ONNX` (`q4`, ~1550 MB, 6.0 GB RAM)
   - **Whisper Small English (`.en`)** — `Xenova/whisper-small.en` (`q8`, ~250 MB, 1.5 GB RAM)
4. Click **Register Model**.

Registered custom models appear immediately in:
- **Bot Setup → Default Whisper Model**
- **Upload Media Drawer → Local Whisper Model**
- **Subtitle Inspector → Re-run Model**
- **Telegram Bot `/model` inline keyboard** (marked with `✦`, using compact index callbacks so even long repo slugs stay safely under Telegram's 64-byte limit)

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

> If a removed custom model was selected as the server default or by any Telegram chat, SubNest automatically falls back to `whisper-base`.

### Compatible Repository Requirements

Custom models must be valid **Hugging Face Transformers.js ONNX Whisper** repositories (`owner/repo-name` format) containing an `onnx/` folder with encoder/decoder ONNX weights and tokenizer config files (for example `Xenova/*` or `onnx-community/*`).

---

## 3. Quantization Modes (`q8`, `q4`, `fp32`)

| Quantization | Precision | Memory & Disk | Notes |
| :--- | :--- | :--- | :--- |
| `q8` | 8-bit integer | Medium | Best speed/accuracy balance for Tiny, Base, Small, Medium, and Distil-Large. |
| `q4` | 4-bit quantized | Compact | Recommended for 800M–1.55B Large v3 models on CPU machines, Colab, and Kaggle. |
| `fp32` | 32-bit float | Largest (~4x `q8`) | Highest numeric precision; requires ample RAM and disk space. |

**Automatic Fallback**: If a repo does not publish `q4` or `fp32` ONNX files, `server/whisperEngine.ts` automatically falls back to `q8` (or default ONNX weights) so preloads recover cleanly.

---

## 4. Caching, LRU Memory Management & Hardware Tuning

- **Configurable Local Disk Cache**: Downloaded ONNX weights live in `.whisper-cache/` by default, or anywhere you point `SUBNEST_CACHE_DIR` (such as `/cache` in Docker, `/content/drive/MyDrive/SubNest/whisper-cache` on Google Colab, or `/kaggle/working/whisper-cache` on Kaggle). Once preloaded, transcription runs 100% offline.
- **Automatic Idle Model Eviction**: SubNest maintains an LRU cap on loaded in-memory ONNX sessions and disposes idle models automatically when switching between Tiny, Medium, and Large models—preventing RAM creep on long-running servers.
- **Recommended Concurrency & Memory Guard Settings**:

| Host / Cloud Tier | Typical RAM | Recommended Models | Worker Slots | Memory Guard |
| :--- | :---: | :--- | :---: | :---: |
| Small VPS / Raspberry Pi | 2 GB | `whisper-tiny`, `whisper-base` | `1`–`2` | `85%` |
| Standard Desktop / VPS | 4–8 GB | `whisper-small`, `whisper-medium`, `whisper-large-v3-turbo` | `1`–`2` | `80%`–`85%` |
| **Google Colab** | ~12.7 GB | All built-in models (up to `Large v3 Turbo`) | `1`–`2` | `85%` |
| **Kaggle Notebooks** | ~30 GB | All built-in + custom `whisper-large-v3-ONNX` (1.55B) | `2` | `85%` |
| Dedicated Server | 16–32 GB+ | Any model including `fp32` custom repos | `2`–`4` | `85%` |

---

## 5. Troubleshooting Model Downloads

- **Preload failed with 404 or missing ONNX files**: Verify the Hugging Face slug has an `onnx/` folder compatible with `@huggingface/transformers` (e.g., `onnx-community/whisper-large-v3-ONNX`, not PyTorch-only `openai/whisper-large-v3`).
- **Out-of-memory kills on Large models**: Set **Worker Slots** to `1`, use `q4` quantization, or try the **Kaggle** notebook (~30 GB free RAM).
- **Slow first run**: The first run downloads weights into `SUBNEST_CACHE_DIR` and compiles the ONNX graph; subsequent jobs reuse the cached files immediately.
