'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, FileText, Send, TrendingUp } from 'lucide-react';

import type { OnboardingIntent } from '@/lib/server/onboarding';

/**
 * "How will you use Splash?": one intent per workspace, chosen once
 * (changeable later only from Settings). The choice tailors which setup steps
 * the stepper emphasises and NOTHING else: the KYB lifecycle stays the single
 * authority on what may move money, whatever is picked here.
 */
const CARDS: Array<{
  intent: OnboardingIntent;
  icon: typeof Send;
  title: string;
  copy: string;
  bestFor: string;
}> = [
  {
    intent: 'pay',
    icon: Send,
    title: 'Pay suppliers',
    copy: 'Add money, approve, and pay suppliers in USDC or to their bank, with a record both sides keep.',
    bestFor: 'A business paying suppliers in other countries.',
  },
  {
    intent: 'collect',
    icon: FileText,
    title: 'Collect and invoice',
    copy: 'Raise invoices, collect through pay links, and reconcile to the same record your payer sees.',
    bestFor: 'A business raising invoices and collecting from buyers.',
  },
  {
    intent: 'treasury',
    icon: TrendingUp,
    title: 'Treasury',
    // v2 D9: USDY in the business's own wallet, swapped by its owners.
    // Present tense that holds whether or not this server has a swap route
    // (production has none yet), with the same caveats as the page and Zeke.
    copy: 'Hold idle USDC as USDY in your own Splashz Wallet. Your owners sign every swap. Yield is variable and not promised. USDY is not Shariah-compliant.',
    bestFor: 'A business holding idle USDC between payouts.',
  },
];

export default function IntentPicker() {
  const router = useRouter();
  const [busy, setBusy] = useState<OnboardingIntent | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(intent: OnboardingIntent) {
    setBusy(intent);
    setError(null);
    try {
      const res = await fetch('/api/onboarding/intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intent }),
      });
      if (!res.ok) throw new Error(String(res.status));
      router.push('/dashboard/setup');
    } catch {
      setError('That did not save. Check your connection and try again.');
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-4 md:grid-cols-3">
      {CARDS.map(({ intent, icon: Icon, title, copy, bestFor }) => (
        <article key={intent} className="dash-surface flex flex-col gap-4 p-6">
          <Icon aria-hidden="true" className="h-6 w-6 text-[var(--mint-jade-text)]" />
          <div>
            <h2 className="text-lg font-extrabold text-[var(--ink-outline)]">{title}</h2>
            <p className="mt-1.5 text-[15px] leading-relaxed text-[var(--ink-sub)]">{copy}</p>
          </div>
          <p className="text-[13.5px] text-[var(--ink-sub)]">
            <strong className="font-bold text-[var(--ink-text)]">Best for:</strong> {bestFor}
          </p>
          <button
            type="button"
            onClick={() => choose(intent)}
            disabled={busy !== null}
            className="dash-btn mt-auto inline-flex min-h-[46px] items-center justify-center gap-2 px-4 text-sm disabled:opacity-60"
          >
            {/* A short visible label fits the narrowest card (768px: about
                187px of content); the card's title completes the name for a
                screen reader, so the three buttons stay distinct. */}
            {busy === intent ? (
              'Saving…'
            ) : (
              <span>
                Choose<span className="sr-only"> {title}</span>
              </span>
            )}
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </button>
        </article>
      ))}
      {error ? (
        <p role="alert" className="text-sm font-semibold text-[var(--error)] md:col-span-3">
          {error}
        </p>
      ) : null}
    </div>
  );
}
