import type { FeeLine } from '@/lib/wallet/fee-lines';

/**
 * Every cost, one row each, before anyone sends (lib/wallet/fee-lines.ts).
 * A value in words ("Paid from your wallet, set by the network") is a cost no
 * quote states as a number; it is never filled in with a guess.
 */
export default function FeeLines({ lines, title = 'What it costs' }: { lines: FeeLine[]; title?: string }) {
  return (
    <section aria-label={title} className="mt-3 rounded-xl border border-[var(--mint-well)] bg-[var(--surface-soft-row)] p-3">
      <h3 className="text-[13px] font-bold uppercase tracking-[0.06em] text-[var(--ink-body)]">{title}</h3>
      <dl className="mt-2 space-y-2 text-sm">
        {lines.map((l) => (
          <div key={l.key} data-fee={l.key}>
            <div className="flex flex-wrap justify-between gap-x-3">
              <dt className="min-w-0 text-[var(--ink-text)]">{l.label}</dt>
              <dd className="ml-auto text-right font-mono tabular-nums font-semibold text-[var(--ink-outline)]">{l.value}</dd>
            </div>
            {l.note ? <p className="mt-0.5 text-[13px] leading-snug text-[var(--ink-body)]">{l.note}</p> : null}
          </div>
        ))}
      </dl>
    </section>
  );
}
