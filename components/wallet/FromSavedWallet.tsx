'use client';

import { useId, useState } from 'react';

import { Field, SelectInput } from '@/components/transfer/ui';
import { shortAddress } from '@/lib/funding/evm-wallet';
import ProveWallet from './ProveWallet';
import { AddSavedWallet, liveWallets } from './SavedWallets';
import { Address, Note } from './parts';
import type { FundingSource } from './types';

export type WalletFamily = 'SUI' | 'EVM' | 'SOLANA' | 'TRON';
export type ProvenSavedWallet = { id: string; label: string; address: string };

/** The business's saved wallets of one kind that are proven: the ones money may come from. */
export function provenOf(sources: FundingSource[], family: WalletFamily): ProvenSavedWallet[] {
  return sources.flatMap((s) => (s.kind === 'wallet' && s.chain === family && s.status === 'verified' && s.address ? [{ id: s.id, label: s.label, address: s.address }] : []));
}

/**
 * The first question of every top-up from a wallet: which of the business's
 * saved wallets is the money coming from? With none saved, it is saved and
 * proven right here, and nothing else is offered until then: money from any
 * other wallet would only be held. The server asks the same again.
 */
export default function FromSavedWallet({ family, network, sources, value, owner, onChange, onChanged }: { family: WalletFamily; /** The network in words, as the person chose it. */ network: string; sources: FundingSource[]; value: ProvenSavedWallet | null; owner: boolean; onChange: (wallet: ProvenSavedWallet) => void; onChanged: () => void }) {
  const id = useId();
  const [view, setView] = useState<'pick' | 'prove' | 'add' | null>(null);
  const [saved, setSaved] = useState<FundingSource | null>(null);
  const proven = provenOf(sources, family);
  // The one just saved here, or one saved earlier and never proven.
  const unproven = [...(saved && saved.chain === family && !sources.some((s) => s.id === saved.id && s.status !== 'pending') ? [saved] : []), ...liveWallets(sources).filter((s) => s.chain === family && s.status === 'pending')][0] ?? null;
  const first = proven.length > 0 ? 'pick' : unproven ? 'prove' : 'add';
  const shown = (view === 'pick' && proven.length === 0) || (view === 'prove' && !unproven) ? first : view ?? first;

  if (shown === 'pick') {
    return (
      <div className="space-y-2">
        <Field label="From your saved wallet" htmlFor={id}>
          <SelectInput id={id} value={value?.id ?? ''} onChange={(e) => { const next = proven.find((w) => w.id === e.target.value); if (next) onChange(next); }}>
            {proven.map((w) => <option key={w.id} value={w.id}>{w.label} ({shortAddress(w.address)})</option>)}
          </SelectInput>
        </Field>
        {value ? <Address value={value.address} /> : null}
        {owner ? <div><button type="button" className="jw-link !text-[14px]" onClick={() => setView(unproven ? 'prove' : 'add')}>Send from another wallet</button></div> : null}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <Note tone="warn">{owner
        ? `First save the ${network} wallet you send from. Splashz only takes money from wallets you saved and proved are yours. Money from any other wallet is held.`
        : `An owner first saves the ${network} wallet your business sends from. Splashz only takes money from saved wallets. Money from any other wallet is held.`}</Note>
      {!owner ? null : shown === 'prove' && unproven ? (
        <>
          <ProveWallet key={unproven.id} source={unproven} onClose={() => setView(proven.length > 0 ? 'pick' : 'add')} onProven={() => { setSaved(null); setView(null); onChanged(); }} />
          <button type="button" className="jw-link !text-[14px]" onClick={() => setView('add')}>Save a different wallet</button>
        </>
      ) : (
        <AddSavedWallet chain={family} onClose={proven.length > 0 ? () => setView('pick') : undefined} onSaved={(wallet) => { setSaved(wallet.status === 'pending' ? wallet : null); setView(wallet.status === 'pending' ? 'prove' : null); onChanged(); }} />
      )}
    </div>
  );
}
