import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { ActivityLogEntry } from '../shared/types.ts';
import { formatClockTime } from '../lib/formatters.ts';

interface ActivityLogViewProps {
  logs: ActivityLogEntry[];
  onInspectJob: (id: string) => void;
}

type LogFilter = 'all' | 'bot' | 'worker' | 'whisper' | 'ffmpeg' | 'error';

export function ActivityLogView({ logs, onInspectJob }: ActivityLogViewProps) {
  const [filter, setFilter] = useState<LogFilter>('all');
  const [query, setQuery] = useState('');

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

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter log entries..."
            className="min-h-[40px] w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] py-1.5 pl-8 pr-3 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="px-4 py-12 text-center text-xs text-[#64748B] sm:px-6 dark:text-[#94A3B8]">
          No activity log entries match the current filter.
        </div>
      ) : (
        <div className="divide-y divide-[#E2E8F0] font-mono text-xs dark:divide-[#1E293B]">
          {filtered.map((entry) => {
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
                className="flex flex-col gap-1 px-4 py-2.5 transition-colors hover:bg-[#F8FAFC] sm:grid sm:grid-cols-[80px_76px_1fr] sm:items-baseline sm:gap-3 sm:px-5 dark:hover:bg-[#1E293B]/40"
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
