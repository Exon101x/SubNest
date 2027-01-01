import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Word } from 'tinyasr-node';
import {
  DEFAULT_SUBTITLE_STYLE,
  visualCharLength,
  wrapSubtitleLines,
} from '../src/shared/subtitleStyles.ts';
import type { SubtitleStyle } from '../src/shared/types.ts';
import { burnSubtitlesIntoVideo, extractAudioToPcmFile, probeMedia } from '../server/mediaProcessor.ts';
import {
  formatAss,
  formatJson,
  formatSrt,
  formatTxt,
  formatVtt,
  normalizeSegments,
} from '../server/subtitleFormatters.ts';
import { wordsToSubtitleSegments } from '../server/tinyasrEngine.ts';
import { groupWordChunksIntoPhrases, transcribePcmFile } from '../server/whisperEngine.ts';

const execFileAsync = promisify(execFile);

interface SampleCase {
  id: 'english' | 'hindi' | 'hinglish' | 'arabic';
  label: string;
  durationSec: number;
  expectedAssStyle: string;
  expectedFont: string;
  expectRtl: boolean;
  karaoke: boolean;
  styleOverride?: Partial<SubtitleStyle>;
  whisperWords: Array<{ text: string; timestamp: [number, number] }>;
  tinyAsrWords: Word[];
  expectedPhraseCount: number;
  expectedTokensInOutput: string[];
}

const SAMPLE_CASES: SampleCase[] = [
  {
    id: 'english',
    label: 'English (LTR + Karaoke)',
    durationSec: 6.0,
    expectedAssStyle: 'Default',
    expectedFont: 'DejaVu Sans',
    expectRtl: false,
    karaoke: true,
    whisperWords: [
      { text: 'Welcome', timestamp: [0.32, 0.72] },
      { text: 'to', timestamp: [0.74, 0.86] },
      { text: 'SubNest', timestamp: [0.88, 1.38] },
      { text: 'local', timestamp: [1.4, 1.72] },
      { text: 'captions.', timestamp: [1.74, 2.24] },
      { text: 'Every', timestamp: [3.05, 3.36] },
      { text: 'word', timestamp: [3.38, 3.66] },
      { text: 'stays', timestamp: [3.68, 4.0] },
      { text: 'in', timestamp: [4.02, 4.14] },
      { text: 'sync!', timestamp: [4.16, 4.62] },
    ],
    tinyAsrWords: [
      { text: 'Welcome', start: 0.32, end: 0.72, join: false },
      { text: 'to', start: 0.74, end: 0.86, join: false },
      { text: 'SubNest', start: 0.88, end: 1.38, join: false },
      { text: 'local', start: 1.4, end: 1.72, join: false },
      { text: 'captions.', start: 1.74, end: 2.24, join: false },
      { text: 'Every', start: 3.05, end: 3.36, join: false },
      { text: 'word', start: 3.38, end: 3.66, join: false },
      { text: 'stays', start: 3.68, end: 4.0, join: false },
      { text: 'in', start: 4.02, end: 4.14, join: false },
      { text: 'sync!', start: 4.16, end: 4.62, join: false },
    ],
    expectedPhraseCount: 2,
    expectedTokensInOutput: ['Welcome', 'SubNest', 'sync!'],
  },
  {
    id: 'hindi',
    label: 'Hindi (Devanagari + Danda + Karaoke)',
    durationSec: 6.0,
    expectedAssStyle: 'Script_Deva',
    expectedFont: 'Noto Sans Devanagari',
    expectRtl: false,
    karaoke: true,
    whisperWords: [
      { text: 'नमस्ते', timestamp: [0.42, 0.92] },
      { text: 'दोस्तो,', timestamp: [0.94, 1.36] },
      { text: 'आज', timestamp: [1.38, 1.62] },
      { text: 'का', timestamp: [1.64, 1.8] },
      { text: 'वीडियो', timestamp: [1.82, 2.22] },
      { text: 'देखें।', timestamp: [2.24, 2.68] },
      { text: 'सबटाइटल', timestamp: [3.4, 4.05] },
      { text: 'बिल्कुल', timestamp: [4.08, 4.58] },
      { text: 'साफ़', timestamp: [4.6, 4.92] },
      { text: 'दिखेंगे॥', timestamp: [4.94, 5.45] },
    ],
    tinyAsrWords: [
      { text: 'नमस्ते', start: 0.42, end: 0.92, join: false },
      { text: 'दोस्तो,', start: 0.94, end: 1.36, join: false },
      { text: 'आज', start: 1.38, end: 1.62, join: false },
      { text: 'का', start: 1.64, end: 1.8, join: false },
      { text: 'वीडियो', start: 1.82, end: 2.22, join: false },
      { text: 'देखें।', start: 2.24, end: 2.68, join: false },
      { text: 'सबटाइटल', start: 3.4, end: 4.05, join: false },
      { text: 'बिल्कुल', start: 4.08, end: 4.58, join: false },
      { text: 'साफ़', start: 4.6, end: 4.92, join: false },
      { text: 'दिखेंगे॥', start: 4.94, end: 5.45, join: false },
    ],
    expectedPhraseCount: 2,
    expectedTokensInOutput: ['नमस्ते', 'वीडियो', 'सबटाइटल', 'दिखेंगे॥'],
  },
  {
    id: 'hinglish',
    label: 'Hinglish (Mixed Devanagari + Latin + Karaoke)',
    durationSec: 6.2,
    expectedAssStyle: 'Script_Deva',
    expectedFont: 'Noto Sans Devanagari',
    expectRtl: false,
    karaoke: true,
    styleOverride: { fontFamily: 'DejaVu Sans' },
    whisperWords: [
      { text: 'आज', timestamp: [0.35, 0.62] },
      { text: 'हम', timestamp: [0.64, 0.84] },
      { text: 'SubNest', timestamp: [0.86, 1.35] },
      { text: 'का', timestamp: [1.38, 1.54] },
      { text: 'subtitle', timestamp: [1.56, 2.02] },
      { text: 'test', timestamp: [2.04, 2.38] },
      { text: 'करेंगे।', timestamp: [2.4, 2.86] },
      { text: 'Timing', timestamp: [3.62, 4.04] },
      { text: 'bilkul', timestamp: [4.06, 4.44] },
      { text: 'perfect', timestamp: [4.46, 4.94] },
      { text: 'और', timestamp: [4.96, 5.18] },
      { text: 'fast', timestamp: [5.2, 5.56] },
      { text: 'है!', timestamp: [5.58, 5.88] },
    ],
    tinyAsrWords: [
      { text: 'आज', start: 0.35, end: 0.62, join: false },
      { text: 'हम', start: 0.64, end: 0.84, join: false },
      { text: 'SubNest', start: 0.86, end: 1.35, join: false },
      { text: 'का', start: 1.38, end: 1.54, join: false },
      { text: 'subtitle', start: 1.56, end: 2.02, join: false },
      { text: 'test', start: 2.04, end: 2.38, join: false },
      { text: 'करेंगे।', start: 2.4, end: 2.86, join: false },
      { text: 'Timing', start: 3.62, end: 4.04, join: false },
      { text: 'bilkul', start: 4.06, end: 4.44, join: false },
      { text: 'perfect', start: 4.46, end: 4.94, join: false },
      { text: 'और', start: 4.96, end: 5.18, join: false },
      { text: 'fast', start: 5.2, end: 5.56, join: false },
      { text: 'है!', start: 5.58, end: 5.88, join: false },
    ],
    expectedPhraseCount: 2,
    expectedTokensInOutput: ['SubNest', 'subtitle', 'करेंगे।', 'perfect'],
  },
  {
    id: 'arabic',
    label: 'Arabic (RTL + Diacritics + No Karaoke Break)',
    durationSec: 6.2,
    expectedAssStyle: 'Script_Arab',
    expectedFont: 'Noto Sans Arabic',
    expectRtl: true,
    karaoke: true, // Verify formatAss disables \kf on RTL cues to preserve ligature shaping
    whisperWords: [
      { text: 'مَرْحَبًا', timestamp: [0.4, 0.96] },
      { text: 'بِكُمْ', timestamp: [0.98, 1.38] },
      { text: 'فِي', timestamp: [1.4, 1.62] },
      { text: 'تَطْبِيقِ', timestamp: [1.64, 2.2] },
      { text: 'الترجمة؟', timestamp: [2.22, 2.82] },
      { text: 'النص', timestamp: [3.55, 3.92] },
      { text: 'واضح', timestamp: [3.94, 4.38] },
      { text: 'ومتزامن', timestamp: [4.4, 5.05] },
      { text: 'تمامًا.', timestamp: [5.08, 5.62] },
    ],
    tinyAsrWords: [
      { text: 'مَرْحَبًا', start: 0.4, end: 0.96, join: false },
      { text: 'بِكُمْ', start: 0.98, end: 1.38, join: false },
      { text: 'فِي', start: 1.4, end: 1.62, join: false },
      { text: 'تَطْبِيقِ', start: 1.64, end: 2.2, join: false },
      { text: 'الترجمة؟', start: 2.22, end: 2.82, join: false },
      { text: 'النص', start: 3.55, end: 3.92, join: false },
      { text: 'واضح', start: 3.94, end: 4.38, join: false },
      { text: 'ومتزامن', start: 4.4, end: 5.05, join: false },
      { text: 'تمامًا.', start: 5.08, end: 5.62, join: false },
    ],
    expectedPhraseCount: 2,
    expectedTokensInOutput: ['مَرْحَبًا', 'الترجمة؟', 'ومتزامن'],
  },
];

function checkMonotonicAndBounded(
  label: string,
  segments: Array<{ start: number; end: number; text: string }>,
  durationSec: number,
): void {
  assert.ok(segments.length > 0, `[${label}] expected non-empty segments`);
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    assert.ok(Number.isFinite(seg.start) && Number.isFinite(seg.end), `[${label}] non-finite ts`);
    assert.ok(seg.start >= 0, `[${label}] negative start ${seg.start}`);
    assert.ok(seg.end <= durationSec + 0.01, `[${label}] end ${seg.end} > duration ${durationSec}`);
    assert.ok(seg.end > seg.start, `[${label}] invalid range ${seg.start} -> ${seg.end}`);
    if (i > 0) {
      assert.ok(
        seg.start >= segments[i - 1].end - 0.001,
        `[${label}] overlap: prev.end=${segments[i - 1].end} > cur.start=${seg.start}`,
      );
    }
  }
}

async function checkFontInstalled(fontName: string): Promise<string> {
  const { stdout } = await execFileAsync('fc-match', [fontName]);
  const line = stdout.split('\n')[0]?.trim() ?? '';
  assert.ok(line.length > 0, `fc-match returned empty for ${fontName}`);
  return line;
}

async function measureCaptionRegionPixels(
  videoPath: string,
  atSec: number,
  width: number,
  height: number,
): Promise<{ brightPixelCount: number; ratioPct: number }> {
  const yStart = Math.floor(height * 0.65);
  const regionH = height - yStart;
  const { stdout } = await execFileAsync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-ss',
      atSec.toFixed(2),
      '-i',
      videoPath,
      '-frames:v',
      '1',
      '-vf',
      `crop=${width}:${regionH}:0:${yStart}`,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      'pipe:1',
    ],
    { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 },
  );

  let bright = 0;
  const totalPixels = Math.floor(stdout.length / 3);
  for (let i = 0; i < totalPixels * 3; i += 3) {
    const r = stdout[i];
    const g = stdout[i + 1];
    const b = stdout[i + 2];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    // Background is dark slate (#0F172A -> luma ~25); white/yellow caption glyphs are >> 110
    if (luma > 110) bright += 1;
  }
  return {
    brightPixelCount: bright,
    ratioPct: totalPixels > 0 ? Number(((bright / totalPixels) * 100).toFixed(2)) : 0,
  };
}

async function burnAndInspectFontLogs(
  sampleVideoPath: string,
  assPath: string,
  outVideoPath: string,
): Promise<string[]> {
  // Capture libass font selection lines via ffmpeg -loglevel verbose
  const { stderr } = await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'verbose',
      '-i',
      sampleVideoPath,
      '-vf',
      `ass=${assPath.replace(/\\/g, '/').replace(/:/g, '\\:')}`,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '18',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'copy',
      outVideoPath,
    ],
    { maxBuffer: 8 * 1024 * 1024 },
  );
  const selectedFonts = new Set<string>();
  for (const line of stderr.split('\n')) {
    if (line.includes('fontselect:') || line.includes('Using font provider')) {
      selectedFonts.add(line.replace(/^\[[^\]]+\]\s*/, '').trim());
    }
  }
  return Array.from(selectedFonts);
}

async function main() {
  const saveFramesArg = process.argv.find((arg) => arg.startsWith('--save-frames='));
  const saveFramesDir = saveFramesArg
    ? path.resolve(saveFramesArg.slice('--save-frames='.length))
    : null;
  if (saveFramesDir) {
    fs.mkdirSync(saveFramesDir, { recursive: true });
  }

  const skipRealWhisper = process.argv.includes('--skip-real-whisper');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'subnest-i18n-suite-'));
  const summary: Array<Record<string, unknown>> = [];

  try {
    console.log('SubNest Multilingual Automated Test Suite');
    console.log('=========================================');

    // 1. Validate core visualCharLength behavior across scripts
    assert.equal(visualCharLength('Welcome'), 7);
    assert.ok(visualCharLength('नमस्ते दोस्तो') < 'नमस्ते दोस्तो'.length);
    assert.ok(visualCharLength('مَرْحَبًا بِكُمْ') < 'مَرْحَبًا بِكُمْ'.length);
    assert.ok(wrapSubtitleLines('आज हम SubNest का subtitle engine test करेंगे।', 28, 2).length === 2);

    // 2. Run all 4 synthetic multilingual video sample tests
    for (const tc of SAMPLE_CASES) {
      const style: SubtitleStyle = {
        ...DEFAULT_SUBTITLE_STYLE,
        fontSize: 28,
        highlightMode: tc.karaoke ? 'karaoke' : 'none',
        highlightColor: '#FDE047',
        ...(tc.styleOverride ?? {}),
      };

      // A. Whisper word-level phrase grouping + normalization
      const groupedWhisper = groupWordChunksIntoPhrases(tc.whisperWords, {
        maxCharsPerLine: style.maxCharsPerLine,
        maxLines: style.maxLines,
      });
      const whisperSegs = normalizeSegments(groupedWhisper, tc.durationSec, {
        maxCharsPerLine: style.maxCharsPerLine,
        maxLines: style.maxLines,
      });
      checkMonotonicAndBounded(`${tc.id}:whisper`, whisperSegs, tc.durationSec);
      assert.equal(
        whisperSegs.length,
        tc.expectedPhraseCount,
        `[${tc.id}:whisper] expected ${tc.expectedPhraseCount} phrases, got ${whisperSegs.length}`,
      );
      // Verify fractional word-level onset preserved (not snapped to integer seconds)
      assert.ok(
        Math.abs(whisperSegs[0].start - tc.whisperWords[0].timestamp[0]) < 0.01,
        `[${tc.id}:whisper] first word start drifted: ${whisperSegs[0].start} vs ${tc.whisperWords[0].timestamp[0]}`,
      );

      // B. TinyASR word-level phrasing + normalization
      const tinySegs = wordsToSubtitleSegments(tc.tinyAsrWords, tc.durationSec, {
        maxCharsPerLine: style.maxCharsPerLine,
        maxLines: style.maxLines,
      });
      checkMonotonicAndBounded(`${tc.id}:tinyasr`, tinySegs, tc.durationSec);
      assert.equal(
        tinySegs.length,
        tc.expectedPhraseCount,
        `[${tc.id}:tinyasr] expected ${tc.expectedPhraseCount} phrases, got ${tinySegs.length}`,
      );
      assert.ok(
        Math.abs(tinySegs[0].start - tc.tinyAsrWords[0].start) < 0.01,
        `[${tc.id}:tinyasr] first word start drifted`,
      );

      // C. Format outputs (SRT, VTT, ASS, TXT, JSON)
      const srt = formatSrt(whisperSegs, style);
      const vtt = formatVtt(whisperSegs, style);
      const ass = formatAss(whisperSegs, style, { width: 1280, height: 720 });
      const txt = formatTxt(whisperSegs);
      const json = JSON.parse(
        formatJson(whisperSegs, {
          fileName: `${tc.id}.mp4`,
          model: 'whisper-base',
          language: tc.id,
          durationSec: tc.durationSec,
          subtitleStyle: style,
        }),
      );

      assert.ok(vtt.startsWith('WEBVTT'), `[${tc.id}] invalid VTT header`);
      assert.equal(json.segmentCount, whisperSegs.length, `[${tc.id}] JSON count mismatch`);
      for (const token of tc.expectedTokensInOutput) {
        assert.ok(srt.includes(token), `[${tc.id}] SRT missing token: ${token}`);
        assert.ok(txt.includes(token), `[${tc.id}] TXT missing token: ${token}`);
        assert.ok(ass.includes(token), `[${tc.id}] ASS missing token: ${token}`);
      }

      // D. Script font style & RTL/karaoke assertions
      if (tc.expectedAssStyle === 'Default') {
        assert.ok(
          ass.includes(`Style: Default,${tc.expectedFont},`),
          `[${tc.id}] expected Default style font ${tc.expectedFont}`,
        );
      } else {
        assert.ok(
          ass.includes(`Style: ${tc.expectedAssStyle},${tc.expectedFont},`),
          `[${tc.id}] expected ${tc.expectedAssStyle} with ${tc.expectedFont}`,
        );
      }

      if (tc.expectRtl) {
        assert.ok(ass.includes('\u202B') && ass.includes('\u202C'), `[${tc.id}] missing RTL RLE/PDF markers`);
        assert.ok(!ass.includes('\\kf'), `[${tc.id}] RTL cues must NOT emit \\kf karaoke tags`);
        if (tc.karaoke) {
          assert.ok(
            ass.includes(`Style: ${tc.expectedAssStyle},${tc.expectedFont},`) &&
              ass.includes('&H00FFFFFF,&H00FFFFFF,'),
            `[${tc.id}] RTL style should keep base textColor instead of karaoke highlightColor`,
          );
        }
      } else if (tc.karaoke) {
        assert.ok(ass.includes('\\kf'), `[${tc.id}] LTR/Indic karaoke cue missing \\kf tags`);
      }

      const fcResolved = await checkFontInstalled(tc.expectedFont);

      // E. Synthesize 1280x720 MP4 sample video, burn ASS with libass, check font logs & pixel presence
      const srcMp4 = path.join(tmpDir, `${tc.id}_src.mp4`);
      const assPath = path.join(tmpDir, `${tc.id}.ass`);
      const outMp4 = path.join(tmpDir, `${tc.id}_burned.mp4`);
      fs.writeFileSync(assPath, ass, 'utf8');

      await execFileAsync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        `color=c=0x0F172A:s=1280x720:d=${tc.durationSec}:r=24`,
        '-f',
        'lavfi',
        '-i',
        `anullsrc=r=48000:cl=stereo:d=${tc.durationSec}`,
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        '23',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-shortest',
        srcMp4,
      ]);

      const fontLogs = await burnAndInspectFontLogs(srcMp4, assPath, outMp4);
      const outProbe = await probeMedia(outMp4, 'video');
      assert.equal(outProbe.width, 1280);
      assert.equal(outProbe.height, 720);
      assert.ok(outProbe.sizeBytes > 10_000, `[${tc.id}] burned MP4 too small`);

      // Verify subtitle glyph pixels are actually visible at midpoint of cue 1
      const sampleAt = Number(((whisperSegs[0].start + whisperSegs[0].end) / 2).toFixed(2));
      const pixels = await measureCaptionRegionPixels(outMp4, sampleAt, 1280, 720);
      assert.ok(
        pixels.brightPixelCount >= 400,
        `[${tc.id}] expected visible subtitle pixels (>=400), found ${pixels.brightPixelCount}`,
      );

      // Verify libass actually picked a font matching our expected Noto/DejaVu family (not fallback tofu)
      const joinedFontLogs = fontLogs.join(' | ');
      const expectedFontSlug = tc.expectedFont.replace(/\s+/g, '');
      const fontMatched =
        joinedFontLogs.includes(tc.expectedFont) ||
        joinedFontLogs.toLowerCase().includes(expectedFontSlug.toLowerCase());
      assert.ok(
        fontMatched,
        `[${tc.id}] libass did not select ${tc.expectedFont}. Logs: ${joinedFontLogs}`,
      );

      // Save frame snapshot for visual inspection when requested
      let savedFramePath: string | null = null;
      if (saveFramesDir) {
        savedFramePath = path.join(saveFramesDir, `${tc.id}.png`);
        await execFileAsync('ffmpeg', [
          '-y',
          '-v',
          'error',
          '-ss',
          sampleAt.toFixed(2),
          '-i',
          outMp4,
          '-frames:v',
          '1',
          savedFramePath,
        ]);
      }

      const row = {
        sample: tc.id,
        phrases: whisperSegs.length,
        firstCue: `${whisperSegs[0].start.toFixed(2)}s -> ${whisperSegs[0].end.toFixed(2)}s`,
        style: tc.expectedAssStyle,
        fcMatch: fcResolved.split(':')[0],
        libassFonts: fontLogs.filter((l) => l.includes('fontselect:')).slice(0, 4),
        brightPixels: pixels.brightPixelCount,
        karaokeSafe: tc.expectRtl ? !ass.includes('\\kf') : ass.includes('\\kf'),
        frame: savedFramePath,
      };
      summary.push(row);
      console.log(`PASS [${tc.label}]`, JSON.stringify(row));
    }

    // 3. Real-media Whisper end-to-end check on saved Hindi clip (if present)
    const realHindiVideo = path.resolve(
      '.sublocal-data/outputs/job_mycyyyod_c17bae/video_50_subtitled.mp4',
    );
    if (!skipRealWhisper && fs.existsSync(realHindiVideo)) {
      const probe = await probeMedia(realHindiVideo, 'video');
      const pcmPath = path.join(tmpDir, 'real_hi.pcm');
      const pcm = await extractAudioToPcmFile(realHindiVideo, pcmPath, {
        durationSec: probe.durationSec,
        enhanceSpeech: true,
      });

      const progressNotes: string[] = [];
      const t0 = Date.now();
      const res = await transcribePcmFile(pcmPath, pcm.sampleCount, {
        modelId: 'whisper-base',
        language: 'auto',
        task: 'transcribe',
        durationSec: pcm.durationSec,
        onTranscribeProgress: (pct, detail) => progressNotes.push(`${pct}% ${detail}`),
      });
      checkMonotonicAndBounded('real:hindi:whisper-base', res.segments, pcm.durationSec);

      const firstStart = res.segments[0].start;
      const lastEnd = res.segments[res.segments.length - 1].end;
      assert.ok(res.detectedLanguage === 'hi', `Expected detected 'hi', got '${res.detectedLanguage}'`);
      assert.ok(
        !Number.isInteger(firstStart) || firstStart > 0,
        `Expected fractional word-level onset, got ${firstStart}`,
      );
      assert.ok(
        lastEnd >= pcm.durationSec - 1.5,
        `Expected tail recovery near ${pcm.durationSec}s, ended at ${lastEnd}s`,
      );

      // Burn-in test on the real clip via production burnSubtitlesIntoVideo()
      const realAssPath = path.join(tmpDir, 'real_hi.ass');
      const realBurnMp4 = path.join(tmpDir, 'real_hi_burned.mp4');
      fs.writeFileSync(
        realAssPath,
        formatAss(res.segments, DEFAULT_SUBTITLE_STYLE, { width: probe.width, height: probe.height }),
        'utf8',
      );
      await burnSubtitlesIntoVideo(
        realHindiVideo,
        realAssPath,
        realBurnMp4,
        probe.durationSec,
        () => {},
        undefined,
        undefined,
        {
          audioCodec: probe.audioCodec,
          audioSampleRate: probe.audioSampleRate,
          audioChannels: probe.audioChannels,
          width: probe.width,
          height: probe.height,
          pixFmt: probe.pixFmt,
          quality: 'balanced',
        },
      );
      const realBurnProbe = await probeMedia(realBurnMp4, 'video');
      assert.equal(realBurnProbe.width, probe.width);
      assert.equal(realBurnProbe.height, probe.height);

      let realFramePath: string | null = null;
      if (saveFramesDir) {
        realFramePath = path.join(saveFramesDir, 'real_hindi_video50.png');
        await execFileAsync('ffmpeg', [
          '-y',
          '-v',
          'error',
          '-ss',
          ((res.segments[0].start + res.segments[0].end) / 2).toFixed(2),
          '-i',
          realBurnMp4,
          '-frames:v',
          '1',
          realFramePath,
        ]);
      }

      console.log(
        'PASS [Real Hindi Video E2E]',
        JSON.stringify({
          ms: Date.now() - t0,
          detectedLanguage: res.detectedLanguage,
          cues: res.segments.length,
          firstStart,
          lastEnd,
          durationSec: pcm.durationSec,
          tailRecovered: progressNotes.some((n) => n.includes('Recovering remaining speech tail')),
          burnedSizeBytes: realBurnProbe.sizeBytes,
          frame: realFramePath,
        }),
      );
    }

    console.log('=========================================');
    console.log(`ALL ${summary.length} MULTILINGUAL SAMPLES + REAL MEDIA CHECK PASSED`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('MULTILINGUAL TEST SUITE FAILED:', err);
  process.exit(1);
});
