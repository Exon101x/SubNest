import { useMemo, useState } from 'react';
import { Download, Eye, RotateCcw, Search, Trash2, Upload } from 'lucide-react';
import type { JobRecord } from '../shared/types.ts';
import { api } from '../lib/api.ts';
import {
  formatBytes,
  formatDuration,
  formatRelativeTime,
  statusLabel,
  statusTextColor,
} from '../lib/formatters.ts';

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
    <section className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF]">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 rounded-md bg-[#F1F5F9] p-1">
            {(['all', 'completed', 'failed', 'canceled'] as HistoryFilter[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  filter === key
                    ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {key === 'all' ? 'All' : key.charAt(0).toUpperCase() + key.slice(1)}{' '}
                <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                  {counts[key]}
                </span>
              </button>
            ))}
          </div>

          <div className="relative w-60">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search filename, sender, model..."
              className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] py-1.5 pl-8 pr-3 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={handleClearAll}
          disabled={historicalJobs.length === 0 || clearing}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#475569] transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A] disabled:opacity-40"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Clear History
        </button>
      </div>

      {/* Table or Empty State */}
      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <p className="text-sm font-medium text-[#0F172A]">
            {historicalJobs.length === 0 ? 'No transcription history yet' : 'No matching jobs'}
          </p>
          <p className="mt-1 max-w-sm text-xs text-[#64748B]">
            {historicalJobs.length === 0
              ? 'Completed, failed, and canceled local Whisper jobs will be archived here for inspection and subtitle download.'
              : 'Adjust your status filter or search query to see other historical jobs.'}
          </p>
          {historicalJobs.length === 0 && (
            <button
              type="button"
              onClick={onOpenUpload}
              className="mt-4 inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E293B]"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload Media
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
                <th className="px-5 py-2.5 font-medium">Media File</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Source</th>
                <th className="px-4 py-2.5 font-medium">Model</th>
                <th className="px-4 py-2.5 text-right font-medium">Duration</th>
                <th className="px-4 py-2.5 text-right font-medium">Cues</th>
                <th className="px-4 py-2.5 text-right font-medium">Finished</th>
                <th className="px-5 py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {filtered.map((job) => (
                <tr key={job.id} className="transition-colors hover:bg-[#F8FAFC]">
                  <td className="max-w-[260px] px-5 py-2.5">
                    <button
                      type="button"
                      onClick={() => onInspectJob(job.id)}
                      className="block max-w-full truncate text-left font-medium text-[#0F172A] transition-colors hover:text-[#2563EB]"
                    >
                      {job.fileName}
                    </button>
                    <p className="mt-0.5 truncate text-[11px] text-[#64748B]">
                      {formatBytes(job.fileSizeBytes)}
                      {job.errorMessage ? ` · ${job.errorMessage}` : ''}
                    </p>
                  </td>
                  <td className={`whitespace-nowrap px-4 py-2.5 font-medium ${statusTextColor(job.status)}`}>
                    {statusLabel(job.status)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-[#475569]">
                    {job.source === 'telegram' ? job.senderName : 'Local Upload'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[#475569]">
                    {job.model}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-[#475569] tabular-nums">
                    {formatDuration(job.durationSec)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-[#475569] tabular-nums">
                    {job.segmentCount}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right text-[#64748B]">
                    {formatRelativeTime(job.completedAt ?? job.createdAt)}
                  </td>
                  <td className="whitespace-nowrap px-5 py-2.5 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onInspectJob(job.id)}
                        className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-medium text-[#0F172A] transition-colors hover:bg-[#F1F5F9]"
                      >
                        <Eye className="h-3 w-3 text-[#475569]" />
                        Inspect
                      </button>
                      {job.outputs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleQuickDownloadSrt(job)}
                          className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-[#334155] transition-colors hover:bg-[#F1F5F9]"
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
                          className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-[#334155] transition-colors hover:bg-[#F1F5F9] disabled:opacity-40"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Retry
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDelete(job)}
                        disabled={busyId === job.id}
                        className="rounded border border-transparent px-1.5 py-1 text-[#64748B] transition-colors hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#DC2626] disabled:opacity-40"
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
      )}
    </section>
  );
}
