import { useMemo, useState } from 'react';
import { Download, Search, Trash2 } from 'lucide-react';
import type { ActivityLogEntry } from '../shared/types.ts';
import { formatClockTime } from '../lib/formatters.ts';
import { api } from '../lib/api.ts';
import { PipMascot } from './PipMascot.tsx';

interface ActivityLogViewProps {
  logs: ActivityLogEntry[];
  authToken: string | null;
  onInspectJob: (id: string) => void;
  onToast: (tone: 'info' | 'success' | 'error', msg: string) => void;
}

type LogFilter = 'all' | 'bot' | 'worker' | 'whisper' | 'ffmpeg' | 'error';

function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ActivityLogView({ logs, authToken, onInspectJob, onToast }: ActivityLogViewProps) {
  const [filter, setFilter] = useState<LogFilter>('all');
  const [query, setQuery] = useState('');
  const [clearing, setClearing] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (filter === 'error' && entry.level !== 'error') return false;
      if (filter !== 'all' && filter !== 'error' && entry.category !== filter) return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.category.toLowerCase().includes(q)
      );
    });
  }, [logs, filter, query]);

  const handleExportJson = () => {
    if (filtered.length === 0) return;
    const stamp = new Date().toISOString().slice(0, 10);
    const blob = new Blob([JSON.stringify(filtered, null, 2)], { type: 'application/json' });
    triggerDownload(blob, `subnest_logs_${stamp}.json`);
    onToast('success', `Exported ${filtered.length} log entries as JSON.`);
  };

  const handleExportCsv = () => {
    if (filtered.length === 0) return;
    const header = ['timestamp', 'level', 'category', 'jobId', 'message'].join(',');
    const rows = filtered.map((e) =>
      [
        escapeCsvCell(e.timestamp),
        escapeCsvCell(e.level),
        escapeCsvCell(e.category),
        escapeCsvCell(e.jobId ?? ''),
        escapeCsvCell(e.message),
      ].join(','),
    );
    const stamp = new Date().toISOString().slice(0, 10);
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    triggerDownload(blob, `subnest_logs_${stamp}.csv`);
    onToast('success', `Exported ${filtered.length} log entries as CSV.`);
  };

  const handleClearLog = async () => {
    if (clearing || logs.length === 0) return;
    setClearing(true);
    try {
      await api.clearLogs(authToken);
      onToast('success', 'Activity log cleared.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to clear activity log');
    } finally {
      setClearing(false);
    }
  };

  return (
    <section className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]">
      <div className="flex flex-col gap-3 border-b border-[#E2E8F0] px-4 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-5 dark:border-[#1E293B]">
        <div className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto rounded-md bg-[#F1F5F9] p-1 dark:bg-[#1E293B]">
          {(
            [
              ['all', 'All'],
              ['bot', 'Bot'],
              ['worker', 'Worker'],
              ['whisper', 'Whisper'],
              ['ffmpeg', 'FFmpeg'],
              ['error', 'Errors'],
            ] as const
          ).map(([key, label]) => (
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
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1 sm:w-56 sm:flex-initial">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter log entries..."
              className="min-h-[38px] w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] py-1.5 pl-8 pr-3 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
            />
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleExportJson}
              disabled={filtered.length === 0}
              className="inline-flex min-h-[38px] items-center gap-1 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
            >
              <Download className="h-3 w-3" />
              JSON
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filtered.length === 0}
              className="inline-flex min-h-[38px] items-center gap-1 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
            >
              <Download className="h-3 w-3" />
              CSV
            </button>
            <button
              type="button"
              onClick={() => void handleClearLog()}
              disabled={clearing || logs.length === 0}
              className="inline-flex min-h-[38px] items-center gap-1 whitespace-nowrap rounded-md border border-[#FECACA] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#B91C1C] transition-colors hover:bg-[#FEF2F2] disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0 dark:border-[#7F1D1D] dark:bg-[#1E293B] dark:text-[#F87171] dark:hover:bg-[#450A0A]/50"
            >
              <Trash2 className="h-3 w-3" />
              {clearing ? 'Clearing...' : 'Clear'}
            </button>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-4 py-12 text-center text-xs text-[#64748B] sm:px-6 dark:text-[#94A3B8]">
          <PipMascot mood="idle" size="md" className="mb-2" />
          <p>No activity log entries match the current filter.</p>
        </div>
      ) : (
        <div className="divide-y divide-[#E2E8F0] font-mono text-xs dark:divide-[#1E293B]">
          {filtered.map((entry, idx) => {
            const levelColor =
              entry.level === 'error'
                ? 'text-[#DC2626] dark:text-[#F87171]'
                : entry.level === 'warn'
                  ? 'text-[#D97706] dark:text-[#FBBF24]'
                  : 'text-[#64748B] dark:text-[#94A3B8]';
            const categoryLabel =
              entry.category === 'ffmpeg'
                ? 'FFmpeg'
                : entry.category.charAt(0).toUpperCase() + entry.category.slice(1);
            return (
              <div
                key={entry.id}
                className={`${idx < 10 ? 'sn-row-enter ' : ''}flex flex-col gap-1 px-4 py-2.5 transition-colors hover:bg-[#F8FAFC] sm:grid sm:grid-cols-[80px_76px_1fr] sm:items-baseline sm:gap-3 sm:px-5 dark:hover:bg-[#1E293B]/40`}
              >
                <div className="flex items-center gap-2 sm:contents">
                  <span className="text-[11px] text-[#64748B] tabular-nums sm:text-xs dark:text-[#94A3B8]">
                    {formatClockTime(entry.timestamp)}
                  </span>
                  <span className="text-[#CBD5E1] sm:hidden dark:text-[#334155]" aria-hidden="true">
                    ·
                  </span>
                  <span className={`font-medium ${levelColor}`}>
                    {categoryLabel}
                  </span>
                </div>
                <div className="min-w-0 break-words font-sans text-[#0F172A] dark:text-[#F1F5F9]">
                  <span>{entry.message}</span>
                  {entry.jobId && (
                    <button
                      type="button"
                      onClick={() => onInspectJob(entry.jobId!)}
                      className="ml-2 font-mono text-[11px] text-[#2563EB] hover:underline dark:text-[#60A5FA]"
                    >
                      Inspect
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
