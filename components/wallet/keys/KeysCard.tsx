'use client';

import { useState } from 'react';
import Link from 'next/link';

import { call, errorText, type SigningView } from '@/components/transfer/api';
import { Note } from '@/components/wallet/parts';
import WalletSignPanel from '@/components/wallet/WalletSignPanel';
import { securityChanged } from '@/lib/security/use-security';
import KeyRing from './KeyRing';
import { useKeys, type KeysWire } from './useKeys';

/**
 * "Your keys" on the Security page, for owners. Not shown where the contract
 * does not know backup keys yet, and not to anyone who is not an owner.
 */
export default function KeysCard() {
  const keys = useKeys();
  if (!keys.data?.supported) return null;
  return (
    <section id="backup-key" className="dash-block jd-sec-card scroll-mt-24" aria-labelledby="backup-key-title">
      <KeysBody
        data={keys.data}
        onChanged={() => {
          keys.reload();
          securityChanged();
        }}
      />
    </section>
  );
}

export function KeysBody({ data, onChanged }: { data: KeysWire; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [request, setRequest] = useState<SigningView | null>(null);
  const [signed, setSigned] = useState(false);
  // Something was made or replaced and the wallet does not hold it that way yet.
  const waiting = data.hasWallet && data.keys.some((k) => k.live !== k.inWallet);
  const live = data.keys.filter((k) => k.live);
  const has = (kind: 'spare' | 'holder') => live.some((k) => k.kind === kind);
  // One owner needs both: neither of them is enough alone, and that is what keeps the money theirs.
  const half = data.soleOwner && has('spare') !== has('holder');

  async function signIn() {
    setBusy(true);
    setError(null);
    const answer = await call<{ request?: SigningView }>('/api/wallet/business/rotation', { body: { keepRules: true } });
    setBusy(false);
    if (!answer.ok || !answer.body?.request) {
      setError(errorText(answer, 'The change was not started. Nothing was changed.'));
      return;
    }
    setRequest(answer.body.request);
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 id="backup-key-title" className="jd-sec-h2">Your keys</h2>
        <p className="jd-sec-text mt-1.5">
          {data.soleOwner
            ? 'Have three. You use one. If you lose it, the other two together put a new one in its place.'
            : 'Lose one owner’s key, and another owner together with the backup key puts a new one in its place.'}
        </p>
      </div>
      <KeyRing data={data} onChanged={onChanged} />
      {half ? <Note tone="warn">{has('holder') ? 'Make a spare key too.' : 'Make a backup key too.'} With one owner it takes both together to replace a lost key. One of them alone can do nothing, so nobody can take your wallet with it.</Note> : null}
      {signed ? (
        <Note>
          Signed. Your new keys now confirm it, on the <Link href="/dashboard/wallet" className="font-bold underline underline-offset-2">Wallet page</Link>.
        </Note>
      ) : request ? (
        <WalletSignPanel initial={request} onExecuted={() => { setRequest(null); setSigned(true); onChanged(); }} onRestart={() => setRequest(null)} />
      ) : data.changing ? (
        <Note>
          A change of keys is open. Go on with it on the <Link href="/dashboard/wallet" className="font-bold underline underline-offset-2">Wallet page</Link>.
        </Note>
      ) : waiting ? (
        <div className="jw-quote space-y-3">
          <h3 className="jw-h">Put it in your wallet</h3>
          <p className="jw-body">Until your owners sign, a new key can do nothing. Your wallet then gets a new address, and your money moves to it in the last step.</p>
          {error ? <Note tone="error">{error}</Note> : null}
          <button type="button" className="jw-btn jw-btn-main" disabled={busy} onClick={() => void signIn()}>{busy ? 'Starting…' : 'Put it in my wallet'}</button>
        </div>
      ) : null}
    </div>
  );
}
