import { useState } from 'react';
import { Lock } from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme.ts';
import { AppFooter } from './AppFooter.tsx';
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
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-[#F8FAFC] px-4 py-8 dark:bg-[#0B1120]">
      <div className="absolute right-5 top-5">
        <ThemeToggle theme={theme} onToggle={onToggleTheme} showLabel />
      </div>

      <div className="w-full max-w-sm rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] p-6 dark:border-[#1E293B] dark:bg-[#0F172A]">
        <div className="mb-4 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC]">
            <Lock className="h-4 w-4" />
          </div>
          <div>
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
              className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
            />
          </div>

          {error && <p className="text-xs font-medium text-[#DC2626] dark:text-[#F87171]">{error}</p>}

          <button
            type="submit"
            disabled={submitting || !passcode.trim()}
            className="w-full rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-40 dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]"
          >
            {submitting ? 'Verifying...' : 'Unlock Console'}
          </button>
        </form>
      </div>
      <AppFooter variant="centered" />
    </div>
  );
}
