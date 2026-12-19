import { PipMascot } from './PipMascot.tsx';

interface AppFooterProps {
  variant?: 'workspace' | 'centered';
}

const TELEGRAM_URL = 'https://t.me/Exon101x';
const GITHUB_URL = 'https://github.com/Exon101x';

function TelegramMark() {
  return (
    <svg
      className="h-3.5 w-3.5 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21.5 3.5 2.5 11l6.8 2.4L19 6.5l-7.1 8.8v5.2l3.8-3.5 4.4 2.8z" />
    </svg>
  );
}

function GitHubMark() {
  return (
    <svg
      className="h-3.5 w-3.5 shrink-0"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z"
      />
    </svg>
  );
}

export function AppFooter({ variant = 'workspace' }: AppFooterProps) {
  const linkClass =
    'inline-flex items-center gap-1.5 whitespace-nowrap font-medium text-[#475569] transition-colors duration-150 hover:text-[#2563EB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] rounded-sm dark:text-[#94A3B8] dark:hover:text-[#60A5FA]';

  if (variant === 'centered') {
    return (
      <footer className="mt-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <PipMascot mood="idle" size="xs" className="h-5 w-5" />
          <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">SubNest</span>
          <span className="mx-1 text-[#CBD5E1] dark:text-[#334155]" aria-hidden="true">
            ·
          </span>
          Dev by <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">Exon101x</span>
        </span>
        <span className="text-[#CBD5E1] dark:text-[#334155]" aria-hidden="true">
          ·
        </span>
        <div className="flex items-center gap-3.5">
          <a
            href={TELEGRAM_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClass}
          >
            <TelegramMark />
            Telegram
          </a>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClass}
          >
            <GitHubMark />
            GitHub
          </a>
        </div>
      </footer>
    );
  }

  return (
    <footer className="border-t border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-5 md:px-6 lg:px-8 dark:border-[#1E293B] dark:bg-[#0F172A]">
      <div className="mx-auto flex w-full max-w-[1280px] flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs text-[#64748B] 2xl:max-w-[1440px] dark:text-[#94A3B8]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="inline-flex items-center gap-1.5 font-display font-semibold text-[#0F172A] whitespace-nowrap dark:text-[#F8FAFC]">
            <PipMascot mood="idle" size="xs" className="h-5 w-5" />
            SubNest
          </span>
          <span className="text-[#CBD5E1] dark:text-[#334155]" aria-hidden="true">
            ·
          </span>
          <span className="whitespace-nowrap">
            Dev by <span className="font-medium text-[#334155] dark:text-[#CBD5E1]">Exon101x</span>
          </span>
        </div>

        <nav
          aria-label="Developer links"
          className="flex items-center gap-4"
        >
          <a
            href={TELEGRAM_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClass}
          >
            <TelegramMark />
            Telegram
          </a>
          <span className="text-[#E2E8F0] dark:text-[#334155]" aria-hidden="true">
            /
          </span>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClass}
          >
            <GitHubMark />
            GitHub
          </a>
        </nav>
      </div>
    </footer>
  );
}
