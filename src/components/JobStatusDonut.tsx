import { useMemo } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { JobRecord } from '../shared/types.ts';
import { isActiveJobStatus } from '../lib/formatters.ts';

interface JobStatusDonutProps {
  jobs: JobRecord[];
  reducedMotion?: boolean;
}

interface StatusSlice {
  key: string;
  label: string;
  value: number;
  color: string;
}

export function JobStatusDonut({ jobs, reducedMotion = false }: JobStatusDonutProps) {
  const { slices, nonZeroSlices, total } = useMemo(() => {
    let processing = 0;
    let queued = 0;
    let completed = 0;
    let failed = 0;
    let canceled = 0;

    for (const job of jobs) {
      if (isActiveJobStatus(job.status)) {
        processing += 1;
      } else if (job.status === 'queued') {
        queued += 1;
      } else if (job.status === 'completed') {
        completed += 1;
      } else if (job.status === 'failed') {
        failed += 1;
      } else if (job.status === 'canceled') {
        canceled += 1;
      }
    }

    const baseSlices: StatusSlice[] = [
      { key: 'processing', label: 'Processing', value: processing, color: '#2563EB' },
      { key: 'queued', label: 'Queued', value: queued, color: '#D97706' },
      { key: 'completed', label: 'Completed', value: completed, color: '#16A34A' },
      { key: 'failed', label: 'Failed', value: failed, color: '#DC2626' },
    ];

    if (canceled > 0) {
      baseSlices.push({ key: 'canceled', label: 'Canceled', value: canceled, color: '#94A3B8' });
    }

    return {
      slices: baseSlices,
      nonZeroSlices: baseSlices.filter((s) => s.value > 0),
      total: jobs.length,
    };
  }, [jobs]);

  const chartData =
    total > 0
      ? nonZeroSlices
      : [{ key: 'empty', label: 'No Jobs', value: 1, color: 'var(--chart-empty)' }];

  return (
    <section
      aria-label="Job status distribution"
      className="flex h-full flex-col rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]"
    >
      <div className="border-b border-[#E2E8F0] px-5 py-3.5 dark:border-[#1E293B]">
        <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
          Status Distribution
        </h2>
        <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
          Live breakdown across queue and history
        </p>
      </div>

      <div className="flex flex-1 flex-col justify-center gap-4 px-5 py-4 sm:flex-row sm:items-center lg:flex-col xl:flex-row">
        <div className="sn-donut-enter relative mx-auto h-36 w-36 shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={chartData}
                dataKey="value"
                nameKey="label"
                cx="50%"
                cy="50%"
                innerRadius={44}
                outerRadius={62}
                paddingAngle={total > 1 && nonZeroSlices.length > 1 ? 2 : 0}
                stroke="none"
                isAnimationActive={!reducedMotion}
                animationDuration={620}
                animationEasing="ease-out"
              >
                {chartData.map((entry) => (
                  <Cell key={entry.key} fill={entry.color} />
                ))}
              </Pie>
              {total > 0 && (
                <Tooltip
                  formatter={(value: unknown, name: unknown) => {
                    const count = Number(value) || 0;
                    const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                    return [`${count} (${pct}%)`, String(name)];
                  }}
                  contentStyle={{
                    backgroundColor: 'var(--surface)',
                    border: '1px solid var(--border)',
                    borderRadius: '6px',
                    fontSize: '12px',
                    padding: '6px 10px',
                    boxShadow: '0 2px 6px rgba(15, 23, 42, 0.16)',
                  }}
                  itemStyle={{
                    color: 'var(--foreground)',
                    fontFamily: 'var(--font-mono)',
                    padding: 0,
                  }}
                />
              )}
            </PieChart>
          </ResponsiveContainer>

          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span
              key={total}
              className="sn-number-pop font-mono text-xl font-semibold leading-none text-[#0F172A] tabular-nums dark:text-[#F8FAFC]"
            >
              {total}
            </span>
            <span className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
              {total === 1 ? 'Job' : 'Jobs'}
            </span>
          </div>
        </div>

        <div className="min-w-0 flex-1 space-y-2">
          {slices.map((slice, idx) => {
            const pct = total > 0 ? Math.round((slice.value / total) * 100) : 0;
            return (
              <div
                key={slice.key}
                className={`sn-stagger-${Math.min(idx, 7)} flex items-center justify-between gap-3 rounded px-1.5 py-0.5 text-xs transition-transform duration-150 hover:translate-x-0.5`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`${slice.key === 'processing' && slice.value > 0 ? 'sn-live-ping ' : ''}h-2 w-2 shrink-0 rounded-full`}
                    style={{ backgroundColor: slice.color, color: slice.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate text-[#334155] dark:text-[#CBD5E1]">{slice.label}</span>
                </div>
                <div className="flex items-baseline gap-2 font-mono tabular-nums">
                  <span
                    key={`${slice.key}-${slice.value}`}
                    className="sn-number-pop font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    {slice.value}
                  </span>
                  <span className="w-8 text-right text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    {pct}%
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
