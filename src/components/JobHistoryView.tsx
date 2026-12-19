import { useEffect, useMemo, useState } from 'react';
import { Archive, Download, Eye, RotateCcw, Search, Trash2, Upload, X } from 'lucide-react';
import type { JobRecord } from '../shared/types.ts';
import { api } from '../lib/api.ts';
import {
  formatBytes,
  formatDuration,
  formatRelativeTime,
  statusLabel,
  statusTextColor,
} from '../lib/formatters.ts';
import { PipMascot } from './PipMascot.tsx';

interface JobHistoryViewProps {
  jobs: JobRecord[];
  authToken: string | null;
  onInspectJob: (id: string) => void;
  onOpenUpload: () => void;
  onToast: (tone: 'info' | 'success' | 'error', msg: string) => void;
}

type HistoryFilter = 'all' | 'completed' | 'failed' | 'canceled';

export function JobHistoryView({
  jobs,
  authToken,
  onInspectJob,
  onOpenUpload,
  onToast,
}: JobHistoryViewProps) {
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState<'retry' | 'zip' | 'delete' | null>(null);

  const historicalJobs = useMemo(
    () =>
      jobs.filter(
        (j) => j.status === 'completed' || j.status === 'failed' || j.status === 'canceled',
      ),
    [jobs],
  );

  const counts = useMemo(
    () => ({
      all: historicalJobs.length,
      completed: historicalJobs.filter((j) => j.status === 'completed').length,
      failed: historicalJobs.filter((j) => j.status === 'failed').length,
      canceled: historicalJobs.filter((j) => j.status === 'canceled').length,
    }),
    [historicalJobs],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return historicalJobs.filter((job) => {
      if (filter !== 'all' && job.status !== filter) return false;
      if (!q) return true;
      return (
        job.fileName.toLowerCase().includes(q) ||
        job.senderName.toLowerCase().includes(q) ||
        job.model.toLowerCase().includes(q)
      );
    });
  }, [historicalJobs, filter, query]);

  useEffect(() => {
    const validIds = new Set(historicalJobs.map((j) => j.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [historicalJobs]);

  const visibleIds = useMemo(() => filtered.map((j) => j.id), [filtered]);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
  const someVisibleSelected =
    visibleIds.some((id) => selectedIds.has(id)) && !allVisibleSelected;

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const id of visibleIds) next.delete(id);
      } else {
        for (const id of visibleIds) next.add(id);
      }
      return next;
    });
  };

  const handleBulkRetry = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0 || bulkBusy) return;
    setBulkBusy('retry');
    try {
      const res = await api.bulkRetryJobs(authToken, ids);
      onToast(
        'success',
        `Re-queued ${res.retried} job${res.retried === 1 ? '' : 's'}${res.skipped > 0 ? ` (${res.skipped} skipped)` : ''}.`,
      );
      setSelectedIds(new Set());
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Bulk retry failed');
    } finally {
      setBulkBusy(null);
    }
  };

  const handleBulkZip = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0 || bulkBusy) return;
    setBulkBusy('zip');
    try {
      await api.downloadBulkZip(authToken, ids);
      onToast('success', `Downloaded ZIP bundle for ${ids.length} job${ids.length === 1 ? '' : 's'}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Batch ZIP download failed');
    } finally {
      setBulkBusy(null);
    }
  };

  const handleBulkDelete = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0 || bulkBusy) return;
    setBulkBusy('delete');
    try {
      const res = await api.bulkDeleteJobs(authToken, ids);
      onToast('info', `Deleted ${res.removed} job${res.removed === 1 ? '' : 's'}.`);
      setSelectedIds(new Set());
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Bulk delete failed');
    } finally {
      setBulkBusy(null);
    }
  };

  const handleQuickDownloadSrt = async (job: JobRecord) => {
    const srtOut = job.outputs.find((o) => o.format === 'srt') ?? job.outputs[0];
    if (!srtOut) return;
    try {
      await api.downloadJobOutput(authToken, job.id, srtOut.format, srtOut.fileName);
      onToast('success', `Downloaded ${srtOut.fileName}`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Download failed');
    }
  };

  const handleRetry = async (job: JobRecord) => {
    setBusyId(job.id);
    try {
      await api.retryJob(authToken, job.id);
      onToast('success', `Re-queued ${job.fileName}`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not retry job');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (job: JobRecord) => {
    setBusyId(job.id);
    try {
      await api.deleteJob(authToken, job.id);
      onToast('info', `Deleted ${job.fileName}`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setBusyId(null);
    }
  };

  const handleClearAll = async () => {
    if (historicalJobs.length === 0 || clearing) return;
    setClearing(true);
    try {
      const res = await api.clearHistory(authToken);
      onToast('info', `Cleared ${res.removed} job record${res.removed === 1 ? '' : 's'}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to clear history');
    } finally {
      setClearing(false);
    }
  };

  return (
    <section className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 border-b border-[#E2E8F0] px-4 py-3.5 sm:px-5 lg:flex-row lg:items-center lg:justify-between dark:border-[#1E293B]">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
          <div className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto rounded-md bg-[#F1F5F9] p-1 dark:bg-[#1E293B]">
            {(['all', 'completed', 'failed', 'canceled'] as HistoryFilter[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`min-h-[34px] shrink-0 whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors sm:min-h-0 ${
                  filter === key
                    ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs dark:bg-[#0F172A] dark:text-[#F8FAFC]'
                    : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                }`}
              >
                {key === 'all' ? 'All' : key.charAt(0).toUpperCase() + key.slice(1)}{' '}
                <span className="font-mono text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                  {counts[key]}
                </span>
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-60">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search filename, sender, model..."
              className="min-h-[40px] w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] py-1.5 pl-8 pr-3 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={handleClearAll}
          disabled={historicalJobs.length === 0 || clearing}
          className="inline-flex min-h-[38px] items-center justify-center gap-1.5 self-start whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#475569] transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A] disabled:opacity-40 sm:min-h-0 lg:self-auto dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155] dark:hover:text-[#F8FAFC]"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Clear History
        </button>
      </div>

      {/* Contextual Bulk Action Bar */}
      {selectedIds.size > 0 && (
        <div className="sn-banner-in flex flex-wrap items-center justify-between gap-2.5 border-b border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2.5 sm:px-5 dark:border-[#1E3A8A] dark:bg-[#1E3A5F]/50">
          <div className="flex items-center gap-2 text-xs font-medium text-[#1D4ED8] dark:text-[#93C5FD]">
            <span className="font-mono tabular-nums">{selectedIds.size}</span>
            <span>selected</span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="ml-1 inline-flex items-center gap-0.5 text-[11px] font-medium text-[#475569] hover:text-[#0F172A] dark:text-[#CBD5E1] dark:hover:text-[#FFFFFF]"
            >
              <X className="h-3 w-3" />
              Clear
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleBulkRetry()}
              disabled={bulkBusy !== null}
              className="inline-flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#0F172A] transition-colors hover:bg-[#F8FAFC] disabled:opacity-40 sm:min-h-0 dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9] dark:hover:bg-[#1E293B]"
            >
              <RotateCcw className="h-3 w-3" />
              {bulkBusy === 'retry' ? 'Retrying...' : 'Retry Selected'}
            </button>
            <button
              type="button"
              onClick={() => void handleBulkZip()}
              disabled={bulkBusy !== null}
              className="inline-flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#0F172A] transition-colors hover:bg-[#F8FAFC] disabled:opacity-40 sm:min-h-0 dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9] dark:hover:bg-[#1E293B]"
            >
              <Archive className="h-3 w-3" />
              {bulkBusy === 'zip' ? 'Zipping...' : 'Download ZIP'}
            </button>
            <button
              type="button"
              onClick={() => void handleBulkDelete()}
              disabled={bulkBusy !== null}
              className="inline-flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-md border border-[#FECACA] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#B91C1C] transition-colors hover:bg-[#FEF2F2] disabled:opacity-40 sm:min-h-0 dark:border-[#7F1D1D] dark:bg-[#0F172A] dark:text-[#F87171] dark:hover:bg-[#450A0A]"
            >
              <Trash2 className="h-3 w-3" />
              {bulkBusy === 'delete' ? 'Deleting...' : 'Delete Selected'}
            </button>
          </div>
        </div>
      )}

      {/* Cards (Mobile), Table (Tablet/Desktop), or Empty State */}
      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-4 py-14 text-center sm:px-6">
          <PipMascot
            mood={historicalJobs.length === 0 ? 'sleepy' : 'idle'}
            size="md"
            className="mb-2.5"
          />
          <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
            {historicalJobs.length === 0 ? 'No transcription history yet' : 'No matching jobs'}
          </p>
          <p className="mt-1 max-w-sm text-xs text-[#64748B] dark:text-[#94A3B8]">
            {historicalJobs.length === 0
              ? 'Completed, failed, and canceled local Whisper jobs will be archived here for inspection and subtitle download.'
              : 'Adjust your status filter or search query to see other historical jobs.'}
          </p>
          {historicalJobs.length === 0 && (
            <button
              type="button"
              onClick={onOpenUpload}
              className="mt-4 inline-flex min-h-[42px] items-center gap-1.5 whitespace-nowrap rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E293B] sm:min-h-0 dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload Media
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Mobile Stacked Job Cards (< 768px) */}
          <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2 text-xs text-[#475569] md:hidden dark:border-[#1E293B] dark:bg-[#1E293B]/60 dark:text-[#CBD5E1]">
            <input
              type="checkbox"
              checked={allVisibleSelected}
              ref={(el) => {
                if (el) el.indeterminate = someVisibleSelected;
              }}
              onChange={toggleSelectAllVisible}
              aria-label="Select all visible jobs"
              className="h-4 w-4 rounded border-[#CBD5E1] accent-[#2563EB]"
            />
            <span>Select all visible ({filtered.length})</span>
          </div>
          <div className="divide-y divide-[#E2E8F0] md:hidden dark:divide-[#1E293B]">
            {filtered.map((job, idx) => (
              <div
                key={job.id}
                className={`${idx < 8 ? `sn-stagger-${idx} ` : ''}space-y-2.5 px-4 py-3.5 text-xs ${
                  selectedIds.has(job.id) ? 'bg-[#EFF6FF]/60 dark:bg-[#1E3A5F]/25' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(job.id)}
                      onChange={() => toggleSelectId(job.id)}
                      aria-label={`Select ${job.fileName}`}
                      className="h-4 w-4 shrink-0 rounded border-[#CBD5E1] accent-[#2563EB]"
                    />
                    <button
                      type="button"
                      onClick={() => onInspectJob(job.id)}
                      className="min-w-0 flex-1 truncate text-left text-sm font-medium text-[#0F172A] transition-colors hover:text-[#2563EB] dark:text-[#F8FAFC] dark:hover:text-[#60A5FA]"
                    >
                      {job.fileName}
                    </button>
                  </div>
                  <span className={`shrink-0 font-medium ${statusTextColor(job.status)}`}>
                    {statusLabel(job.status)}
                  </span>
                </div>

                {job.errorMessage && (
                  <p className="break-words text-[11px] text-[#DC2626] dark:text-[#F87171]">
                    {job.errorMessage}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  <span>{job.source === 'telegram' ? job.senderName : 'Local Upload'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-[#334155] dark:text-[#CBD5E1]">{job.model}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{formatDuration(job.durationSec)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{job.segmentCount} cues</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{formatBytes(job.fileSizeBytes)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatRelativeTime(job.completedAt ?? job.createdAt)}</span>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => onInspectJob(job.id)}
                    className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#0F172A] transition-colors hover:bg-[#F1F5F9] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
                  >
                    <Eye className="h-3.5 w-3.5 text-[#475569] dark:text-[#94A3B8]" />
                    Inspect
                  </button>
                  {job.outputs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleQuickDownloadSrt(job)}
                      className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:bg-[#F1F5F9] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      SRT
                    </button>
                  )}
                  {!job.sourceDeleted && job.status !== 'completed' && (
                    <button
                      type="button"
                      onClick={() => handleRetry(job)}
                      disabled={busyId === job.id}
                      className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:bg-[#F1F5F9] disabled:opacity-40 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Retry
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDelete(job)}
                    disabled={busyId === job.id}
                    className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-md border border-[#E2E8F0] text-[#64748B] transition-colors hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#DC2626] disabled:opacity-40 dark:border-[#334155] dark:text-[#94A3B8] dark:hover:border-[#7F1D1D] dark:hover:bg-[#450A0A] dark:hover:text-[#F87171]"
                    aria-label={`Delete ${job.fileName}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Tablet & Desktop Dense Table (>= 768px) */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B] dark:border-[#1E293B] dark:bg-[#1E293B]/60 dark:text-[#94A3B8]">
                  <th className="w-10 py-2.5 pl-5 pr-2">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = someVisibleSelected;
                      }}
                      onChange={toggleSelectAllVisible}
                      aria-label="Select all visible jobs"
                      className="h-4 w-4 rounded border-[#CBD5E1] accent-[#2563EB]"
                    />
                  </th>
                  <th className="px-3 py-2.5 font-medium">Media File</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Source</th>
                  <th className="px-4 py-2.5 font-medium">Model</th>
                  <th className="px-4 py-2.5 text-right font-medium">Duration</th>
                  <th className="px-4 py-2.5 text-right font-medium">Cues</th>
                  <th className="px-4 py-2.5 text-right font-medium">Finished</th>
                  <th className="px-5 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
                {filtered.map((job, idx) => (
                  <tr
                    key={job.id}
                    className={`${idx < 8 ? `sn-stagger-${idx} ` : ''}transition-colors ${
                      selectedIds.has(job.id)
                        ? 'bg-[#EFF6FF]/60 dark:bg-[#1E3A5F]/25'
                        : 'hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/40'
                    }`}
                  >
                    <td className="py-2.5 pl-5 pr-2">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(job.id)}
                        onChange={() => toggleSelectId(job.id)}
                        aria-label={`Select ${job.fileName}`}
                        className="h-4 w-4 rounded border-[#CBD5E1] accent-[#2563EB]"
                      />
                    </td>
                    <td className="max-w-[260px] px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => onInspectJob(job.id)}
                        className="block max-w-full truncate text-left font-medium text-[#0F172A] transition-colors hover:text-[#2563EB] dark:text-[#F8FAFC] dark:hover:text-[#60A5FA]"
                      >
                        {job.fileName}
                      </button>
                      <p className="mt-0.5 truncate text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                        {formatBytes(job.fileSizeBytes)}
                        {job.errorMessage ? ` · ${job.errorMessage}` : ''}
                      </p>
                    </td>
                    <td
                      className={`whitespace-nowrap px-4 py-2.5 font-medium ${statusTextColor(job.status)}`}
                    >
                      {statusLabel(job.status)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-[#475569] dark:text-[#CBD5E1]">
                      {job.source === 'telegram' ? job.senderName : 'Local Upload'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[#475569] dark:text-[#CBD5E1]">
                      {job.model}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-[#475569] tabular-nums dark:text-[#CBD5E1]">
                      {formatDuration(job.durationSec)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-[#475569] tabular-nums dark:text-[#CBD5E1]">
                      {job.segmentCount}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right text-[#64748B] dark:text-[#94A3B8]">
                      {formatRelativeTime(job.completedAt ?? job.createdAt)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onInspectJob(job.id)}
                          className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-medium text-[#0F172A] transition-colors hover:bg-[#F1F5F9] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
                        >
                          <Eye className="h-3 w-3 text-[#475569] dark:text-[#94A3B8]" />
                          Inspect
                        </button>
                        {job.outputs.length > 0 && (
                          <button
                            type="button"
                            onClick={() => handleQuickDownloadSrt(job)}
                            className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-[#334155] transition-colors hover:bg-[#F1F5F9] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                            title="Download SRT"
                          >
                            <Download className="h-3 w-3" />
                            SRT
                          </button>
                        )}
                        {!job.sourceDeleted && job.status !== 'completed' && (
                          <button
                            type="button"
                            onClick={() => handleRetry(job)}
                            disabled={busyId === job.id}
                            className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-[#334155] transition-colors hover:bg-[#F1F5F9] disabled:opacity-40 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Retry
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDelete(job)}
                          disabled={busyId === job.id}
                          className="rounded border border-transparent px-1.5 py-1 text-[#64748B] transition-colors hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#DC2626] disabled:opacity-40 dark:text-[#94A3B8] dark:hover:border-[#7F1D1D] dark:hover:bg-[#450A0A] dark:hover:text-[#F87171]"
                          aria-label={`Delete ${job.fileName}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
