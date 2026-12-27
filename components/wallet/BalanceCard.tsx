'use client';

import Image from 'next/image';
import Link from 'next/link';
import { ArrowDownToLine, ArrowRight, ArrowUpFromLine, Eye as EyeIcon, EyeOff, ShieldCheck } from 'lucide-react';

import { usePhone } from '@/components/dashboard/Device';
import { formatUsdc } from '@/lib/fees/copy';
import { sectionFromHash } from '@/lib/wallet-page/phone';
import { Address, CopyButton, Note, useStoredFlag } from './parts';
import type { Overview } from './types';

const PHONE_ACTION = 'flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-[var(--mint-slab)] bg-white px-1 py-2 text-center text-[13px] font-semibold text-[var(--ink-outline)] transition-colors active:bg-[var(--surface-soft-row)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--mint-jade-text)]';

/** Open Add funds or Withdraw as its own page. It goes in the address as a new entry, so the phone's Back returns to the Wallet. */
function openSection(id: string) {
  if (sectionFromHash(id) === null) return;
  window.location.hash = id;
}

/**
 * The business wallet's balance (v2 brief 5.5), read from Sui: USDC held by
 * the business, what is on hold and so not spendable, and what can be paid.
 * "Held by the business" is literal: Splash has no key to this wallet.
 */
export default function BalanceCard({ overview, actions }: { overview: Overview; actions: { addFunds: boolean; withdraw: boolean } }) {
  const phone = usePhone();
  // Add funds and Withdraw are offered only to those an owner let use them; Send is for anyone who may prepare a payment.
  const phoneColumns = ['grid-cols-1', 'grid-cols-2', 'grid-cols-3'][Number(actions.addFunds) + Number(actions.withdraw)];
  const b = overview.balance;
  const unknown = Boolean(b?.holdsUnknown);
  const held = b && !unknown ? BigInt(b.heldMinor) : 0n;
  const total = b ? BigInt(b.usdcMinor) : 0n;
  const available = b ? BigInt(b.availableMinor) : 0n;
  // The bars show each part's share of what is in the wallet; an empty wallet shows two empty bars.
  const share = (part: bigint) => (total > 0n ? `${Math.min(100, Number((part * 100n) / total))}%` : '0%');
  const [whole, cents] = (b ? formatUsdc(total) : '').split('.');
  return (
    <section className="jade-balance p-4 sm:p-6" aria-labelledby="balance-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="balance-title" className="jade-balance-label inline-flex items-center gap-2 text-sm font-bold">Splashz Wallet balance</h2>
        <span className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-black/20 px-3 py-1 text-[13px] font-bold">
          <Image src="/jade/coin-usdc.png" alt="" width={18} height={18} className="rounded-full" />
          USDC on
          <Image src="/jade/logo-sui.png" alt="" width={18} height={18} />
          Sui
        </span>
      </div>
      <p className="jade-balance-big mt-4 tabular-nums">
        {b ? <>{whole}{cents ? <span className="jade-dec">.{cents}</span> : null}<span className="ml-2 align-baseline text-lg font-bold tracking-normal text-[var(--mint-slab)]">USDC</span></> : 'Not available'}
      </p>
      {overview.balanceError ? <div className="mt-3 rounded-xl bg-white"><Note tone="error">{overview.balanceError}</Note></div> : null}
      {b ? (
        <dl className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="jade-tile px-4 py-3">
            <dt className="text-sm font-bold">To spend</dt>
            <dd>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">{formatUsdc(BigInt(b.availableMinor))}<span className="ml-1 text-xs text-[var(--ink-faint)]">USDC to spend</span></p>
              <div className="jade-bar mt-2" aria-hidden="true"><i style={{ width: share(available) }} /></div>
              <p className="mt-1.5 text-[13px] text-[var(--ink-faint)]">Ready to send now.</p>
            </dd>
          </div>
          <div className="jade-tile jade-tile-held px-4 py-3">
            {unknown ? (
              <>
                <dt className="text-sm font-bold">On hold</dt>
                <dd className="mt-1.5 text-sm font-semibold">Could not be checked</dd>
              </>
            ) : (
              <>
                <dt className="text-sm font-bold">On hold, not spent</dt>
                <dd>
                  <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">{formatUsdc(held)}<span className="ml-1 text-xs text-[var(--ink-sub)]">USDC</span></p>
                  <div className="jade-bar mt-2" aria-hidden="true"><i style={{ width: share(held) }} /></div>
                  <p className="mt-1.5 text-[13px] font-semibold text-[var(--warn-ink)]">{held > 0n ? 'Screened first; not spent until it clears.' : 'Nothing on hold.'}</p>
                </dd>
              </>
            )}
          </div>
        </dl>
      ) : null}
      {unknown ? (
        <p className="mt-3 text-[13px] leading-5 text-[var(--jade-mist)]">Money on hold could not be checked just now, so nothing is offered to spend. Try again shortly.</p>
      ) : null}
      {held > 0n ? (
        <p className="mt-3 text-[13px] leading-5 text-[var(--jade-mist)]">
          Money that arrives is screened first. Held money is not spent until it clears.{' '}
          <a href="#funding-history" className="font-semibold text-[var(--mint-bright)] underline underline-offset-2">See why</a>
        </p>
      ) : null}
      {overview.wallet ? <WalletAddress value={overview.wallet} /> : null}
      {phone ? (
        // On a phone the three things a person does with a wallet are one row of large targets under the balance.
        <div className={`mt-4 grid ${phoneColumns} gap-2`} role="group" aria-label="Wallet actions">
          {actions.addFunds ? <button type="button" onClick={() => openSection('top-up')} className={PHONE_ACTION}><ArrowDownToLine className="h-5 w-5" aria-hidden="true" />Add funds</button> : null}
          {actions.withdraw ? <button type="button" onClick={() => openSection('withdraw')} className={PHONE_ACTION}><ArrowUpFromLine className="h-5 w-5" aria-hidden="true" />Withdraw</button> : null}
          <Link href="/dashboard/transfer" className={PHONE_ACTION}><ArrowRight className="h-5 w-5" aria-hidden="true" />Send</Link>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2.5">
          {actions.addFunds ? <a href="#top-up" className="dash-btn dash-btn-gold inline-flex min-h-11 items-center !px-4 !py-2 !text-[14px]"><ArrowDownToLine className="h-4 w-4" aria-hidden="true" />Add funds</a> : null}
          {actions.withdraw ? <a href="#withdraw" className="jade-on-dark inline-flex min-h-11 items-center gap-2 px-4 py-2 text-[14px]"><ArrowUpFromLine className="h-4 w-4" aria-hidden="true" />Withdraw</a> : null}
          <Link href="/dashboard/transfer" className="jade-on-dark inline-flex min-h-11 items-center gap-2 px-4 py-2 text-[14px]">Send a payment<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
        </div>
      )}
      <p className="mt-4 flex items-center gap-2 text-[13px] text-[var(--mint-slab)]">
        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        Held by your business. Splashz has no key to it.
      </p>
    </section>
  );
}

/** The start and end of an address with the middle covered, so it can be told apart but not read off a shared screen. */
function masked(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}••••••••${address.slice(-4)}` : '••••••••';
}

/**
 * The wallet's address, with an eye to hide it on a shared screen (Sky,
 * 20 Dec 2026). The choice is kept on this device. Hidden or not, the copy
 * button copies the full address.
 */
function WalletAddress({ value }: { value: string }) {
  const [hidden, setHidden] = useStoredFlag('splash.wallet.address-hidden', false);
  const Eye = hidden ? EyeOff : EyeIcon;
  return (
    <div className="mt-4 rounded-xl bg-white p-3 text-[var(--ink-text)]">
      <p className="text-[13px] font-semibold text-[var(--ink-body)]">Address</p>
      <div className="mt-1 flex items-center gap-2">
        {hidden ? (
          <code aria-label="Address hidden" className="min-w-0 flex-1 break-all font-mono text-sm leading-5 tracking-wider text-[var(--ink-outline)]">{masked(value)}</code>
        ) : (
          <span className="min-w-0 flex-1"><Address value={value} /></span>
        )}
        <button
          type="button"
          onClick={() => setHidden(!hidden)}
          aria-pressed={hidden}
          aria-label={hidden ? 'Show the address' : 'Hide the address'}
          className="jw-icon-btn"
        >
          <Eye className="h-4 w-4" aria-hidden="true" />
        </button>
        <CopyButton value={value} label="Copy the wallet address" />
      </div>
    </div>
  );
}
