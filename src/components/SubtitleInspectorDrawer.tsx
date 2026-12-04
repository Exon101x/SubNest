import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Check, Download, Palette, RotateCcw, Search, Trash2, X } from 'lucide-react';
import {
  FORMAT_META,
  type CustomWhisperModelConfig,
  type SubtitleAlignment,
  type SubtitleFormat,
  type SubtitleStyle,
  type WhisperModelId,
} from '../shared/types.ts';
import {
  DEFAULT_SUBTITLE_STYLE,
  getPresetStyle,
  sanitizeSubtitleStyle,
  SUBTITLE_FONTS,
  SUBTITLE_STYLE_PRESETS,
  type SubtitleFontFamily,
} from '../shared/subtitleStyles.ts';
import { getAllModelDefinitions } from '../shared/whisperModels.ts';
import { api, type JobDetailResponse } from '../lib/api.ts';
import {
  formatBytes,
  formatCueTimestamp,
  formatDuration,
  statusLabel,
  statusTextColor,
} from '../lib/formatters.ts';
import { SubtitlePreviewCanvas } from './SubtitlePreviewCanvas.tsx';

interface SubtitleInspectorDrawerProps {
  jobId: string | null;
  onClose: () => void;
  authToken: string | null;
  customModels?: CustomWhisperModelConfig[];
  onActionSuccess: (msg: string) => void;
  onActionError: (msg: string) => void;
}

type InspectorTab = 'cues' | 'srt' | 'vtt' | 'ass' | 'txt' | 'json';

const QUICK_COLORS = ['#FFFFFF', '#FDE047', '#38BDF8', '#4ADE80'];

export function SubtitleInspectorDrawer({
  jobId,
  onClose,
  authToken,
  customModels,
  onActionSuccess,
  onActionError,
}: SubtitleInspectorDrawerProps) {
  const [detail, setDetail] = useState<JobDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<InspectorTab>('cues');
  const [cueQuery, setCueQuery] = useState('');
  const [copied, setCopied] = useState(false);
  const [rerunModel, setRerunModel] = useState<WhisperModelId>('whisper-base');
  const [busy, setBusy] = useState(false);

  const [restyleOpen, setRestyleOpen] = useState(false);
  const [styleDraft, setStyleDraft] = useState<SubtitleStyle>(DEFAULT_SUBTITLE_STYLE);
  const [reburnMp4, setReburnMp4] = useState(false);
  const [restyling, setRestyling] = useState(false);

  const onCloseRef = useRef(onClose);
  const onActionErrorRef = useRef(onActionError);
  useEffect(() => {
    onCloseRef.current = onClose;
    onActionErrorRef.current = onActionError;
  }, [onClose, onActionError]);

  useEffect(() => {
    if (!jobId) {
      setDetail(null);
      setRestyleOpen(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setCueQuery('');
    setTab('cues');
    setRestyleOpen(false);

    api
      .getJobDetail(authToken, jobId)
      .then((res) => {
        if (!cancelled) {
          setDetail(res);
          setRerunModel(
            res.job.model === 'whisper-tiny'
              ? 'whisper-base'
              : res.job.model === 'whisper-base'
                ? 'whisper-small'
                : 'whisper-large-v3-turbo',
          );
          setStyleDraft(sanitizeSubtitleStyle(res.job.subtitleStyle, DEFAULT_SUBTITLE_STYLE));
          setReburnMp4(
            !res.job.sourceDeleted &&
              res.job.mediaType === 'video' &&
              res.job.outputs.some((o) => o.format === 'burned_mp4'),
          );
        }
      })
      .catch((err) => {
        if (!cancelled) {
          onActionErrorRef.current(
            err instanceof Error ? err.message : 'Could not load job details',
          );
          onCloseRef.current();
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [jobId, authToken]);

  const segments = useMemo(() => detail?.job.segments ?? [], [detail]);

  const filteredSegments = useMemo(() => {
    const q = cueQuery.trim().toLowerCase();
    if (!q) return segments;
    return segments.filter((s) => s.text.toLowerCase().includes(q));
  }, [segments, cueQuery]);

  if (!jobId) return null;

  const job = detail?.job ?? null;

  const currentTextPayload = () => {
    if (!detail) return '';
    if (tab === 'cues' || tab === 'srt') return detail.previews.srt;
    if (tab === 'vtt') return detail.previews.vtt;
    if (tab === 'ass') return detail.previews.ass;
    if (tab === 'txt') return detail.previews.txt;
    return detail.previews.json;
  };

  const handleApplyRestyle = async () => {
    if (!job || restyling) return;
    setRestyling(true);
    try {
      const canReburn = reburnMp4 && !job.sourceDeleted && job.mediaType === 'video';
      const updated = await api.restyleJob(authToken, job.id, {
        subtitleStyle: styleDraft,
        reburnMp4: canReburn,
      });
      setDetail(updated);
      setStyleDraft(sanitizeSubtitleStyle(updated.job.subtitleStyle, styleDraft));
      onActionSuccess(
        canReburn
          ? `Restyled subtitles & re-burned MP4 for ${job.fileName}`
          : `Updated SRT, VTT, and ASS styles for ${job.fileName}`,
      );
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'Failed to restyle job');
    } finally {
      setRestyling(false);
    }
  };

  const handleCopy = async () => {
    const content = currentTextPayload();
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onActionError('Clipboard copy failed in this browser context.');
    }
  };

  const handleDownload = async (format: SubtitleFormat, fileName: string) => {
    if (!job) return;
    try {
      await api.downloadJobOutput(authToken, job.id, format, fileName);
      onActionSuccess(`Downloaded ${fileName}`);
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'Download failed');
    }
  };

  const handleRetry = async (modelOverride?: WhisperModelId) => {
    if (!job || busy) return;
    setBusy(true);
    try {
      await api.retryJob(authToken, job.id, modelOverride ? { model: modelOverride } : undefined);
      onActionSuccess(`Re-queued ${job.fileName}`);
      onClose();
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'Unable to re-run job');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!job || busy) return;
    setBusy(true);
    try {
      await api.deleteJob(authToken, job.id);
      onActionSuccess(`Deleted ${job.fileName}`);
      onClose();
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#0F172A]/30 dark:bg-black/60"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inspector-title"
    >
      <div className="fixed inset-0" onClick={onClose} />
      <div className="relative z-10 flex h-[100dvh] w-full flex-col bg-[#FFFFFF] sm:max-w-2xl sm:border-l sm:border-[#E2E8F0] dark:bg-[#0F172A] sm:dark:border-[#1E293B]">
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#E2E8F0] px-4 py-3.5 sm:gap-4 sm:px-6 sm:py-4 dark:border-[#1E293B]">
          <div className="min-w-0">
            <h2
              id="inspector-title"
              className="truncate text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
            >
              {job ? job.fileName : 'Loading job...'}
            </h2>
            {job && (
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                <span className={`font-medium ${statusTextColor(job.status)}`}>
                  {statusLabel(job.status)}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {job.source === 'telegram' ? `Telegram (${job.senderName})` : 'Local Upload'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{job.model}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{formatDuration(job.durationSec)}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{formatBytes(job.fileSizeBytes)}</span>
                {job.processingMs !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Processed in {(job.processingMs / 1000).toFixed(1)}s
                    </span>
                  </>
                )}
                {job.subtitleStyle && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {job.subtitleStyle.fontFamily} {job.subtitleStyle.fontSize}px
                    </span>
                  </>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[#475569] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F8FAFC]"
            aria-label="Close inspector"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        {loading || !job ? (
          <div className="flex-1 space-y-3 p-6">
            <div className="h-9 w-full animate-pulse rounded bg-[#F1F5F9] dark:bg-[#1E293B]" />
            <div className="h-12 w-full animate-pulse rounded bg-[#F1F5F9] dark:bg-[#1E293B]" />
            <div className="h-12 w-full animate-pulse rounded bg-[#F1F5F9] dark:bg-[#1E293B]" />
            <div className="h-12 w-full animate-pulse rounded bg-[#F1F5F9] dark:bg-[#1E293B]" />
          </div>
        ) : (
          <div className="flex flex-1 flex-col overflow-hidden">
            {job.errorMessage && (
              <div className="border-b border-[#FECACA] bg-[#FEF2F2] px-6 py-3 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/60 dark:text-[#FCA5A5]">
                <span className="font-semibold">Error: </span>
                {job.errorMessage}
              </div>
            )}

            {/* Download Bar */}
            {job.outputs.length > 0 && (
              <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 sm:px-6 dark:border-[#1E293B] dark:bg-[#0B1120]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#475569] dark:text-[#CBD5E1]">
                    Generated Outputs ({job.outputs.length})
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {job.outputs.map((out) => (
                      <button
                        key={out.format}
                        type="button"
                        onClick={() => handleDownload(out.format, out.fileName)}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#0F172A] transition-colors hover:border-[#94A3B8] hover:bg-[#F1F5F9] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
                      >
                        <Download className="h-3.5 w-3.5 text-[#475569] dark:text-[#94A3B8]" />
                        {FORMAT_META[out.format].shortLabel}
                        <span className="font-mono text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                          {formatBytes(out.sizeBytes)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Restyle & Re-render Collapsible Panel (Completed Jobs) */}
            {job.status === 'completed' && (
              <div className="border-b border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]">
                <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 sm:px-6">
                  <div className="flex min-w-0 items-center gap-2 text-xs text-[#475569] dark:text-[#CBD5E1]">
                    <Palette className="h-3.5 w-3.5 shrink-0 text-[#2563EB] dark:text-[#60A5FA]" />
                    <span>
                      Restyle ASS, VTT &amp; burned-in MP4 without re-running Whisper
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRestyleOpen((v) => !v)}
                    className={`min-h-[34px] whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium transition-colors sm:min-h-0 ${
                      restyleOpen
                        ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#3B82F6] dark:bg-[#1E3A5F]/60 dark:text-[#93C5FD]'
                        : 'border-[#CBD5E1] bg-[#FFFFFF] text-[#0F172A] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]'
                    }`}
                  >
                    {restyleOpen ? 'Hide Style Editor' : 'Restyle & Re-render'}
                  </button>
                </div>

                {restyleOpen && (
                  <div className="space-y-3 border-t border-[#E2E8F0] bg-[#F8FAFC] px-4 py-4 sm:px-6 dark:border-[#1E293B] dark:bg-[#0B1120]">
                    <SubtitlePreviewCanvas
                      style={styleDraft}
                      sampleText={
                        segments[0]?.text ||
                        'Preview of your restyled subtitle layout and colors.'
                      }
                      compact
                    />

                    {/* Presets */}
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                      {SUBTITLE_STYLE_PRESETS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setStyleDraft(getPresetStyle(p.id))}
                          className={`truncate rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                            styleDraft.presetId === p.id
                              ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#3B82F6] dark:bg-[#1E3A5F]/60 dark:text-[#93C5FD]'
                              : 'border-[#CBD5E1] bg-[#FFFFFF] text-[#334155] hover:bg-[#F1F5F9] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]'
                          }`}
                        >
                          {p.name}
                        </button>
                      ))}
                    </div>

                    {/* Quick Controls Row */}
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      <select
                        aria-label="Restyle font family"
                        value={styleDraft.fontFamily}
                        onChange={(e) =>
                          setStyleDraft((prev) => ({
                            ...prev,
                            presetId: 'custom',
                            fontFamily: e.target.value as SubtitleFontFamily,
                          }))
                        }
                        className="rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
                      >
                        {SUBTITLE_FONTS.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.label}
                          </option>
                        ))}
                      </select>

                      <div className="flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] p-0.5 dark:border-[#334155] dark:bg-[#1E293B]">
                        {(
                          [
                            [2, 'Bottom'],
                            [5, 'Middle'],
                            [8, 'Top'],
                          ] as ReadonlyArray<[SubtitleAlignment, string]>
                        ).map(([align, label]) => (
                          <button
                            key={align}
                            type="button"
                            onClick={() =>
                              setStyleDraft((prev) => ({
                                ...prev,
                                presetId: 'custom',
                                alignment: align,
                              }))
                            }
                            className={`flex-1 rounded py-1 text-[11px] font-medium transition-colors ${
                              styleDraft.alignment === align
                                ? 'bg-[#0F172A] text-white dark:bg-[#F8FAFC] dark:text-[#0F172A]'
                                : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center justify-between gap-2 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1 dark:border-[#334155] dark:bg-[#1E293B]">
                        <div className="flex items-center gap-1.5">
                          {QUICK_COLORS.map((hex) => (
                            <button
                              key={hex}
                              type="button"
                              aria-label={`Color ${hex}`}
                              onClick={() =>
                                setStyleDraft((prev) => ({
                                  ...prev,
                                  presetId: 'custom',
                                  textColor: hex,
                                }))
                              }
                              className={`h-4 w-4 rounded border ${
                                styleDraft.textColor === hex
                                  ? 'border-[#2563EB] ring-1 ring-[#2563EB] dark:border-[#60A5FA]'
                                  : 'border-[#CBD5E1] dark:border-[#475569]'
                              }`}
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setStyleDraft((prev) => {
                              const nextBox = prev.backgroundMode !== 'box';
                              return {
                                ...prev,
                                presetId: 'custom',
                                backgroundMode: nextBox ? 'box' : 'outline',
                                backgroundOpacity: nextBox
                                  ? Math.max(60, prev.backgroundOpacity || 75)
                                  : 0,
                              };
                            })
                          }
                          className={`whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                            styleDraft.backgroundMode === 'box'
                              ? 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#1E3A5F]/60 dark:text-[#93C5FD]'
                              : 'bg-[#F1F5F9] text-[#475569] dark:bg-[#0F172A] dark:text-[#94A3B8]'
                          }`}
                        >
                          {styleDraft.backgroundMode === 'box' ? 'Box: On' : 'Box: Off'}
                        </button>
                      </div>
                    </div>

                    {/* Re-burn option & Apply CTA */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <label
                        className={`flex items-center gap-2 text-xs ${
                          !job.sourceDeleted && job.mediaType === 'video'
                            ? 'cursor-pointer text-[#334155] dark:text-[#CBD5E1]'
                            : 'cursor-not-allowed text-[#94A3B8] dark:text-[#64748B]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={reburnMp4 && !job.sourceDeleted && job.mediaType === 'video'}
                          disabled={job.sourceDeleted || job.mediaType !== 'video'}
                          onChange={(e) => setReburnMp4(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-[#CBD5E1] accent-[#2563EB]"
                        />
                        <span>
                          {job.mediaType !== 'video'
                            ? 'Audio-only job (updates SRT, VTT & ASS)'
                            : job.sourceDeleted
                              ? 'Source purged (updates SRT, VTT & ASS only)'
                              : 'Re-burn MP4 video with updated ASS style'}
                        </span>
                      </label>

                      <button
                        type="button"
                        onClick={handleApplyRestyle}
                        disabled={restyling}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#2563EB] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-40"
                      >
                        {restyling
                          ? reburnMp4 && !job.sourceDeleted && job.mediaType === 'video'
                            ? 'Re-burning MP4...'
                            : 'Updating...'
                          : 'Apply & Re-render'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Preview Tabs & Copy */}
            <div className="flex flex-col gap-2.5 border-b border-[#E2E8F0] px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:px-6 dark:border-[#1E293B]">
              <div className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto rounded-md bg-[#F1F5F9] p-1 dark:bg-[#1E293B]">
                {(['cues', 'srt', 'vtt', 'ass', 'txt', 'json'] as InspectorTab[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTab(t)}
                    className={`min-h-[34px] shrink-0 whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors sm:min-h-0 ${
                      tab === t
                        ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs dark:bg-[#0F172A] dark:text-[#F8FAFC]'
                        : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                    }`}
                  >
                    {t === 'cues' ? `Cues (${segments.length})` : t.toUpperCase()}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={handleCopy}
                disabled={segments.length === 0}
                className="inline-flex min-h-[36px] items-center justify-center gap-1.5 self-start whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:bg-[#F8FAFC] disabled:opacity-40 sm:min-h-0 sm:self-auto dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#16A34A] dark:text-[#4ADE80]" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-[#64748B] dark:text-[#94A3B8]" />
                    Copy {tab === 'cues' ? 'SRT' : tab.toUpperCase()}
                  </>
                )}
              </button>
            </div>

            {/* Content Area */}
            <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6">
              {tab === 'cues' ? (
                <div>
                  <div className="relative mb-3">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
                    <input
                      type="text"
                      value={cueQuery}
                      onChange={(e) => setCueQuery(e.target.value)}
                      placeholder="Filter transcript cues..."
                      className="min-h-[40px] w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] py-1.5 pl-8 pr-3 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
                    />
                  </div>

                  {filteredSegments.length === 0 ? (
                    <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-8 text-center text-xs text-[#64748B] dark:border-[#1E293B] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                      {segments.length === 0
                        ? 'No subtitle cues generated for this job yet.'
                        : 'No cues match your search filter.'}
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E2E8F0] rounded-md border border-[#E2E8F0] dark:divide-[#1E293B] dark:border-[#1E293B]">
                      {filteredSegments.map((seg) => (
                        <div
                          key={seg.index}
                          className="flex flex-col gap-1 px-3.5 py-2.5 text-xs hover:bg-[#F8FAFC] sm:grid sm:grid-cols-[148px_1fr] sm:items-baseline sm:gap-4 dark:hover:bg-[#1E293B]/40"
                        >
                          <span className="font-mono text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                            {formatCueTimestamp(seg.start)} → {formatCueTimestamp(seg.end)}
                          </span>
                          <span className="break-words leading-relaxed text-[#0F172A] dark:text-[#F1F5F9]">
                            {seg.text}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <pre className="overflow-x-auto rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 font-mono text-xs leading-relaxed text-[#0F172A] tabular-nums dark:border-[#1E293B] dark:bg-[#0B1120] dark:text-[#E2E8F0]">
                  {currentTextPayload()}
                </pre>
              )}
            </div>

            {/* Footer Controls */}
            <div className="flex shrink-0 flex-col gap-3 border-t border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-6 dark:border-[#1E293B] dark:bg-[#0B1120]">
              <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                {job.sourceDeleted
                  ? 'Raw source media purged after processing'
                  : 'Source media preserved on local disk'}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!job.sourceDeleted && (
                  <div className="flex flex-1 items-center gap-1.5 sm:flex-initial">
                    <select
                      aria-label="Re-run model"
                      value={rerunModel}
                      onChange={(e) => setRerunModel(e.target.value as WhisperModelId)}
                      className="min-h-[38px] flex-1 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none sm:min-h-0 sm:flex-initial dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
                    >
                      {getAllModelDefinitions(customModels).map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.shortLabel}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => handleRetry(rerunModel)}
                      disabled={busy}
                      className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#0F172A] transition-colors hover:bg-[#F1F5F9] disabled:opacity-40 sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Re-run
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={busy}
                  className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-md border border-[#FECACA] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#DC2626] transition-colors hover:bg-[#FEF2F2] disabled:opacity-40 sm:min-h-0 dark:border-[#7F1D1D] dark:bg-[#0F172A] dark:text-[#F87171] dark:hover:bg-[#450A0A]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
