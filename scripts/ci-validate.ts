import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  buildFormatCard,
  buildHelpCard,
  buildJobCanceledCard,
  buildJobCompletedCard,
  buildJobFailedCard,
  buildJobProgressCard,
  buildJobQueuedCard,
  buildJobRestylePickerCard,
  buildJobRetryCard,
  buildModelCard,
  buildStartCard,
  buildStatusCard,
  buildStyleCard,
} from '../server/telegramUi.ts';
import { DEFAULT_SUBTITLE_STYLE } from '../src/shared/subtitleStyles.ts';
import type {
  ChatPreferences,
  CustomWhisperModelConfig,
  JobRecord,
} from '../src/shared/types.ts';

interface InlineKeyboardButton {
  text: string;
  callback_data?: string;
}

interface TelegramCard {
  text: string;
  replyMarkup: Record<string, unknown>;
}

const rootDir = process.cwd();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function validateNotebooks(): void {
  const notebookPaths = [
    'notebooks/SubNest_Google_Colab.ipynb',
    'notebooks/SubNest_Kaggle.ipynb',
  ];

  for (const relPath of notebookPaths) {
    const absPath = path.resolve(rootDir, relPath);
    assert(fs.existsSync(absPath), `Missing notebook: ${relPath}`);
    const raw = fs.readFileSync(absPath, 'utf8');
    const nb = JSON.parse(raw) as {
      nbformat?: number;
      cells?: Array<{ cell_type?: string; source?: unknown }>;
    };

    assert(nb.nbformat === 4, `Expected nbformat 4 in ${relPath}`);
    assert(
      Array.isArray(nb.cells) && nb.cells.length >= 5,
      `Expected at least 5 cells in ${relPath}`,
    );

    for (let i = 0; i < nb.cells.length; i += 1) {
      const cell = nb.cells[i];
      assert(
        cell.cell_type === 'code' || cell.cell_type === 'markdown',
        `Invalid cell_type at cell ${i} in ${relPath}`,
      );
      assert(
        Array.isArray(cell.source) || typeof cell.source === 'string',
        `Invalid source at cell ${i} in ${relPath}`,
      );
    }

    console.log(`[ok] Notebook ${relPath} (${nb.cells.length} cells)`);
  }
}

function validateTelegramUi(): void {
  const prefs: ChatPreferences = {
    model: 'whisper-small',
    language: 'auto',
    formats: ['srt', 'vtt', 'ass'],
    subtitleStyle: DEFAULT_SUBTITLE_STYLE,
  };

  const customModels: CustomWhisperModelConfig[] = [
    {
      id: 'custom-very-long-organization-whisper-large-v3-turbo-int8-model',
      label: 'Custom Large v3 Turbo INT8',
      repoId: 'onnx-community/whisper-large-v3-turbo',
      dtype: 'q8',
      approxSizeMb: 850,
      minRamGb: 4,
    },
  ];

  const sampleJob: JobRecord = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    source: 'telegram',
    senderName: 'CI Tester',
    chatId: '100000001',
    fileName: 'sample-clip-1080p.mp4',
    mediaType: 'video',
    fileSizeBytes: 12_500_000,
    durationSec: 42.5,
    model: 'whisper-small',
    language: 'auto',
    requestedFormats: ['srt', 'vtt', 'ass'],
    status: 'completed',
    progress: 100,
    stageDetail: 'Delivered',
    priority: 1,
    workerSlot: 0,
    attemptCount: 1,
    maxAttempts: 3,
    nextRetryAt: null,
    lastRetryReason: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    startedAt: '2026-01-01T00:00:01.000Z',
    completedAt: '2026-01-01T00:00:10.000Z',
    processingMs: 9000,
    errorMessage: null,
    subtitleStyle: DEFAULT_SUBTITLE_STYLE,
    segmentCount: 14,
    outputs: [],
    sourceDeleted: false,
  };

  const activeJob: JobRecord = {
    ...sampleJob,
    status: 'transcribing',
    progress: 55,
    stageDetail: 'Running Whisper ONNX',
    completedAt: null,
    processingMs: null,
  };

  const failedJob: JobRecord = {
    ...sampleJob,
    status: 'failed',
    progress: 40,
    stageDetail: 'Failed',
    errorMessage: 'Simulated error',
    completedAt: null,
  };

  const cards: Array<{ name: string; card: TelegramCard }> = [
    { name: 'start (retention)', card: buildStartCard(prefs, false, customModels) },
    { name: 'start (auto-delete)', card: buildStartCard(prefs, true, customModels) },
    { name: 'format', card: buildFormatCard(prefs) },
    { name: 'model (models)', card: buildModelCard(prefs, customModels, 'models') },
    { name: 'model (languages)', card: buildModelCard(prefs, customModels, 'languages') },
    { name: 'style (presets)', card: buildStyleCard(prefs, 'presets') },
    { name: 'style (type)', card: buildStyleCard(prefs, 'type') },
    { name: 'style (position)', card: buildStyleCard(prefs, 'position') },
    { name: 'style (colors)', card: buildStyleCard(prefs, 'colors') },
    { name: 'status (empty)', card: buildStatusCard([], 0, customModels) },
    { name: 'status (active)', card: buildStatusCard([activeJob], 2, customModels) },
    { name: 'status (failed)', card: buildStatusCard([failedJob], 0, customModels) },
    { name: 'help', card: buildHelpCard(false, 60) },
    { name: 'job queued', card: buildJobQueuedCard(activeJob, 1, customModels) },
    {
      name: 'job progress',
      card: buildJobProgressCard({
        job: activeJob,
        slotIndex: 0,
        stageDetail: 'Running Whisper ONNX',
        customModels,
      }),
    },
    { name: 'job completed', card: buildJobCompletedCard(sampleJob, 14, customModels) },
    { name: 'job restyle (with mp4)', card: buildJobRestylePickerCard(sampleJob, true) },
    { name: 'job restyle (text only)', card: buildJobRestylePickerCard(sampleJob, false) },
    { name: 'job retry', card: buildJobRetryCard(activeJob, 5) },
    { name: 'job failed (retryable)', card: buildJobFailedCard(failedJob, 'Timeout', true) },
    { name: 'job failed (final)', card: buildJobFailedCard(failedJob, 'Purged', false) },
    { name: 'job canceled', card: buildJobCanceledCard(sampleJob.fileName) },
  ];

  let totalButtons = 0;

  for (const { name, card } of cards) {
    assert(card.text.trim().length > 0, `Empty card text for ${name}`);
    const keyboard = card.replyMarkup.inline_keyboard as InlineKeyboardButton[][] | undefined;
    assert(Array.isArray(keyboard) && keyboard.length > 0, `Empty keyboard for ${name}`);

    for (const row of keyboard) {
      for (const btn of row) {
        totalButtons += 1;
        assert(btn.text.trim().length > 0, `Empty button label in ${name}`);
        assert(
          typeof btn.callback_data === 'string' && btn.callback_data.length > 0,
          `Missing callback_data in ${name} (${btn.text})`,
        );
        const bytes = Buffer.byteLength(btn.callback_data, 'utf8');
        assert(
          bytes <= 64,
          `Callback exceeds 64 bytes (${bytes}B) in ${name}: ${btn.callback_data}`,
        );
      }
    }
  }

  console.log(
    `[ok] Telegram UI cards validated (${cards.length} cards, ${totalButtons} inline buttons <= 64 bytes)`,
  );
}

function validateDocsAndAssets(): void {
  const requiredFiles = [
    'Dockerfile',
    'docker-compose.yml',
    '.env.example',
    'scripts/doctor.ts',
    'scripts/setup.sh',
    'scripts/setup.ps1',
    'scripts/start.sh',
    'scripts/start.ps1',
    'docs/assets/subnest-banner.jpg',
    'docs/screenshots/device-mobile.jpg',
    'docs/screenshots/device-tablet.jpg',
    'docs/screenshots/device-desktop.jpg',
  ];

  for (const relPath of requiredFiles) {
    const absPath = path.resolve(rootDir, relPath);
    assert(fs.existsSync(absPath), `Required file missing: ${relPath}`);
    const stat = fs.statSync(absPath);
    assert(stat.size > 0, `Required file is empty: ${relPath}`);
  }

  const mdFiles: string[] = [];
  for (const topLevel of ['README.md', 'CONTRIBUTING.md']) {
    const abs = path.resolve(rootDir, topLevel);
    if (fs.existsSync(abs)) mdFiles.push(abs);
  }
  const docsDir = path.resolve(rootDir, 'docs');
  if (fs.existsSync(docsDir)) {
    for (const entry of fs.readdirSync(docsDir)) {
      if (entry.endsWith('.md')) {
        mdFiles.push(path.join(docsDir, entry));
      }
    }
  }

  const linkRegex = /!?\[[^\]]*\]\(([^)]+)\)/g;
  let checkedLinks = 0;

  for (const mdFile of mdFiles) {
    const content = fs.readFileSync(mdFile, 'utf8');
    const dir = path.dirname(mdFile);
    let match: RegExpExecArray | null = linkRegex.exec(content);
    while (match !== null) {
      const rawTarget = match[1].trim().split(/\s+/)[0];
      if (
        rawTarget &&
        !rawTarget.startsWith('http://') &&
        !rawTarget.startsWith('https://') &&
        !rawTarget.startsWith('mailto:') &&
        !rawTarget.startsWith('#')
      ) {
        const cleanTarget = rawTarget.split('#')[0].split('?')[0];
        if (cleanTarget) {
          const resolved = path.resolve(dir, cleanTarget);
          assert(
            fs.existsSync(resolved),
            `Broken local link "${rawTarget}" in ${path.relative(rootDir, mdFile)}`,
          );
          checkedLinks += 1;
        }
      }
      match = linkRegex.exec(content);
    }
  }

  console.log(
    `[ok] Docs & cross-platform assets validated (${mdFiles.length} markdown files, ${checkedLinks} local links)`,
  );
}

try {
  validateNotebooks();
  validateTelegramUi();
  validateDocsAndAssets();
  console.log('[ok] All SubNest CI checks passed.');
} catch (err) {
  console.error('[fail] CI validation error:', err instanceof Error ? err.message : err);
  process.exit(1);
}
