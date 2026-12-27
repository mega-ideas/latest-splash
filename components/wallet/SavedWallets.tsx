'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import { ArrowDownLeft, ArrowUpRight, ChevronDown, Plus, Wallet } from 'lucide-react';

import LocalTime from '@/components/LocalTime';
import { call, errorText } from '@/components/transfer/api';
import { Field, PrimaryButton, QuietButton, SelectInput, TextInput } from '@/components/transfer/ui';
import { SAVED_CHAIN, moneyOutLine, sourceLine, timeLeft, type Tone } from '@/lib/wallet-page/labels';
import { PasskeyConfirm, usePasskeyConfirm } from './PasskeyConfirm';
import ProveWallet from './ProveWallet';
import { Address, Card, CopyButton, Loading, Note, Pill } from './parts';
import type { SavedWallet } from './types';

/** GET /api/wallet/funding/sources, read once by the page and shared by every part that shows saved wallets. */
export type SavedWalletsLoad = { data: { sources: SavedWallet[] } | null; error: string | null; loading: boolean; reload: () => void };

const shortAddress = (value: string) => (value.length > 16 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value);

/** The wallets a business can still use or prove. A removed one is no longer shown. */
export function liveWallets<T extends { kind: string; status: string }>(sources: T[]): T[] {
  return sources.filter((s) => s.kind === 'wallet' && s.status !== 'revoked');
}

/**
 * Saved wallets (0106): the only wallets the business adds money from and
 * withdraws to. An owner saves one with their passkey and proves it by signing
 * a message with it. Money in works from then on. Money out to it needs a
 * second owner where there is more than one, and starts 24 hours later; any
 * owner can stop it. Every rule is the server's (lib/server/saved-wallets.ts):
 * this shows where each wallet stands and what this person can do next.
 */
export default function SavedWallets({ saved, owner, onChanged }: { saved: SavedWalletsLoad; owner: boolean; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  const [provingId, setProvingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const wallets = liveWallets(saved.data?.sources ?? []);
  const proving = wallets.find((w) => w.id === provingId && w.status === 'pending') ?? null;

  function changed(text: string | null) {
    setNotice(text);
    onChanged();
  }

  return (
    <Card
      id="saved-wallets"
      title="Saved wallets"
      aside={owner && saved.data && !adding && !proving ? <QuietButton type="button" onClick={() => { setNotice(null); setAdding(true); }}><Plus className="h-4 w-4" aria-hidden="true" />Save a wallet</QuietButton> : null}
    >
      <div className="space-y-4">
        <p className="jw-sub max-w-[70ch]">Splashz only takes money from these wallets, and only sends your own money out to them. Money from any other wallet is held: it cannot be spent through Splashz, and an owner can send it back.</p>
        {notice ? <p role="status" className="jw-well text-sm font-semibold">{notice}</p> : null}
        {saved.loading ? <Loading label="Reading your saved wallets…" /> : saved.error || !saved.data ? (
          <div className="space-y-3"><Note tone="error">{saved.error ?? 'Your saved wallets could not be read.'}</Note><QuietButton type="button" onClick={saved.reload}>Try again</QuietButton></div>
        ) : (
          <>
            {wallets.length === 0 && !adding ? <Note tone="warn">{owner ? 'You have no saved wallet yet. Save the wallet you send money from, then prove it is yours by signing a message with it.' : 'There is no saved wallet yet. Ask an owner to save one.'}</Note> : null}
            {adding ? <AddSavedWallet onClose={() => setAdding(false)} onSaved={(w) => { setAdding(false); setProvingId(w.status === 'pending' ? w.id : null); changed(w.status === 'pending' ? 'Saved. Now prove it is yours: sign the message with it.' : 'That wallet is already saved.'); }} /> : null}
            {proving ? <ProveWallet key={proving.id} source={proving} onClose={() => setProvingId(null)} onProven={() => { setProvingId(null); changed(`Proven. Money from ${proving.label} now counts once it is screened.`); }} /> : null}
            {wallets.length > 0 ? (
              <ul className="space-y-3">
                {wallets.map((w) => <WalletRow key={w.id} wallet={w} owner={owner} proving={proving?.id === w.id} onProve={() => { setNotice(null); setAdding(false); setProvingId(w.id); }} onChanged={changed} />)}
              </ul>
            ) : null}
          </>
        )}
      </div>
    </Card>
  );
}

/** One direction of one wallet: money in, or money out. The words carry the state; the colour only repeats it. */
function Lane({ icon: Icon, title, state, tone, children }: { icon: typeof ArrowDownLeft; title: string; state: string; tone: Tone; children: ReactNode }) {
  return (
    <div className="jw-well min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-bold text-[var(--ink-outline)]"><Icon className="h-4 w-4" aria-hidden="true" />{title}</p>
        <Pill tone={tone}>{state}</Pill>
      </div>
      {children}
    </div>
  );
}

function WalletRow({ wallet, owner, proving, onProve, onChanged }: { wallet: SavedWallet; owner: boolean; proving: boolean; onProve: () => void; onChanged: (notice: string | null) => void }) {
  const url = `/api/wallet/funding/sources/${encodeURIComponent(wallet.id)}`;
  const line = sourceLine(wallet);
  const out = wallet.moneyOut ? moneyOutLine(wallet.moneyOut) : null;
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const allow = usePasskeyConfirm<{ source: SavedWallet }>({
    failure: 'That was not changed.',
    onRefused: () => onChanged(null),
    onDone: ({ source }) => onChanged(source.moneyOut?.state === 'needs_owner' ? 'Asked. Another owner approves it, and then the 24 hours start.' : 'Approved. Money can go out to this wallet in 24 hours. Every owner has been told.'),
  });
  const remove = usePasskeyConfirm<{ source: SavedWallet; cancelledWithdrawals?: number }>({
    failure: 'The wallet was not removed.',
    onRefused: () => onChanged(null),
    onDone: ({ cancelledWithdrawals }) => onChanged(cancelledWithdrawals ? `${wallet.label} was removed, and withdrawals to it that were waiting for signatures were cancelled.` : `${wallet.label} was removed.`),
  });

  async function stop() {
    setStopping(true);
    setStopError(null);
    const answer = await call(`/api/wallet/funding/sources/${encodeURIComponent(wallet.id)}/approve`, { method: 'DELETE' });
    setStopping(false);
    if (!answer.ok) setStopError(errorText(answer, 'It was not stopped. Try again.'));
    else onChanged(`Money out to ${wallet.label} is stopped. Money from it still counts.`);
  }

  const verified = wallet.status === 'verified';
  const state = wallet.moneyOut?.state;
  const step = owner ? wallet.moneyOut?.step ?? null : null;
  const canStop = owner && (state === 'needs_owner' || state === 'waiting' || state === 'ready');
  const busy = allow.busy || remove.busy || stopping;
  const [open, setOpen] = useState(!verified || Boolean(step));
  return (
    <li>
      {/* One row says which wallet it is and whether money can come in and go out. It opens by itself when it needs this person. */}
      <details className="jw-saved" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--mint-well)] text-[var(--teal-base)]"><Wallet className="h-5 w-5" aria-hidden="true" /></span>
        <span className="min-w-0 flex-1 basis-44">
          <span className="jw-h block break-words">{wallet.label}</span>
          <span className="jw-small block">{SAVED_CHAIN[wallet.chain ?? ''] ?? 'Wallet'}{wallet.address ? <span className="font-mono"> {shortAddress(wallet.address)}</span> : null}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          {verified ? <Pill tone="ok">Money in</Pill> : <Pill tone={wallet.status === 'rejected' ? 'bad' : 'wait'}>{wallet.status === 'rejected' ? line.state : 'Not proven yet'}</Pill>}
          {verified && out ? <Pill tone={out.tone}>{state === 'ready' ? 'Money out' : `Money out: ${out.state.toLowerCase()}`}</Pill> : null}
        </span>
        <ChevronDown className="jw-saved-turn h-5 w-5 shrink-0" aria-hidden="true" />
      </summary>
      <div className="space-y-3 px-4 pb-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-52">
          {wallet.address ? <Address value={wallet.address} /> : null}
          {wallet.savedBy ? <p className="jw-small mt-1">Saved by {wallet.savedBy}</p> : null}
        </div>
        {wallet.address ? <CopyButton value={wallet.address} label={`Copy the address of ${wallet.label}`} /> : null}
      </div>

      {!verified ? (
        <Lane icon={ArrowDownLeft} title="Not in use yet" state={wallet.status === 'rejected' ? line.state : 'Not proven yet'} tone={wallet.status === 'rejected' ? 'bad' : 'wait'}>
          <p className="jw-small">{wallet.status === 'rejected' ? 'This wallet was not accepted. Contact support if you think that is wrong.' : 'Sign Splashz’s message with this wallet to prove it is yours. Until then, money from it is held.'}</p>
          {owner && wallet.status === 'pending' && !proving ? <PrimaryButton type="button" onClick={onProve}>Prove it is yours</PrimaryButton> : null}
        </Lane>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          <Lane icon={ArrowDownLeft} title="Money in" state="On" tone="ok">
            <p className="jw-small">Money from this wallet counts as soon as it is screened.</p>
          </Lane>
          {out ? (
            <Lane icon={ArrowUpRight} title="Money out" state={out.state} tone={out.tone}>
              {state === 'waiting' && wallet.moneyOut?.from ? <Countdown from={wallet.moneyOut.from} onOver={() => onChanged(null)} /> : null}
              <p className="jw-small">{out.note}{state === 'waiting' && wallet.moneyOut?.approvedBy ? ` Approved by ${wallet.moneyOut.approvedBy}.` : ''}</p>
              {(step || canStop) && !allow.pending ? (
                <div className="flex flex-wrap gap-2">
                  {step ? <PrimaryButton type="button" disabled={busy} onClick={() => void allow.ask({ url: `${url}/approve` })}>{allow.busy ? 'One moment…' : step === 'approve' && state === 'needs_owner' ? 'Approve money out' : 'Allow money out'}</PrimaryButton> : null}
                  {canStop ? <QuietButton type="button" disabled={busy} onClick={() => void stop()}>{stopping ? 'Stopping…' : state === 'ready' ? 'Stop money out' : 'Cancel money out'}</QuietButton> : null}
                </div>
              ) : null}
              {allow.error && !allow.pending ? <Note tone="error">{allow.error.text}</Note> : null}
              {stopError ? <Note tone="error">{stopError}</Note> : null}
            </Lane>
          ) : null}
        </div>
      )}

      <PasskeyConfirm step={allow}>
        {wallet.address ? <Address value={wallet.address} /> : null}
        <Note>{state === 'needs_owner' ? 'Once you approve, money can go out to this wallet in 24 hours. Every owner is told and can stop it.' : 'Check every character of the address. Money sent to a wrong address cannot be called back. Nothing can go out to it for 24 hours, and every owner is told.'}</Note>
      </PasskeyConfirm>
      <PasskeyConfirm step={remove}>
        {wallet.address ? <Address value={wallet.address} /> : null}
        <Note>It stops at once. Withdrawals to it that wait for signatures are cancelled, and money that still comes from it is held.</Note>
      </PasskeyConfirm>
      {remove.error && !remove.pending ? <Note tone="error">{remove.error.text}</Note> : null}
      {owner && !remove.pending ? <button type="button" disabled={busy} onClick={() => void remove.ask({ url, method: 'DELETE' })} className="jw-link !text-[14px] disabled:opacity-50">Remove this wallet</button> : null}
      </div>
      </details>
    </li>
  );
}

/** When the 24 hours end, and how long that still is. When they are over it asks the page to read again. */
function Countdown({ from, onOver }: { from: string; onOver: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const at = new Date(from).getTime();
  const over = now >= at;
  useEffect(() => {
    if (over) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [over]);
  if (over) return <QuietButton type="button" onClick={onOver}>The 24 hours are over. Look again</QuietButton>;
  return (
    <p className="text-sm font-semibold tabular-nums text-[var(--ink-outline)]">
      Starts <LocalTime value={from} options={{ dateStyle: 'medium', timeStyle: 'short' }} />, in {timeLeft(at - now)}
    </p>
  );
}

/** The refusals that are about the address itself: shown under it, where the person can put it right. */
const ADDRESS_CODES = new Set(['bad_source', 'bad_chain', 'own_wallet', 'splash_address', 'supplier_address', 'look_alike_address', 'wallet_blocked', 'source_closed']);

/**
 * Save a wallet: its network, its address and a name, then the owner's
 * passkey. `chain` fixes the network where the form is opened for one (Add
 * funds). Nothing is saved before the passkey confirms the address in full.
 */
export function AddSavedWallet({ chain: fixed, onClose, onSaved }: { chain?: 'SUI' | 'EVM' | 'SOLANA' | 'TRON'; onClose?: () => void; onSaved: (wallet: SavedWallet) => void }) {
  const ids = useId();
  const [label, setLabel] = useState('');
  const [chosen, setChosen] = useState<string>(fixed ?? 'SUI');
  const [address, setAddress] = useState('');
  const chain = fixed ?? chosen;
  const step = usePasskeyConfirm<{ source: SavedWallet }>({ failure: 'The wallet was not saved.', onDone: ({ source }) => onSaved(source) });
  const aboutAddress = step.error?.code && ADDRESS_CODES.has(step.error.code) ? step.error.text : null;
  const twin = step.error?.code === 'look_alike_address';

  function save() {
    const wallet: Record<string, unknown> = { kind: 'wallet', chain, address: address.trim(), label: label.trim() };
    void step.ask({ url: '/api/wallet/funding/sources', body: wallet });
  }

  return (
    <div className="jw-soft space-y-3">
      <h3 className="jw-h">Save a wallet</h3>
      {step.pending ? (
        <PasskeyConfirm step={step} action="Save with your passkey">
          <Address value={address.trim()} />
          <Note>Check every character against your own wallet app, not only the first and last. {chain === 'SUI' ? 'Money can come in once you prove it, and can go out to it 24 hours after it is approved.' : 'You can add money from it once you prove it.'}</Note>
        </PasskeyConfirm>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name for this wallet" htmlFor={`${ids}-label`}><TextInput id={`${ids}-label`} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Treasury wallet" maxLength={60} /></Field>
            {fixed ? null : (
              <Field label="Network" htmlFor={`${ids}-chain`}>
                <SelectInput id={`${ids}-chain`} value={chosen} onChange={(e) => { setChosen(e.target.value); step.cancel(); }}>
                  {Object.entries(SAVED_CHAIN).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                </SelectInput>
              </Field>
            )}
            <Field label={`Wallet address on ${chain === 'EVM' ? 'Ethereum or a chain like it' : SAVED_CHAIN[chain]}`} htmlFor={`${ids}-address`} className="sm:col-span-2" error={aboutAddress && !twin ? aboutAddress : null} errorId={`${ids}-error`}>
              <TextInput id={`${ids}-address`} value={address} onChange={(e) => { setAddress(e.target.value); if (step.error) step.cancel(); }} mono spellCheck={false} autoComplete="off" aria-invalid={aboutAddress ? true : undefined} aria-describedby={aboutAddress ? `${ids}-error` : undefined} />
            </Field>
          </div>
          {twin ? <div id={`${ids}-error`} className="space-y-1"><p className="jw-h text-[var(--error)]">Stop. This may be a trick</p><Note tone="error">{step.error?.text}</Note></div> : null}
          {step.error && !aboutAddress ? <Note tone="error">{step.error.text}</Note> : null}
          <Note>Save only a wallet your business holds itself. An address at an exchange is not yours to prove: move the money from the exchange to your own wallet first.{chain === 'EVM' || chain === 'TRON' ? ' A shared contract wallet such as Safe cannot be saved, because it has no single signature to check.' : ''}</Note>
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="button" disabled={step.busy || address.trim().length < 20} onClick={save}>{step.busy ? 'Checking…' : 'Save this wallet'}</PrimaryButton>
            {onClose ? <QuietButton type="button" disabled={step.busy} onClick={onClose}>Cancel</QuietButton> : null}
          </div>
        </>
      )}
    </div>
  );
}
