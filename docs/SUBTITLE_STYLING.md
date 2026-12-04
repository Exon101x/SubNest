# Subtitle Styling & Hard-Task Engine Guide

SubNest combines a full typography & placement designer with a resilient streaming transcription engine—applied consistently across **ASS**, **WebVTT**, **SRT**, and **Burned-in MP4** exports from both the Admin Console and Telegram.

---

## 1. Subtitle Style Studio (Admin Console)

Open the **Subtitle Style** tab to configure the server-wide default design with a live 16:9 preview canvas.

![SubNest Subtitle Style Studio](./screenshots/style-studio.jpg)

### Built-In Style Presets

| Preset | Font | Size | Color / Backdrop | Placement | Ideal Use |
| :--- | :--- | :---: | :--- | :--- | :--- |
| **Classic Broadcast** | `DejaVu Sans` | `22px` | White (`#FFFFFF`) + black outline & subtle shadow | Bottom Center | Universal broadcast & YouTube captions |
| **Cinema Gold** | `Liberation Serif` | `24px` | Warm gold (`#FDE047`) + slate outline & shadow | Bottom Center | Film clips, documentaries, interviews |
| **Creator Box** | `Liberation Sans Narrow` | `26px` Bold CAPS | White text + dark translucent box (`78%` opacity) | Bottom Center (`64px` margin) | Short-form vertical & social reels |
| **Minimal Clean** | `Noto Sans` | `20px` | Crisp off-white (`#F8FAFC`) + soft dark box (`48%`) | Bottom Center | Tutorials, multilingual clips, demos |

### Granular Design Controls

- **Typography**: 6 cross-platform fonts (`DejaVu Sans`, `Noto Sans`, `Liberation Sans`, `Liberation Sans Narrow`, `Liberation Serif`, `JetBrains Mono`), size (`14px`–`48px`), Bold, Italic, and ALL CAPS toggles.
- **Colors & Backdrop**: Primary text hex color, outline hex color, outline thickness (`0`–`4px`), drop shadow depth (`0`–`4px`), or translucent background box mode (`0%`–`100%` opacity).
- **Screen Placement**: Full 9-point ASS numpad alignment (`Top`, `Middle`, `Bottom` × `Left`, `Center`, `Right`) plus independent horizontal (`marginH`) and vertical (`marginV`) safe-area margins.
- **Line Wrapping**: Maximum characters per line (`24`–`64`) and maximum lines per cue (`1`–`3`) with balanced split scoring to prevent single-word orphan lines.

---

## 2. Full 4-Tab Style Studio in Telegram (`/style`)

Telegram users get full per-chat design controls via `/style`, organized into 4 interactive tabs:

1. **Presets**: One-tap **Classic**, **Cinema Gold**, **Creator Box**, **Minimal Clean**, and **Reset to Default Style**.
2. **Type**: Cycle Font family and Font Size, toggle **Bold / Italic / CAPS**, and adjust **Max Chars** & **Max Lines**.
3. **Position**: Interactive 3×3 **9-point alignment grid** (`↖ Top-L` through `↘ Bot-R`) plus **Vertical Margin** stepping.
4. **Colors**: Pick from 6 high-contrast caption colors (`White`, `Gold`, `Cyan`, `Mint`, `Coral`, `Lime`), toggle **Backdrop: Box / Outline**, and step **Box Opacity** or **Outline Width**.

---

## 3. Instant Post-Completion Restyling (Console & Telegram)

You never need to re-run Whisper just to change caption colors, typography, or placement:

- **In Telegram**: Tap **Quick Restyle** on any completed job card to open a fresh restyle menu—apply your latest chat style or any preset to re-export and immediately re-send refreshed `SRT`, `WebVTT`, and `ASS` files (plus **Re-burn MP4** if source retention is enabled).
- **In Admin Console**: Open **Job History → Inspect Subtitles → Restyle & Re-render**, preview changes live, and regenerate files or re-burn the MP4 instantly.

---

## 4. Output Format Compatibility

| Format | Carries Font & Colors? | Carries Alignment & Margins? | Notes |
| :--- | :---: | :---: | :--- |
| **Burned-in MP4** (`burned_mp4`) | Yes | Yes | Rendered via FFmpeg `ass=` filter with adaptive `libx264` presets, `yuv420p`, and `+faststart`. |
| **ASS** (`ass`) | Yes | Yes | Native SubStation Alpha `[V4+ Styles]` header with BGR/ABGR color conversion and `PlayResX/Y`. |
| **WebVTT** (`vtt`) | Yes | Yes | Emits an embedded `STYLE` `::cue` block plus VTT `line`/`align` positioning. |
| **SRT** (`srt`) | Line wrapping only | No | Universal SubRip format with balanced line wrapping and cleaned timing. |
| **TXT** (`txt`) | N/A | N/A | Clean plain-text transcript. |
| **JSON** (`json`) | Metadata included | Metadata included | Structured cues with timestamps and applied style metadata. |

---

## 5. Hard-Task Transcription Engine

Built to survive multi-hour podcasts, noisy field recordings, and heavy workloads without crashing memory:

1. **Disk-Backed Streaming PCM + Speech Conditioning**: FFmpeg extracts 16 kHz mono float32 PCM directly to a temporary disk file (constant `O(1)` Node heap) with speech-band filtering (`highpass=75Hz`, `lowpass=7600Hz`, `dynaudnorm`) and automatic raw fallback.
2. **Adaptive Noise-Floor VAD + Continuity Overlap**: Dynamically measures ambient noise floors across the recording, skips long silent pauses, and carries `0.45s` overlap between adjacent speech windows so words at boundaries are never clipped.
3. **Per-Window Retry & Automatic Bisection**: If a difficult or noisy audio window stalls or throws inside ONNX, SubNest automatically splits that window in half and retries each half independently.
4. **JSONL Checkpoint Resume**: Completed speech windows flush incrementally to disk, so retries after transient interruptions resume cleanly from the last completed window instead of starting from zero.
5. **Hallucination Cleanup & Balanced Cue Timing**: Strips phantom silence phrases, merges overlapping boundary duplicates, and formats cues with balanced multi-line wrapping.

---

## 6. Host Fonts for Burned-In MP4s

FFmpeg's `libass` filter resolves caption fonts via **Fontconfig** (Linux/Docker/Colab/Kaggle) or system fonts (macOS/Windows). Verify installed fonts anytime with `npm run doctor` or on Linux:

```bash
sudo apt-get update
sudo apt-get install -y fontconfig fonts-dejavu-core fonts-liberation fonts-noto-core
fc-cache -fv
```
