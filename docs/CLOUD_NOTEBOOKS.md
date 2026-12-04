# Cloud Testing Guide — Google Colab & Kaggle

Test the complete **SubNest** stack (Admin Console, Subtitle Style Studio, local Whisper ONNX inference, FFmpeg MP4 burn-in, and your live Telegram bot) for free in the cloud using **Google Colab** or **Kaggle Notebooks**—with zero server setup and zero Cloudflare account required.

<div align="center">

[![Open in Google Colab](https://img.shields.io/badge/Open_in-Google_Colab-F9AB00?style=for-the-badge&logo=googlecolab&logoColor=white)](https://colab.research.google.com/github/Exon101x/subnest/blob/main/notebooks/SubNest_Google_Colab.ipynb)
[![Run on Kaggle](https://img.shields.io/badge/Notebook-Kaggle_Runner-20BEFF?style=for-the-badge&logo=kaggle&logoColor=white)](../notebooks/SubNest_Kaggle.ipynb)
[![Back to README](https://img.shields.io/badge/Back_to-README-0F172A?style=for-the-badge&logo=github&logoColor=white)](../README.md)

</div>

---

## 1. Colab vs. Kaggle at a Glance

| Feature | Google Colab | Kaggle Notebooks |
| :--- | :--- | :--- |
| **Dedicated Notebook** | [`SubNest_Google_Colab.ipynb`](../notebooks/SubNest_Google_Colab.ipynb) | [`SubNest_Kaggle.ipynb`](../notebooks/SubNest_Kaggle.ipynb) |
| **Free RAM** | ~12.7 GB | **~30 GB** (great for `Medium` & `Large v3 Turbo`) |
| **Public Console Access** | Cloudflare Quick Tunnel (`trycloudflare.com`) | Cloudflare Quick Tunnel (`trycloudflare.com`) |
| **WebSocket (`/ws`) Support** | Native HTTPS + WSS (zero interstitial gate) | Native HTTPS + WSS (zero interstitial gate) |
| **Persistent Model Cache** | Optional Google Drive mount (`MyDrive/SubNest`) | `/kaggle/working/whisper-cache` (session persistence) |
| **Secret Storage** | Colab Sidebar **Secrets** (`userdata`) | Kaggle **Add-ons → Secrets** (`UserSecretsClient`) |
| **Extra Requirement** | None | Turn **Internet: ON** in Kaggle Session Options |

---

## 2. Running on Google Colab

### Step 1 — Open the Colab Notebook
Click [**Open in Google Colab**](https://colab.research.google.com/github/Exon101x/subnest/blob/main/notebooks/SubNest_Google_Colab.ipynb) (or upload [`notebooks/SubNest_Google_Colab.ipynb`](../notebooks/SubNest_Google_Colab.ipynb) to Colab manually).

### Step 2 — Configure Secrets *(Optional)*
1. Click the **Key icon (Secrets)** in Colab's left sidebar.
2. Add optional secrets and toggle **Notebook access** ON:
   - `TELEGRAM_BOT_TOKEN` — Token from [**@BotFather**](https://t.me/BotFather). Leave blank to test in **Local Test Mode** (browser media upload & microphone recording work immediately).
   - `ADMIN_PASSCODE` — Passcode to lock the Admin Console. If omitted, the notebook auto-generates a random 12-character passcode so your public tunnel stays protected.

### Step 3 — Run Cells 1 through 5
- **Cell 1**: Configure repo URL/branch and optionally toggle `USE_GOOGLE_DRIVE = True` to cache Whisper ONNX weights and job outputs in Google Drive across restarts.
- **Cell 2**: Installs **Node.js 22 LTS**, **FFmpeg**, **Fontconfig + DejaVu/Liberation/Noto caption fonts**, and `cloudflared`.
- **Cell 3**: Clones SubNest, installs dependencies, builds the React 19 Admin Console, and runs `npm run doctor`.
- **Cell 4**: Loads Colab Secrets securely into `.env` (never prints your bot token).
- **Cell 5**: Starts SubNest in production mode, verifies `/api/health`, opens a **Cloudflare Quick Tunnel**, and displays a clickable **Open SubNest Admin Console** card.
- **Cell 6**: Cleanly shuts down SubNest and the tunnel when you finish testing.

---

## 3. Running on Kaggle Notebooks

Kaggle's generous **~30 GB RAM** makes it ideal for benchmarking High-Scale models (`whisper-small`, `whisper-medium`, `whisper-large-v3-turbo`, or custom 1.55B ONNX models).

### Step 1 — Import the Kaggle Notebook
1. Download [`notebooks/SubNest_Kaggle.ipynb`](../notebooks/SubNest_Kaggle.ipynb) (or import directly from GitHub inside Kaggle via **Create → New Notebook → File → Import Notebook**).
2. In the right-hand **Notebook Options** panel, switch **Internet** to **ON**.

### Step 2 — Add Kaggle Secrets *(Optional)*
1. Open **Add-ons → Secrets** in the top menu bar.
2. Add `TELEGRAM_BOT_TOKEN` and/or `ADMIN_PASSCODE`, then check the box next to each secret to attach it to your notebook.

### Step 3 — Execute Cells 1 through 5 (and Optional Cell 6)
- **Cell 1**: Verifies outbound internet access and prepares `/kaggle/working/subnest-data` and `/kaggle/working/whisper-cache`.
- **Cell 2**: Installs standalone **Node.js 22 LTS**, **FFmpeg + caption fonts**, and `cloudflared`.
- **Cell 3**: Clones SubNest, builds the frontend, and runs `npm run doctor`.
- **Cell 4**: Reads Kaggle Secrets via `UserSecretsClient` (auto-generates a console passcode if none was provided).
- **Cell 5**: Launches SubNest + Cloudflare Quick Tunnel and displays your clickable `https://*.trycloudflare.com` console link.
- **Cell 6 *(Optional)***: Runs an end-to-end **headless API smoke test** directly inside Kaggle (generates a sample clip or uses any Kaggle dataset file, authenticates, uploads via `/api/jobs/upload`, polls progress, and prints the resulting SRT preview).
- **Cell 7**: Gracefully stops SubNest and `cloudflared`.

---

## 4. Recommended Whisper Models on Cloud Runtimes

| Runtime | Typical RAM | Recommended Models | Suggested Worker Slots |
| :--- | :---: | :--- | :---: |
| **Google Colab (Standard)** | ~12.7 GB | `whisper-tiny`, `whisper-base`, `whisper-small`, `whisper-medium`, `whisper-large-v3-turbo` | `1`–`2` |
| **Kaggle (CPU or GPU)** | ~30 GB | All built-in models + custom `whisper-large-v3-ONNX` (1.55B) | `2` |

> **Tip**: Whisper ONNX runs via CPU ONNX Runtime (`@huggingface/transformers`), so you do **not** need to spend Colab/Kaggle GPU quota—standard CPU runtimes work great!

---

## 5. Security & Troubleshooting

- **Always keep a Console Passcode enabled** when exposing a `trycloudflare.com` link. Both notebooks auto-generate one by default if `ADMIN_PASSCODE` is not set.
- **Never commit or paste tokens into notebook cells**—always use Colab Secrets, Kaggle Secrets, or the masked `getpass` prompt.
- **Tunnel URL stopped responding?** Cloud sessions sleep after prolonged inactivity or hit platform time limits (~90 min idle on Colab, up to 9–12h active on Kaggle). Re-run Cell 5 to open a fresh tunnel URL; if Drive persistence is enabled on Colab, all models and history remain intact.
- **Kaggle shows `Outbound internet is disabled`**: Open **Notebook Options** on the right sidebar and toggle **Internet** ON (Kaggle requires phone verification on your Kaggle account to enable internet).
- **Telegram shows `409 Conflict`**: Make sure only one SubNest instance (local, Docker, Colab, or Kaggle) is polling the same `TELEGRAM_BOT_TOKEN` at a time.
