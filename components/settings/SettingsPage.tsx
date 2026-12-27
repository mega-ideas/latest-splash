'use client';

import { useCallback, useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { Lock, RefreshCw, Settings as SettingsIcon } from 'lucide-react';

import ApprovalsInbox from '@/components/approvals/ApprovalsInbox';
import MemWalBehaviorCard from '@/components/MemWalBehaviorCard';
import { QuietButton } from '@/components/transfer/ui';
import AlertsCard from '@/components/wallet/AlertsCard';
import FundingSources from '@/components/wallet/FundingSources';
import SavedWallets from '@/components/wallet/SavedWallets';
import type { InCharge } from '@/components/wallet/Migration';
import SignersCard from '@/components/wallet/SignersCard';
import SigningInbox from '@/components/wallet/SigningInbox';
import { Card, Loading, Note, useLoad } from '@/components/wallet/parts';
import type { FundingOptions, Overview, SavedWallet } from '@/components/wallet/types';
import type { GovernanceBannerAlert } from '@/lib/server/governance-events';
import { canEditControls } from '@/lib/settings-page/controls';
import { settingsWallet } from '@/lib/settings-page/wallet-gate';
import { explainSpendFailure } from '@/lib/team-rules/states';
import type { SpendWire } from '@/lib/team-rules/view';
import type { TeamWire } from '@/lib/team/view';
import ApprovalChannelCard from './ApprovalChannelCard';
import BillingCard from './BillingCard';
import LimitsCard from './LimitsCard';
import NameCard from './NameCard';
import OperatingControls, { OperatingControlsUnavailable, useOperatingSettings } from './OperatingControls';
import PolicyCard from './PolicyCard';
import RulesSection from './RulesSection';
import TeamCard from './TeamCard';
import type { StaffChoice } from './RuleForm';
import { friendlyError, SIGN_IN_HREF, SIGNED_OUT_TEXT } from '@/lib/ui/friendly-error';

type TabId = 'team' | 'rules' | 'limits' | 'security' | 'notifications' | 'zeke' | 'billing';

/** The tabs of the handoff design (Dashboard-Settings, 19 Dec 2026), in its order. Billing is added only while its switch is on. */
const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'team', label: 'Team and roles' },
  { id: 'rules', label: 'Spending rules' },
  { id: 'limits', label: 'Limits' },
  { id: 'security', label: 'Security' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'zeke', label: 'Zeke' },
];

/**
 * Links elsewhere still name the old section anchors (rules, add-person,
 * #limits, #controls, #signers, #approvals ...). Each one opens the tab that
 * now holds it, and the browser then scrolls to the anchor inside it.
 */
const TAB_OF_ANCHOR: Record<string, TabId> = {
  team: 'team',
  name: 'team',
  'add-person': 'team',
  rules: 'rules',
  policy: 'rules',
  funding: 'rules',
  'wallet-note': 'rules',
  limits: 'limits',
  controls: 'limits',
  security: 'security',
  signers: 'security',
  notifications: 'notifications',
  approvals: 'notifications',
  alerts: 'notifications',
  'upgrade-alerts': 'notifications',
  zeke: 'zeke',
  billing: 'billing',
};

/**
 * Settings (v2 brief 5.9, laid out as the 19 Dec 2026 handoff): one card of
 * tabs. Team and roles; the spending rules the wallet signed, with where funds
 * may come from; the limits from Splash beside the business's own payment
 * limits; security (the switches, the approval signer and the wallet's
 * signers); how approvals and alerts reach you; and what Zeke remembers. The
 * rules, the policy and the signers are the §4.2 and §4.1 backend: an owner's
 * change is a request the owners sign on their own devices. Billing is built
 * behind its switch and shown only when it is on.
 *
 * With no business wallet the Spending rules tab says so once, in one card,
 * and every tab that needs no wallet still works. Every section reads the
 * signed-in person's own business and none takes a business, a wallet or an
 * address from the page.
 */
export default function SettingsPage({ alerts, billingOn }: { alerts: GovernanceBannerAlert[]; billingOn: boolean }) {
  const overview = useLoad<Overview>('/api/wallet/overview', 'Your wallet could not be read.');
  const wallet = settingsWallet(overview.data?.walletState);
  const { manage } = wallet;
  const spend = useLoad<SpendWire>(manage ? '/api/wallet/spending-rules' : null, 'The spending rules could not be read.', explainSpendFailure);
  const funding = useLoad<FundingOptions>(manage ? '/api/wallet/funding' : null, 'Your funding options could not be loaded.');
  const saved = useLoad<{ sources: SavedWallet[] }>(manage ? '/api/wallet/funding/sources' : null, 'Your saved wallets could not be loaded.');
  const charge = useLoad<InCharge>(manage ? '/api/wallet/persons-in-charge' : null, 'The people in charge could not be loaded.');
  // The team is the database's, not the chain's: it is managed here before a business wallet exists too.
  const people = useLoad<TeamWire>('/api/team', 'The team could not be loaded.');
  const ops = useOperatingSettings();
  const { reload: reloadOverview } = overview;
  const { reload: reloadSpend } = spend;
  const { reload: reloadFunding } = funding;
  const { reload: reloadSaved } = saved;
  const { reload: reloadCharge } = charge;
  const changed = useCallback(() => {
    reloadOverview();
    reloadSpend();
    reloadFunding();
    reloadSaved();
    reloadCharge();
  }, [reloadOverview, reloadSpend, reloadFunding, reloadSaved, reloadCharge]);

  const tabs = billingOn ? [...TABS, { id: 'billing' as const, label: 'Billing' }] : TABS;
  const [tab, setTab] = useState<TabId>('team');

  // The address names the tab: a link to /dashboard/settings#rules opens Spending rules, and so does Back after a change.
  useEffect(() => {
    const fromHash = () => {
      const anchor = decodeURIComponent(window.location.hash.replace(/^#/, ''));
      const next = TAB_OF_ANCHOR[anchor];
      if (next && (next !== 'billing' || billingOn)) setTab(next);
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, [billingOn]);

  const choose = (next: TabId) => {
    setTab(next);
    window.history.replaceState(null, '', `#${next}`);
  };

  // Arrow keys move between tabs (WAI-ARIA tabs pattern); Tab moves into the panel.
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const at = tabs.findIndex((t) => t.id === tab);
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const jump = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
    if (!step && jump === null) return;
    event.preventDefault();
    const next = tabs[jump ?? (at + step + tabs.length) % tabs.length];
    choose(next.id);
    document.getElementById(`settings-tab-${next.id}`)?.focus();
  };

  const o = overview.data;
  const owner = o?.role === 'OWNER';
  // The limits are the owners' and the Finance lead's to see; they need no wallet, only a business.
  const limitsVisible = Boolean(people.data?.you.manager);
  const view = spend.data;
  const staff: StaffChoice[] = (charge.data?.members ?? [])
    .filter((m) => m.role === 'maker' || m.role === 'checker')
    .map((m) => ({ userId: m.userId, name: m.name, role: m.role, hasRule: Boolean(view?.rules.some((r) => r.userId === m.userId)), hasPasskey: m.hasPasskey }));

  /** What to say about the wallet, once: it is being read, it is not open, it is not set up, or it is being set up. */
  const walletNote = (): ReactNode => {
    switch (wallet.note) {
      case 'loading':
        return overview.error ? (
          <div className="space-y-3">
            <Note tone="error">{friendlyError(overview.error)}</Note>
            {friendlyError(overview.error) === SIGNED_OUT_TEXT ? (
              <Link href={SIGN_IN_HREF} className="dash-btn jd-st-cta">Sign in again</Link>
            ) : (
              <QuietButton type="button" onClick={overview.reload}><RefreshCw className="h-4 w-4" aria-hidden="true" />Try again</QuietButton>
            )}
          </div>
        ) : <Loading label="Reading your wallet…" />;
      case 'off':
        return <p role="status" className="flex items-start gap-2 text-[15px] leading-6 text-[var(--jd-text)]"><Lock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warn-ink)]" aria-hidden="true" />Business wallets are not open for your workspace yet, so there is no team to give spending rules to, no signers and no funding sources to manage. Your Splashz contact will tell you when they are.</p>;
      case 'unavailable':
        return <Note tone="error">Splashz could not reach the chain to read your wallet. Nothing was changed.</Note>;
      case 'pending':
        return <Note>Your business wallet is being set up. Each owner opens the <Link href="/dashboard/wallet" className="font-semibold underline">Wallet page</Link> and signs the next step there, on their own device. Rules, signers and funding sources are managed here after that.</Note>;
      default:
        return <Note>You have no business wallet yet. {owner ? <>An owner creates it on the <Link href="/dashboard/wallet" className="font-semibold underline">Wallet page</Link>; the team&rsquo;s spending rules, signers and funding sources are managed here after that.</> : 'An owner creates it; the team’s spending rules, signers and funding sources appear here after that.'}</Note>;
    }
  };

  const controlsCard = (part: 'limits' | 'security') =>
    ops.settings ? (
      <OperatingControls part={part} settings={ops.settings} setSettings={ops.setSettings} editable={canEditControls(o?.role)} />
    ) : ops.problem ? (
      <OperatingControlsUnavailable part={part} problem={ops.problem} />
    ) : (
      <Card id={part === 'limits' ? 'controls' : 'security-controls'} title={part === 'limits' ? 'Your payment limits' : 'Security'}><Loading label="Reading your controls…" /></Card>
    );

  const panel = (): ReactNode => {
    switch (tab) {
      case 'team':
        return (
          <div className="jd-st-stack">
            <NameCard />
            <TeamCard people={people} charge={charge} spend={view} walletReady={manage} onChanged={changed} />
          </div>
        );
      case 'rules':
        return manage ? (
          <>
            {view ? <PolicyCard owner={owner === true} spend={view} onChanged={changed} /> : null}
            <RulesSection owner={owner === true} spend={view} loading={spend.loading} error={spend.error} onRetry={spend.reload} staff={staff} staffLoading={charge.loading} staffError={charge.error} onRetryStaff={charge.reload} onChanged={changed} />
            <div id="funding" className="scroll-mt-24 space-y-5">
              <SavedWallets saved={saved} owner={owner === true} onChanged={changed} />
              {funding.data ? (
                <FundingSources funding={funding.data} owner={owner === true} onChanged={changed} />
              ) : (
                <Card title="Bank accounts and cards">{funding.error ? <Note tone="error">{funding.error}</Note> : <Loading label="Loading…" />}</Card>
              )}
            </div>
          </>
        ) : (
          <Card id="wallet-note" title="Spending rules">{walletNote()}</Card>
        );
      case 'limits':
        return (
          <>
            {limitsVisible ? <LimitsCard controls={ops.settings ? { perTransferUsd: ops.settings.perTransferLimitUsd, dailyUsd: ops.settings.dailyLimitUsd } : ops.problem ? null : undefined} /> : null}
            {controlsCard('limits')}
          </>
        );
      case 'security':
        return (
          <>
            {controlsCard('security')}
            {manage && o ? <SignersCard overview={o} onChanged={changed} /> : null}
          </>
        );
      case 'notifications':
        return (
          <div id="approvals" className="jd-st-stack scroll-mt-24">
            {ops.settings ? (
              <ApprovalChannelCard whatsappEnabled={ops.settings.whatsappEnabled} approvalChannel={ops.settings.approvalChannel} onChange={(patch) => ops.setSettings((current) => (current ? { ...current, ...patch } : current))} />
            ) : null}
            <ApprovalsInbox />
            <div id="alerts" className="scroll-mt-24">
              <AlertsCard alerts={alerts} owner={owner === true} />
            </div>
          </div>
        );
      case 'zeke':
        return (
          <section aria-labelledby="settings-zeke-title" className="jd-st-zeke">
            <h2 id="settings-zeke-title">Zeke</h2>
            <p className="jd-st-sub">What Zeke has learned about how your business works. Patterns only: no amounts, account numbers or ID numbers.</p>
            <MemWalBehaviorCard variant="zeke-table" assistantName="Zeke" />
            <p className="jd-st-sub">
              Zeke never approves or sends money. A person on your team always approves. To forget a pattern, open <Link href="/dashboard/zeke">Zeke</Link>.
            </p>
          </section>
        );
      case 'billing':
        return billingOn ? <BillingCard owner={owner === true} /> : null;
    }
  };

  return (
    <div className="jd-st mx-auto w-full max-w-7xl space-y-5">
      <header className="jd-st-head">
        <span className="dash-kicker"><SettingsIcon className="h-4 w-4" aria-hidden="true" />Workspace</span>
        <h1 className="dash-title mt-2">Settings</h1>
        <p className="dash-page-desc">Who does what, the rules your wallet signed, and how you hear about things.</p>
      </header>

      {wallet.inbox ? <SigningInbox onChanged={changed} /> : null}

      <section className="dash-block jd-st-card" aria-label="Settings">
        <div role="tablist" aria-label="Settings sections" className="jd-st-tabs">
          {tabs.map((t) => (
            <button
              key={t.id}
              id={`settings-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls={`settings-panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => choose(t.id)}
              onKeyDown={onTabKey}
              className="jd-st-tab"
            >
              {t.label}
            </button>
          ))}
        </div>
        <div id={`settings-panel-${tab}`} role="tabpanel" aria-labelledby={`settings-tab-${tab}`} className="jd-st-panel min-w-0">
          {panel()}
        </div>
      </section>
    </div>
  );
}
