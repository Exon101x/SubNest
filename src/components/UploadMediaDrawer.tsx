import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Upload, X, FileAudio, FileVideo, Check } from 'lucide-react';
import {
  FORMAT_META,
  SUPPORTED_LANGUAGES,
  type BotSettings,
  type SubtitleFormat,
  type SubtitleStyle,
  type WhisperModelId,
} from '../shared/types.ts';
import {
  DEFAULT_SUBTITLE_STYLE,
  getPresetStyle,
  sanitizeSubtitleStyle,
  SUBTITLE_STYLE_PRESETS,
} from '../shared/subtitleStyles.ts';
import { getAllModelDefinitions } from '../shared/whisperModels.ts';
import { api } from '../lib/api.ts';
import { formatBytes, formatDuration } from '../lib/formatters.ts';

interface UploadMediaDrawerProps {
  open: boolean;
  onClose: () => void;
  authToken: string | null;
  settings: BotSettings | null;
  onUploaded: (fileName: string) => void;
  onError: (message: string) => void;
}

const ALL_FORMATS: SubtitleFormat[] = ['srt', 'vtt', 'ass', 'txt', 'json', 'burned_mp4'];

export function UploadMediaDrawer({
  open,
  onClose,
  authToken,
  settings,
  onUploaded,
  onError,
}: UploadMediaDrawerProps) {
  const [mode, setMode] = useState<'file' | 'record'>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [model, setModel] = useState<WhisperModelId>(settings?.defaultModel ?? 'whisper-tiny');
  const [language, setLanguage] = useState<string>(settings?.defaultLanguage ?? 'auto');
  const [formats, setFormats] = useState<SubtitleFormat[]>(
    settings?.defaultFormats ?? ['srt', 'vtt', 'ass', 'txt'],
  );
  const [styleChoice, setStyleChoice] = useState<'default' | 'classic' | 'cinema' | 'creator_box' | 'minimal'>('default');

  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  // Browser mic recorder state for zero-friction local Whisper testing
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const wasOpenRef = useRef(false);

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (justOpened && settings) {
      setModel(settings.defaultModel);
      setLanguage(settings.defaultLanguage);
      setFormats(settings.defaultFormats.length > 0 ? settings.defaultFormats : ['srt', 'vtt', 'ass', 'txt']);
      setStyleChoice('default');
    }
  }, [open, settings]);

  useEffect(() => {
    if (!open && recording) {
      stopRecording();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const toggleFormat = (fmt: SubtitleFormat) => {
    setFormats((prev) => {
      if (prev.includes(fmt)) {
        const next = prev.filter((f) => f !== fmt);
        return next.length > 0 ? next : ['srt'];
      }
      return [...prev, fmt];
    });
  };

  const handleFilePick = (file: File | null) => {
    if (!file) return;
    setSelectedFile(file);
  };

  const startRecording = async () => {
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      onError('Microphone recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const chosenMime =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? candidates.find((m) => MediaRecorder.isTypeSupported(m))
          : undefined;
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);
      recordChunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordChunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const actualMime = recorder.mimeType || chosenMime || 'audio/webm';
        const ext = actualMime.includes('mp4')
          ? 'm4a'
          : actualMime.includes('ogg')
            ? 'ogg'
            : 'webm';
        const blob = new Blob(recordChunksRef.current, { type: actualMime });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const file = new File([blob], `mic_test_${stamp}.${ext}`, { type: actualMime });
        setSelectedFile(file);
        setRecording(false);
        if (recordTimerRef.current !== null) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
      };

      mediaRecorderRef.current = recorder;
      setRecordSeconds(0);
      setRecording(true);
      recorder.start();
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      onError('Microphone access denied or unavailable in this browser.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || uploading) return;

    const resolvedStyle: SubtitleStyle =
      styleChoice === 'default'
        ? sanitizeSubtitleStyle(settings?.defaultSubtitleStyle, DEFAULT_SUBTITLE_STYLE)
        : getPresetStyle(styleChoice);

    setUploading(true);
    setUploadProgress(0);
    try {
      await api.uploadLocalMedia(authToken, {
        file: selectedFile,
        model,
        language,
        formats,
        subtitleStyle: resolvedStyle,
        onUploadProgress: setUploadProgress,
      });
      onUploaded(selectedFile.name);
      setSelectedFile(null);
      setUploadProgress(0);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to enqueue local media');
    } finally {
      setUploading(false);
    }
  };

  const isVideoFile =
    selectedFile &&
    (selectedFile.type.startsWith('video/') ||
      /\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(selectedFile.name));

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#0F172A]/30 dark:bg-black/60"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-drawer-title"
    >
      <div className="fixed inset-0" onClick={uploading ? undefined : onClose} />
      <div className="relative z-10 flex h-[100dvh] w-full flex-col bg-[#FFFFFF] sm:max-w-lg sm:border-l sm:border-[#E2E8F0] dark:bg-[#0F172A] sm:dark:border-[#1E293B]">
        <div className="flex shrink-0 items-center justify-between border-b border-[#E2E8F0] px-4 py-3.5 sm:px-6 sm:py-4 dark:border-[#1E293B]">
          <div className="min-w-0">
            <h2
              id="upload-drawer-title"
              className="text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
            >
              Enqueue Local Media
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
              Processed 100% on-device with local FFmpeg and Whisper
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={uploading}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-[#475569] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A] disabled:opacity-40 sm:h-9 sm:w-9 dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F8FAFC]"
            aria-label="Close drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          {/* Source mode switch */}
          <div className="mb-5 flex items-center gap-1 rounded-md bg-[#F1F5F9] p-1 dark:bg-[#1E293B]">
            <button
              type="button"
              onClick={() => setMode('file')}
              className={`min-h-[38px] flex-1 whitespace-nowrap rounded px-3 py-1.5 text-xs font-medium transition-colors sm:min-h-0 ${
                mode === 'file'
                  ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs dark:bg-[#0F172A] dark:text-[#F8FAFC]'
                  : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
              }`}
            >
              Upload Video or Audio
            </button>
            <button
              type="button"
              onClick={() => setMode('record')}
              className={`min-h-[38px] flex-1 whitespace-nowrap rounded px-3 py-1.5 text-xs font-medium transition-colors sm:min-h-0 ${
                mode === 'record'
                  ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs dark:bg-[#0F172A] dark:text-[#F8FAFC]'
                  : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
              }`}
            >
              Record Mic Clip
            </button>
          </div>

          {mode === 'file' ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                const dropped = e.dataTransfer.files?.[0] ?? null;
                handleFilePick(dropped);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`mb-5 flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-6 py-8 text-center transition-colors ${
                dragActive
                  ? 'border-[#2563EB] bg-[#EFF6FF] dark:border-[#3B82F6] dark:bg-[#1E3A5F]/40'
                  : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#94A3B8] dark:border-[#334155] dark:bg-[#0B1120] dark:hover:border-[#475569]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="video/*,audio/*,.mp4,.mov,.mkv,.webm,.mp3,.wav,.m4a,.ogg,.flac,.aac"
                className="hidden"
                onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
              />
              <Upload className="mb-2.5 h-5 w-5 text-[#475569] dark:text-[#94A3B8]" />
              <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                Drop a video or audio file here, or click to browse
              </p>
              <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                MP4, MOV, MKV, WebM, TS, MP3, WAV, FLAC, OGG, M4A · up to 512 MB
              </p>
            </div>
          ) : (
            <div className="mb-5 flex flex-col items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-6 py-7 text-center dark:border-[#1E293B] dark:bg-[#0B1120]">
              <p className="font-mono text-2xl font-medium text-[#0F172A] tabular-nums dark:text-[#F8FAFC]">
                {formatDuration(recordSeconds)}
              </p>
              <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                {recording
                  ? 'Recording locally in browser. Speak clearly, then stop to enqueue.'
                  : 'Record a quick spoken clip to test local Whisper transcription.'}
              </p>
              <div className="mt-4">
                {!recording ? (
                  <button
                    type="button"
                    onClick={startRecording}
                    className="inline-flex items-center gap-2 whitespace-nowrap rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E293B] dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]"
                  >
                    <Mic className="h-3.5 w-3.5" />
                    Start Recording
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopRecording}
                    className="inline-flex items-center gap-2 whitespace-nowrap rounded-md bg-[#DC2626] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#B91C1C]"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    Stop Recording
                  </button>
                )}
              </div>
            </div>
          )}

          {selectedFile && (
            <div className="mb-5 flex items-center justify-between gap-3 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 dark:border-[#1E293B] dark:bg-[#1E293B]/60">
              <div className="flex min-w-0 items-center gap-2.5">
                {isVideoFile ? (
                  <FileVideo className="h-4 w-4 shrink-0 text-[#2563EB] dark:text-[#60A5FA]" />
                ) : (
                  <FileAudio className="h-4 w-4 shrink-0 text-[#2563EB] dark:text-[#60A5FA]" />
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                    {selectedFile.name}
                  </p>
                  <p className="font-mono text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                    {formatBytes(selectedFile.size)} · {isVideoFile ? 'Video' : 'Audio'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedFile(null);
                  if (fileInputRef.current) {
                    fileInputRef.current.value = '';
                  }
                }}
                className="text-xs font-medium text-[#64748B] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]"
              >
                Remove
              </button>
            </div>
          )}

          {/* Model & Language */}
          <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="upload-model"
                className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
              >
                Local Whisper Model
              </label>
              <select
                id="upload-model"
                value={model}
                onChange={(e) => setModel(e.target.value as WhisperModelId)}
                className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
              >
                {(() => {
                  const allModels = getAllModelDefinitions(settings?.customModels);
                  const standard = allModels.filter((m) => m.tier === 'standard');
                  const highScale = allModels.filter((m) => m.tier !== 'standard');
                  return (
                    <>
                      <optgroup label="Standard (Fast & Balanced)">
                        {standard.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.shortLabel} (~{m.approxSizeMb} MB)
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="High-Scale & Custom ONNX">
                        {highScale.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.shortLabel} (~{m.approxSizeMb} MB · {m.minRamGb} GB RAM)
                          </option>
                        ))}
                      </optgroup>
                    </>
                  );
                })()}
              </select>
            </div>

            <div>
              <label
                htmlFor="upload-lang"
                className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
              >
                Spoken Language
              </label>
              <select
                id="upload-lang"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
              >
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Subtitle Style Preset */}
          <div className="mb-5">
            <label
              htmlFor="upload-style"
              className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
            >
              Subtitle Design Preset (ASS, VTT &amp; Burned MP4)
            </label>
            <select
              id="upload-style"
              value={styleChoice}
              onChange={(e) =>
                setStyleChoice(
                  e.target.value as 'default' | 'classic' | 'cinema' | 'creator_box' | 'minimal',
                )
              }
              className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
            >
              <option value="default">
                Saved Console Default (
                {settings?.defaultSubtitleStyle?.fontFamily ?? DEFAULT_SUBTITLE_STYLE.fontFamily}{' '}
                {settings?.defaultSubtitleStyle?.fontSize ?? DEFAULT_SUBTITLE_STYLE.fontSize}px)
              </option>
              {SUBTITLE_STYLE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.style.fontFamily} · {p.style.fontSize}px)
                </option>
              ))}
            </select>
          </div>

          {/* Formats */}
          <div className="mb-6">
            <span className="mb-2 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]">
              Subtitle Outputs
            </span>
            <div className="divide-y divide-[#E2E8F0] rounded-md border border-[#E2E8F0] dark:divide-[#1E293B] dark:border-[#1E293B]">
              {ALL_FORMATS.map((fmt) => {
                const checked = formats.includes(fmt);
                const meta = FORMAT_META[fmt];
                return (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => toggleFormat(fmt)}
                    className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/60"
                  >
                    <div>
                      <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                        {meta.label}
                      </p>
                      <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                        {meta.description}
                      </p>
                    </div>
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                        checked
                          ? 'border-[#2563EB] bg-[#2563EB] text-white'
                          : 'border-[#CBD5E1] bg-[#FFFFFF] dark:border-[#475569] dark:bg-[#1E293B]'
                      }`}
                    >
                      {checked && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {uploading && (
            <div className="mb-4">
              <div className="mb-1.5 flex items-center justify-between text-xs text-[#475569] dark:text-[#CBD5E1]">
                <span>Uploading to local worker queue...</span>
                <span className="font-mono tabular-nums">{uploadProgress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#1E293B]">
                <div
                  className="h-full bg-[#2563EB] transition-[width] duration-150 dark:bg-[#3B82F6]"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          </div>

          <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:gap-3 sm:px-6 dark:border-[#1E293B] dark:bg-[#0B1120]">
            <button
              type="button"
              onClick={onClose}
              disabled={uploading}
              className="min-h-[42px] whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-4 py-2 text-xs font-medium text-[#334155] transition-colors hover:bg-[#F8FAFC] disabled:opacity-40 sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!selectedFile || uploading || recording}
              className="min-h-[42px] flex-1 whitespace-nowrap rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E293B] disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0 sm:flex-initial dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]"
            >
              {uploading ? 'Uploading...' : 'Start Local Transcription'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
