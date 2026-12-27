'use client';

import { useState } from 'react';

import { call, errorText } from '@/components/transfer/api';
import { QuietButton } from '@/components/transfer/ui';
import LocalTime from '@/components/LocalTime';
import { fundingHistory, type DepositLine } from '@/lib/wallet-page/labels';
import { Card, Loading, Note, Pill, useLoad } from './parts';
import SendBack from './SendBack';
import type { Deposit } from './types';

/** Held because the business has not saved, or not proven, the wallet it came from. */
const UNSAVED = new Set(['source_unknown', 'source_unverified', 'source_removed']);

/**
 * Funding history (v2 brief 4.3, 5.5): what arrived in the business wallet,
 * whether it is ready to use, held or blocked, and why. Coins that arrive as
 * something other than USDC (USDT, USDsui) are their own list: they are
 * shown as the coin that arrived and never counted as USDC. Held money can be
 * sent back to the wallet it came from (SendBack.tsx); blocked money cannot.
 */
export default function FundingHistory({ refreshKey, owner = false, onChanged }: { refreshKey: number; /** Only an owner saves a wallet or sends money back. */ owner?: boolean; /** Something was sent back: the balance changed too. */ onChanged?: () => void }) {
  const data = useLoad<{ deposits: Deposit[] }>(`/api/wallet/funding/deposits?k=${refreshKey}`, 'Your funding history could not be loaded.');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (data.loading) return <Card id="funding-history" title="Funding history"><Loading label="Loading…" /></Card>;
  if (!data.data) return <Card id="funding-history" title="Funding history"><Note tone="error">{data.error}</Note></Card>;
  const deposits = data.data.deposits;
  const history = fundingHistory(deposits);
  async function lookAgain(id: string) {
    setBusyId(id);
    setError(null);
    const answer = await call(`/api/wallet/funding/deposits/${encodeURIComponent(id)}`, { method: 'POST', body: {} });
    setBusyId(null);
    if (!answer.ok) setError(errorText(answer, 'It could not be checked again.'));
    else data.reload();
  }
  const sentBack = () => { data.reload(); onChanged?.(); };

  const row = (line: DepositLine & { item: Deposit }) => (
    <li key={line.item.id} className="rounded-xl border border-[var(--mint-slab)] bg-white p-3 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-sm font-semibold tabular-nums text-[var(--ink-outline)]">{line.amount}</span>
        <Pill tone={line.tone}>{line.state}</Pill>
      </div>
      {line.when ? <p className="mt-0.5 text-[var(--ink-body)]"><LocalTime value={line.when} options={{ dateStyle: 'medium', timeStyle: 'short' }} /></p> : null}
      {line.note ? <p className="mt-1 text-[var(--ink-body)]">{line.note}</p> : null}
      {line.reasons.length > 0 ? <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[var(--ink-text)]">{line.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : null}
      {owner && line.item.status === 'held' && line.item.holdReasons.some((r) => UNSAVED.has(r)) ? (
        <p className="mt-1 text-[var(--ink-body)]">Is it from your own wallet? <a href="#saved-wallets" className="font-semibold text-[var(--ink-outline)] underline underline-offset-2">Save that wallet and prove it</a>, and this money is checked again.</p>
      ) : null}
      {line.item.status === 'held' && line.item.back ? <div className="mt-2"><SendBack item={line.item} amount={line.amount} owner={owner} onChanged={sentBack} /></div> : null}
      {line.state === 'Held, not spent' && !line.item.back?.open ? (
        <div className="mt-2"><QuietButton type="button" disabled={busyId === line.item.id} onClick={() => void lookAgain(line.item.id)}>{busyId === line.item.id ? 'Checking…' : 'Check again'}</QuietButton></div>
      ) : null}
    </li>
  );

  return (
    <Card id="funding-history" title="Funding history">
      {deposits.length === 0 ? (
        <Note>Nothing has arrived yet. When you add funds, each arrival is listed here with its screening result.</Note>
      ) : (
        <div className="space-y-4">
          {error ? <Note tone="error">{error}</Note> : null}
          <ul className="space-y-2" aria-label="USDC arrivals">{history.usdc.map(row)}</ul>
          {history.converted.length > 0 ? (
            <div>
              <h3 className="text-[13px] font-extrabold text-[var(--ink-outline)]">Other coins that arrived</h3>
              <ul className="mt-2 space-y-2">{history.converted.map(row)}</ul>
            </div>
          ) : null}
        </div>
      )}
    </Card>
  );
}
