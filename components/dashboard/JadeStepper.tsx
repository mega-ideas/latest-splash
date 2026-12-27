import type { ReactNode } from 'react';
import { Check } from 'lucide-react';

/**
 * The five-step bar the Jade flows share (handoff 19 Dec 2026,
 * Dashboard-Transfer and Dashboard-Batch): a "Step n of 5" chip with dots,
 * what comes next, and the numbered steps on a rail. Display only: the flow
 * that renders it decides which step is current. A finished step reads
 * "Done"; once the flow is complete (`complete`) every step is done and the
 * chip reads "All n steps done", as in the design's last screen. `aside`
 * (Transfer's New payment and Scheduled tabs) sits at the far right of the
 * top row.
 */
export default function JadeStepper({ steps, step, complete = false, aside }: { steps: readonly string[]; step: number; complete?: boolean; aside?: ReactNode }) {
  const next = complete ? undefined : steps[step];
  return (
    <nav aria-label="Steps" className="jd-stepper">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-3">
          <span className="jd-step-chip">
            {complete ? `All ${steps.length} steps done` : <>Step {step} of {steps.length}</>}
          </span>
          <span aria-hidden="true" className="flex gap-1">
            {steps.map((label, i) => (
              <span key={label} className={`jd-step-dot ${complete || i + 1 < step ? 'is-done' : i + 1 === step ? 'is-now' : ''}`} />
            ))}
          </span>
        </span>
        <span className="ml-auto flex items-center gap-4">
          {next ? (
            <span className="hidden text-[14px] text-[var(--jd-sub)] sm:inline">
              Next: <b className="text-[var(--jd-ink)]">{next}</b>
            </span>
          ) : null}
          {aside}
        </span>
      </div>
      <ol className="jd-steps mt-4 grid" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
        {steps.map((label, i) => {
          const n = i + 1;
          const done = complete || n < step;
          const active = !done && n === step;
          return (
            <li key={label} aria-current={active ? 'step' : undefined} className={`jd-steps-item ${active ? 'is-now' : done ? 'is-done' : ''}`}>
              <span className="jd-steps-dot">{done ? <Check className="h-4 w-4" aria-hidden="true" /> : n}</span>
              <small>{active ? 'Now' : done ? 'Done' : `Step ${n}`}</small>
              <span className="hidden sm:block">{label}</span>
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-sm font-bold text-[var(--jd-ink)] sm:hidden">
        {complete ? `All ${steps.length} steps done` : <>Step {step} of {steps.length}: {steps[step - 1]}</>}
      </p>
    </nav>
  );
}
