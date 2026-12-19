import { useState } from 'react';
import type { ThemeMode } from '../hooks/useTheme.ts';
import { AppFooter } from './AppFooter.tsx';
import { PipMascot } from './PipMascot.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';

interface PasscodeGateProps {
  onUnlock: (passcode: string) => Promise<void>;
  theme: ThemeMode;
  onToggleTheme: () => void;
}

export function PasscodeGate({ onUnlock, theme, onToggleTheme }: PasscodeGateProps) {
  const [passcode, setPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onUnlock(passcode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid passcode');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-[100dvh] flex-col items-center justify-center bg-[#F8FAFC] px-4 py-16 dark:bg-[#0B1120]">
      <div className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] sm:right-5 sm:top-5">
        <ThemeToggle theme={theme} onToggle={onToggleTheme} showLabel />
      </div>

      <div className="w-full max-w-sm rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] p-5 sm:p-6 dark:border-[#1E293B] dark:bg-[#0F172A]">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B]">
            <PipMascot mood="listening" size="xs" className="h-9 w-9" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              SubNest Admin Console
            </h1>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              Enter administrator passcode to unlock
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="admin-passcode"
              className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
            >
              Passcode
            </label>
            <input
              id="admin-passcode"
              type="password"
              autoFocus
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Enter passcode"
              className="min-h-[44px] w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
            />
          </div>

          {error && <p className="text-xs font-medium text-[#DC2626] dark:text-[#F87171]">{error}</p>}

          <button
            type="submit"
            disabled={submitting || !passcode.trim()}
            className="min-h-[44px] w-full rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-40 sm:min-h-0 dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]"
          >
            {submitting ? 'Verifying...' : 'Unlock Console'}
          </button>
        </form>
      </div>
      <AppFooter variant="centered" />
    </div>
  );
}
