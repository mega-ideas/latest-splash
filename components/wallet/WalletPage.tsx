'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { Lock, RefreshCw } from 'lucide-react';

import DashPageHeader from '@/components/dashboard/DashPageHeader';
import { QuietButton } from '@/components/transfer/ui';
import WalletActivity from '@/components/stablecoin/WalletActivity';
import type { GovernanceBannerAlert } from '@/lib/server/governance-events';
import { walletActions } from '@/lib/team/view';
import AddFunds from './AddFunds';
import AlertsCard from './AlertsCard';
import BalanceCard from './BalanceCard';
import FundingHistory from './FundingHistory';
import FundingSources from './FundingSources';
import Migration from './Migration';
import RulesCard from './RulesCard';
import SetupWallet from './SetupWallet';
import SignersCard from './SignersCard';
import SigningInbox from './SigningInbox';
import Withdraw from './Withdraw';
import { Card, Loading, Note, useLoad } from './parts';
import type { FundingOptions, Overview } from './types';

/**
 * Wallet (v2 brief 5.5), built from the Send USDC page and keeping its look:
 * the same blocks, tokens and spacing. Sending a payment is Transfer's;
 * USDY is Treasury's. This page is the business's own wallet: its balance,
 * how money gets in (Add funds) and out to its own bank (Withdraw), where it
 * may come from (funding sources), what happened, who signs, the spending
 * rules, and what Splash has announced.
 *
 * Whatever cannot be read is said so, never guessed. Every section reads
 * the signed-in person's own business only; none takes a business, a wallet
 * or an address from the page.
 */
export default function WalletPage({ alerts }: { alerts: GovernanceBannerAlert[] }) {
  const overview = useLoad<Overview>('/api/wallet/overview', 'Your wallet could not be loaded.');
  const ready = overview.data?.walletState === 'ready';
  const funding = useLoad<FundingOptions>(ready ? '/api/wallet/funding' : null, 'Your funding options could not be loaded.');
  const [version, setVersion] = useState(0);
  const { reload: reloadOverview } = overview;
  const { reload: reloadFunding } = funding;
  const changed = useCallback(() => {
    reloadOverview();
    reloadFunding();
    setVersion((v) => v + 1);
  }, [reloadOverview, reloadFunding]);

  const header = (
    <DashPageHeader
      kicker="USDC on Sui · mainnet"
      title="Wallet"
      description="Your business’s USDC, held in a wallet your owners sign for. Splashz has no key to it. To pay someone, use Transfer."
    />
  );

  if (overview.loading) return <Frame>{header}<Loading label="Reading your wallet…" /></Frame>;
  if (!overview.data) {
    return (
      <Frame>
        {header}
        <Note tone="error">{overview.error}</Note>
        <div><QuietButton type="button" onClick={overview.reload}><RefreshCw className="h-4 w-4" aria-hidden="true" />Try again</QuietButton></div>
      </Frame>
    );
  }
  const o = overview.data;
  const owner = o.role === 'OWNER';

  if (o.walletState === 'off') {
    return (
      <Frame>
        {header}
        <div role="status" className="flex items-start gap-3 rounded-xl border border-[var(--warn)] bg-[var(--warn-bg)] p-4 text-sm text-[#1F4452]">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warn-ink)]" aria-hidden="true" />
          <span>Business wallets are not open for your workspace yet. Nothing has been changed, and your Splashz contact will tell you when they are.</span>
        </div>
      </Frame>
    );
  }
  if (o.walletState === 'unavailable') {
    return (
      <Frame>
        {header}
        <Note tone="error">Splashz could not reach the chain to read your wallet. Nothing was changed.</Note>
        <div><QuietButton type="button" onClick={overview.reload}><RefreshCw className="h-4 w-4" aria-hidden="true" />Try again</QuietButton></div>
      </Frame>
    );
  }
  if (o.walletState === 'none' || o.walletState === 'pending') {
    return (
      <Frame>
        {header}
        <SigningInbox onChanged={changed} />
        {o.walletState === 'pending' ? (
          <Card id="wallet-pending" title="Your business wallet is being set up">
            <Note>The first step is signed. Each owner signs the next on their own device; it is under Needs your signature on their Wallet page. When enough owners have signed, this page shows your balance.</Note>
          </Card>
        ) : owner ? (
          <SetupWallet onChanged={changed} />
        ) : (
          <Card id="no-wallet" title="No business wallet yet"><Note>An owner creates the business wallet. You will see it here when it exists.</Note></Card>
        )}
      </Frame>
    );
  }

  const fundingReady = funding.data;
  // Add funds and Withdraw are an owner's to give, member by member. The server sends what this person may do; nothing is offered without it.
  // Until the business check is complete nothing moves (Sky, 19 Dec 2026): the balance is shown, Add funds and Withdraw are not offered.
  const lockedReason = o.locked?.reason ?? null;
  const actions = lockedReason ? { addFunds: false, withdraw: false, notice: null } : walletActions(o.access);
  return (
    <Frame>
      {header}
      <SigningInbox onChanged={changed} />
      {lockedReason ? <MoneyLocked reason={lockedReason} /> : null}
      <div className="grid gap-5 xl:grid-cols-[1.5fr_1fr]">
        <div className="space-y-4">
          <BalanceCard overview={o} actions={actions} />
          {actions.addFunds ? (
            fundingReady ? (
              <AddFunds funding={fundingReady} canAdd onChanged={changed} />
            ) : (
              <Card id="top-up" title="Add funds">{funding.error ? <Note tone="error">{funding.error}</Note> : <Loading label="Loading…" />}</Card>
            )
          ) : null}
          {actions.withdraw ? <Withdraw canAsk owner={owner} onChanged={changed} /> : null}
          {actions.notice ? (
            <Card id="funds-access" title="Add funds and Withdraw">
              <Note>{actions.notice}</Note>
            </Card>
          ) : null}
          <FundingHistory refreshKey={version} />
          {fundingReady ? <FundingSources funding={fundingReady} owner={owner} onChanged={changed} /> : null}
          {o.wallet ? <WalletActivity address={o.wallet} splash={false} refreshKey={version} /> : null}
        </div>
        <aside className="space-y-4">
          <SignersCard overview={o} onChanged={changed} />
          <RulesCard owner={owner} />
          <Migration onChanged={changed} />
          <AlertsCard alerts={alerts} owner={owner} />
        </aside>
      </div>
    </Frame>
  );
}

/** The Jade lock: money opens after the business check. The reason is the server's own words for this business's state. */
function MoneyLocked({ reason }: { reason: string }) {
  return (
    <section role="status" aria-labelledby="money-locked-title" className="dash-surface flex flex-col items-center gap-3 px-6 py-8 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[var(--ink-outline)] bg-[var(--warn-bg)] shadow-[0_4px_0_var(--ink-outline)]">
        <Lock className="h-6 w-6 text-[var(--ink-outline)]" aria-hidden="true" />
      </span>
      <h2 id="money-locked-title" className="text-2xl font-black tracking-tight text-[var(--ink-outline)]">Money opens after your business check</h2>
      <p className="max-w-xl text-sm leading-6 text-[var(--ink-body)]">Until your business is verified, nothing comes in or goes out, on any chain or coin. {reason}</p>
      <Link href="/dashboard/setup" className="dash-btn dash-btn-gold inline-flex min-h-11 items-center !px-5 !py-2 !text-[14px]">Continue your business check</Link>
    </section>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  // .jade: the 19 Dec 2026 Jade look (app/globals.css), on this page only for now.
  return <div className="jade mx-auto w-full max-w-6xl space-y-5">{children}</div>;
}
