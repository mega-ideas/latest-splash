'use client';

import { useEffect, useState } from 'react';
import { Building2, Check, Loader2, Search } from 'lucide-react';

import { call, errorText } from './api';
import { Field, TextInput } from './ui';
import type { StepProps } from './flow';
import { shownName } from '@/lib/business-name';

type Found = { id: string; name: string; country: string | null; splashName?: string | null };

/** Step 2 for a business on Splashz: find it by its registered name, or its name on Splashz. Only its names, a country and an id come back. */
export default function DetailsBusiness({ flow, patch }: Pick<StepProps, 'flow' | 'patch'>) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Found[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = flow.chosen?.kind === 'splash_business' ? flow.chosen : null;

  useEffect(() => {
    const q = query.trim();
    if (q.length < 3) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clears a search that is too short
      setFound(null);
      setError(null);
      return;
    }
    setBusy(true);
    const timer = window.setTimeout(async () => {
      const answer = await call<{ businesses?: Found[] }>(`/api/wallet/transfers/businesses?q=${encodeURIComponent(q)}`);
      setBusy(false);
      if (!answer.ok) {
        setFound(null);
        setError(errorText(answer, 'The search did not work. Try again.'));
        return;
      }
      setError(null);
      setFound(answer.body?.businesses ?? []);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  return (
    <div className="space-y-4">
      {chosen ? (
        <div className="flex items-center gap-3 rounded-xl border border-[var(--jd-teal)] bg-[var(--jd-mint-bg)] p-3 shadow-[inset_3px_0_0_var(--jd-teal)]">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--jd-teal)] text-white"><Check className="h-4 w-4" aria-hidden="true" /></span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-bold text-[var(--jd-ink)]">{chosen.name}</span>
            <span className="block text-[13px] text-[var(--jd-sub)]">On Splashz · USDC lands in their Splashz Wallet</span>
          </span>
          <button type="button" onClick={() => patch({ chosen: null })} className="ml-auto h-11 shrink-0 px-2 text-sm font-semibold text-[var(--jd-teal)] underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--jd-teal)]">Change</button>
        </div>
      ) : (
        <>
          <Field label="Their business name, or their name on Splashz" hint="Like acme@splashz" htmlFor="sb-q">
            <TextInput id="sb-q" icon={Search} value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" aria-describedby="sb-help" />
          </Field>
          <p id="sb-help" className="text-[13px] text-[var(--jd-sub)]">Only businesses that have finished verification and have a Splashz Wallet are found.</p>
          {busy ? <p className="flex items-center gap-2 text-sm text-[var(--jd-sub)]" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Searching…</p> : null}
          {error ? <p role="alert" className="text-sm font-medium text-[var(--error)]">{error}</p> : null}
          {found && found.length === 0 && !busy ? <p role="status" className="rounded-xl border border-dashed border-[var(--jd-sub)]/25 bg-white p-4 text-sm text-[var(--jd-text)]">No business on Splashz has that name. Check the spelling, or pay a wallet address instead.</p> : null}
          {found && found.length > 0 ? (
            <ul className="grid gap-2 sm:grid-cols-2">
              {found.map((b) => (
                <li key={b.id}>
                  <button
                    type="button"
                    onClick={() => patch({ chosen: { kind: 'splash_business', businessId: b.id, name: b.name, country: b.country } })}
                    className="jd-pay-card bg-transparent flex min-h-[64px] w-full items-center gap-3 p-3 text-left"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--jd-mint-bg)] text-[var(--jd-teal)]"><Building2 className="h-4 w-4" aria-hidden="true" /></span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-bold text-[var(--jd-ink)]">{b.name}</span>
                      <span className="block truncate text-[13px] text-[var(--jd-sub)]">{[b.splashName ? shownName(b.splashName) : null, b.country ?? 'Country not given'].filter(Boolean).join(', ')}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}
