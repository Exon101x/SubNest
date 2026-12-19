import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BellOff,
  History,
  Home,
  Moon,
  Palette,
  Pause,
  Play,
  Search,
  Settings2,
  Sun,
  Terminal,
  Upload,
  Zap,
  ZapOff,
} from 'lucide-react';
import type { JobRecord } from '../shared/types.ts';
import { statusLabel } from '../lib/formatters.ts';

export type PaletteNavTarget = 'home' | 'queue' | 'history' | 'style' | 'setup' | 'logs';

interface CommandItem {
  id: string;
  group: 'Actions' | 'Navigate' | 'Recent Jobs';
  label: string;
  hint?: string;
  icon: typeof Activity;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  jobs: JobRecord[];
  theme: 'light' | 'dark';
  queuePaused: boolean;
  notificationsEnabled: boolean;
  reducedMotion: boolean;
  onNavigate: (tab: PaletteNavTarget) => void;
  onOpenUpload: () => void;
  onToggleQueue: () => void;
  onToggleTheme: () => void;
  onToggleNotifications: () => void;
  onToggleMotion: () => void;
  onInspectJob: (jobId: string) => void;
}

export function CommandPalette({
  open,
  onClose,
  jobs,
  theme,
  queuePaused,
  notificationsEnabled,
  reducedMotion,
  onNavigate,
  onOpenUpload,
  onToggleQueue,
  onToggleTheme,
  onToggleNotifications,
  onToggleMotion,
  onInspectJob,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const actions: CommandItem[] = [
      {
        id: 'act-upload',
        group: 'Actions',
        label: 'Upload Media / Import SRT or VTT',
        hint: 'Enqueue files',
        icon: Upload,
        run: onOpenUpload,
      },
      {
        id: 'act-queue',
        group: 'Actions',
        label: queuePaused ? 'Resume Worker Queue' : 'Pause Worker Queue',
        hint: queuePaused ? 'Restart slots' : 'Hold new jobs',
        icon: queuePaused ? Play : Pause,
        run: onToggleQueue,
      },
      {
        id: 'act-theme',
        group: 'Actions',
        label: theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme',
        hint: 'Appearance',
        icon: theme === 'dark' ? Sun : Moon,
        run: onToggleTheme,
      },
      {
        id: 'act-notify',
        group: 'Actions',
        label: notificationsEnabled
          ? 'Disable Desktop Notifications'
          : 'Enable Desktop Notifications',
        hint: notificationsEnabled ? 'On' : 'Off',
        icon: notificationsEnabled ? BellOff : Bell,
        run: onToggleNotifications,
      },
      {
        id: 'act-motion',
        group: 'Actions',
        label: reducedMotion ? 'Turn On Animations' : 'Reduce Animations',
        hint: reducedMotion ? 'Reduced' : 'Full',
        icon: reducedMotion ? Zap : ZapOff,
        run: onToggleMotion,
      },
    ];

    const nav: CommandItem[] = [
      { id: 'nav-home', group: 'Navigate', label: 'Home', icon: Home, run: () => onNavigate('home') },
      { id: 'nav-queue', group: 'Navigate', label: 'Queue & Monitor', icon: Activity, run: () => onNavigate('queue') },
      { id: 'nav-history', group: 'Navigate', label: 'Job History', icon: History, run: () => onNavigate('history') },
      { id: 'nav-style', group: 'Navigate', label: 'Subtitle Style Studio', icon: Palette, run: () => onNavigate('style') },
      { id: 'nav-setup', group: 'Navigate', label: 'Bot Setup & Engine', icon: Settings2, run: () => onNavigate('setup') },
      { id: 'nav-logs', group: 'Navigate', label: 'Activity Log', icon: Terminal, run: () => onNavigate('logs') },
    ];

    const recentJobs: CommandItem[] = jobs.slice(0, 8).map((j) => ({
      id: `job-${j.id}`,
      group: 'Recent Jobs',
      label: j.fileName,
      hint: statusLabel(j.status),
      icon: History,
      run: () => onInspectJob(j.id),
    }));

    return [...actions, ...nav, ...recentJobs];
  }, [
    jobs,
    theme,
    queuePaused,
    notificationsEnabled,
    reducedMotion,
    onNavigate,
    onOpenUpload,
    onToggleQueue,
    onToggleTheme,
    onToggleNotifications,
    onToggleMotion,
    onInspectJob,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        (item.hint ?? '').toLowerCase().includes(q),
    );
  }, [items, query]);

  useEffect(() => {
    if (activeIdx >= filtered.length) {
      setActiveIdx(0);
    }
  }, [filtered.length, activeIdx]);

  if (!open) return null;

  const runItem = (item: CommandItem | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <div
      className="sn-backdrop-in fixed inset-0 z-50 flex items-start justify-center bg-[#0F172A]/35 px-4 pt-[12vh] backdrop-blur-[1px] dark:bg-black/65"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div className="fixed inset-0" onClick={onClose} />
      <div className="sn-modal-in relative z-10 w-full max-w-lg overflow-hidden rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] shadow-xl dark:border-[#334155] dark:bg-[#0F172A]">
        <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] px-4 py-3 dark:border-[#1E293B]">
          <Search className="h-4 w-4 shrink-0 text-[#64748B] dark:text-[#94A3B8]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => (filtered.length === 0 ? 0 : (i + 1) % filtered.length));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) =>
                  filtered.length === 0 ? 0 : (i - 1 + filtered.length) % filtered.length,
                );
              } else if (e.key === 'Enter') {
                e.preventDefault();
                runItem(filtered[activeIdx]);
              }
            }}
            placeholder="Jump to a view, run an action, or inspect a job..."
            className="w-full bg-transparent text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none dark:text-[#F8FAFC] dark:placeholder:text-[#64748B]"
          />
          <kbd className="hidden shrink-0 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-[10px] text-[#64748B] sm:inline dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#94A3B8]">
            Esc
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto py-1.5">
          {filtered.length === 0 ? (
            <p className="px-4 py-8 text-center text-xs text-[#64748B] dark:text-[#94A3B8]">
              No matching commands or jobs.
            </p>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const prevGroup = idx > 0 ? filtered[idx - 1].group : null;
              const showGroup = item.group !== prevGroup;
              const selected = idx === activeIdx;
              return (
                <div key={item.id}>
                  {showGroup && (
                    <p className="px-4 pb-1 pt-2.5 text-[11px] font-medium text-[#64748B] first:pt-1 dark:text-[#94A3B8]">
                      {item.group}
                    </p>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => runItem(item)}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-2 text-left text-xs transition-colors ${
                      selected
                        ? 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#1E3A5F]/60 dark:text-[#93C5FD]'
                        : 'text-[#0F172A] hover:bg-[#F8FAFC] dark:text-[#F1F5F9] dark:hover:bg-[#1E293B]/60'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon className="h-3.5 w-3.5 shrink-0 opacity-75" />
                      <span className="truncate font-medium">{item.label}</span>
                    </span>
                    {item.hint && (
                      <span className="shrink-0 font-mono text-[11px] opacity-65">
                        {item.hint}
                      </span>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
