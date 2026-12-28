'use client';

import { useState } from 'react';
import { Check, Fingerprint, KeyRound, RefreshCw, UserRound } from 'lucide-react';

import { usePasskeyDialog } from '@/components/auth/PasskeyDialog';
import { call, errorText, type SigningView } from '@/components/transfer/api';
import { PrimaryButton, QuietButton } from '@/components/transfer/ui';
import { Card, Loading, Note, Pill, useLoad } from './parts';
import WalletSignPanel, { InlineRequest, WALLET_LABELS } from './WalletSignPanel';
import KeyRing from './keys/KeyRing';
import { useKeys } from './keys/useKeys';

export { WALLET_LABELS };

type Business = {
  wallet: string | null;
  pendingWallet: string | null;
  owners: Array<{ userId: string; name: string; founder: boolean; onChainOwner: boolean }>;
  ownersWithoutPasskey: Array<{ userId: string; name: string }>;
  you: { userId: string; role: string };
  requests?: Array<{ id: string; purpose: string; status: string }>;
};

/** A request still open: waiting for signatures, or sent and waiting for the network. */
const OPEN = ['collecting', 'submitting', 'unknown'];
const TITLE = 'Create your business wallet';

/**
 * Create the business wallet (v2 brief 4.1). Owners add passkeys; Splash
 * builds the multisig of every owner's passkey, 2-of-N unless the business
 * chose a single signer, and asks the founder (the business account's own
 * owner) to sign the first transaction. The registration then goes to the
 * owners, on this page. Splash holds no key to the wallet.
 *
 * The third key is part of it (Sky, 28 Dec 2026): a backup key with somebody the
 * owners trust, and for a sole owner a spare too. It is asked for here, where it
 * costs nothing, because adding one later gives the wallet a new address. It can
 * be left for later only by saying so. Where the contract does not know backup
 * keys yet, nothing about them is shown.
 *
 * Everything happens here (Sky, 20 Dec 2026): an owner without a passkey sets
 * one up in a dialog on this card, and the founder signs the first step in it.
 */
export default function SetupWallet({ onChanged }: { onChanged: () => void }) {
  const business = useLoad<Business>('/api/wallet/business', 'Your owners could not be loaded. Nothing was changed.');
  const [leftOut, setLeftOut] = useState<string[]>([]);
  const [single, setSingle] = useState(false);
  const [later, setLater] = useState(false);
  const keys = useKeys();
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [request, setRequest] = useState<SigningView | null>(null);
  const passkey = usePasskeyDialog();

  if (business.loading) return <Card id="create-wallet" title={TITLE} unfolded><Loading label="Reading your owners…" /></Card>;
  if (!business.data) {
    return (
      <Card id="create-wallet" title={TITLE} unfolded>
        <div className="space-y-3">
          <Note tone="error">{business.error}</Note>
          <QuietButton type="button" onClick={business.reload}><RefreshCw className="h-4 w-4" aria-hidden="true" />Try again</QuietButton>
        </div>
      </Card>
    );
  }
  const b = business.data;
  const founder = b.owners.find((o) => o.founder) ?? null;
  const isFounder = founder?.userId === b.you.userId;
  const isSoleOwner = b.owners.length === 1;
  const missing = b.ownersWithoutPasskey;
  const isMissingMine = missing.some((m) => m.userId === b.you.userId);
  const hasAllLeftOut = missing.length === 0 || missing.every((m) => leftOut.includes(m.userId));
  // The first step already waits for the founder (after a reload, say): it is shown here, not in a list somewhere else.
  const openNomination = (b.requests ?? []).find((r) => r.purpose === 'nominate_wallet' && OPEN.includes(r.status)) ?? null;

  const ring = keys.data?.supported ? keys.data : null;
  const made = (kind: 'spare' | 'holder') => Boolean(ring?.keys.some((k) => k.kind === kind && k.live));
  const hasKeys = !ring || (made('holder') && (!isSoleOwner || made('spare')));

  async function handleCreate() {
    setIsBusy(true);
    setError(null);
    const answer = await call<{ request?: SigningView }>('/api/wallet/business', {
      body: { singleSignerChosen: isSoleOwner && single, confirmExcluded: leftOut },
    });
    setIsBusy(false);
    if (!answer.ok || !answer.body?.request) {
      setError(errorText(answer, 'The wallet could not be started. Nothing was changed. Try again in a moment.'));
      return;
    }
    setRequest(answer.body.request);
  }

  if (request) {
    return (
      <Card id="create-wallet" title={TITLE} unfolded>
        <WalletSignPanel initial={request} onExecuted={onChanged} onRestart={() => setRequest(null)} />
      </Card>
    );
  }

  if (openNomination) {
    return (
      <Card id="create-wallet" title={TITLE} unfolded>
        <InlineRequest id={openNomination.id} onExecuted={onChanged} onRestart={business.reload} />
      </Card>
    );
  }

  return (
    <Card id="create-wallet" title={TITLE} unfolded>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.2fr_1fr]">
        <div className="space-y-4">
          <p className="jw-body">
            {isSoleOwner
              ? 'Your business wallet holds your USDC. You sign for it with your own passkey, and Splashz holds no key to it.'
              : 'Your business wallet holds your USDC. It is a shared wallet: your owners sign with their own passkeys, so no one person can move the money alone and Splashz holds no key to it.'}
          </p>
          <ul className="space-y-2" aria-label="Owners">
            {b.owners.map((o) => (
              <li key={o.userId} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-[var(--mint-well)] px-3 py-2 text-[15px] text-[var(--ink-text)]">
                <UserRound className="h-4 w-4 shrink-0 text-[var(--teal-base)]" aria-hidden="true" />
                <span className="min-w-[60%] flex-1 break-words font-semibold sm:min-w-0">{o.name}{o.userId === b.you.userId ? ' (you)' : ''}</span>
                {o.founder ? <Pill tone="ok">Starts the wallet</Pill> : null}
                <Pill tone="ok"><Check className="mr-1 h-3 w-3" aria-hidden="true" />Passkey set</Pill>
              </li>
            ))}
            {missing.map((o) => (
              <li key={o.userId} className="flex min-h-12 flex-wrap items-center gap-3 rounded-xl border border-[var(--warn)] bg-[var(--warn-bg)] px-3 py-1.5 text-[15px] text-[var(--ink-text)]">
                <KeyRound className="h-4 w-4 shrink-0 text-[var(--warn-ink)]" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate font-semibold">{o.name}{o.userId === b.you.userId ? ' (you)' : ''}</span>
                {o.userId === b.you.userId ? (
                  <button
                    type="button"
                    onClick={() => passkey.ask(business.reload)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border-2 border-[var(--ink-outline)] bg-white px-3 text-sm font-bold text-[var(--ink-outline)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--mint-jade)]"
                  >
                    <Fingerprint className="h-4 w-4" aria-hidden="true" />
                    Set up your passkey
                  </button>
                ) : (
                  <Pill tone="wait">Needs a passkey</Pill>
                )}
              </li>
            ))}
          </ul>
          {isMissingMine ? <Note>Your passkey makes you one of the wallet’s signers. Setting it up signs nothing.</Note> : null}
          {missing.length > 0 ? (
            <fieldset className="jw-panel space-y-2">
              <legend className="px-1 jw-h">Owners without a passkey</legend>
              <p className="jw-sub">Each of them opens this Wallet page on their own phone or laptop and sets up a passkey right here. Or leave them out: someone left out is not a signer of the wallet.</p>
              {missing.map((o) => (
                <label key={o.userId} className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px] text-[var(--ink-text)]">
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-[var(--teal-base)]"
                    checked={leftOut.includes(o.userId)}
                    onChange={(e) => setLeftOut((cur) => (e.target.checked ? [...cur, o.userId] : cur.filter((id) => id !== o.userId)))}
                  />
                  Leave {o.name} out of the wallet
                </label>
              ))}
            </fieldset>
          ) : null}
          {isSoleOwner ? (
            <label className="jw-panel flex min-h-11 cursor-pointer items-start gap-3 !p-3 text-[15px] leading-6">
              <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--teal-base)]" checked={single} onChange={(e) => setSingle(e.target.checked)} />
              <span>
                <span className="font-semibold">One person signs alone.</span> You are the only owner, so every payment needs your passkey alone. Add a second owner later to require two signatures.
              </span>
            </label>
          ) : (
            <Note>{`Every payment needs at least two of your ${b.owners.length} owners to sign. You can change who signs later.`}</Note>
          )}
          {ring ? (
            <section aria-labelledby="setup-keys" className="jw-quote space-y-3">
              <div>
                <h3 id="setup-keys" className="jw-title">{isSoleOwner ? 'Have three keys, use one' : 'One more key, for a bad day'}</h3>
                <p className="jw-body mt-1">
                  {isSoleOwner
                    ? 'If you lose yours, the other two together put a new one in its place. Without them, nobody can open your wallet again, and neither can we.'
                    : 'If one of you loses a key, another owner together with this one puts a new one in its place.'}
                </p>
              </div>
              <KeyRing data={ring} onChanged={keys.reload} owners={isSoleOwner} />
              {!hasKeys ? (
                <label className="flex min-h-11 cursor-pointer items-start gap-3 border-t border-[var(--mint-slab)] pt-3 text-[15px] leading-6">
                  <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--teal-base)]" checked={later} onChange={(e) => setLater(e.target.checked)} />
                  <span>I will do this later. Until then a lost key can lock the wallet for good, and adding the keys later gives it a new address.</span>
                </label>
              ) : null}
            </section>
          ) : null}
        </div>
        <aside className="jw-soft space-y-3 text-[15px]">
          <h3 className="jw-h">What happens next</h3>
          <ol className="list-decimal space-y-2 pl-5 leading-6">
            <li>{isFounder ? 'You sign the first step with your passkey, here.' : `${founder?.name ?? 'The person who opened the business account'} signs the first step.`}</li>
            <li>{isSoleOwner ? 'You sign the second step the same way.' : 'Each owner signs the second step on this page, on their own device, and checks the transaction code first.'}</li>
            <li>{isSoleOwner ? 'The wallet exists, and you can add USDC.' : 'When enough owners have signed, the wallet exists and you can add USDC.'}</li>
          </ol>
          <div aria-live="polite">{error ? <Note tone="error">{error}</Note> : null}</div>
          {isFounder ? (
            <PrimaryButton type="button" disabled={isBusy || keys.loading || !hasAllLeftOut || (isSoleOwner && !single) || (!hasKeys && !later)} aria-busy={isBusy} onClick={() => void handleCreate()}>
              <Fingerprint className="h-4 w-4" aria-hidden="true" />
              {isBusy ? 'Starting…' : 'Create the wallet'}
            </PrimaryButton>
          ) : (
            <Note tone="warn">Only {founder?.name ?? 'the person who opened the business account'} can start the wallet. When they have, you sign the next step on this page.</Note>
          )}
          {isFounder && isSoleOwner && !single ? <Note>First tick “One person signs alone”.</Note> : isFounder && !hasKeys && !later ? <Note>{`First make your ${isSoleOwner ? 'other two keys' : 'backup key'}, or tick “I will do this later”.`}</Note> : null}
        </aside>
      </div>
      {passkey.dialog}
    </Card>
  );
}
