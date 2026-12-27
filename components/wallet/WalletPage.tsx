'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, BookOpen, Check, Lock, RefreshCw, ShieldCheck, Wallet, X } from 'lucide-react';

import DashPageHeader from '@/components/dashboard/DashPageHeader';
import { Modal, PrimaryButton, QuietButton } from '@/components/transfer/ui';
import WalletActivity from '@/components/stablecoin/WalletActivity';
import type { GovernanceBannerAlert } from '@/lib/server/governance-events';
import { walletActions } from '@/lib/team/view';
import { sectionFromHash } from '@/lib/wallet-page/phone';
import AddFunds from './AddFunds';
import AlertsCard from './AlertsCard';
import FinishWallet from './FinishWallet';
import BalanceCard from './BalanceCard';
import FundingHistory from './FundingHistory';
import FundingSources from './FundingSources';
import HoldingsCard from './HoldingsCard';
import Migration from './Migration';
import OpenBusinessAccount, { VerifyBusinessAccount } from './OpenBusinessAccount';
import RulesCard from './RulesCard';
import SavedWallets from './SavedWallets';
import SetupWallet from './SetupWallet';
import SignersCard from './SignersCard';
import SigningInbox from './SigningInbox';
import Withdraw from './Withdraw';
import { BackToWallet, Card, Loading, Note, useLoad, useStoredFlag } from './parts';
import type { FundingOptions, Overview, SavedWallet } from './types';

/**
 * Wallet (v2 brief 5.5), built from the Send USDC page and keeping its look:
 * the same blocks, tokens and spacing. Sending a payment is Transfer's;
 * USDY is Treasury's. This page is the business's own wallet: its balance,
 * how money gets in (Add funds) and out to its own saved wallet or bank
 * (Withdraw), the wallets it saved for both, what happened, who signs, the spending
 * rules, and what Splash has announced.
 *
 * One full-width page (Sky, 20 Dec 2026): the balance beside what the
 * business owns, then money in and out together, then who signs and the
 * rules at the bottom. A pill at the top right says whether the wallet is
 * live. Add funds and Withdraw each open as their own step page in place of
 * it (Jade, 19 Dec 2026): the address says which (#top-up, #withdraw), so
 * the browser's Back and a shared link both work.
 *
 * Whatever cannot be read is said so, never guessed. Every section reads
 * the signed-in person's own business only; none takes a business, a wallet
 * or an address from the page.
 */
export default function WalletPage({ alerts }: { alerts: GovernanceBannerAlert[] }) {
  const overview = useLoad<Overview>('/api/wallet/overview', 'Your wallet could not be loaded.');
  const ready = overview.data?.walletState === 'ready';
  const funding = useLoad<FundingOptions>(ready ? '/api/wallet/funding' : null, 'Your funding options could not be loaded.');
  const saved = useLoad<{ sources: SavedWallet[] }>(ready ? '/api/wallet/funding/sources' : null, 'Your saved wallets could not be loaded.');
  const [version, setVersion] = useState(0);
  const view = useView();
  const { reload: reloadOverview } = overview;
  const { reload: reloadFunding } = funding;
  const { reload: reloadSaved } = saved;
  const changed = useCallback(() => {
    reloadOverview();
    reloadFunding();
    reloadSaved();
    setVersion((v) => v + 1);
  }, [reloadOverview, reloadFunding, reloadSaved]);

  // Live or not, once it is known; a wallet that could not be read gets no pill rather than a guess.
  const state = overview.data?.walletState;
  const live = state === 'ready' ? true : state === 'none' || state === 'pending' || state === 'off' ? false : null;
  const header = (
    <>
      <DashPageHeader title="Wallet" className="sm:items-start" actions={live === null ? undefined : <LivePill live={live} />} />
      <WalletTip />
    </>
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
        <div role="status" className="flex items-start gap-3 rounded-xl border border-[var(--warn)] bg-[var(--warn-bg)] p-4 text-sm text-[var(--ink-text)]">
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
  // Setup (Sky, 20 Dec 2026): a business with no wallet yet sees one button, which opens a guide to how the wallet works. From the
  // guide the person starts the step they are on, and it runs right here: the business's account on Sui is opened by the founder's
  // passkey and marked verified by Splash; then the wallet is created and the owners sign it. A passkey a step needs is set up in a
  // dialog on the step, and every signature for a step is signed in the step. Past the first step, the step shows straight away.
  if (o.walletState === 'none' || o.walletState === 'pending') {
    return (
      <Frame>
        {header}
        <WalletSetup step={setupStepOf(o)} owner={owner} onChanged={changed} />
        <SigningInbox onChanged={changed} skip={SETUP_PURPOSES} />
      </Frame>
    );
  }

  const fundingReady = funding.data;
  const receiving = Boolean(fundingReady?.channels.receiving?.enabled);
  // Add funds and Withdraw are an owner's to give, member by member. The server sends what this person may do; nothing is offered without it.
  // Until the business check is complete nothing moves (Sky, 19 Dec 2026): the balance is shown, Add funds and Withdraw are not offered.
  const lockedReason = o.locked?.reason ?? null;
  const actions = lockedReason ? { addFunds: false, withdraw: false, notice: null } : walletActions(o.access);
  // Add funds and Withdraw replace the Wallet while they are open; someone without the access stays on the Wallet.
  // All three stay mounted, so leaving a top-up's page keeps its address, countdown and progress for when the person comes back.
  const shown = view === 'add' && actions.addFunds ? 'add' : view === 'withdraw' && actions.withdraw ? 'withdraw' : 'wallet';
  return (
    <Frame>
      {header}
      <div hidden={shown !== 'wallet'} className="space-y-8">
        <SigningInbox onChanged={changed} />
        {lockedReason ? <MoneyLocked reason={lockedReason} /> : null}
        <div className="grid items-start gap-5 lg:grid-cols-[1.35fr_1fr]">
          <BalanceCard overview={o} actions={actions} />
          <HoldingsCard overview={o} receiving={receiving} />
        </div>
        {actions.notice ? (
          <Card id="funds-access" title="Add funds and Withdraw">
            <Note>{actions.notice}</Note>
          </Card>
        ) : null}
        <section aria-labelledby="money-title" className="space-y-4">
          <h2 id="money-title" className="text-lg font-extrabold tracking-tight text-[var(--ink-outline)]">Money in and out</h2>
          <SavedWallets saved={saved} owner={owner} onChanged={changed} />
          <div className="grid items-start gap-5 xl:grid-cols-2">
            <FundingHistory refreshKey={version} owner={owner} onChanged={changed} />
            <div className="space-y-2">
              {o.wallet ? <WalletActivity address={o.wallet} splash={false} refreshKey={version} /> : null}
              <Link href="/dashboard/history" className="jw-link gap-1.5 !text-[14px]">
                Every payment, with its receipt and exports, is in History
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
          {fundingReady ? <FundingSources funding={fundingReady} owner={owner} onChanged={changed} /> : null}
        </section>
        <section aria-labelledby="control-title" className="space-y-4">
          <h2 id="control-title" className="text-lg font-extrabold tracking-tight text-[var(--ink-outline)]">Who signs and the rules</h2>
          <div className="grid items-start gap-5 lg:grid-cols-2">
            <SignersCard overview={o} onChanged={changed} />
            <RulesCard owner={owner} />
          </div>
          <div className="grid items-start gap-5 lg:grid-cols-2">
            <Migration onChanged={changed} />
            <AlertsCard alerts={alerts} owner={owner} />
          </div>
        </section>
      </div>
      {actions.addFunds ? (
        <div hidden={shown !== 'add'} className="space-y-4">
          {fundingReady ? (
            <AddFunds funding={fundingReady} canAdd owner={owner} onChanged={changed} />
          ) : (
            <>
              <BackToWallet />
              <Card id="top-up" title="Add funds" unfolded>{funding.error ? <Note tone="error">{funding.error}</Note> : <Loading label="Loading…" />}</Card>
            </>
          )}
        </div>
      ) : null}
      {actions.withdraw ? (
        <div hidden={shown !== 'withdraw'}>
          <Withdraw saved={saved} canAsk owner={owner} onChanged={changed} />
        </div>
      ) : null}
    </Frame>
  );
}

/** The wallet steps the setup signs in place: they are not listed again under Needs your signature. */
const SETUP_PURPOSES = ['open_business_account', 'nominate_wallet', 'register_wallet'] as const;

type SetupStep = 1 | 2 | 3 | 4;

/** Which setup step the business is on, from what the server read: an older server that does not say where the account stands has one. */
function setupStepOf(o: Overview): SetupStep {
  if (o.walletState === 'pending') return 4;
  if (o.businessAccount === 'none') return 1;
  if (o.businessAccount === 'pending_verify') return 2;
  return 3;
}

/** Live or not, in words and a dot; the words carry the meaning. */
function LivePill({ live }: { live: boolean }) {
  return (
    <span role="status" className={`jd-pill jw-live-pill ${live ? 'jd-pill-ok' : 'jd-pill-off'}`}>
      {live ? 'Live' : 'Not live yet'}
    </span>
  );
}

/**
 * The page's one line of explanation, as a small tip a person can close
 * (Sky, 20 Dec 2026). Closed stays closed on this device.
 */
function WalletTip() {
  const [closed, setClosed] = useStoredFlag('splash.wallet.tip-closed', false);
  if (closed) return null;
  return (
    <aside aria-label="Tip" className="jw-tip">
      <span className="jw-tip-face" aria-hidden="true"><ShieldCheck className="h-4 w-4" /></span>
      <p className="jw-tip-bubble">
        Your business’s USDC, held in a wallet your owners sign for. Splashz has no key to it. To pay someone, use{' '}
        <Link href="/dashboard/transfer" className="font-bold underline underline-offset-2">Payments</Link>.
      </p>
      <button type="button" onClick={() => setClosed(true)} aria-label="Close the tip" className="jw-icon-btn jw-icon-plain">
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </aside>
  );
}

/** Where each step's own panel is on the page, so the guide can bring it into view. */
const STEP_PANEL: Record<SetupStep, string> = { 1: 'open-account', 2: 'verify-account', 3: 'create-wallet', 4: 'finish-wallet' };

/** What the guide's button says for the step the business is on. */
function stepAction(step: SetupStep, owner: boolean): string {
  if (step === 1) return 'Open your business account';
  if (step === 2) return 'See where the check stands';
  if (step === 3) return owner ? 'Create the wallet' : 'See where it stands';
  return 'Sign to make it live';
}

/**
 * Setup, before there is a wallet. A business that has not started sees one
 * button in the middle, which opens the guide; the guide's own button starts
 * the step the business is on, here on the page. Once started (or past the
 * first step), the step's panel shows, with the guide a click away.
 */
function WalletSetup({ step, owner, onChanged }: { step: SetupStep; owner: boolean; onChanged: () => void }) {
  const [started, setStarted] = useStoredFlag('splash.wallet.setup-started', false);
  const [guide, setGuide] = useState(false);
  const [focusStep, setFocusStep] = useState(false);
  const showStep = started || step > 1;

  // After "start" in the guide, the step's panel is on the page: bring it into view and put focus on its first control.
  // The panel may still be reading its own state, so this looks again for a moment until its first control is there.
  useEffect(() => {
    if (!focusStep || guide) return;
    let tries = 0;
    let scrolled = false;
    const timer = window.setInterval(() => {
      tries += 1;
      const panel = document.getElementById(STEP_PANEL[step]) ?? document.getElementById('no-wallet');
      if (panel && !scrolled) {
        panel.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        scrolled = true;
      }
      const control = panel?.querySelector<HTMLElement>('button:not([disabled]), a[href]');
      if (control || tries > 30) {
        control?.focus({ preventScroll: true });
        window.clearInterval(timer);
        setFocusStep(false);
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [focusStep, guide, step]);

  const start = () => {
    setStarted(true);
    setGuide(false);
    setFocusStep(true);
  };

  return (
    <>
      {showStep ? (
        <div className="space-y-4">
          <div>
            <button type="button" onClick={() => setGuide(true)} className="jw-link gap-2 !text-[14px]">
              <BookOpen className="h-4 w-4" aria-hidden="true" />
              How the wallet works
            </button>
          </div>
          {step === 1 ? (
            <OpenBusinessAccount onChanged={onChanged} />
          ) : step === 2 ? (
            <VerifyBusinessAccount owner={owner} onChanged={onChanged} />
          ) : step === 4 ? (
            <FinishWallet owner={owner} onChanged={onChanged} />
          ) : owner ? (
            <SetupWallet onChanged={onChanged} />
          ) : (
            <Card id="no-wallet" title="No business wallet yet" unfolded><Note>An owner creates the business wallet. You will see it here when it exists.</Note></Card>
          )}
        </div>
      ) : (
        <section aria-labelledby="setup-start-title" className="dash-surface jw-setup-start">
          <span className="jw-setup-icon" aria-hidden="true"><Wallet className="h-7 w-7" /></span>
          <h2 id="setup-start-title" className="jw-title-lg">Set up your business wallet</h2>
          <p className="jw-sub max-w-md">A short guide shows how the wallet works and how your passkey signs for it. You start each step from there, on this page.</p>
          <button type="button" onClick={() => setGuide(true)} className="dash-btn dash-btn-gold inline-flex min-h-11 items-center gap-2 !px-6 !py-2 !text-[15px]">
            <BookOpen className="h-4 w-4" aria-hidden="true" />
            Open the guide
          </button>
        </section>
      )}
      <WalletGuide open={guide} onClose={() => setGuide(false)} step={step} owner={owner} onStart={start} />
    </>
  );
}

const GUIDE_PAGES = ['How it works', 'Creating it', 'Your passkey', 'More owners'] as const;

/** The setup in order, for the guide's second page. */
const SETUP_STEPS: ReadonlyArray<{ title: string; body: string }> = [
  { title: 'Open your business account', body: 'Your business gets its own account on Sui. Your passkey becomes its owner. It holds no money.' },
  { title: 'Splashz verifies it', body: 'Splashz marks the account as belonging to your checked business. There is nothing for you to do.' },
  { title: 'Create the wallet', body: 'Every owner with a passkey becomes a signer. The founder signs to start it.' },
  { title: 'Owners sign', body: 'Each owner signs with their own passkey. When enough have signed, the wallet is live.' },
];

/**
 * The wallet guide (Sky, 20 Dec 2026): a side sheet in the shared accessible
 * Modal (focus kept inside, Escape and the close button close it, focus
 * returns to the opener). Four short pages; every page offers the step the
 * business is on, which closes the guide and starts that step on the page.
 */
function WalletGuide({ open, onClose, step, owner, onStart }: { open: boolean; onClose: () => void; step: SetupStep; owner: boolean; onStart: () => void }) {
  const [page, setPage] = useState(0);
  const close = () => {
    setPage(0);
    onClose();
  };
  return (
    <Modal open={open} onClose={close} title={GUIDE_PAGES[page]} eyebrow="Wallet guide" side>
      <div className="flex min-h-full flex-col gap-5">
        <nav aria-label="Guide pages">
          <ul className="flex flex-wrap gap-1.5">
            {GUIDE_PAGES.map((label, i) => (
              <li key={label}>
                <button type="button" onClick={() => setPage(i)} aria-current={i === page ? 'page' : undefined} className="jw-guide-tab">{label}</button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="jw-guide-body flex-1 space-y-3">
          {page === 0 ? (
            <>
              <p>Your business’s USDC sits in its own wallet on Sui. Your owners control it together.</p>
              <p>Money moves only when enough owners sign, each with their own passkey. Splashz has no key, so Splashz cannot move it.</p>
              <p>Add funds, Withdraw and every payment use this one wallet, and the Wallet page shows what came in and went out.</p>
            </>
          ) : page === 1 ? (
            <ol className="space-y-3">
              {SETUP_STEPS.map((s, i) => {
                const n = (i + 1) as SetupStep;
                const status = n < step ? 'Done' : n === step ? 'You are here' : 'Later';
                return (
                  <li key={s.title} className={`jw-guide-step ${n === step ? 'is-now' : ''}`}>
                    <span className={`jw-dot ${n < step ? 'jw-dot-done' : n === step ? 'jw-dot-now' : 'jw-dot-next'}`} aria-hidden="true">{n < step ? <Check className="h-4 w-4" strokeWidth={3} /> : null}</span>
                    <span className="min-w-0">
                      <span className="jw-h block">{s.title} <span className="jw-guide-status">{status}</span></span>
                      <span className="jw-sub block">{s.body}</span>
                    </span>
                  </li>
                );
              })}
            </ol>
          ) : page === 2 ? (
            <>
              <p>A passkey is how you sign: your fingerprint, your face or your device’s PIN, on this device. There is no password to remember, and it cannot be typed into a fake site.</p>
              <p>When a step needs your passkey and you do not have one yet, a window opens on that step to set it up. It takes a minute. Then you sign with one tap.</p>
              <p>Your passkey stays on your device. Splashz never sees it and cannot sign for you.</p>
            </>
          ) : (
            <>
              <p>The wallet’s signers are your business’s owners, each with their own passkey. Two of them must sign before money moves, unless your business chose one signer.</p>
              <p>Another owner opens this Wallet page on their own phone or laptop and sets up a passkey here. An owner without a passkey is not a signer.</p>
              <p>Once the wallet is live, an owner added later joins with Change who signs on this page: the current signers approve, then the new signers confirm.</p>
            </>
          )}
        </div>
        <div className="sticky bottom-0 -mx-5 space-y-3 border-t border-[var(--jd-line)] bg-white px-5 pb-1 pt-4 sm:-mx-6 sm:px-6">
          <PrimaryButton type="button" onClick={onStart} className="w-full !text-[15px]">
            {stepAction(step, owner)}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </PrimaryButton>
          <div className="flex items-center justify-between gap-3">
            <button type="button" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0} className="jw-link !text-[14px] disabled:invisible">Back</button>
            <button type="button" onClick={() => setPage((p) => Math.min(GUIDE_PAGES.length - 1, p + 1))} disabled={page === GUIDE_PAGES.length - 1} className="jw-link !text-[14px] disabled:invisible">Next: {GUIDE_PAGES[Math.min(page + 1, GUIDE_PAGES.length - 1)]}</button>
          </div>
        </div>
      </div>
    </Modal>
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

/** Which page the address names: the Wallet, Add funds (#top-up) or Withdraw (#withdraw). Each switch starts at the top. */
function useView(): 'wallet' | 'add' | 'withdraw' {
  const [view, setView] = useState<'wallet' | 'add' | 'withdraw'>('wallet');
  useEffect(() => {
    const read = () => {
      const section = sectionFromHash(window.location.hash);
      const next = section === 'top-up' ? 'add' : section === 'withdraw' ? 'withdraw' : 'wallet';
      setView((was) => {
        if (was !== next) window.scrollTo({ top: 0 });
        return next;
      });
    };
    read();
    window.addEventListener('hashchange', read);
    window.addEventListener('popstate', read);
    return () => {
      window.removeEventListener('hashchange', read);
      window.removeEventListener('popstate', read);
    };
  }, []);
  return view;
}

function Frame({ children }: { children: React.ReactNode }) {
  // .jade: the 19 Dec 2026 Jade look (app/globals.css). The full width of the content area (Sky, 20 Dec 2026).
  return <div className="jade w-full space-y-5">{children}</div>;
}
