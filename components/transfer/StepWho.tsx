'use client';

import { ArrowRight, Landmark, Wallet } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';

import { payeeCardsFor, type PayeeKind } from '@/lib/transfer/payee';
import { useExchangeOpen, useLaunchScope } from '@/components/dashboard/CustodyPhaseContext';
import { kindPrice, walletChoicePrice } from '@/lib/fees/copy';
import { FEE_KIND } from '@/lib/fees/schedule';
import { usePublishedFees } from '@/lib/fees/use-published-pricing';
import { PrimaryButton } from './ui';
import type { StepProps } from './flow';

/** Step 1, "Who you're paying": three cards, one chosen. Only what applies to the choice is asked next. */
export default function StepWho({ flow, patch, next }: StepProps) {
  const fees = usePublishedFees();
  const scope = useLaunchScope();
  const exchangeOpen = useExchangeOpen();
  const cards = payeeCardsFor(scope, exchangeOpen);
  const usdcOnly = scope === 'stablecoin';
  const price = (kind: PayeeKind): string | null => {
    if (!fees) return null;
    if (kind === 'bank') return kindPrice(fees.schedule, FEE_KIND.BANK_PAYOUT);
    if (kind === 'splash_business') return kindPrice(fees.schedule, FEE_KIND.SPLASH_BUSINESS);
    return usdcOnly ? kindPrice(fees.schedule, FEE_KIND.WALLET) : walletChoicePrice(fees.schedule);
  };
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-[22px] font-extrabold text-[var(--jd-ink)]">Who are you paying?</h2>
        <p className="mt-1 text-sm text-[var(--jd-sub)]">Pick one. The next step asks only what that kind of payment needs.</p>
      </div>
      <div role="radiogroup" aria-label="Payment type" className={`grid gap-3 ${cards.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
        {cards.map((card) => {
          const on = flow.payeeType === card.kind;
          const cost = price(card.kind);
          return (
            <button
              key={card.kind}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => patch({ payeeType: card.kind, chosen: null })}
              className="jd-pay-card bg-transparent flex min-h-[168px] flex-col gap-3 p-5 text-left"
            >
              <span className="flex items-center justify-between">
                <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${on ? 'bg-[var(--jd-ink)] text-white' : 'border-2 border-[var(--jd-line)] bg-[var(--jd-mint-bg)]'}`}>
                  {card.kind === 'bank' ? <Landmark className={`h-5 w-5 ${on ? 'text-white' : 'text-[var(--jd-teal)]'}`} aria-hidden="true" /> : null}
                  {card.kind === 'splash_business' ? <Image src="/splash-main-icon.png" alt="" width={24} height={24} className="h-6 w-6 object-contain" /> : null}
                  {card.kind === 'wallet' ? <Wallet className={`h-5 w-5 ${on ? 'text-white' : 'text-[var(--jd-teal)]'}`} aria-hidden="true" /> : null}
                </span>
                <span className={`jd-pay-ring h-5 w-5 rounded-full border-2 ${on ? 'border-[6px] border-[var(--jd-ink)] bg-white' : 'border-[var(--jd-sub)]/70 bg-white'}`} aria-hidden="true" />
              </span>
              <span className="text-[17px] font-extrabold text-[var(--jd-ink)]">{card.title}</span>
              <span className="text-[15px] leading-6 text-[var(--jd-sub)]">{card.body}</span>
              <span className="mt-auto flex flex-wrap gap-1.5">
                {card.tags.map((tag) => (
                  <span key={tag} className={`rounded-full px-2.5 py-1 text-[13px] font-bold text-[var(--jd-teal)] ${on ? 'bg-white' : 'bg-[var(--jd-mint-bg)]'}`}>{tag}</span>
                ))}
                {cost ? <span className={`rounded-full px-2.5 py-1 text-[13px] font-bold text-[var(--jd-teal)] ${on ? 'bg-white' : 'bg-[var(--ok-bg)]'}`}>{cost}</span> : null}
              </span>
            </button>
          );
        })}
      </div>
      {usdcOnly ? null : (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-[15px]">
          <span className="font-bold text-[var(--jd-ink)]">Something else?</span>
          <Link href="/dashboard/batch" className="inline-flex min-h-11 items-center font-bold text-[var(--jd-teal)] underline underline-offset-4">Pay many people from a sheet</Link>
          <Link href="/dashboard/wallet#withdraw" className="inline-flex min-h-11 items-center font-bold text-[var(--jd-teal)] underline underline-offset-4">Pay a supplier on BNB Chain</Link>
        </div>
      )}
      <div className="flex justify-end border-t border-[var(--jd-line)] pt-4">
        <PrimaryButton type="button" disabled={!flow.payeeType} onClick={next}>
          Continue to recipient
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </PrimaryButton>
      </div>
    </div>
  );
}
