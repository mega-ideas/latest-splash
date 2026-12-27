'use client';

import { useId, useState } from 'react';
import { Undo2 } from 'lucide-react';

import { call, errorText, type SigningView } from '@/components/transfer/api';
import type { SignLabels } from '@/components/transfer/SignPanel';
import { PrimaryButton, QuietButton } from '@/components/transfer/ui';
import { Address, Note } from './parts';
import type { Deposit } from './types';
import WalletSignPanel, { InlineRequest } from './WalletSignPanel';

const LABELS: SignLabels = {
  working: 'Sending it back',
  done: 'Sent back',
  doneNote: 'The USDC went back to the wallet it came from.',
  deadNote: 'Nothing was sent. The money is still held.',
  restart: 'Close',
};

/**
 * Send held money back to the wallet it came from (0106). An owner starts it
 * and the owners sign it like any payment; the server screens the wallet
 * again first, takes the address from the chain and never from this page, and
 * refuses blocked money and money from an exchange. The owner says it is not
 * an exchange's wallet, because money sent back to one is usually lost.
 */
export default function SendBack({ item, amount, owner, onChanged }: { item: Deposit; amount: string; owner: boolean; onChanged: () => void }) {
  const id = useId();
  const [asking, setAsking] = useState(false);
  const [signing, setSigning] = useState(false);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [request, setRequest] = useState<SigningView | null>(null);
  const back = item.back;

  async function send() {
    setBusy(true);
    setError(null);
    const answer = await call<{ request?: SigningView | null }>(`/api/wallet/funding/deposits/${encodeURIComponent(item.id)}/return`, { body: { notAnExchange: sure } });
    setBusy(false);
    if (!answer.ok) {
      setError(answer.status === 0 ? 'Could not reach Splashz. Press the button again: it is never sent back twice.' : errorText(answer, 'It was not sent back. The money is still held.'));
      return;
    }
    setAsking(false);
    setSure(false);
    if (answer.body?.request) setRequest(answer.body.request);
    else onChanged();
  }

  function close() {
    setRequest(null);
    setSigning(false);
    onChanged();
  }

  if (request) return <WalletSignPanel initial={request} labels={LABELS} onExecuted={onChanged} onRestart={close} />;
  if (!back) return null;
  if (back.open) {
    if (signing) return <InlineRequest id={back.open.id} labels={LABELS} onExecuted={onChanged} onRestart={close} />;
    return (
      <div className="space-y-2">
        <p className="jw-small">{back.open.status === 'sending' ? 'It is being sent back now.' : 'It is being sent back. Your owners are signing it.'}</p>
        {owner && back.open.status === 'awaiting_signatures' ? <QuietButton type="button" onClick={() => setSigning(true)}>See it and sign</QuietButton> : null}
      </div>
    );
  }
  if (!back.can) return back.why ? <p className="jw-small">{back.why}</p> : null;
  if (!owner) return <p className="jw-small">An owner can send it back to the wallet it came from.</p>;
  if (!asking) return <QuietButton type="button" onClick={() => setAsking(true)}><Undo2 className="h-4 w-4" aria-hidden="true" />Send it back</QuietButton>;
  return (
    <div role="group" aria-labelledby={`${id}-title`} className="jw-quote space-y-3">
      <p id={`${id}-title`} className="jw-h">Send {amount} back to the wallet it came from</p>
      {item.originAddress ? <Address value={item.originAddress} /> : null}
      <p className="jw-small">The whole amount goes back. We screen the wallet again first, and your owners sign it like any payment. Splashz pays the network fee.</p>
      <label htmlFor={`${id}-sure`} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-[var(--mint-slab)] bg-white p-3 text-[13px] leading-5 text-[var(--ink-text)]">
        <input id={`${id}-sure`} type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--teal-base)]" />
        <span><strong>This address is not at an exchange.</strong> An exchange pays out from a wallet shared by all its customers. Money sent back there is usually lost.</span>
      </label>
      {error ? <Note tone="error">{error}</Note> : null}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="button" disabled={busy || !sure} onClick={() => void send()}>{busy ? 'Checking the wallet…' : 'Send it back'}</PrimaryButton>
        <QuietButton type="button" disabled={busy} onClick={() => { setAsking(false); setSure(false); setError(null); }}>Keep it held</QuietButton>
      </div>
    </div>
  );
}
