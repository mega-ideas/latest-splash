'use client';

import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from 'react';
import Image from 'next/image';
import { ArrowRight, Check, FileText, Fingerprint, Pause, Play, RotateCcw } from 'lucide-react';

import { formatUsdc, scheduleFromWire, type FeeScheduleWire } from '@/lib/fees/copy';
import { proofFeeOf, tryPayment } from '@/lib/landing/try-it';

import '@/styles/jade-landing-d.css';

import Hand from './Hand';
import PaymentScene from './PaymentScene';

/** proofFee: name the fee to a wallet the proof fee, with its figure from the schedule (the next landing). */
export type MoneyOutProps = { fees: { schedule: FeeScheduleWire; feesOn: boolean }; thresholdMinor: string; proofFee?: boolean };

/** Three sample bills, one for each way a payment gets its yes: a rule, one owner, two owners. Sample businesses. */
const BILLS = [
  { no: 'INV-2207', for: 'Packing boxes', initials: 'CP', name: 'Cebu Packaging', sub: 'Splashz business', to: 'biz', amount: 1_200n },
  { no: 'INV-0142', for: 'Container freight', initials: 'MF', name: 'Manila Freight Corp.', sub: 'Wallet on Sui', to: 'wallet', amount: 5_000n },
  { no: 'INV-0988', for: 'Steel order', initials: 'KT', name: 'Kinabalu Trading Co.', sub: 'Splashz business', to: 'biz', amount: 26_500n },
] as const;
const OWNERS = [
  { initials: 'WJ', name: 'Wei Jie', role: 'Owner' },
  { initials: 'NA', name: 'Nurul', role: 'Owner' },
] as const;

const STEPS = [
  { title: 'Prepare', sub: 'Who and how much', head: "Start with who you're paying.", body: 'Pick a bill. Zeke drafts the payment from it, and a person checks the draft.' },
  { title: 'Review', sub: 'Every number shown', head: 'Every number before you commit.', body: 'The fee, what they get, when it arrives and who must approve, all on one ticket.' },
  { title: 'Approve', sub: 'Owners sign', head: 'People decide.', body: 'Your owners approve from their own wallets. Nothing moves until enough of them have.' },
  { title: 'Settle', sub: 'On Sui, in seconds', head: 'Settled in seconds.', body: 'USDC moves on Sui exactly as approved, all or nothing.' },
  { title: 'Reconcile', sub: 'Receipt filed', head: 'Books closed by default.', body: 'Every payment keeps an encrypted receipt and its documents, ready for your accountant.' },
] as const;
const LAST = STEPS.length - 1;

/** One whole coin, no paper round it: USDC in front, the dollar on its back. The file has a quarter of empty margin, so it is drawn larger than its circle. */
function FullCoin({ size, usd }: { size: number; usd?: boolean }) {
  return (
    <span className="jlt-full" data-usd={usd || undefined} style={{ width: size, height: size, fontSize: size }}>
      <span>
        <Image src="/jade/landing/coin-usdc.webp" alt="" width={size * 2} height={size * 2} />
      </span>
      <span>$</span>
    </span>
  );
}

const REDUCED = '(prefers-reduced-motion: reduce)';
function subscribeReduced(cb: () => void) {
  const mq = window.matchMedia(REDUCED);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}

/**
 * "One payment. Every step in view.": a sample payment you can take from bill
 * to receipt. The ticket on the right is the payment and fills in as it goes.
 * The fee, the arrival and who must approve come from the same function as Try
 * a payment (lib/landing/try-it.ts). It plays by itself until someone touches
 * it, and never under reduced motion or while money in is showing.
 */
export default function MoneyOut({ fees, thresholdMinor, proofFee, active }: MoneyOutProps & { active: boolean }) {
  const schedule = useMemo(() => scheduleFromWire(fees.schedule), [fees.schedule]);
  const [step, setStep] = useState(0);
  const [pick, setPick] = useState(1);
  const [signed, setSigned] = useState<number[]>([]);
  const [wantAuto, setAuto] = useState(true);
  const [nudge, setNudge] = useState(false);
  const reduced = useSyncExternalStore(
    subscribeReduced,
    () => window.matchMedia(REDUCED).matches,
    () => false,
  );
  const auto = wantAuto && !reduced && active;

  const bill = BILLS[pick];
  const amountMinor = bill.amount * 1_000_000n;
  const r = tryPayment({ coin: 'USDC', from: 'splash', network: 'Sui', amountMinor, to: bill.to }, { schedule, feesOn: fees.feesOn, thresholdMinor: BigInt(thresholdMinor) });
  const proof = proofFee && bill.to === 'wallet' && r.fee === 'Free' ? proofFeeOf(schedule, amountMinor) : null;
  /** How many owners this one needs. A small payment to a known business is inside the rule they already signed. */
  const need = r.overThreshold ? 2 : bill.to === 'biz' ? 0 : 1;
  const have = Math.min(signed.length, need);
  const ready = have >= need;

  /** Forward one step, or one signature: the same move for the button and for the clock. */
  const next = () => {
    if (step === 2 && !ready) return setSigned((v) => [...v, OWNERS.findIndex((_, k) => !v.includes(k))]);
    if (step === LAST) {
      setSigned([]);
      setPick((v) => (v + 1) % BILLS.length);
      return setStep(0);
    }
    setStep(step + 1);
  };
  const jump = (to: number) => {
    setAuto(false);
    // The point of the page: it cannot be sent before the owners said yes.
    if (to > 2 && !ready) {
      setNudge(true);
      return setStep(2);
    }
    setNudge(false);
    setStep(to);
  };
  const choose = (k: number) => {
    setAuto(false);
    setPick(k);
    setSigned([]);
    // A new bill is a new payment: it goes back to its review.
    setStep((v) => Math.min(v, 1));
  };
  const press = () => {
    setAuto(false);
    setNudge(false);
    next();
  };

  useEffect(() => {
    if (!auto) return;
    const t = window.setTimeout(next, step === 2 && !ready ? 1500 : 4200);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- next() reads the state listed here
  }, [auto, step, signed, pick]);

  const s = STEPS[step];
  const act = step === 0 ? 'Review the draft' : step === 1 ? 'Ask for approval' : step === 2 ? (ready ? 'Send it' : `Approve as ${OWNERS[have].name}`) : step === 3 ? 'File the receipt' : 'Try the next bill';
  const said = need === 0 ? 'Covered by the rule your owners signed' : ready ? `${need} of ${need} approved` : `${need - have} approval${need - have > 1 ? 's' : ''} left`;

  return (
    <div className="jlt-mo">
      <div className="jlt-railrow">
        <div className="jlt-rail" style={{ '--at': step } as CSSProperties}>
          <span className="jlt-rail-water" aria-hidden>
            <span className="jlt-rail-fill" />
          </span>
          <span className="jlt-rail-coin" aria-hidden>
            {/* USDC all the way; the books are kept in dollars. */}
            <FullCoin size={46} usd={step === LAST} />
          </span>
          <ol>
            {STEPS.map((st, k) => (
              <li key={st.title}>
                <button type="button" aria-current={k === step ? 'step' : undefined} data-done={k < step || undefined} onClick={() => jump(k)}>
                  <span className="jlt-rail-dot" aria-hidden>
                    {k < step ? <Check size={16} strokeWidth={3} /> : null}
                  </span>
                  <span className="jlt-rail-card">
                    <b>{st.title}</b>
                    <small>{st.sub}</small>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>
        {reduced ? null : (
          <button type="button" className="jl-btn jl-btn-white jl-btn-sm jlt-play" onClick={() => setAuto(!wantAuto)}>
            {wantAuto ? <Pause size={14} aria-hidden /> : <Play size={14} aria-hidden />} {wantAuto ? 'Pause' : 'Play'}
          </button>
        )}
      </div>

      <div className="jlt-stage">
        <div className="jlt-scene">
          <PaymentScene step={step} amount={formatUsdc(amountMinor)} no={bill.no} payee={bill.initials} owners={OWNERS.slice(0, need)} have={have} ready={ready} />
          <div className="jlt-scene-foot">
            <div className="jlt-scene-words" key={s.title}>
              <h3>{s.head}</h3>
              <p>{s.body}</p>
            </div>
            <div className="jlt-bills" role="group" aria-label="Pick a sample bill">
              {BILLS.map((b, k) => (
                <button key={b.no} type="button" aria-pressed={pick === k} onClick={() => choose(k)}>
                  <FileText size={16} aria-hidden />
                  <span>
                    <b>{formatUsdc(b.amount * 1_000_000n)}</b>
                    <small>{b.for}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="jlt-ticket" data-step={step}>
          <div className="jlt-ticket-top">
            <span className="jl-ini">{bill.initials}</span>
            <span>
              <b>{bill.name}</b>
              <small>{bill.sub}</small>
            </span>
            <span className="jlt-sample">Sample</span>
          </div>
          <p className="jlt-ticket-amount">
            {formatUsdc(amountMinor)} <small>USDC</small>
          </p>
          <dl className="jlt-ticket-rows" data-shown={step > 0 || undefined}>
            <div>
              <dt>{proof ? 'Proof fee' : proofFee ? 'Fee' : 'Splashz fee'}</dt>
              <dd>{proof ?? r.fee}</dd>
            </div>
            <div>
              <dt>They get</dt>
              <dd>USDC on Sui</dd>
            </div>
            <div>
              <dt>Arrives</dt>
              <dd>{r.arrives}</dd>
            </div>
          </dl>
          <div className="jlt-signers" data-shown={step > 0 || undefined} data-nudge={nudge || undefined}>
            <p>
              <Fingerprint size={16} aria-hidden /> <b aria-live={auto ? 'off' : 'polite'}>{step === 0 ? 'Who approves' : said}</b>
            </p>
            <ul>
              {need === 0 ? (
                <li data-signed>
                  <span className="jl-ini">
                    <Check size={14} strokeWidth={3} aria-hidden />
                  </span>
                  <span>Small payments to a business they saved</span>
                </li>
              ) : (
                OWNERS.slice(0, need).map((o, k) => (
                  <li key={o.name} data-signed={k < have || undefined}>
                    <span className="jl-ini">{k < have ? <Check size={14} strokeWidth={3} aria-hidden /> : o.initials}</span>
                    <span>
                      {o.name}, {o.role.toLowerCase()}
                    </span>
                    <b>{k < have ? 'Approved' : 'Waiting'}</b>
                  </li>
                ))
              )}
            </ul>
          </div>
          <div className="jlt-lane" data-moved={step > 2 || undefined}>
            <span>Your wallet</span>
            <i aria-hidden>
              <FullCoin size={34} />
            </i>
            <span>{bill.name.split(' ')[0]}</span>
          </div>
          <div className="jlt-files" data-shown={step > 3 || undefined}>
            {['Receipt', bill.no, need === 0 ? 'Rule' : need === 1 ? 'Approval' : 'Approvals'].map((f) => (
              <span key={f}>
                <Check size={14} strokeWidth={3} aria-hidden /> {f}
              </span>
            ))}
          </div>
          <button type="button" className="jl-btn jl-btn-gold jlt-act" data-guide onClick={press}>
            {act} {step === LAST ? <RotateCcw size={18} aria-hidden /> : <ArrowRight size={20} aria-hidden />}
            {proofFee && active ? <Hand key={act} /> : null}
          </button>
          <span className="jlt-stamp" data-shown={step > 2 || undefined} aria-hidden>
            Settled
          </span>
        </div>
      </div>
    </div>
  );
}
