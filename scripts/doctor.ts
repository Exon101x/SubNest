import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

type CheckStatus = 'OK' | 'WARN' | 'FAIL';

interface CheckRow {
  status: CheckStatus;
  name: string;
  detail: string;
}

const rows: CheckRow[] = [];

function check(status: CheckStatus, name: string, detail: string): void {
  rows.push({ status, name, detail });
}

function parseNodeVersion(v: string): [number, number] {
  const parts = v.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  return [parts[0] ?? 0, parts[1] ?? 0];
}

// 1. Node.js runtime
const [nodeMajor, nodeMinor] = parseNodeVersion(process.version);
if (nodeMajor > 20 || (nodeMajor === 20 && nodeMinor >= 19)) {
  check('OK', 'Node.js Runtime', `${process.version} (${process.platform}/${process.arch})`);
} else {
  check('FAIL', 'Node.js Runtime', `${process.version} — requires Node.js >= 20.19 (22 LTS recommended)`);
}

// 2. Host hardware
const totalRamGb = os.totalmem() / 1024 ** 3;
const freeRamGb = os.freemem() / 1024 ** 3;
const cpus = os.cpus().length;
const recommendedTier =
  totalRamGb >= 6
    ? 'Up to Large v3 Turbo (809M)'
    : totalRamGb >= 3.5
      ? 'Up to Whisper Medium (769M)'
      : totalRamGb >= 1.8
        ? 'Up to Whisper Small (244M)'
        : 'Whisper Tiny / Base';
check(
  totalRamGb >= 1.5 ? 'OK' : 'WARN',
  'CPU & Memory',
  `${cpus} cores · ${totalRamGb.toFixed(1)} GB total (${freeRamGb.toFixed(1)} GB free) · ${recommendedTier}`,
);

// 3. FFmpeg + libass
const ffmpegBin = process.env.FFMPEG_PATH?.trim() || 'ffmpeg';
const ffprobeBin = process.env.FFPROBE_PATH?.trim() || 'ffprobe';

try {
  const versionOut = execFileSync(ffmpegBin, ['-version'], {
    encoding: 'utf8',
    timeout: 5000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const firstLine = versionOut.split(/\r?\n/)[0]?.trim() || 'detected';
  check('OK', 'FFmpeg', firstLine);

  try {
    const filtersOut = execFileSync(ffmpegBin, ['-filters'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const hasAss = /\bass\b/.test(filtersOut) || /\bsubtitles\b/.test(filtersOut);
    check(
      hasAss ? 'OK' : 'WARN',
      'Burned MP4 Filters',
      hasAss
        ? 'libass / subtitles filter available'
        : 'libass filter not detected (SRT/VTT/ASS still work; MP4 burn-in needs libass)',
    );
  } catch {
    check('WARN', 'Burned MP4 Filters', 'Could not inspect FFmpeg filter list');
  }
} catch {
  check(
    'FAIL',
    'FFmpeg',
    `Not found (${ffmpegBin}). Install FFmpeg or set FFMPEG_PATH in .env`,
  );
}

// 4. FFprobe
try {
  const probeOut = execFileSync(ffprobeBin, ['-version'], {
    encoding: 'utf8',
    timeout: 5000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const firstLine = probeOut.split(/\r?\n/)[0]?.trim() || 'detected';
  check('OK', 'FFprobe', firstLine);
} catch {
  check('WARN', 'FFprobe', `Not found (${ffprobeBin}). Media duration/resolution probing will fall back`);
}

// 5. Data & Whisper cache directories
const dataDir = process.env.SUBNEST_DATA_DIR?.trim()
  ? path.resolve(process.env.SUBNEST_DATA_DIR.trim())
  : path.resolve(process.cwd(), '.sublocal-data');
const cacheDir = process.env.SUBNEST_CACHE_DIR?.trim()
  ? path.resolve(process.env.SUBNEST_CACHE_DIR.trim())
  : path.resolve(process.cwd(), '.whisper-cache');

for (const [label, dir] of [
  ['Data Directory', dataDir],
  ['Whisper Cache', cacheDir],
] as const) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    check('OK', label, dir);
  } catch (err) {
    check(
      'FAIL',
      label,
      `Not writable (${dir}): ${err instanceof Error ? err.message : 'permission error'}`,
    );
  }
}

// 6. Frontend production bundle & .env status
const distIndex = path.resolve(process.cwd(), 'dist', 'index.html');
check(
  fs.existsSync(distIndex) ? 'OK' : 'WARN',
  'Production Build',
  fs.existsSync(distIndex)
    ? 'dist/index.html present'
    : 'Not built yet — run "npm run build" before production start',
);

const hasToken = Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim());
const hasPasscode = Boolean(process.env.ADMIN_PASSCODE?.trim());
check(
  'OK',
  'Runtime Mode',
  `${hasToken ? 'Telegram Bot + Console' : 'Local Test Mode (no TELEGRAM_BOT_TOKEN)'} · Passcode: ${hasPasscode ? 'Enabled' : 'Open (set ADMIN_PASSCODE for public hosts)'}`,
);

console.log('\nSubNest Environment Doctor\n' + '─'.repeat(72));
for (const r of rows) {
  const tag = `[${r.status.padEnd(4)}]`;
  console.log(`${tag} ${r.name.padEnd(19)} ${r.detail}`);
}
console.log('─'.repeat(72));

const failures = rows.filter((r) => r.status === 'FAIL').length;
const warnings = rows.filter((r) => r.status === 'WARN').length;
if (failures > 0) {
  console.error(`\nFound ${failures} blocking issue(s) and ${warnings} warning(s).\n`);
  process.exit(1);
}
console.log(`\nEnvironment ready (${warnings} warning(s)). Start with "npm run dev" or "NODE_ENV=production npx tsx server.ts".\n`);
