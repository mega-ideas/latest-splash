'use client';

import Image from 'next/image';

import { formatUsdc } from '@/lib/fees/copy';
import ConvertToUsdc from './ConvertToUsdc';
import { Card, Note, Pill, useLoad } from './parts';
import type { Overview } from './types';

type ReceivingBalance = { origin: string; label: string; chain: string; token: string; amountIn: string; decimals?: number; kind?: 'stable' | 'volatile' | 'meme' };

/** A coin's amount in its own units, shown to the cent (6 places) whatever its decimals. */
function coinAmount(minor: string, decimals = 6): string {
  const v = BigInt(minor);
  return formatUsdc(decimals > 6 ? v / 10n ** BigInt(decimals - 6) : v * 10n ** BigInt(6 - decimals));
}
type ReceivingState = { enabled: boolean; account?: { balances: ReceivingBalance[] | null } | null };

/** Kept coins with a DeepBook market against USDC (lib/server/funding-conversion.ts HELD_CONVERSION_ROUTES). FDUSD and USDB have none yet. */
const CONVERTIBLE = new Set(['SUI_USDE']);
const NO_ROUTE_YET = new Set(['FDUSD', 'USDB']);

/** A coin waiting elsewhere is marked by the chain it sits on. */
const CHAIN_LOGO: Record<string, string> = { TRON: '/jade/coin-tron.png', SOLANA: '/jade/logo-solana.png', ARBITRUM: '/jade/landing/logo-arbitrum.webp', BSC: '/jade/landing/logo-bnb-chain.webp', ETHEREUM: '/jade/landing/coin-eth.webp', BASE: '/jade/landing/logo-base.webp' };

/**
 * What the business owns (Jade, 19 Dec 2026): beside the balance, each thing
 * the business holds, where it is, and whether it can be spent. The wallet's
 * USDC on Sui comes from the overview; coins waiting in the receiving account
 * at NEAR Intents are read from it, and are said to be outside the wallet
 * until someone moves them in. Nothing is listed that was not read.
 */
export default function HoldingsCard({ overview, receiving }: { overview: Overview; receiving: boolean }) {
  const account = useLoad<ReceivingState>(receiving ? '/api/wallet/funding/receiving' : null, 'Your receiving account could not be read.');
  const b = overview.balance;
  const held = b && !b.holdsUnknown ? BigInt(b.heldMinor) : 0n;
  const waiting = (account.data?.account?.balances ?? []).filter((x) => BigInt(x.amountIn) > 0n);
  const unread = receiving && !account.loading && (account.data === null || account.data.account?.balances === null);
  const others = overview.otherBalances ?? [];
  const owner = overview.role === 'OWNER';
  const empty = b !== null && BigInt(b.usdcMinor) === 0n && waiting.length === 0 && others.length === 0;
  return (
    <Card id="holdings" title="What your business owns">
      <ul className="divide-y divide-[var(--mint-well)]">
        <li className="flex items-center gap-3 py-3 first:pt-0">
          <Image src="/jade/coin-usdc.png" alt="" width={34} height={34} className="shrink-0 rounded-full" />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-bold text-[var(--ink-outline)]">USDC</span>
            <span className="block text-[13px] text-[var(--ink-body)]">On Sui, in your wallet</span>
          </span>
          <span className="flex flex-col items-end gap-1">
            <span className="font-mono text-[15px] font-semibold tabular-nums text-[var(--ink-outline)]">{b ? formatUsdc(BigInt(b.usdcMinor)) : 'Not available'}</span>
            {b ? b.holdsUnknown ? <Pill tone="wait">Holds not checked</Pill> : held > 0n ? <Pill tone="wait">Part on hold</Pill> : <Pill tone="ok">Ready</Pill> : null}
          </span>
        </li>
        {others.map((x) => (
          <li key={x.asset} className="flex flex-wrap items-center gap-3 py-3">
            <span className="h-[34px] w-[34px] shrink-0 rounded-full bg-[var(--mint-well)]" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-bold text-[var(--ink-outline)]">{x.symbol}</span>
              <span className="block text-[13px] text-[var(--ink-body)]">{x.name}, on Sui, in your wallet. Kept as it is; payments are sent in USDC.</span>
            </span>
            <span className="flex flex-col items-end gap-1">
              <span className="font-mono text-[15px] font-semibold tabular-nums text-[var(--ink-outline)]">{coinAmount(x.totalMinor, x.decimals)}</span>
              {!x.taken ? <Pill tone="wait">Not taken by Splashz</Pill> : BigInt(x.heldMinor) > 0n ? <Pill tone="wait">Part on hold</Pill> : <Pill tone="ok">Checked</Pill>}
              {owner && NO_ROUTE_YET.has(x.asset) ? <span className="text-[13px] text-[var(--ink-body)]">Convert: no route yet</span> : null}
            </span>
            {CONVERTIBLE.has(x.asset) && x.taken ? <div className="flex w-full justify-end empty:hidden"><ConvertToUsdc asset={x.asset} symbol={x.symbol} availableMinor={x.availableMinor} owner={owner} /></div> : null}
          </li>
        ))}
        {waiting.map((x) => (
          <li key={x.origin} className="flex items-center gap-3 py-3">
            {CHAIN_LOGO[x.chain] ? <Image src={CHAIN_LOGO[x.chain]} alt="" width={34} height={34} className="shrink-0 rounded-full" /> : <span className="h-[34px] w-[34px] shrink-0 rounded-full bg-[var(--mint-well)]" aria-hidden="true" />}
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-bold text-[var(--ink-outline)]">{x.label}</span>
              <span className="block text-[13px] text-[var(--ink-body)]">In your receiving account, not yet in the wallet{x.kind && x.kind !== 'stable' ? '. Its price moves until you move it in as USDC.' : ''}</span>
            </span>
            <span className="flex flex-col items-end gap-1">
              <span className="font-mono text-[15px] font-semibold tabular-nums text-[var(--ink-outline)]">{coinAmount(x.amountIn, x.decimals)}</span>
              <a href="#top-up" className="text-[13px] font-bold text-[var(--mint-jade-text)] underline underline-offset-2">Move it in</a>
            </span>
          </li>
        ))}
        {/* Room for the next way to hold money (a business account in your own currency, phase 2): it arrives as another row like the ones above. Nothing is shown for it until it is real. */}
        <li className="flex items-center gap-3 py-3">
          <span className="h-[34px] w-[34px] shrink-0 rounded-full border-2 border-dashed border-[var(--ink-faint)]" aria-hidden="true" />
          <span className="min-w-0 flex-1 text-[14px] font-semibold text-[var(--ink-body)]">More ways to hold money</span>
          <span className="jw-tag bg-[var(--surface-soft-row)] text-[var(--ink-body)]">Coming</span>
        </li>
      </ul>
      {overview.otherBalancesError ? <div className="mt-2"><Note tone="warn">Your other stablecoins on Sui could not be read just now.</Note></div> : null}
      {unread ? <div className="mt-2"><Note tone="warn">Your receiving account could not be read just now. Look again in a moment.</Note></div> : null}
      {empty ? <div className="mt-2"><Note>Nothing here yet. <a href="#top-up" className="font-semibold underline underline-offset-2">Add funds</a> to start.</Note></div> : null}
    </Card>
  );
}
