'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowLeftRight, ArrowRight, ArrowUpRight, Building2, Check, Clock, Info, Landmark, Link2, Wallet, type LucideIcon } from 'lucide-react';

import JadeStepper from '@/components/dashboard/JadeStepper';
import type { SavedRecipient } from '@/components/transfer/api';
import { RECIPIENT_KINDS, stateOf, type RecipientKind, type Tone } from '@/lib/recipients-page/view';
import type { ClientRecipient } from '@/lib/recipients-page/wire';
import { pillClass } from './RecipientCard';
import WalletRecipientForm, { type WalletKind } from './WalletRecipientForm';

const WALLET_KINDS: Partial<Record<RecipientKind, WalletKind>> = { exchange: 'EXCHANGE', self_custody: 'SELF_CUSTODY', cross_chain: 'CROSS_CHAIN' };
const STEPS = ['Type', 'Details', 'Check', 'Saved'] as const;

/** The design's order: a business on Splash first, a bank account last. */
const ORDER: RecipientKind[] = ['splash_business', 'exchange', 'self_custody', 'cross_chain', 'bank'];
const ICONS: Record<RecipientKind, LucideIcon> = { splash_business: Building2, exchange: ArrowLeftRight, self_custody: Wallet, cross_chain: Link2, bank: Landmark };

/** What the save answered: the record, its screening and who approved it. */
type Made = SavedRecipient & { screening?: { verdict: string | null } | null; controls?: { approvedAt: string | null } | null; wallet?: { ownership?: string | null } | null; approvedAt?: string | null };

const VERDICT: Record<string, { label: string; tone: Tone }> = {
  CLEAR: { label: 'Clear', tone: 'ok' },
  REVIEW: { label: 'Needs a review', tone: 'wait' },
  ERROR: { label: 'Did not complete', tone: 'bad' },
};

function outcome(made: Made, kind: WalletKind) {
  const verdict = made.screening?.verdict ?? made.screeningVerdict ?? null;
  const approvedAt = made.controls?.approvedAt ?? made.approvedAt ?? null;
  const ownership = made.wallet?.ownership ?? made.delivery?.ownershipStatus ?? null;
  // The same words the list uses (lib/recipients-page/view.ts), from what the server answered.
  const state = stateOf({ ...made, delivery: { deliveryKind: kind, ownershipStatus: ownership }, screeningVerdict: verdict, approvedAt, savedByYou: true } as unknown as ClientRecipient);
  return { verdict, approvedAt, ownership, state };
}

/**
 * Add a recipient, in four steps: the kind of account, its details, what the
 * checks found, and saved. The three wallet kinds are saved here with the same
 * form Transfer uses; the address is screened by the server before anything is
 * kept, and a blocked address is never saved. A bank account is added in
 * Transfer, where the bank confirms the holder's name before it is kept; a
 * business on Splash is found there by its registered name and needs no saving.
 */
export default function NewRecipient({ bankOpen, exchangeOpen = true, onSaved, onClose, onOpen }: { bankOpen: boolean; exchangeOpen?: boolean; onSaved: () => void; onClose: () => void; onOpen: (id: string) => void }) {
  const [step, setStep] = useState(1);
  const [kind, setKind] = useState<RecipientKind | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  // bankOpen is false only in the USDC-only launch, which also pays no other chain.
  const order = ORDER.filter((id) => bankOpen || (id !== 'bank' && id !== 'cross_chain' && (id !== 'exchange' || exchangeOpen)));
  const walletKind = kind ? WALLET_KINDS[kind] : undefined;
  const chosen = RECIPIENT_KINDS.find((k) => k.id === kind);

  const pick = (id: RecipientKind) => {
    setKind(id);
    if (WALLET_KINDS[id]) setStep(2);
  };

  const result = made && walletKind ? outcome(made, walletKind) : null;
  const ready = result?.state.step === 'ready';

  return (
    <section className="dash-block jd-rc-card" aria-labelledby="new-recipient-title">
      {step === 1 || step === 3 ? (
        <button type="button" onClick={onClose} className="jd-rc-back">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Recipients
        </button>
      ) : step === 2 ? (
        <button type="button" onClick={() => setStep(1)} className="jd-rc-back">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </button>
      ) : null}

      <JadeStepper steps={STEPS} step={step} complete={step === STEPS.length} />

      {step === 1 ? (
        <>
          <div>
            <h2 id="new-recipient-title" className="jd-rc-h2">Add a recipient</h2>
            <p className="jd-rc-lede">What kind of account do they have?</p>
          </div>
          <div role="group" aria-label="What kind of account do they have?" className="jd-rc-types">
            {order.map((id) => {
              const k = RECIPIENT_KINDS.find((x) => x.id === id);
              if (!k) return null;
              const Icon = ICONS[id];
              const on = kind === id;
              const tag = id === 'splash_business' ? { label: 'On Splashz', cls: 'jd-pill jd-pill-ok' } : id === 'bank' ? { label: 'In Payments', cls: 'jd-pill jd-pill-off' } : { label: 'Screened', cls: 'jd-pill jd-pill-off' };
              return (
                <button key={id} type="button" aria-pressed={on} onClick={() => pick(id)} className="jd-rc-type">
                  <span className="jd-rc-type-top">
                    <span className="jd-rc-tile"><Icon className="h-5 w-5" aria-hidden="true" /></span>
                    <span className={tag.cls}>{tag.label}</span>
                  </span>
                  <b>{k.label}</b>
                  <span className="jd-rc-type-say">{k.blurb}</span>
                </button>
              );
            })}
          </div>

          {kind === 'splash_business' ? (
            <div className="jd-rc-aside" role="status">
              <span className="jd-rc-aside-icon"><Building2 className="h-5 w-5" aria-hidden="true" /></span>
              <span>
                <b>Found in Payments, not saved here</b>
                A business on Splashz is not saved. Search for it by registered name in Payments; paying it costs nothing, and it appears in this list once you have.
                <br />
                <Link href="/dashboard/transfer" className="jd-rc-link">Open Payments <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" /></Link>
              </span>
            </div>
          ) : kind === 'bank' ? (
            <div className="jd-rc-aside" role="status">
              <span className="jd-rc-aside-icon"><Landmark className="h-5 w-5" aria-hidden="true" /></span>
              <span>
                <b>Added in Payments</b>
                A bank account is added in Payments, under &ldquo;A business bank account&rdquo;. The bank confirms the holder&rsquo;s name before the account is kept, and only an owner adds one.
                <br />
                <Link href="/dashboard/transfer" className="jd-rc-link">Open Payments <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" /></Link>
              </span>
            </div>
          ) : null}
        </>
      ) : null}

      {step === 2 && walletKind ? (
        <>
          <div>
            <h2 id="new-recipient-title" className="jd-rc-h2">Recipient details</h2>
            <p className="jd-rc-lede">{chosen?.label}. {chosen?.blurb}</p>
          </div>
          <WalletRecipientForm
            key={walletKind}
            kind={walletKind}
            framed={false}
            cancelLabel="Back"
            onCancel={() => setStep(1)}
            onSaved={(record) => {
              setMade(record as Made);
              setStep(3);
              onSaved();
            }}
          />
        </>
      ) : null}

      {step === 3 && made && result && walletKind ? (
        <>
          <div>
            <h2 id="new-recipient-title" className="jd-rc-h2">What the checks found</h2>
            <p className="jd-rc-lede">The address was screened before {made.name} was saved.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="jd-rc-table">
              <thead>
                <tr>
                  <th scope="col">Check</th>
                  <th scope="col">Result</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Address is written the way its network expects</td>
                  <td><span className={pillClass('ok')}>Checked</span></td>
                </tr>
                <tr>
                  <td>Address screening</td>
                  <td><span className={pillClass((result.verdict && VERDICT[result.verdict]?.tone) || 'wait')}>{(result.verdict && VERDICT[result.verdict]?.label) || 'Not complete'}</span></td>
                </tr>
                <tr>
                  <td>Business details kept for the travel rule</td>
                  <td><span className={pillClass('ok')}>On file</span></td>
                </tr>
                {walletKind === 'SELF_CUSTODY' ? (
                  <tr>
                    <td>They prove the wallet is theirs</td>
                    <td><span className={pillClass(result.ownership === 'proven' ? 'ok' : 'wait')}>{result.ownership === 'proven' ? 'Proven' : 'Waiting for their proof'}</span></td>
                  </tr>
                ) : null}
                <tr>
                  <td>An owner approves it for payment</td>
                  <td><span className={pillClass(result.approvedAt ? 'ok' : 'wait')}>{result.approvedAt ? 'Approved' : 'Waiting for an owner'}</span></td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="jd-rc-tip">
            <Info className="h-4 w-4" aria-hidden="true" />
            <span>A payment on Sui cannot be taken back. To be sure, send a small amount first and ask them to confirm it arrived.</span>
          </p>
          <div className="jd-rc-foot">
            <span />
            <button type="button" onClick={() => setStep(4)} className="dash-btn dash-btn-gold jd-rc-btn">
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
              Continue
            </button>
          </div>
        </>
      ) : null}

      {step === 4 && made && result ? (
        <div className="flex flex-col items-start gap-3" role="status">
          <span className={`jd-rc-done ${ready ? '' : 'is-wait'}`}>
            {ready ? <Check className="h-7 w-7" strokeWidth={3} aria-hidden="true" /> : <Clock className="h-7 w-7" aria-hidden="true" />}
          </span>
          <h2 id="new-recipient-title" className="jd-rc-saved-title">{made.name} is saved</h2>
          <span className={pillClass(result.state.tone)}>{result.state.label}</span>
          <p className="jd-rc-lede !mt-0">
            {ready ? 'You can pay them from Payments, Batch payouts or an invoice.' : `${result.state.detail} Open their page to see what is left before you can pay them.`}
          </p>
          <span className="flex flex-wrap gap-2.5">
            <button type="button" onClick={onClose} className="dash-btn dash-btn-ghost jd-rc-btn">Back to Recipients</button>
            {ready ? (
              <Link href="/dashboard/transfer" className="dash-btn dash-btn-gold jd-rc-btn">Pay them now</Link>
            ) : (
              <button type="button" onClick={() => onOpen(made.id)} className="dash-btn dash-btn-gold jd-rc-btn">Open {made.name}</button>
            )}
          </span>
        </div>
      ) : null}
    </section>
  );
}
