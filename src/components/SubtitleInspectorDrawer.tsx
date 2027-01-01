import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  Clock,
  Copy,
  Download,
  Merge,
  Palette,
  Play,
  Plus,
  Redo2,
  Replace,
  RotateCcw,
  Save,
  Scissors,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  FORMAT_META,
  VIDEO_QUALITY_OPTIONS,
  type CustomWhisperModelConfig,
  type SubtitleAlignment,
  type SubtitleFormat,
  type SubtitleSegment,
  type SubtitleStyle,
  type VideoExportAspect,
  type VideoExportQuality,
  type WhisperModelId,
  type WhisperModelStatus,
  type WhisperTask,
} from '../shared/types.ts';
import {
  DEFAULT_SUBTITLE_STYLE,
  getPresetStyle,
  sanitizeSubtitleStyle,
  SUBTITLE_FONTS,
  SUBTITLE_STYLE_PRESETS,
  type SubtitleFontFamily,
} from '../shared/subtitleStyles.ts';
import { getAllModelDefinitions, isTinyAsrModelId } from '../shared/whisperModels.ts';
import { api, type JobDetailResponse } from '../lib/api.ts';
import { getModelStatusDisplay } from '../lib/modelStatus.ts';
import {
  formatBytes,
  formatCueTimestamp,
  formatDuration,
  parseCueTimestamp,
  statusLabel,
  statusTextColor,
} from '../lib/formatters.ts';
import { SubtitlePreviewCanvas } from './SubtitlePreviewCanvas.tsx';
import { SyncedMediaPreview } from './SyncedMediaPreview.tsx';
import { WaveformTimeline, type TimelineCueItem } from './WaveformTimeline.tsx';

interface SubtitleInspectorDrawerProps {
  jobId: string | null;
  onClose: () => void;
  authToken: string | null;
  customModels?: CustomWhisperModelConfig[];
  defaultModel?: WhisperModelId;
  defaultVideoQuality?: VideoExportQuality;
  models?: WhisperModelStatus[];
  onActionSuccess: (msg: string) => void;
  onActionError: (msg: string) => void;
}

type InspectorTab = 'cues' | 'srt' | 'vtt' | 'ass' | 'txt' | 'json';

const QUICK_COLORS = ['#FFFFFF', '#FDE047', '#38BDF8', '#4ADE80'];

type CueDraftRow = { uid: string; index: number; startRaw: string; endRaw: string; text: string };

let cueUidSeq = 1;
function makeCueUid(): string {
  cueUidSeq += 1;
  return `cue_${cueUidSeq}`;
}

function splitTextSmart(text: string): [string, string] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return [text.trim(), text.trim()];
  const midChar = text.trim().length / 2;
  let running = 0;
  let bestSplit = 1;
  let bestDist = Infinity;
  for (let i = 0; i < words.length - 1; i += 1) {
    running += words[i].length + 1;
    // Slight preference for splitting right after punctuation
    const punctBonus = /[,;:.!?—-]$/.test(words[i]) ? -6 : 0;
    const dist = Math.abs(running - midChar) + punctBonus;
    if (dist < bestDist) {
      bestDist = dist;
      bestSplit = i + 1;
    }
  }
  return [words.slice(0, bestSplit).join(' '), words.slice(bestSplit).join(' ')];
}

export function SubtitleInspectorDrawer({
  jobId,
  onClose,
  authToken,
  customModels,
  defaultModel,
  defaultVideoQuality,
  models,
  onActionSuccess,
  onActionError,
}: SubtitleInspectorDrawerProps) {
  const [detail, setDetail] = useState<JobDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<InspectorTab>('cues');
  const [cueQuery, setCueQuery] = useState('');
  const [copied, setCopied] = useState(false);
  const [rerunModel, setRerunModel] = useState<WhisperModelId>(defaultModel ?? 'whisper-tiny');
  const [rerunTask, setRerunTask] = useState<WhisperTask>('transcribe');
  const [busy, setBusy] = useState(false);
  const [zipBusy, setZipBusy] = useState(false);

  const [restyleOpen, setRestyleOpen] = useState(false);
  const [styleDraft, setStyleDraft] = useState<SubtitleStyle>(DEFAULT_SUBTITLE_STYLE);
  const [reburnMp4, setReburnMp4] = useState(false);
  const [exportAspect, setExportAspect] = useState<VideoExportAspect>('source');
  const [exportQuality, setExportQuality] = useState<VideoExportQuality>(
    defaultVideoQuality ?? 'master',
  );
  const [restyling, setRestyling] = useState(false);

  // Synced media preview state
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [playbackTime, setPlaybackTime] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{ time: number; seq: number } | null>(null);

  // Pro cue editor state + undo/redo stacks
  const [cueDrafts, setCueDrafts] = useState<CueDraftRow[]>([]);
  const [undoStack, setUndoStack] = useState<CueDraftRow[][]>([]);
  const [redoStack, setRedoStack] = useState<CueDraftRow[][]>([]);
  const [savingCues, setSavingCues] = useState(false);
  const [reburnOnCueSave, setReburnOnCueSave] = useState(false);

  // Find & Replace and Time-Shift toolbars
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [shiftOpen, setShiftOpen] = useState(false);
  const [customShiftMs, setCustomShiftMs] = useState('250');

  const onCloseRef = useRef(onClose);
  const onActionErrorRef = useRef(onActionError);
  const hotkeyRef = useRef<{
    save: () => void;
    undo: () => void;
    redo: () => void;
    canSave: boolean;
    canEdit: boolean;
  }>({
    save: () => {},
    undo: () => {},
    redo: () => {},
    canSave: false,
    canEdit: false,
  });
  const customModelsRef = useRef(customModels);
  const defaultModelRef = useRef(defaultModel);
  useEffect(() => {
    onCloseRef.current = onClose;
    onActionErrorRef.current = onActionError;
    customModelsRef.current = customModels;
    defaultModelRef.current = defaultModel;
  }, [onClose, onActionError, customModels, defaultModel]);

  useEffect(() => {
    const validIds = new Set(getAllModelDefinitions(customModels).map((m) => m.id));
    setRerunModel((cur) => {
      if (validIds.has(cur)) return cur;
      return defaultModel && validIds.has(defaultModel) ? defaultModel : 'whisper-tiny';
    });
  }, [customModels, defaultModel]);

  useEffect(() => {
    if (defaultVideoQuality) {
      setExportQuality(defaultVideoQuality);
    }
  }, [defaultVideoQuality, jobId]);

  const syncCueDraftsFromSegments = useCallback((segs: SubtitleSegment[]) => {
    setCueDrafts(
      segs.map((s, idx) => ({
        uid: makeCueUid(),
        index: idx + 1,
        startRaw: formatCueTimestamp(s.start),
        endRaw: formatCueTimestamp(s.end),
        text: s.text,
      })),
    );
    setUndoStack([]);
    setRedoStack([]);
  }, []);

  const commitDraftMutation = useCallback((updater: (prev: CueDraftRow[]) => CueDraftRow[]) => {
    setCueDrafts((prev) => {
      const next = updater(prev).map((row, idx) => ({ ...row, index: idx + 1 }));
      setUndoStack((stack) => [...stack.slice(-29), prev]);
      setRedoStack([]);
      return next;
    });
  }, []);

  const dragSnapshotRef = useRef<CueDraftRow[] | null>(null);
  const handleTimelineResizeCue = useCallback(
    (uid: string, start: number, end: number, commit: boolean) => {
      setCueDrafts((prev) => {
        if (!dragSnapshotRef.current) {
          dragSnapshotRef.current = prev;
        }
        const next = prev.map((row) =>
          row.uid === uid
            ? {
                ...row,
                startRaw: formatCueTimestamp(start),
                endRaw: formatCueTimestamp(end),
              }
            : row,
        );
        if (commit && dragSnapshotRef.current) {
          const snapshot = dragSnapshotRef.current;
          dragSnapshotRef.current = null;
          setUndoStack((stack) => [...stack.slice(-29), snapshot]);
          setRedoStack([]);
        }
        return next;
      });
    },
    [],
  );

  useEffect(() => {
    if (!jobId) {
      setDetail(null);
      setRestyleOpen(false);
      setMediaUrl(null);
      setMediaError(null);
      setCueDrafts([]);
      setPlaybackTime(0);
      setSeekRequest(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setCueQuery('');
    setTab('cues');
    setRestyleOpen(false);
    setMediaUrl(null);
    setMediaError(null);
    setPlaybackTime(0);
    setSeekRequest(null);

    api
      .getJobDetail(authToken, jobId)
      .then((res) => {
        if (!cancelled) {
          setDetail(res);
          syncCueDraftsFromSegments(res.job.segments ?? []);
          const registeredModels = getAllModelDefinitions(customModelsRef.current);
          const validModelIds = new Set(registeredModels.map((m) => m.id));
          const fallbackModel =
            defaultModelRef.current && validModelIds.has(defaultModelRef.current)
              ? defaultModelRef.current
              : 'whisper-tiny';
          setRerunModel(
            res.job.model !== 'imported' && validModelIds.has(res.job.model)
              ? res.job.model
              : fallbackModel,
          );
          setRerunTask(res.job.task === 'translate' ? 'translate' : 'transcribe');
          setFindOpen(false);
          setShiftOpen(false);
          setStyleDraft(sanitizeSubtitleStyle(res.job.subtitleStyle, DEFAULT_SUBTITLE_STYLE));
          const hasBurned =
            !res.job.sourceDeleted &&
            res.job.mediaType === 'video' &&
            res.job.outputs.some((o) => o.format === 'burned_mp4');
          setReburnMp4(hasBurned);
          setReburnOnCueSave(hasBurned);
          setExportAspect('source');
          setExportQuality('balanced');

          if (!res.job.sourceDeleted) {
            setMediaLoading(true);
            api
              .getJobMediaToken(authToken, res.job.id)
              .then((tok) => {
                if (!cancelled) setMediaUrl(tok.url);
              })
              .catch(() => {
                if (!cancelled) setMediaError('Source preview unavailable');
              })
              .finally(() => {
                if (!cancelled) setMediaLoading(false);
              });
          } else {
            setMediaLoading(false);
          }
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
  }, [jobId, authToken, syncCueDraftsFromSegments]);

  useEffect(() => {
    if (!jobId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === 's') {
        e.preventDefault();
        if (hotkeyRef.current.canSave) {
          hotkeyRef.current.save();
        }
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName ?? '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (!hotkeyRef.current.canEdit) return;
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        hotkeyRef.current.undo();
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        hotkeyRef.current.redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [jobId]);

  const segments = useMemo(() => detail?.job.segments ?? [], [detail]);

  const parsedDrafts = useMemo(() => {
    return cueDrafts.map((d, i) => {
      const start = parseCueTimestamp(d.startRaw);
      const end = parseCueTimestamp(d.endRaw);
      const prevEnd = i > 0 ? parseCueTimestamp(cueDrafts[i - 1].endRaw) : null;
      const text = d.text;
      const validRange = start !== null && end !== null && end > start;
      const duration = validRange ? end - start : 0;
      const cps = validRange && duration > 0 ? text.trim().length / duration : 0;
      const overlapsPrev =
        start !== null && prevEnd !== null && start < prevEnd - 0.005;
      const invalidText = text.trim().length === 0;
      return { ...d, start, end, validRange, duration, cps, overlapsPrev, invalidText };
    });
  }, [cueDrafts]);

  const livePreviewSegments = useMemo<SubtitleSegment[]>(() => {
    const valid = parsedDrafts
      .filter((d) => d.validRange && !d.invalidText)
      .map((d, i) => ({
        index: i + 1,
        start: d.start as number,
        end: d.end as number,
        text: d.text.trim(),
      }));
    return valid.length > 0 ? valid : segments;
  }, [parsedDrafts, segments]);

  const cuesDirty = useMemo(() => {
    if (cueDrafts.length !== segments.length) return cueDrafts.length > 0;
    return cueDrafts.some((d, i) => {
      const orig = segments[i];
      if (!orig) return true;
      return (
        d.text !== orig.text ||
        d.startRaw !== formatCueTimestamp(orig.start) ||
        d.endRaw !== formatCueTimestamp(orig.end)
      );
    });
  }, [cueDrafts, segments]);

  const hasCueErrors = useMemo(
    () => parsedDrafts.some((d) => !d.validRange || d.invalidText),
    [parsedDrafts],
  );

  const timingStats = useMemo(() => {
    let fastCount = 0;
    let overlapCount = 0;
    for (const d of parsedDrafts) {
      if (d.cps > 20) fastCount += 1;
      if (d.overlapsPrev) overlapCount += 1;
    }
    return { fastCount, overlapCount };
  }, [parsedDrafts]);

  const filteredDrafts = useMemo(() => {
    const q = cueQuery.trim().toLowerCase();
    if (!q) return parsedDrafts;
    return parsedDrafts.filter((s) => s.text.toLowerCase().includes(q));
  }, [parsedDrafts, cueQuery]);

  const timelineCues = useMemo<TimelineCueItem[]>(
    () =>
      parsedDrafts
        .filter((d) => d.validRange && d.start !== null && d.end !== null)
        .map((d) => ({
          uid: d.uid,
          index: d.index,
          start: d.start as number,
          end: d.end as number,
          text: d.text,
          overlapsPrev: d.overlapsPrev,
        })),
    [parsedDrafts],
  );

  const registeredModels = useMemo(
    () => getAllModelDefinitions(customModels),
    [customModels],
  );
  const modelStatusById = useMemo(
    () => new Map((models ?? []).map((m) => [m.id, m])),
    [models],
  );

  if (!jobId) return null;

  const job = detail?.job ?? null;
  const canEditCues = Boolean(job && job.status === 'completed' && segments.length > 0);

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
        aspectRatio: canReburn ? exportAspect : undefined,
        quality: canReburn ? exportQuality : undefined,
      });
      setDetail(updated);
      setStyleDraft(sanitizeSubtitleStyle(updated.job.subtitleStyle, styleDraft));
      onActionSuccess(
        canReburn
          ? `Restyled subtitles & re-burned MP4 (${exportAspect === 'source' ? 'source ratio' : exportAspect}, ${exportQuality}) for ${job.fileName}`
          : `Updated SRT, VTT, and ASS styles for ${job.fileName}`,
      );
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'Failed to restyle job');
    } finally {
      setRestyling(false);
    }
  };

  const handleSaveCues = async () => {
    if (!job || savingCues || hasCueErrors || !cuesDirty) return;
    setSavingCues(true);
    try {
      const payloadSegments: SubtitleSegment[] = parsedDrafts.map((d, i) => ({
        index: i + 1,
        start: d.start as number,
        end: d.end as number,
        text: d.text.trim(),
      }));
      const canReburn = reburnOnCueSave && !job.sourceDeleted && job.mediaType === 'video';
      const updated = await api.updateJobSegments(authToken, job.id, {
        segments: payloadSegments,
        reburnMp4: canReburn,
      });
      setDetail(updated);
      syncCueDraftsFromSegments(updated.job.segments ?? []);
      onActionSuccess(
        canReburn
          ? `Saved ${updated.job.segmentCount} cues & re-burned MP4 for ${job.fileName}`
          : `Saved ${updated.job.segmentCount} cues and updated SRT/VTT/ASS outputs`,
      );
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'Failed to save subtitle cues');
    } finally {
      setSavingCues(false);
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

  const handleDownloadBundle = async () => {
    if (!job || zipBusy) return;
    setZipBusy(true);
    try {
      const stem = job.fileName.replace(/\.[^.]+$/, '');
      await api.downloadJobBundle(authToken, job.id, `${stem}_subnest.zip`);
      onActionSuccess(`Downloaded all outputs as ${stem}_subnest.zip`);
    } catch (err) {
      onActionError(err instanceof Error ? err.message : 'ZIP bundle export failed');
    } finally {
      setZipBusy(false);
    }
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prevState = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, cueDrafts]);
    setUndoStack((u) => u.slice(0, -1));
    setCueDrafts(prevState);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const nextState = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, cueDrafts]);
    setRedoStack((r) => r.slice(0, -1));
    setCueDrafts(nextState);
  };

  hotkeyRef.current = {
    save: () => {
      void handleSaveCues();
    },
    undo: handleUndo,
    redo: handleRedo,
    canSave: canEditCues && cuesDirty && !hasCueErrors && !savingCues,
    canEdit: canEditCues,
  };

  const handleAddCueAfter = (afterIdx: number) => {
    commitDraftMutation((prev) => {
      if (prev.length === 0) {
        return [
          { uid: makeCueUid(), index: 1, startRaw: '00:00:00.000', endRaw: '00:00:02.000', text: 'New subtitle cue' },
        ];
      }
      const ref = prev[afterIdx] ?? prev[prev.length - 1];
      const refEnd = parseCueTimestamp(ref.endRaw) ?? 0;
      const nextCue = afterIdx + 1 < prev.length ? prev[afterIdx + 1] : null;
      const nextStart = nextCue ? parseCueTimestamp(nextCue.startRaw) : null;
      const newStart = Math.round((refEnd + 0.05) * 1000) / 1000;
      const newEnd =
        nextStart !== null && nextStart > newStart + 0.4
          ? Math.min(Math.round((newStart + 2.0) * 1000) / 1000, Math.round((nextStart - 0.04) * 1000) / 1000)
          : Math.round((newStart + 2.0) * 1000) / 1000;
      const copy = [...prev];
      copy.splice(afterIdx + 1, 0, {
        uid: makeCueUid(),
        index: afterIdx + 2,
        startRaw: formatCueTimestamp(newStart),
        endRaw: formatCueTimestamp(newEnd),
        text: 'New subtitle cue',
      });
      return copy;
    });
  };

  const handleSplitCue = (uid: string) => {
    commitDraftMutation((prev) => {
      const idx = prev.findIndex((c) => c.uid === uid);
      if (idx === -1) return prev;
      const target = prev[idx];
      const start = parseCueTimestamp(target.startRaw);
      const end = parseCueTimestamp(target.endRaw);
      if (start === null || end === null || end - start < 0.4) return prev;
      const [partA, partB] = splitTextSmart(target.text);
      const ratio = Math.min(0.75, Math.max(0.25, partA.length / Math.max(1, partA.length + partB.length)));
      const mid = Math.round((start + (end - start) * ratio) * 1000) / 1000;
      const copy = [...prev];
      copy.splice(
        idx,
        1,
        {
          uid: makeCueUid(),
          index: idx + 1,
          startRaw: formatCueTimestamp(start),
          endRaw: formatCueTimestamp(Math.max(start + 0.2, mid - 0.02)),
          text: partA,
        },
        {
          uid: makeCueUid(),
          index: idx + 2,
          startRaw: formatCueTimestamp(Math.min(end - 0.2, mid + 0.02)),
          endRaw: formatCueTimestamp(end),
          text: partB,
        },
      );
      return copy;
    });
  };

  const handleMergeCueWithNext = (uid: string) => {
    commitDraftMutation((prev) => {
      const idx = prev.findIndex((c) => c.uid === uid);
      if (idx === -1 || idx >= prev.length - 1) return prev;
      const a = prev[idx];
      const b = prev[idx + 1];
      const copy = [...prev];
      copy.splice(idx, 2, {
        uid: makeCueUid(),
        index: idx + 1,
        startRaw: a.startRaw,
        endRaw: b.endRaw,
        text: `${a.text.trim()} ${b.text.trim()}`.trim(),
      });
      return copy;
    });
  };

  const handleDeleteCue = (uid: string) => {
    if (cueDrafts.length <= 1) return;
    commitDraftMutation((prev) => prev.filter((c) => c.uid !== uid));
  };

  const findMatchCount = (() => {
    if (!findText) return 0;
    const escaped = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, matchCase ? 'g' : 'gi');
    let total = 0;
    for (const d of cueDrafts) {
      const m = d.text.match(regex);
      if (m) total += m.length;
    }
    return total;
  })();

  const handleReplaceAll = () => {
    if (!findText || findMatchCount === 0) return;
    const escaped = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, matchCase ? 'g' : 'gi');
    const replacedCount = findMatchCount;
    commitDraftMutation((prev) =>
      prev.map((d) => ({ ...d, text: d.text.replace(regex, replaceText) })),
    );
    onActionSuccess(`Replaced ${replacedCount} match${replacedCount === 1 ? '' : 'es'} in draft cues.`);
  };

  const handleShiftAll = (deltaMs: number) => {
    const deltaSec = deltaMs / 1000;
    if (!Number.isFinite(deltaSec) || deltaSec === 0) return;
    commitDraftMutation((prev) =>
      prev.map((d) => {
        const s = parseCueTimestamp(d.startRaw);
        const e = parseCueTimestamp(d.endRaw);
        if (s === null || e === null) return d;
        const nextS = Math.max(0, Math.round((s + deltaSec) * 1000) / 1000);
        const nextE = Math.max(nextS + 0.1, Math.round((e + deltaSec) * 1000) / 1000);
        return {
          ...d,
          startRaw: formatCueTimestamp(nextS),
          endRaw: formatCueTimestamp(nextE),
        };
      }),
    );
    onActionSuccess(`Shifted all timestamps by ${deltaMs > 0 ? '+' : ''}${deltaMs} ms.`);
  };

  const handleAutoFixTiming = () => {
    if (cueDrafts.length === 0) return;
    let fixedOverlaps = 0;
    let extendedFast = 0;
    let splitFast = 0;

    commitDraftMutation((prev) => {
      const valid = prev
        .map((d) => ({
          uid: d.uid,
          start: Math.max(0, parseCueTimestamp(d.startRaw) ?? 0),
          end: parseCueTimestamp(d.endRaw) ?? 0,
          text: d.text.trim(),
        }))
        .filter((c) => c.text.length > 0)
        .sort((a, b) => a.start - b.start);

      const minDur = 0.6;
      const gap = 0.04;

      // Pass 1: resolve overlaps and minimum durations
      for (let i = 0; i < valid.length; i += 1) {
        if (valid[i].end <= valid[i].start) {
          valid[i].end = valid[i].start + minDur;
        }
        if (i > 0 && valid[i].start < valid[i - 1].end + gap) {
          const prevMid = valid[i - 1].end;
          const curStart = valid[i].start;
          const boundary = (prevMid + curStart) / 2;
          valid[i - 1].end = Math.max(valid[i - 1].start + 0.25, boundary - gap / 2);
          valid[i].start = valid[i - 1].end + gap;
          if (valid[i].end <= valid[i].start + 0.25) {
            valid[i].end = valid[i].start + minDur;
          }
          fixedOverlaps += 1;
        }
      }

      // Pass 2: extend fast cues into free gap, then split cues still > 22 CPS if long enough
      const result: Array<{ uid: string; start: number; end: number; text: string }> = [];
      for (let i = 0; i < valid.length; i += 1) {
        const cur = valid[i];
        const nextStart = i + 1 < valid.length ? valid[i + 1].start : cur.start + 10;
        const maxEnd = Math.max(cur.end, nextStart - gap);
        let dur = cur.end - cur.start;
        const cps = cur.text.length / Math.max(0.05, dur);

        if (cps > 20 && maxEnd > cur.end) {
          const targetDur = Math.max(minDur, cur.text.length / 19);
          const nextEnd = Math.min(maxEnd, cur.start + targetDur);
          if (nextEnd > cur.end + 0.02) {
            cur.end = nextEnd;
            dur = cur.end - cur.start;
            extendedFast += 1;
          }
        }

        const finalCps = cur.text.length / Math.max(0.05, dur);
        if (finalCps > 22 && cur.text.length > 36 && dur >= 1.2) {
          const [partA, partB] = splitTextSmart(cur.text);
          const ratio = Math.min(0.7, Math.max(0.3, partA.length / Math.max(1, partA.length + partB.length)));
          const mid = cur.start + dur * ratio;
          result.push(
            { uid: makeCueUid(), start: cur.start, end: mid - 0.02, text: partA },
            { uid: makeCueUid(), start: mid + 0.02, end: cur.end, text: partB },
          );
          splitFast += 1;
        } else {
          result.push(cur);
        }
      }

      return result.map((c, idx) => ({
        uid: c.uid,
        index: idx + 1,
        startRaw: formatCueTimestamp(Math.round(c.start * 1000) / 1000),
        endRaw: formatCueTimestamp(Math.round(c.end * 1000) / 1000),
        text: c.text,
      }));
    });

    const summary = [
      fixedOverlaps ? `${fixedOverlaps} overlap${fixedOverlaps === 1 ? '' : 's'} cleared` : '',
      extendedFast ? `${extendedFast} fast cue${extendedFast === 1 ? '' : 's'} extended` : '',
      splitFast ? `${splitFast} long cue${splitFast === 1 ? '' : 's'} split` : '',
    ]
      .filter(Boolean)
      .join(', ');
    onActionSuccess(
      summary ? `Auto-fixed timing: ${summary}. Save Cues to apply.` : 'Timings look clean — no overlaps or fast cues found.',
    );
  };

  const handleCleanFillers = () => {
    if (cueDrafts.length === 0) return;
    let removedCount = 0;
    let cleanedLines = 0;
    const fillerRegex = /\b(?:um+|uh+|er+|ah+|hmm+|eh+)\b[\s,]*/gi;

    commitDraftMutation((prev) => {
      const next: CueDraftRow[] = [];
      for (const row of prev) {
        const matches = row.text.match(fillerRegex);
        if (matches) removedCount += matches.length;
        let updated = row.text
          .replace(fillerRegex, ' ')
          .replace(/\s{2,}/g, ' ')
          .replace(/\s+([,.;:!?])/g, '$1')
          .replace(/^[,;\s]+/, '')
          .trim();
        if (updated.length > 0) {
          // Capitalize sentence start after leading filler removal
          if (updated !== row.text && /^[a-z]/.test(updated)) {
            updated = updated.charAt(0).toUpperCase() + updated.slice(1);
          }
          if (updated !== row.text) cleanedLines += 1;
          next.push({ ...row, text: updated });
        } else if (row.text.trim().length > 0) {
          cleanedLines += 1;
        }
      }
      return next.length > 0 ? next : prev;
    });

    onActionSuccess(
      removedCount > 0 || cleanedLines > 0
        ? `Removed ${removedCount} filler word${removedCount === 1 ? '' : 's'} across ${cleanedLines} cue${cleanedLines === 1 ? '' : 's'}. Save Cues to apply.`
        : 'No filler words or punctuation issues found.',
    );
  };

  const handleRetry = async (modelOverride?: WhisperModelId, taskOverride?: WhisperTask) => {
    if (!job || busy) return;
    const requestedModel = modelOverride ?? rerunModel;
    if (!registeredModels.some((m) => m.id === requestedModel)) {
      onActionError(`Selected Whisper model "${requestedModel}" is no longer registered. Please choose another model.`);
      return;
    }
    setBusy(true);
    try {
      const res = await api.retryJob(authToken, job.id, {
        model: requestedModel,
        ...(taskOverride ? { task: taskOverride } : {}),
      });
      if (res.job.model !== requestedModel) {
        onActionError(
          `Backend queued job with "${res.job.model}" instead of "${requestedModel}". Refresh state and try again.`,
        );
        return;
      }
      const modelLabel =
        registeredModels.find((m) => m.id === res.job.model)?.shortLabel ??
        res.job.model;
      onActionSuccess(
        `Re-queued ${job.fileName} with ${modelLabel} (${taskOverride === 'translate' ? 'translate → EN' : 'transcribe'})`,
      );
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
      className="sn-backdrop-in fixed inset-0 z-50 flex justify-end bg-[#0F172A]/30 backdrop-blur-[1px] dark:bg-black/60"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inspector-title"
    >
      <div className="fixed inset-0" onClick={onClose} />
      <div className="sn-drawer-right-in relative z-10 flex h-[100dvh] w-full flex-col bg-[#FFFFFF] shadow-xl sm:max-w-2xl sm:border-l sm:border-[#E2E8F0] dark:bg-[#0F172A] sm:dark:border-[#1E293B]">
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
                <span
                  className="font-mono tabular-nums"
                  title={job.model}
                >
                  {registeredModels.find((m) => m.id === job.model)?.shortLabel ?? job.model}
                </span>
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
                    <button
                      type="button"
                      onClick={handleDownloadBundle}
                      disabled={zipBusy}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#0F172A] px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-40 dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      {zipBusy ? 'Zipping...' : 'All (.zip)'}
                    </button>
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

            {/* Synced Audio/Video Preview with Live Captions */}
            {!job.sourceDeleted && (
              <SyncedMediaPreview
                mediaUrl={mediaUrl}
                mediaType={job.mediaType}
                loading={mediaLoading}
                error={mediaError}
                segments={livePreviewSegments}
                style={restyleOpen ? styleDraft : sanitizeSubtitleStyle(job.subtitleStyle, DEFAULT_SUBTITLE_STYLE)}
                currentTime={playbackTime}
                seekRequest={seekRequest}
                onTimeUpdate={setPlaybackTime}
              />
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

                    {/* Export Aspect Ratio & Quality Presets (when burning MP4) */}
                    {!job.sourceDeleted && job.mediaType === 'video' && reburnMp4 && (
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="export-aspect"
                            className="mb-1 block text-[11px] font-medium text-[#475569] dark:text-[#CBD5E1]"
                          >
                            Export Frame Ratio
                          </label>
                          <select
                            id="export-aspect"
                            value={exportAspect}
                            onChange={(e) => setExportAspect(e.target.value as VideoExportAspect)}
                            className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC]"
                          >
                            <option value="source">Original Source Ratio</option>
                            <option value="16:9">16:9 Landscape (YouTube · Native Res)</option>
                            <option value="9:16">9:16 Vertical (Reels / Shorts)</option>
                            <option value="1:1">1:1 Square (Social Feed)</option>
                          </select>
                        </div>
                        <div>
                          <label
                            htmlFor="export-quality"
                            className="mb-1 block text-[11px] font-medium text-[#475569] dark:text-[#CBD5E1]"
                          >
                            Video Quality (H.264 CRF)
                          </label>
                          <select
                            id="export-quality"
                            value={exportQuality}
                            onChange={(e) => setExportQuality(e.target.value as VideoExportQuality)}
                            className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC]"
                          >
                            {VIDEO_QUALITY_OPTIONS.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    )}
                    {reburnMp4 && !job.sourceDeleted && job.mediaType === 'video' && (
                      <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                        Preserves native resolution, 10-bit depth, color tags &amp; original audio stream copy (256k AAC fallback).
                      </p>
                    )}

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
                  <div className="mb-3 space-y-2">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <div className="relative flex-1">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
                        <input
                          type="text"
                          value={cueQuery}
                          onChange={(e) => setCueQuery(e.target.value)}
                          placeholder="Filter transcript cues..."
                          className="min-h-[38px] w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] py-1.5 pl-8 pr-3 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
                        />
                      </div>
                      {(timingStats.fastCount > 0 || timingStats.overlapCount > 0) && (
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-[#B45309] dark:text-[#FBBF24]">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          {timingStats.fastCount > 0 && (
                            <span>{timingStats.fastCount} fast (&gt;20 CPS)</span>
                          )}
                          {timingStats.overlapCount > 0 && (
                            <span>{timingStats.overlapCount} overlap</span>
                          )}
                        </div>
                      )}
                    </div>

                    <WaveformTimeline
                      mediaUrl={mediaUrl}
                      cues={timelineCues}
                      durationSec={job.durationSec}
                      currentTime={playbackTime}
                      editable={canEditCues}
                      onSeek={(t) => setSeekRequest((prev) => ({ time: t, seq: (prev?.seq ?? 0) + 1 }))}
                      onResizeCue={handleTimelineResizeCue}
                    />

                    {canEditCues && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={handleAutoFixTiming}
                          title="Clear overlaps, extend fast cues into free gaps, and split overly dense lines"
                          className="inline-flex items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-[11px] font-medium text-[#1D4ED8] transition-colors hover:bg-[#DBEAFE] dark:border-[#1E3A8A] dark:bg-[#1E3A5F]/50 dark:text-[#93C5FD] dark:hover:bg-[#1E3A5F]/80"
                        >
                          <Sparkles className="h-3 w-3" />
                          Auto-Fix Timing
                        </button>
                        <button
                          type="button"
                          onClick={handleCleanFillers}
                          title="Remove hesitation fillers (um, uh, er, ah, hmm) and tidy punctuation"
                          className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-medium text-[#334155] transition-colors hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                        >
                          Clean Fillers
                        </button>
                        <button
                          type="button"
                          onClick={() => setFindOpen((v) => !v)}
                          className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            findOpen
                              ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#3B82F6] dark:bg-[#1E3A5F]/50 dark:text-[#93C5FD]'
                              : 'border-[#CBD5E1] bg-[#FFFFFF] text-[#334155] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]'
                          }`}
                        >
                          <Replace className="h-3 w-3" />
                          Find &amp; Replace
                        </button>
                        <button
                          type="button"
                          onClick={() => setShiftOpen((v) => !v)}
                          className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            shiftOpen
                              ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#3B82F6] dark:bg-[#1E3A5F]/50 dark:text-[#93C5FD]'
                              : 'border-[#CBD5E1] bg-[#FFFFFF] text-[#334155] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]'
                          }`}
                        >
                          <Clock className="h-3 w-3" />
                          Shift Time
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddCueAfter(cueDrafts.length - 1)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-medium text-[#334155] transition-colors hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                        >
                          <Plus className="h-3 w-3" />
                          Add Cue
                        </button>
                        <div className="ml-auto inline-flex items-center gap-1.5">
                          <span className="hidden font-mono text-[10px] text-[#64748B] sm:inline dark:text-[#94A3B8]">
                            Ctrl+S save · Z/Y undo
                          </span>
                          <button
                            type="button"
                            onClick={handleUndo}
                            disabled={undoStack.length === 0}
                            title="Undo last edit (Ctrl/Cmd+Z)"
                            aria-label="Undo last cue edit"
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#CBD5E1] bg-[#FFFFFF] text-[#334155] hover:bg-[#F1F5F9] disabled:opacity-35 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                          >
                            <Undo2 className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={handleRedo}
                            disabled={redoStack.length === 0}
                            title="Redo edit (Ctrl/Cmd+Shift+Z)"
                            aria-label="Redo cue edit"
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#CBD5E1] bg-[#FFFFFF] text-[#334155] hover:bg-[#F1F5F9] disabled:opacity-35 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                          >
                            <Redo2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    )}

                    {canEditCues && findOpen && (
                      <div className="flex flex-wrap items-center gap-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-xs dark:border-[#1E293B] dark:bg-[#0B1120]">
                        <input
                          type="text"
                          value={findText}
                          onChange={(e) => setFindText(e.target.value)}
                          placeholder="Find text..."
                          className="min-w-[120px] flex-1 rounded border border-[#CBD5E1] bg-[#FFFFFF] px-2 py-1 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F8FAFC]"
                        />
                        <input
                          type="text"
                          value={replaceText}
                          onChange={(e) => setReplaceText(e.target.value)}
                          placeholder="Replace with..."
                          className="min-w-[120px] flex-1 rounded border border-[#CBD5E1] bg-[#FFFFFF] px-2 py-1 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F8FAFC]"
                        />
                        <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[#475569] dark:text-[#CBD5E1]">
                          <input
                            type="checkbox"
                            checked={matchCase}
                            onChange={(e) => setMatchCase(e.target.checked)}
                            className="h-3 w-3 rounded accent-[#2563EB]"
                          />
                          Aa
                        </label>
                        <button
                          type="button"
                          onClick={handleReplaceAll}
                          disabled={!findText || findMatchCount === 0}
                          className="whitespace-nowrap rounded bg-[#0F172A] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#1E293B] disabled:opacity-40 dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]"
                        >
                          Replace All ({findMatchCount})
                        </button>
                      </div>
                    )}

                    {canEditCues && shiftOpen && (
                      <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-[11px] dark:border-[#1E293B] dark:bg-[#0B1120]">
                        <span className="mr-1 font-medium text-[#475569] dark:text-[#CBD5E1]">
                          Shift all cues:
                        </span>
                        {[-500, -100, 100, 500].map((ms) => (
                          <button
                            key={ms}
                            type="button"
                            onClick={() => handleShiftAll(ms)}
                            className="rounded border border-[#CBD5E1] bg-[#FFFFFF] px-2 py-1 font-mono font-medium text-[#334155] hover:bg-[#F1F5F9] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                          >
                            {ms > 0 ? `+${ms}` : ms}ms
                          </button>
                        ))}
                        <input
                          type="number"
                          aria-label="Custom shift milliseconds"
                          value={customShiftMs}
                          onChange={(e) => setCustomShiftMs(e.target.value)}
                          className="ml-1 w-20 rounded border border-[#CBD5E1] bg-[#FFFFFF] px-2 py-1 font-mono text-[11px] text-[#0F172A] dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F8FAFC]"
                        />
                        <button
                          type="button"
                          onClick={() => handleShiftAll(Number(customShiftMs) || 0)}
                          className="rounded bg-[#0F172A] px-2 py-1 font-medium text-white hover:bg-[#1E293B] dark:bg-[#F8FAFC] dark:text-[#0F172A]"
                        >
                          Apply ms
                        </button>
                      </div>
                    )}
                  </div>

                  {canEditCues && cuesDirty && (
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-xs dark:border-[#1E3A8A] dark:bg-[#1E3A5F]/40">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="font-medium text-[#1D4ED8] dark:text-[#93C5FD]">
                          {hasCueErrors
                            ? 'Fix invalid timestamps or empty cues before saving'
                            : 'Unsaved cue edits'}
                        </span>
                        {!job.sourceDeleted && job.mediaType === 'video' && (
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#334155] dark:text-[#CBD5E1]">
                            <input
                              type="checkbox"
                              checked={reburnOnCueSave}
                              onChange={(e) => setReburnOnCueSave(e.target.checked)}
                              className="h-3.5 w-3.5 rounded accent-[#2563EB]"
                            />
                            Re-burn MP4
                          </label>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => syncCueDraftsFromSegments(segments)}
                          disabled={savingCues}
                          className="rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-medium text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-40 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                        >
                          Discard
                        </button>
                        <button
                          type="button"
                          onClick={handleSaveCues}
                          disabled={savingCues || hasCueErrors}
                          className="inline-flex items-center gap-1 rounded-md bg-[#2563EB] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Save className="h-3 w-3" />
                          {savingCues ? 'Saving...' : 'Save Cues'}
                        </button>
                      </div>
                    </div>
                  )}

                  {filteredDrafts.length === 0 ? (
                    <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-8 text-center text-xs text-[#64748B] dark:border-[#1E293B] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                      {segments.length === 0
                        ? 'No subtitle cues generated for this job yet.'
                        : 'No cues match your search filter.'}
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E2E8F0] rounded-md border border-[#E2E8F0] dark:divide-[#1E293B] dark:border-[#1E293B]">
                      {filteredDrafts.map((seg) => {
                        const isPlayingCue =
                          Boolean(mediaUrl) &&
                          seg.start !== null &&
                          seg.end !== null &&
                          playbackTime >= seg.start &&
                          playbackTime <= seg.end;
                        const rowInvalid = !seg.validRange || seg.invalidText;
                        const cpsTone =
                          seg.cps > 25
                            ? 'text-[#DC2626] dark:text-[#F87171]'
                            : seg.cps > 20
                              ? 'text-[#B45309] dark:text-[#FBBF24]'
                              : 'text-[#64748B] dark:text-[#94A3B8]';

                        const origIdx = cueDrafts.findIndex((c) => c.uid === seg.uid);
                        return (
                          <div
                            key={seg.uid}
                            className={`space-y-1.5 px-3 py-2.5 text-xs transition-colors ${
                              rowInvalid
                                ? 'bg-[#FEF2F2]/70 dark:bg-[#450A0A]/30'
                                : isPlayingCue
                                  ? 'bg-[#EFF6FF] dark:bg-[#1E3A5F]/40'
                                  : 'hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/40'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                {mediaUrl && seg.start !== null && (
                                  <button
                                    type="button"
                                    title={`Seek player to ${seg.startRaw}`}
                                    aria-label={`Play cue ${seg.index}`}
                                    onClick={() =>
                                      setSeekRequest({
                                        time: seg.start as number,
                                        seq: Date.now(),
                                      })
                                    }
                                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#CBD5E1] bg-[#FFFFFF] text-[#475569] transition-colors hover:border-[#2563EB] hover:text-[#2563EB] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:border-[#60A5FA] dark:hover:text-[#60A5FA]"
                                  >
                                    <Play className="h-3 w-3" />
                                  </button>
                                )}
                                <span className="font-mono text-[11px] font-medium text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                                  #{seg.index}
                                </span>
                                {canEditCues ? (
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="text"
                                      aria-label={`Cue ${seg.index} start time`}
                                      value={seg.startRaw}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setCueDrafts((prev) =>
                                          prev.map((item) =>
                                            item.uid === seg.uid
                                              ? { ...item, startRaw: val }
                                              : item,
                                          ),
                                        );
                                      }}
                                      className="w-[96px] rounded border border-[#CBD5E1] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[11px] text-[#0F172A] tabular-nums focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
                                    />
                                    <span className="text-[#94A3B8]">→</span>
                                    <input
                                      type="text"
                                      aria-label={`Cue ${seg.index} end time`}
                                      value={seg.endRaw}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setCueDrafts((prev) =>
                                          prev.map((item) =>
                                            item.uid === seg.uid
                                              ? { ...item, endRaw: val }
                                              : item,
                                          ),
                                        );
                                      }}
                                      className="w-[96px] rounded border border-[#CBD5E1] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[11px] text-[#0F172A] tabular-nums focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
                                    />
                                  </div>
                                ) : (
                                  <span className="font-mono text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                                    {seg.startRaw} → {seg.endRaw}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5 font-mono text-[10px] tabular-nums">
                                {seg.overlapsPrev && (
                                  <span className="font-sans font-semibold text-[#B45309] dark:text-[#FBBF24]">
                                    Overlap
                                  </span>
                                )}
                                {seg.validRange && (
                                  <>
                                    <span className="text-[#64748B] dark:text-[#94A3B8]">
                                      {seg.duration.toFixed(1)}s
                                    </span>
                                    <span className={`font-medium ${cpsTone}`}>
                                      {seg.cps.toFixed(0)} CPS
                                    </span>
                                  </>
                                )}
                                {canEditCues && (
                                  <div className="ml-1 inline-flex items-center gap-0.5">
                                    <button
                                      type="button"
                                      title="Split cue in half"
                                      aria-label={`Split cue ${seg.index}`}
                                      onClick={() => handleSplitCue(seg.uid)}
                                      disabled={!seg.validRange || seg.duration < 0.4}
                                      className="flex h-5 w-5 items-center justify-center rounded text-[#64748B] hover:bg-[#E2E8F0] hover:text-[#0F172A] disabled:opacity-30 dark:text-[#94A3B8] dark:hover:bg-[#334155] dark:hover:text-[#F8FAFC]"
                                    >
                                      <Scissors className="h-3 w-3" />
                                    </button>
                                    <button
                                      type="button"
                                      title="Merge with next cue"
                                      aria-label={`Merge cue ${seg.index} with next`}
                                      onClick={() => handleMergeCueWithNext(seg.uid)}
                                      disabled={origIdx < 0 || origIdx >= cueDrafts.length - 1}
                                      className="flex h-5 w-5 items-center justify-center rounded text-[#64748B] hover:bg-[#E2E8F0] hover:text-[#0F172A] disabled:opacity-30 dark:text-[#94A3B8] dark:hover:bg-[#334155] dark:hover:text-[#F8FAFC]"
                                    >
                                      <Merge className="h-3 w-3" />
                                    </button>
                                    <button
                                      type="button"
                                      title="Insert cue after"
                                      aria-label={`Insert cue after ${seg.index}`}
                                      onClick={() => handleAddCueAfter(origIdx)}
                                      className="flex h-5 w-5 items-center justify-center rounded text-[#64748B] hover:bg-[#E2E8F0] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#334155] dark:hover:text-[#F8FAFC]"
                                    >
                                      <Plus className="h-3 w-3" />
                                    </button>
                                    <button
                                      type="button"
                                      title="Delete cue"
                                      aria-label={`Delete cue ${seg.index}`}
                                      onClick={() => handleDeleteCue(seg.uid)}
                                      disabled={cueDrafts.length <= 1}
                                      className="flex h-5 w-5 items-center justify-center rounded text-[#64748B] hover:bg-[#FEE2E2] hover:text-[#DC2626] disabled:opacity-30 dark:text-[#94A3B8] dark:hover:bg-[#450A0A] dark:hover:text-[#F87171]"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>

                            {canEditCues ? (
                              <textarea
                                aria-label={`Cue ${seg.index} text`}
                                rows={seg.text.length > 72 ? 2 : 1}
                                value={seg.text}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setCueDrafts((prev) =>
                                    prev.map((item) =>
                                      item.uid === seg.uid ? { ...item, text: val } : item,
                                    ),
                                  );
                                }}
                                className="w-full resize-y rounded border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs leading-relaxed text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9] dark:focus:border-[#60A5FA]"
                              />
                            ) : (
                              <p className="break-words leading-relaxed text-[#0F172A] dark:text-[#F1F5F9]">
                                {seg.text}
                              </p>
                            )}
                          </div>
                        );
                      })}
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
              <div className="min-w-0 text-xs text-[#64748B] dark:text-[#94A3B8]">
                <p>
                  {job.sourceDeleted
                    ? 'Raw source media purged after processing'
                    : 'Source media preserved on local disk'}
                </p>
                {!job.sourceDeleted && (() => {
                  const selectedStatus = modelStatusById.get(rerunModel);
                  if (!selectedStatus) return null;
                  const disp = getModelStatusDisplay(selectedStatus);
                  return (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${disp.dotClass}`} />
                      <span className={`font-medium ${disp.textClass}`}>
                        {selectedStatus.shortLabel}: {disp.label}
                      </span>
                      {selectedStatus.statusDetail && selectedStatus.status === 'downloading' && (
                        <span className="truncate font-mono text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                          ({selectedStatus.statusDetail})
                        </span>
                      )}
                      {selectedStatus.status === 'error' && selectedStatus.lastError && (
                        <span className="truncate text-[#DC2626] dark:text-[#F87171]" title={selectedStatus.lastError}>
                          · {selectedStatus.lastError}
                        </span>
                      )}
                    </div>
                  );
                })()}
                {!job.sourceDeleted && rerunTask === 'translate' && isTinyAsrModelId(rerunModel) && (
                  <p className="mt-1 text-[11px] text-[#D97706] dark:text-[#FBBF24]">
                    TinyASR transcribes in the spoken language; pick a Whisper model for English translation.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!job.sourceDeleted && (
                  <div className="flex flex-1 flex-wrap items-center gap-1.5 sm:flex-initial">
                    <select
                      aria-label="Re-run model"
                      value={rerunModel}
                      onChange={(e) => setRerunModel(e.target.value as WhisperModelId)}
                      className="min-h-[38px] flex-1 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none sm:min-h-0 sm:flex-initial dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
                    >
                      {registeredModels.map((m) => {
                        const disp = getModelStatusDisplay(modelStatusById.get(m.id));
                        return (
                          <option key={m.id} value={m.id}>
                            {m.shortLabel}{disp.compactSuffix}
                          </option>
                        );
                      })}
                    </select>
                    <select
                      aria-label="Re-run task"
                      value={rerunTask}
                      onChange={(e) => setRerunTask(e.target.value as WhisperTask)}
                      className="min-h-[38px] rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
                    >
                      <option value="transcribe">Transcribe</option>
                      <option value="translate">Translate → EN</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => handleRetry(rerunModel, rerunTask)}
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
