'use client';

import { useState } from 'react';
import { Banknote, CreditCard, Plus } from 'lucide-react';

import { useLaunchScope } from '@/components/dashboard/CustodyPhaseContext';
import { call, errorText } from '@/components/transfer/api';
import { Field, PrimaryButton, QuietButton, SelectInput, TextInput } from '@/components/transfer/ui';
import { sourceLine } from '@/lib/wallet-page/labels';
import { Card, Note, Pill } from './parts';
import type { FundingOptions } from './types';

const COUNTRIES = [['MY', 'Malaysia'], ['PH', 'the Philippines'], ['ID', 'Indonesia'], ['SG', 'Singapore'], ['TH', 'Thailand'], ['VN', 'Vietnam']] as const;

/**
 * Funding sources that are not wallets (v2 brief 4.3, 5.5): a bank account in
 * the company's name, or a card. Each is checked once, on its first deposit.
 * Money from one that is not verified is held, not spent. Owners add them.
 * Wallets have their own card (SavedWallets.tsx). The stablecoin launch takes
 * no bank or card money, so there this is shown only to a business that has
 * one on record.
 */
export default function FundingSources({ funding, owner, onChanged }: { funding: FundingOptions; owner: boolean; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  const stablecoin = useLaunchScope() === 'stablecoin';
  const sources = funding.sources.filter((s) => s.kind !== 'wallet');
  if (stablecoin && sources.length === 0) return null;

  const verified = sources.filter((s) => s.status === 'verified').length;
  return (
    <Card
      id="funding-sources"
      title="Bank accounts and cards"
      aside={owner && !adding && !stablecoin ? <QuietButton type="button" onClick={() => setAdding(true)}><Plus className="h-4 w-4" aria-hidden="true" />Add a bank account</QuietButton> : null}
    >
      <p className="mb-3 text-[13px] leading-5 text-[var(--ink-body)]">
        Money from an account your business has not verified is held and not spent. {verified === 0 ? 'None is verified yet.' : `${verified} verified.`}
      </p>
      {sources.length === 0 && !adding ? (
        <Note tone="warn">{owner ? 'Add a bank account in your company’s name.' : 'Ask an owner to add a bank account.'}</Note>
      ) : (
        <ul className="space-y-2">
          {sources.map((s) => {
            const line = sourceLine(s);
            const Icon = s.kind === 'card' ? CreditCard : Banknote;
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--mint-slab)] bg-white p-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-soft-row)] text-[var(--teal-base)]"><Icon className="h-4 w-4" aria-hidden="true" /></span>
                <span className="min-w-0 flex-1 basis-40">
                  <span className="block truncate text-sm font-bold text-[var(--ink-outline)]">{line.name}</span>
                  <span className="block text-[13px] text-[var(--ink-body)]">{line.kindLabel}{line.next ? `. ${line.next}` : ''}</span>
                </span>
                <Pill tone={line.tone}>{line.state}</Pill>
              </li>
            );
          })}
        </ul>
      )}
      {adding ? <AddSource onClose={() => setAdding(false)} onAdded={() => { setAdding(false); onChanged(); }} /> : null}
    </Card>
  );
}

function AddSource({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [f, setF] = useState({ holderName: '', country: 'MY', bankCode: '', accountNumber: '', label: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((cur) => ({ ...cur, [k]: e.target.value }));

  async function save() {
    setBusy(true);
    setError(null);
    const body = { kind: 'bank_account', holderName: f.holderName.trim(), country: f.country, bankCode: f.bankCode.trim(), accountNumber: f.accountNumber.trim(), label: f.label.trim() };
    const answer = await call('/api/wallet/funding/sources', { body });
    setBusy(false);
    if (!answer.ok) {
      setError(errorText(answer, 'The bank account was not added.'));
      return;
    }
    onAdded();
  }

  return (
    <div className="mt-4 space-y-3 rounded-xl border border-[var(--mint-slab)] bg-[var(--surface-soft-row)] p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name for this account" htmlFor="fs-label"><TextInput id="fs-label" value={f.label} onChange={set('label')} placeholder="Operating account" maxLength={60} /></Field>
        <Field label="Name on the account" hint="Your company’s registered name" htmlFor="fs-holder"><TextInput id="fs-holder" value={f.holderName} onChange={set('holderName')} autoComplete="organization" /></Field>
        <Field label="Country" htmlFor="fs-country">
          <SelectInput id="fs-country" value={f.country} onChange={set('country')}>
            {COUNTRIES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </SelectInput>
        </Field>
        <Field label="Bank code" htmlFor="fs-bank"><TextInput id="fs-bank" value={f.bankCode} onChange={set('bankCode')} mono /></Field>
        <Field label="Account number" hint="Only the last four digits are kept" htmlFor="fs-number"><TextInput id="fs-number" value={f.accountNumber} onChange={set('accountNumber')} inputMode="numeric" autoComplete="off" mono /></Field>
      </div>
      <Note>A bank account must be in your company&rsquo;s name. It is checked once, against the first deposit.</Note>
      {error ? <Note tone="error">{error}</Note> : null}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="button" disabled={busy} onClick={() => void save()}>{busy ? 'Adding…' : 'Add this account'}</PrimaryButton>
        <QuietButton type="button" onClick={onClose}>Cancel</QuietButton>
      </div>
    </div>
  );
}
