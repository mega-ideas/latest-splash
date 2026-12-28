'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CircleHelp, ReceiptText, ShieldCheck, Wallet } from 'lucide-react';

import { useLaunchScope } from '@/components/dashboard/CustodyPhaseContext';
import { usePhone } from '@/components/dashboard/Device';
import JadeStepper from '@/components/dashboard/JadeStepper';
import { useTeamAccess } from '@/components/team/useTeamAccess';
import { walletActions } from '@/lib/team/view';
import { formatUsdc } from '@/lib/fees/copy';
import { newIntentKey, draftStorageKey, parseDraft, serializeDraft, type TransferDraft } from '@/lib/transfer/draft';
import { parseAmountMinor } from '@/lib/transfer/plan';
import { call, type Beneficiary, type Context, type SavedRecipient } from './api';
import type { Balance, Chosen, Flow, Made } from './flow';
import HowItWorks from './HowItWorks';
import PhoneTransfer from './PhoneTransfer';
import StepAmount from './StepAmount';
import StepDetails from './StepDetails';
import StepReceipt from './StepReceipt';
import StepReview from './StepReview';
import StepWho from './StepWho';
import TransferTabs from './TransferTabs';
import { FlowState } from './ui';

const STEPS = ['Who you’re paying', 'Recipient details', 'Amount and pay from', 'Review and approve', 'Receipt'] as const;

const BLANK: Flow = { step: 1, payeeType: null, chosen: null, amountText: '', purposeCode: '', sourceOfFunds: '', reference: '', intentKey: '' };

function draftOf(flow: Flow, topUp: string | null, now: Date): TransferDraft | null {
  const c = flow.chosen;
  if (!c || !flow.intentKey) return null;
  const payee: TransferDraft['payee'] =
    c.kind === 'bank' ? { kind: 'bank', beneficiaryId: c.beneficiaryId, name: c.name, country: c.country } : c.kind === 'splash_business' ? { kind: 'splash_business', businessId: c.businessId, name: c.name } : { kind: 'recipient', recipientId: c.recipientId, name: c.name };
  return {
    v: 1,
    intentKey: flow.intentKey,
    payee,
    amountText: flow.amountText,
    ...(flow.purposeCode ? { purposeCode: flow.purposeCode } : {}),
    ...(flow.sourceOfFunds ? { sourceOfFunds: flow.sourceOfFunds } : {}),
    ...(flow.reference ? { reference: flow.reference } : {}),
    ...(topUp ? { topUp: { fundingIntentId: topUp, startedAt: now.toISOString() } } : {}),
    savedAt: now.toISOString(),
  };
}

function readStore(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStore(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* a draft is a convenience: without storage the page still works */
  }
}

/** The five steps of one payment (v2 brief 5.4): who, details, amount and pay from, review and approve, receipt. */
export default function TransferFlow() {
  const phone = usePhone();
  // Add funds is offered only to someone an owner let use it.
  const canAddFunds = walletActions(useTeamAccess()).addFunds;
  const [flow, setFlow] = useState<Flow>(BLANK);
  const [ctx, setCtx] = useState<Context | null>(null);
  const [ctxState, setCtxState] = useState<'loading' | 'ok' | 'signed_out' | 'denied' | 'failed'>('loading');
  const [balance, setBalance] = useState<Balance>({ state: 'loading' });
  const [recipients, setRecipients] = useState<SavedRecipient[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [made, setMade] = useState<Made | null>(null);
  const [receiptRef, setReceiptRef] = useState<string | null>(null);
  const [topUp, setTopUp] = useState<string | null>(null);
  const [how, setHow] = useState(false);
  const restored = useRef(false);
  const usdcOnly = useLaunchScope() === 'stablecoin';

  const patch = useCallback((change: Partial<Flow>) => setFlow((f) => ({ ...f, ...change })), []);
  const go = useCallback((step: Flow['step']) => {
    setFlow((f) => ({ ...f, step }));
    window.scrollTo({ top: 0 });
  }, []);

  const load = useCallback(async () => {
    const [c, r, b] = await Promise.all([call<Context>('/api/wallet/transfers/context'), call<SavedRecipient[]>('/api/recipients'), call<{ beneficiaries?: Beneficiary[] }>('/api/wallet/payouts')]);
    if (c.status === 401) setCtxState('signed_out');
    else if (c.status === 403) setCtxState('denied');
    else if (!c.ok || !c.body) setCtxState('failed');
    else {
      setCtx(c.body);
      setCtxState('ok');
    }
    if (r.ok && Array.isArray(r.body)) setRecipients(r.body);
    if (b.ok && Array.isArray(b.body?.beneficiaries)) setBeneficiaries(b.body.beneficiaries);
    const body = c.body;
    if (!body || body.walletState !== 'ready' || !body.wallet) {
      setBalance({ state: body?.walletState === 'none' || body?.walletState === 'pending' ? 'none' : body?.walletState === 'off' ? 'off' : 'unavailable' });
      return;
    }
    const bal = await call<{ usdcMinor?: string | number }>(`/api/stablecoin/wallet?address=${encodeURIComponent(body.wallet)}`);
    const minor = bal.body?.usdcMinor;
    if (bal.ok && minor !== undefined && /^\d+$/.test(String(minor))) setBalance({ state: 'ok', usdcMinor: BigInt(String(minor)) });
    else setBalance({ state: 'unavailable' });
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the page loads its own data once
    void load();
  }, [load]);

  // A draft kept from before (a top-up that took a while, a tab that was closed): the same payment, the same intent id.
  useEffect(() => {
    if (restored.current || ctxState !== 'ok' || !ctx) return;
    restored.current = true;
    const draft = parseDraft(readStore(draftStorageKey(ctx.orgId)), new Date());
    if (!draft) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the first intent id is made once the business is known
      setFlow((f) => ({ ...f, intentKey: newIntentKey() }));
      return;
    }
    let chosen: Chosen | null = null;
    let payeeType: Flow['payeeType'] = null;
    if (draft.payee.kind === 'bank' && !usdcOnly) {
      const b = beneficiaries.find((x) => x.id === (draft.payee as { beneficiaryId: string }).beneficiaryId);
      if (b) {
        payeeType = 'bank';
        chosen = { kind: 'bank', beneficiaryId: b.id, name: b.holderName, country: b.country, currency: b.currency, last4: b.last4 };
      }
    } else if (draft.payee.kind === 'splash_business') {
      payeeType = 'splash_business';
      chosen = { kind: 'splash_business', businessId: draft.payee.businessId, name: draft.payee.name, country: null };
    } else if (draft.payee.kind === 'recipient') {
      const id = draft.payee.recipientId;
      const r = recipients.find((x) => x.id === id);
      const kind = r?.delivery?.deliveryKind;
      if (r && (kind === 'EXCHANGE' || kind === 'SELF_CUSTODY' || kind === 'CROSS_CHAIN')) {
        payeeType = 'wallet';
        chosen = { kind: 'recipient', recipientId: r.id, name: r.name, deliveryKind: kind, address: r.walletAddress ?? r.delivery?.destinationAddress ?? null, blocked: null };
      }
    }
    if (!chosen) {
      setFlow((f) => ({ ...f, intentKey: newIntentKey() }));
      return;
    }
    setFlow({ step: 3, payeeType, chosen, amountText: draft.amountText, purposeCode: draft.purposeCode ?? '', sourceOfFunds: draft.sourceOfFunds ?? '', reference: draft.reference ?? '', intentKey: draft.intentKey });
    setTopUp(draft.topUp?.fundingIntentId ?? null);
  }, [ctxState, ctx, beneficiaries, recipients, usdcOnly]);

  useEffect(() => {
    if (!ctx || !restored.current || made) return;
    const draft = draftOf(flow, topUp, new Date());
    if (draft && flow.step <= 4) writeStore(draftStorageKey(ctx.orgId), serializeDraft(draft));
  }, [flow, topUp, ctx, made]);

  const restart = useCallback(() => {
    if (ctx) writeStore(draftStorageKey(ctx.orgId), null);
    setMade(null);
    setReceiptRef(null);
    setTopUp(null);
    setFlow({ ...BLANK, intentKey: newIntentKey() });
    window.scrollTo({ top: 0 });
  }, [ctx]);

  const onMade = useCallback(
    (m: Made) => {
      setMade(m);
      if (ctx) writeStore(draftStorageKey(ctx.orgId), null);
    },
    [ctx],
  );
  const onExecuted = useCallback(() => {
    setMade((m) => {
      if (m) setReceiptRef(m.ref);
      return m;
    });
    setFlow((f) => ({ ...f, step: 5 }));
  }, []);

  const amount = parseAmountMinor(flow.amountText);
  const step = flow.step;
  const shared = { flow, patch, ctx, balance, recipients, beneficiaries, reload: () => void load() };

  // A phone asks one question per screen (v2 brief 5.10). The state, the draft, the intent id and the Review step are this flow's own.
  if (phone) {
    return (
      <div className="jd-pay">
        <TransferTabs view="new" className="mb-3" />
        <PhoneTransfer
          ctxState={ctxState}
          flow={flow}
          patch={patch}
          go={go}
          ctx={ctx}
          balance={balance}
          recipients={recipients}
          beneficiaries={beneficiaries}
          reload={() => void load()}
          made={made}
          onMade={onMade}
          onExecuted={onExecuted}
          onRestart={restart}
          receiptRef={receiptRef}
          topUpId={topUp}
          onTopUp={setTopUp}
          onHow={() => setHow(true)}
        />
        <HowItWorks open={how} onClose={() => setHow(false)} />
      </div>
    );
  }

  return (
    <div className="jd-flow jd-pay mx-auto w-full max-w-7xl space-y-5">
      <header className="dash-reveal flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="dash-title">Payments</h1>
          <p className="dash-page-desc mt-2 max-w-xl text-[15px] leading-6 text-[var(--jd-sub)]">Nothing leaves your wallet until it is approved.</p>
        </div>
        <button type="button" onClick={() => setHow(true)} className="dash-btn dash-btn-ghost shrink-0 whitespace-nowrap">
          <CircleHelp className="h-4 w-4" aria-hidden="true" />
          How it works
        </button>
      </header>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="dash-block jd-flow-card min-w-0 p-4 sm:p-6" aria-label={STEPS[step - 1]}>
          {/* New payment and Scheduled sit at the right of the step bar, not beside How it works. */}
          <JadeStepper steps={STEPS} step={step} complete={step === STEPS.length} aside={<TransferTabs view="new" />} />

          <div className="jd-flow-body mt-6">
            {ctxState !== 'ok' ? (
              <FlowState state={ctxState} onRetry={() => void load()} />
            ) : (
              <>
                {step === 1 ? <StepWho {...shared} next={() => go(2)} back={() => undefined} /> : null}
                {step === 2 ? <StepDetails {...shared} next={() => go(3)} back={() => go(1)} /> : null}
                {step === 3 ? <StepAmount {...shared} topUpId={topUp} onTopUp={setTopUp} next={() => go(4)} back={() => go(2)} /> : null}
                {step === 4 ? <StepReview {...shared} made={made} onMade={onMade} onExecuted={onExecuted} onRestart={restart} next={() => go(5)} back={() => go(3)} /> : null}
                {step === 5 && receiptRef ? <StepReceipt refId={receiptRef} onNew={restart} /> : null}
              </>
            )}
          </div>
        </section>

        <aside className="space-y-4 lg:self-start" aria-label="This payment">
          <div className="dash-block jd-wallet-card p-5">
            <div className="flex items-center gap-2 text-[15px] font-extrabold"><ReceiptText className="h-4 w-4" aria-hidden="true" />This payment</div>
            <div className="mt-2 text-[34px] font-extrabold leading-tight tabular-nums">
              {amount !== null ? formatUsdc(amount) : '0.00'} <span className="text-[15px] font-bold text-white/85">USDC</span>
            </div>
            <dl className="jd-summary mt-3 text-[15px]">
              <div><dt>To</dt><dd className="truncate">{flow.chosen ? flow.chosen.name : 'Choose who'}</dd></div>
              <div><dt>Type</dt><dd>{flow.payeeType === 'bank' ? 'Bank account' : flow.payeeType === 'splash_business' ? 'Business on Splashz' : flow.payeeType === 'wallet' ? 'Wallet' : '—'}</dd></div>
              <div><dt>You pay in</dt><dd>USDC</dd></div>
            </dl>
            <p className="mt-3 flex gap-2 text-[14px] text-white/90"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />The money stays in your wallet until it is approved.</p>
          </div>
          <div className="dash-block p-4">
            <div className="dash-kicker flex items-center gap-2"><Wallet className="h-4 w-4" aria-hidden="true" />Splashz Wallet</div>
            <div className="mt-1.5 text-2xl font-extrabold tabular-nums text-[var(--jd-ink)]">{balance.state === 'ok' ? `${formatUsdc(balance.usdcMinor)} USDC` : balance.state === 'loading' ? '…' : 'Not available'}</div>
            {canAddFunds ? <Link href="/dashboard/wallet#top-up" className="mt-1 inline-flex min-h-11 items-center text-sm font-bold text-[var(--jd-mint-ink)] underline underline-offset-2">Add funds</Link> : null}
          </div>
        </aside>
      </div>
      <HowItWorks open={how} onClose={() => setHow(false)} />
    </div>
  );
}
