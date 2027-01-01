import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Upload, X, FileAudio, FileVideo, FileText, Check, Trash2 } from 'lucide-react';
import {
  FORMAT_META,
  SUPPORTED_LANGUAGES,
  type BotSettings,
  type SubtitleFormat,
  type SubtitleStyle,
  type WhisperModelId,
  type WhisperModelStatus,
  type WhisperTask,
} from '../shared/types.ts';
import {
  DEFAULT_SUBTITLE_STYLE,
  getPresetStyle,
  sanitizeSubtitleStyle,
  SUBTITLE_STYLE_PRESETS,
} from '../shared/subtitleStyles.ts';
import { getAllModelDefinitions, isTinyAsrModelId } from '../shared/whisperModels.ts';
import { api } from '../lib/api.ts';
import { formatBytes, formatDuration } from '../lib/formatters.ts';
import { getModelStatusDisplay } from '../lib/modelStatus.ts';
import { AudioEqualizer } from './AudioEqualizer.tsx';

interface UploadMediaDrawerProps {
  open: boolean;
  onClose: () => void;
  authToken: string | null;
  settings: BotSettings | null;
  models?: WhisperModelStatus[];
  onUploaded: (fileName: string) => void;
  onError: (message: string) => void;
}

const ALL_FORMATS: SubtitleFormat[] = ['srt', 'vtt', 'ass', 'txt', 'json', 'burned_mp4'];

export function UploadMediaDrawer({
  open,
  onClose,
  authToken,
  settings,
  models,
  onUploaded,
  onError,
}: UploadMediaDrawerProps) {
  const [mode, setMode] = useState<'file' | 'record' | 'import'>('file');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [subtitleImportFile, setSubtitleImportFile] = useState<File | null>(null);
  const [companionVideoFile, setCompanionVideoFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [model, setModel] = useState<WhisperModelId>(settings?.defaultModel ?? 'whisper-tiny');
  const [language, setLanguage] = useState<string>(settings?.defaultLanguage ?? 'auto');
  const [task, setTask] = useState<WhisperTask>(settings?.defaultTask ?? 'transcribe');
  const [formats, setFormats] = useState<SubtitleFormat[]>(
    settings?.defaultFormats ?? ['srt', 'vtt', 'ass', 'txt'],
  );
  const [styleChoice, setStyleChoice] = useState<'default' | 'classic' | 'cinema' | 'creator_box' | 'minimal'>('default');
  const [enhanceSpeech, setEnhanceSpeech] = useState<boolean>(
    settings?.defaultEnhanceSpeech ?? true,
  );
  const [initialPrompt, setInitialPrompt] = useState<string>(settings?.initialPrompt ?? '');

  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadBatchStatus, setUploadBatchStatus] = useState<string | null>(null);

  // Browser mic recorder state for zero-friction local Whisper testing
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const subtitleInputRef = useRef<HTMLInputElement | null>(null);
  const companionVideoInputRef = useRef<HTMLInputElement | null>(null);

  const didHydrateOnOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      didHydrateOnOpenRef.current = false;
      return;
    }
    if (!settings) return;
    if (!didHydrateOnOpenRef.current) {
      didHydrateOnOpenRef.current = true;
      setModel(settings.defaultModel);
      setLanguage(settings.defaultLanguage);
      setTask(settings.defaultTask ?? 'transcribe');
      setFormats(
        settings.defaultFormats.length > 0 ? settings.defaultFormats : ['srt', 'vtt', 'ass', 'txt'],
      );
      setStyleChoice('default');
      setEnhanceSpeech(settings.defaultEnhanceSpeech ?? true);
      setInitialPrompt(settings.initialPrompt ?? '');
      return;
    }
    const validIds = new Set(getAllModelDefinitions(settings.customModels).map((m) => m.id));
    setModel((cur) => (validIds.has(cur) ? cur : settings.defaultModel));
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

  const handleFilesPick = (files: FileList | File[] | null) => {
    if (!files) return;
    const incoming = Array.from(files);
    if (incoming.length === 0) return;
    setSelectedFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}:${f.size}:${f.lastModified}`));
      const next = [...prev];
      for (const f of incoming) {
        const key = `${f.name}:${f.size}:${f.lastModified}`;
        if (!seen.has(key)) {
          seen.add(key);
          next.push(f);
        }
      }
      return next;
    });
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const removeSelectedFile = (idx: number) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== idx));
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
        setSelectedFiles([file]);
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
    if (uploading) return;

    const resolvedStyle: SubtitleStyle =
      styleChoice === 'default'
        ? sanitizeSubtitleStyle(settings?.defaultSubtitleStyle, DEFAULT_SUBTITLE_STYLE)
        : getPresetStyle(styleChoice);

    if (mode === 'import') {
      if (!subtitleImportFile) return;
      setUploading(true);
      setUploadProgress(0);
      setUploadBatchStatus('Importing subtitle file...');
      try {
        await api.importSubtitles(authToken, {
          subtitleFile: subtitleImportFile,
          videoFile: companionVideoFile,
          formats,
          subtitleStyle: resolvedStyle,
          onUploadProgress: setUploadProgress,
        });
        onUploaded(subtitleImportFile.name);
        setSubtitleImportFile(null);
        setCompanionVideoFile(null);
        setUploadProgress(0);
        setUploadBatchStatus(null);
        onClose();
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Failed to import subtitles');
      } finally {
        setUploading(false);
        setUploadBatchStatus(null);
      }
      return;
    }

    if (selectedFiles.length === 0) return;

    setUploading(true);
    setUploadProgress(0);
    const total = selectedFiles.length;
    let uploadedCount = 0;
    const failed: string[] = [];

    try {
      for (let i = 0; i < total; i++) {
        const file = selectedFiles[i];
        setUploadBatchStatus(
          total > 1 ? `Uploading file ${i + 1} of ${total}: ${file.name}` : `Uploading ${file.name}...`,
        );
        setUploadProgress(0);
        try {
          await api.uploadLocalMedia(authToken, {
            file,
            model,
            language,
            task,
            formats,
            subtitleStyle: resolvedStyle,
            enhanceSpeech,
            initialPrompt: initialPrompt.trim() || undefined,
            onUploadProgress: setUploadProgress,
          });
          uploadedCount++;
        } catch (err) {
          failed.push(`${file.name} (${err instanceof Error ? err.message : 'failed'})`);
        }
      }

      if (uploadedCount > 0) {
        onUploaded(
          uploadedCount === 1
            ? selectedFiles[0].name
            : `${uploadedCount} media files`,
        );
      }
      if (failed.length > 0) {
        onError(`Failed to enqueue: ${failed.join(', ')}`);
      }
      if (failed.length === 0) {
        setSelectedFiles([]);
        setUploadProgress(0);
        setUploadBatchStatus(null);
        onClose();
      }
    } finally {
      setUploading(false);
      setUploadBatchStatus(null);
    }
  };

  const isVideoName = (file: File) =>
    file.type.startsWith('video/') || /\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(file.name);

  const canSubmit =
    mode === 'import'
      ? Boolean(subtitleImportFile) && !uploading
      : selectedFiles.length > 0 && !uploading && !recording;

  return (
    <div
      className="sn-backdrop-in fixed inset-0 z-50 flex justify-end bg-[#0F172A]/30 backdrop-blur-[1px] dark:bg-black/60"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-drawer-title"
    >
      <div className="fixed inset-0" onClick={uploading ? undefined : onClose} />
      <div className="sn-drawer-right-in relative z-10 flex h-[100dvh] w-full flex-col bg-[#FFFFFF] shadow-xl sm:max-w-lg sm:border-l sm:border-[#E2E8F0] dark:bg-[#0F172A] sm:dark:border-[#1E293B]">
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
          <div className="mb-5 grid grid-cols-3 items-center gap-1 rounded-md bg-[#F1F5F9] p-1 dark:bg-[#1E293B]">
            <button
              type="button"
              onClick={() => setMode('file')}
              className={`min-h-[38px] whitespace-nowrap rounded px-2 py-1.5 text-xs font-medium transition-colors sm:min-h-0 ${
                mode === 'file'
                  ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs dark:bg-[#0F172A] dark:text-[#F8FAFC]'
                  : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
              }`}
            >
              Upload Media
            </button>
            <button
              type="button"
              onClick={() => setMode('record')}
              className={`min-h-[38px] whitespace-nowrap rounded px-2 py-1.5 text-xs font-medium transition-colors sm:min-h-0 ${
                mode === 'record'
                  ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs dark:bg-[#0F172A] dark:text-[#F8FAFC]'
                  : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
              }`}
            >
              Record Mic
            </button>
            <button
              type="button"
              onClick={() => setMode('import')}
              className={`min-h-[38px] whitespace-nowrap rounded px-2 py-1.5 text-xs font-medium transition-colors sm:min-h-0 ${
                mode === 'import'
                  ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs dark:bg-[#0F172A] dark:text-[#F8FAFC]'
                  : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
              }`}
            >
              Import SRT/VTT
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
                handleFilesPick(e.dataTransfer.files);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`mb-5 flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-6 py-8 text-center transition-[background-color,border-color,transform] duration-150 ${
                dragActive
                  ? 'sn-dropzone-active border-[#2563EB] bg-[#EFF6FF] dark:border-[#3B82F6] dark:bg-[#1E3A5F]/40'
                  : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#94A3B8] dark:border-[#334155] dark:bg-[#0B1120] dark:hover:border-[#475569]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="video/*,audio/*,.mp4,.mov,.mkv,.webm,.mp3,.wav,.m4a,.ogg,.flac,.aac"
                className="hidden"
                onChange={(e) => handleFilesPick(e.target.files)}
              />
              <Upload
                className={`mb-2.5 h-5 w-5 transition-colors ${
                  dragActive
                    ? 'sn-drop-arrow-float text-[#2563EB] dark:text-[#60A5FA]'
                    : 'text-[#475569] dark:text-[#94A3B8]'
                }`}
              />
              <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                Drop one or more video/audio files, or click to browse
              </p>
              <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                Batch upload supported · MP4, MOV, MKV, WebM, MP3, WAV, FLAC, OGG, M4A · up to 512 MB each
              </p>
            </div>
          ) : mode === 'record' ? (
            <div className="mb-5 flex flex-col items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-6 py-7 text-center dark:border-[#1E293B] dark:bg-[#0B1120]">
              {recording && (
                <div className="mb-2.5 flex items-center gap-2">
                  <AudioEqualizer bars={7} size="md" tone="danger" />
                </div>
              )}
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
          ) : (
            <div className="mb-5 space-y-3">
              <div
                onClick={() => subtitleInputRef.current?.click()}
                className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-6 py-6 text-center transition-colors hover:border-[#94A3B8] dark:border-[#334155] dark:bg-[#0B1120] dark:hover:border-[#475569]"
              >
                <input
                  ref={subtitleInputRef}
                  type="file"
                  accept=".srt,.vtt,text/vtt,application/x-subrip"
                  className="hidden"
                  onChange={(e) => {
                    setSubtitleImportFile(e.target.files?.[0] ?? null);
                    e.target.value = '';
                  }}
                />
                <FileText className="mb-2 h-5 w-5 text-[#2563EB] dark:text-[#60A5FA]" />
                <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                  {subtitleImportFile ? subtitleImportFile.name : 'Choose an existing .SRT or .VTT file'}
                </p>
                <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                  {subtitleImportFile
                    ? `${formatBytes(subtitleImportFile.size)} · Ready to import without re-transcribing`
                    : 'Imports directly into the Cue Editor & Style Studio (max 5 MB)'}
                </p>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 dark:border-[#1E293B] dark:bg-[#1E293B]/60">
                <input
                  ref={companionVideoInputRef}
                  type="file"
                  accept="video/*,.mp4,.mov,.mkv,.webm,.m4v"
                  className="hidden"
                  onChange={(e) => {
                    setCompanionVideoFile(e.target.files?.[0] ?? null);
                    e.target.value = '';
                  }}
                />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                    Optional companion video
                  </p>
                  <p className="truncate text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    {companionVideoFile
                      ? `${companionVideoFile.name} (${formatBytes(companionVideoFile.size)})`
                      : 'Attach a video to enable synced preview & burned MP4 export'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {companionVideoFile && (
                    <button
                      type="button"
                      onClick={() => setCompanionVideoFile(null)}
                      className="text-xs font-medium text-[#64748B] hover:text-[#DC2626] dark:text-[#94A3B8]"
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => companionVideoInputRef.current?.click()}
                    className="rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#CBD5E1]"
                  >
                    {companionVideoFile ? 'Change' : 'Attach'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {mode !== 'import' && selectedFiles.length > 0 && (
            <div className="mb-5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#334155] dark:text-[#CBD5E1]">
                  Queued files ({selectedFiles.length})
                </span>
                {selectedFiles.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setSelectedFiles([])}
                    className="text-[11px] font-medium text-[#64748B] hover:text-[#DC2626] dark:text-[#94A3B8]"
                  >
                    Clear all
                  </button>
                )}
              </div>
              <div className="max-h-40 divide-y divide-[#E2E8F0] overflow-y-auto rounded-md border border-[#E2E8F0] bg-[#FFFFFF] dark:divide-[#1E293B] dark:border-[#1E293B] dark:bg-[#1E293B]/60">
                {selectedFiles.map((file, idx) => {
                  const isVid = isVideoName(file);
                  return (
                    <div
                      key={`${file.name}-${file.size}-${file.lastModified}`}
                      className="flex items-center justify-between gap-3 px-3.5 py-2"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {isVid ? (
                          <FileVideo className="h-4 w-4 shrink-0 text-[#2563EB] dark:text-[#60A5FA]" />
                        ) : (
                          <FileAudio className="h-4 w-4 shrink-0 text-[#2563EB] dark:text-[#60A5FA]" />
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                            {file.name}
                          </p>
                          <p className="font-mono text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                            {formatBytes(file.size)} · {isVid ? 'Video' : 'Audio'}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeSelectedFile(idx)}
                        disabled={uploading}
                        aria-label={`Remove ${file.name}`}
                        className="rounded p-1 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#DC2626] disabled:opacity-40 dark:text-[#94A3B8] dark:hover:bg-[#334155]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {mode !== 'import' && (
            <>
              {/* Model & Language */}
              <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                      const statusById = new Map((models ?? []).map((s) => [s.id, s]));
                      const standard = allModels.filter((m) => m.tier === 'standard');
                      const highScale = allModels.filter((m) => m.tier !== 'standard');
                      return (
                        <>
                          <optgroup label="Standard (Fast & Balanced)">
                            {standard.map((m) => {
                              const disp = getModelStatusDisplay(statusById.get(m.id));
                              return (
                                <option key={m.id} value={m.id}>
                                  {m.shortLabel} (~{m.approxSizeMb} MB{disp.compactSuffix})
                                </option>
                              );
                            })}
                          </optgroup>
                          <optgroup label="High-Scale & Custom ONNX">
                            {highScale.map((m) => {
                              const disp = getModelStatusDisplay(statusById.get(m.id));
                              return (
                                <option key={m.id} value={m.id}>
                                  {m.shortLabel} (~{m.approxSizeMb} MB · {m.minRamGb} GB RAM{disp.compactSuffix})
                                </option>
                              );
                            })}
                          </optgroup>
                        </>
                      );
                    })()}
                  </select>
                  {(() => {
                    const st = models?.find((m) => m.id === model);
                    if (!st) return null;
                    const disp = getModelStatusDisplay(st);
                    return (
                      <p className={`mt-1 flex items-center gap-1.5 text-[11px] font-medium ${disp.textClass}`}>
                        <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${disp.dotClass}`} />
                        <span>{disp.label}</span>
                      </p>
                    );
                  })()}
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

              {/* Whisper Task: Transcribe vs Translate to English */}
              <div className="mb-5">
                <span className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]">
                  Whisper Task
                </span>
                <div className="grid grid-cols-2 gap-1 rounded-md bg-[#F1F5F9] p-1 dark:bg-[#1E293B]">
                  <button
                    type="button"
                    onClick={() => setTask('transcribe')}
                    className={`rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                      task === 'transcribe'
                        ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs dark:bg-[#0F172A] dark:text-[#F8FAFC]'
                        : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                    }`}
                  >
                    Transcribe (Original)
                  </button>
                  <button
                    type="button"
                    onClick={() => setTask('translate')}
                    className={`rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                      task === 'translate'
                        ? 'bg-[#FFFFFF] text-[#2563EB] shadow-xs dark:bg-[#0F172A] dark:text-[#60A5FA]'
                        : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                    }`}
                  >
                    Translate to English
                  </button>
                </div>
                {task === 'translate' && isTinyAsrModelId(model) && (
                  <p className="mt-1.5 text-[11px] text-[#D97706] dark:text-[#FBBF24]">
                    TinyASR transcribes in the spoken language; pick a Whisper model for English translation.
                  </p>
                )}
              </div>
            </>
          )}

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

          {mode !== 'import' && (
            /* Speech Audio Conditioning */
            <div className="mb-5 flex items-center justify-between gap-4 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-3 dark:border-[#1E293B] dark:bg-[#0B1120]">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Speech Audio Conditioning
                </p>
                <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  Applies highpass, lowpass, and loudness normalization for clearer speech detection. Turn off for clean studio audio or music.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={enhanceSpeech}
                aria-label="Toggle speech audio conditioning"
                onClick={() => setEnhanceSpeech((v) => !v)}
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                  enhanceSpeech ? 'bg-[#2563EB]' : 'bg-[#CBD5E1] dark:bg-[#334155]'
                }`}
              >
                <span
                  className={`block h-5 w-5 translate-y-0.5 rounded-full bg-white shadow-xs transition-transform ${
                    enhanceSpeech ? 'translate-x-5.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
          )}

          {mode !== 'import' && (
            <div className="mb-5">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label
                  htmlFor="upload-initial-prompt"
                  className="text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
                >
                  Custom Vocabulary / Whisper Prompt (Optional)
                </label>
                <span className="font-mono text-[10px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                  {initialPrompt.length}/400
                </span>
              </div>
              <textarea
                id="upload-initial-prompt"
                rows={2}
                maxLength={400}
                value={initialPrompt}
                onChange={(e) => setInitialPrompt(e.target.value)}
                placeholder="Names, brands, or jargon to guide transcription (e.g. SubNest, FFmpeg, Kubernetes, Dr. Okafor)"
                className="w-full resize-none rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
              />
            </div>
          )}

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
              <div className="mb-1.5 flex items-center justify-between gap-2 text-xs text-[#475569] dark:text-[#CBD5E1]">
                <span className="truncate">{uploadBatchStatus ?? 'Uploading to local worker queue...'}</span>
                <span className="shrink-0 font-mono tabular-nums">{uploadProgress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#1E293B]">
                <div
                  className="sn-progress-bar h-full rounded-full bg-[#2563EB] transition-[width] duration-150 dark:bg-[#3B82F6]"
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
              disabled={!canSubmit}
              className="min-h-[42px] flex-1 whitespace-nowrap rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E293B] disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0 sm:flex-initial dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]"
            >
              {uploading
                ? 'Uploading...'
                : mode === 'import'
                  ? 'Import Subtitles'
                  : selectedFiles.length > 1
                    ? `Enqueue ${selectedFiles.length} Files`
                    : task === 'translate'
                      ? 'Translate to English'
                      : 'Start Local Transcription'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
