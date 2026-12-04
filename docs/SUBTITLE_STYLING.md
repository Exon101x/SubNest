# Subtitle Styling & Engine Optimization Guide

SubNest provides full control over subtitle typography, color, backdrop styling, screen placement, and transcription post-processing—consistently applied across **ASS**, **WebVTT**, and **Burned-in MP4** exports.

---

## 1. Subtitle Style Studio (Admin Console)

Open the **Subtitle Style** tab in the left navigation bar to configure the server-wide default subtitle design with a live 16:9 preview canvas.

### One-Tap Style Presets

| Preset | Font | Size | Color / Backdrop | Placement | Ideal Use |
| :--- | :--- | :---: | :--- | :--- | :--- |
| **Classic** | `DejaVu Sans` | `26px` Bold | White text + crisp black outline | Bottom Center | Universal broadcast & YouTube captions |
| **Cinema** | `Georgia` | `24px` Regular | Warm gold (`#FDE047`) + soft outline | Bottom Center | Film clips, documentaries, dramatic edits |
| **Creator Box** | `Inter` | `28px` Bold | White text + dark translucent pill box (`75%` opacity) | Bottom / Middle | Short-form vertical & social reels |
| **Minimal** | `Roboto` | `22px` Regular | Clean white text + subtle outline & shadow | Bottom Center | Clean tutorials, screen recordings, demos |

### Granular Design Controls

- **Typography**: Font family (`Inter`, `DejaVu Sans`, `Roboto`, `Georgia`, `Courier New`), font size (`14px`–`48px`), bold & italic toggles.
- **Colors & Backdrop**: Primary text hex color, outline/border hex color, outline thickness (`0`–`6px`), drop shadow depth (`0`–`4px`), or opaque/translucent background box mode (`0%`–`100%` opacity).
- **Screen Placement**: 9-point ASS numpad alignment (`Top Left/Center/Right`, `Middle Left/Center/Right`, `Bottom Left/Center/Right`) plus independent horizontal (`marginX`) and vertical (`marginV`) safe-area margins.
- **Line Wrapping Limits**: Configure maximum characters per line (`24`–`64`, default `42`) and maximum lines per cue (`1`–`3`, default `2`).

---

## 2. Customizing Styles via Telegram (`/style`)

Telegram users can personalize subtitle design per chat directly inside Telegram using `/style`:

- Tap one of the 4 built-in presets (`Classic`, `Cinema`, `Creator Box`, `Minimal`).
- Cycle text color (`White`, `Yellow`, `Cyan`, `Green`).
- Step font size (`Small`, `Medium`, `Large`).
- Toggle vertical position (`Bottom`, `Middle`, `Top`).
- Toggle background box mode (`Box On` / `Outline Only`).

Per-chat style overrides are stored automatically and applied to every video or audio file sent in that chat.

---

## 3. Output Format Compatibility

| Format | Carries Custom Font & Colors? | Carries Alignment & Margins? | Notes |
| :--- | :---: | :---: | :--- |
| **Burned-in MP4** (`burned_mp4`) | Yes | Yes | Rendered via FFmpeg `ass=` filter with full typography, box opacity, outline, shadow, and alignment. |
| **ASS** (`ass`) | Yes | Yes | Native SubStation Alpha `[V4+ Styles]` header with BGR/ABGR color conversion and `PlayResX/Y`. |
| **WebVTT** (`vtt`) | Yes | Yes | Emits an embedded `STYLE` `::cue` block (font, color, text-shadow/background) plus VTT cue `line`/`align` positioning. |
| **SRT** (`srt`) | Line wrapping only | No | Universal plain-text SubRip format using optimized cue timing and wrapped lines. |
| **TXT** (`txt`) | N/A | N/A | Clean plain-text transcript. |
| **JSON** (`json`) | Metadata included | Metadata included | Structured cues with start/end timestamps, text, and applied style object. |

---

## 4. Instant Post-Completion Restyling

You do **not** need to re-run Whisper to tweak subtitle styling on a finished job:

1. Open **Job History** (or **Recently Completed** on Queue & Monitor) and click **Inspect Subtitles**.
2. Click **Restyle & Re-render** inside the inspector drawer.
3. Adjust presets, font, placement, color, or background box using the live preview.
4. Click **Apply & Re-render**.
   - **SRT, WebVTT, and ASS** files regenerate instantaneously from stored transcript cues.
   - If the original video file is still on disk (when *Auto-delete raw source media* is disabled), check **Re-burn MP4 video with updated ASS style** to re-encode the MP4 directly with the new look.

---

## 5. Subtitle Engine Optimizations

Configured under **Subtitle Style → Engine Optimization** (persisted in `settings.engineOptions`):

1. **Adaptive RMS Speech Windowing**: Before sending audio windows to Whisper, SubNest computes per-window RMS amplitude and skips near-silent spans—speeding up podcasts and recordings with long pauses while reducing silence hallucinations.
2. **Hallucination & Duplicate Cue Cleanup**: Filters common Whisper silence artifacts (e.g., phantom *"Thank you for watching"*, *"Subtitles by..."*, repeated punctuation) and merges/removes consecutive duplicate cues across overlapping windows.
3. **Reading-Speed (CPS) & Timing Balancing**: Clamps overly short flashes (`minCueDurationSec`), trims excessive lingering cues (`maxCueDurationSec`), enforces clean inter-cue gaps, and splits/balances text against your target **Max Characters Per Second (CPS)** (default `20 CPS`).
4. **Fast FFmpeg Burn-In**: Uses tuned `libx264` presets (`veryfast` / `faster` / `medium`) with `yuv420p` pixel format and `+faststart` moov atom relocation so burned MP4 videos stream instantly inside Telegram.

---

## 6. Host Fonts for Burned-In MP4s

FFmpeg's `libass` subtitle renderer resolves fonts through your server's **Fontconfig** database. To ensure burned-in videos match the browser preview closely, install standard font families on Linux hosts:

```bash
# Ubuntu / Debian
sudo apt-get update
sudo apt-get install -y fontconfig fonts-dejavu-core fonts-liberation fonts-noto-core fonts-inter
fc-cache -fv
```

Verify available fonts with `fc-list : family | sort -u`.
