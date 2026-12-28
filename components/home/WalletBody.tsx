'use client';

import Link from 'next/link';
import { RefreshCw } from 'lucide-react';

import { formatUsdcMinor } from '@/lib/dashboard/home';
import { cn } from '@/lib/utils';
import { Amount, FigureSkeleton } from './parts';
import type { WalletState } from './wallet-state';

/** "Your own passkey wallet holds 12.50 USDC." Theirs, never the business's. */
function PasskeyLine({ minor }: { minor: string | null }) {
  if (minor === null) return null;
  return (
    <>
      Your own passkey wallet holds <span className="dash-num font-semibold text-white">{formatUsdcMinor(minor)} USDC</span>.{' '}
    </>
  );
}

function OpenWalletLink() {
  return (
    <Link href="/dashboard/wallet" className="font-semibold text-white underline decoration-1 underline-offset-2">
      Open Wallet
    </Link>
  );
}

/**
 * It always sits on the teal Splash Wallet card (Home and the phone's Home,
 * styles/jade-dashboard.css .jd-wallet-card), so its words are white.
 *
 * What the Splash Wallet card says, for the desktop card and the phone's
 * balance alike. Only a failed read offers Try again: no wallet yet, one being
 * set up, wallets switched off on this server and no access each stay true
 * until something else changes, and a retry would only show the same thing.
 */
export default function WalletBody({ wallet, onRetry, large = false }: { wallet: WalletState; onRetry: () => void; large?: boolean }) {
  if (wallet.kind === 'loading') return <FigureSkeleton />;
  if (wallet.kind === 'business') {
    return (
      <>
        <p className={cn('jd-wallet-balance dash-num mt-1 text-white', large && 'is-large')}>
          <Amount value={formatUsdcMinor(wallet.usdcMinor)} />
          <span className="jd-wallet-unit text-white/85">USDC</span>
        </p>
        <p className="mt-1 text-[13px] font-medium text-white/85">Held by your business. Splashz has no key to it.</p>
      </>
    );
  }
  if (wallet.kind === 'none') {
    return (
      <>
        <p className="mt-2 text-lg font-bold text-white">No business wallet yet</p>
        <p className="mt-1 text-[13px] font-medium text-white/85">
          <PasskeyLine minor={wallet.passkeyUsdcMinor} />
          <OpenWalletLink />
        </p>
      </>
    );
  }
  if (wallet.kind === 'pending') {
    return (
      <>
        <p className="mt-2 text-lg font-bold text-white">Wallet being set up</p>
        <p className="mt-1 text-[13px] font-medium text-white/85">
          Waiting for the owners to sign. <PasskeyLine minor={wallet.passkeyUsdcMinor} />
          <OpenWalletLink />
        </p>
      </>
    );
  }
  if (wallet.kind === 'off' || wallet.kind === 'no_access') {
    return (
      <>
        <p className="mt-2 text-lg font-bold text-white">Business wallet not available</p>
        <p className="mt-1 text-[13px] font-medium text-white/85">
          {wallet.kind === 'off' ? (
            <>
              Splashz hasn&rsquo;t switched business wallets on for this workspace. <PasskeyLine minor={wallet.passkeyUsdcMinor} />
            </>
          ) : (
            <>Your membership doesn&rsquo;t cover this business&rsquo;s wallet. Ask an owner. </>
          )}
          <OpenWalletLink />
        </p>
      </>
    );
  }
  return (
    <>
      <p className="mt-2 text-lg font-bold text-white">Balance unavailable</p>
      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[13px] font-medium text-white/85" role="status">
        We couldn&rsquo;t read it from Sui.
        <button type="button" onClick={onRetry} className="inline-flex min-h-11 items-center gap-1 font-semibold text-white underline decoration-1 underline-offset-2">
          <RefreshCw size={13} aria-hidden="true" />
          Try again
        </button>
      </p>
    </>
  );
}
