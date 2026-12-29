'use client';

import { useState } from 'react';
import { Fingerprint, KeyRound, UserRound } from 'lucide-react';

import { call, errorText, type SigningView } from '@/components/transfer/api';
import SignPanel from '@/components/transfer/SignPanel';
import { PrimaryButton, QuietButton } from '@/components/transfer/ui';
import { lostPasskey } from '@/lib/wallet-page/lost-passkey';
import { Card, Note, Pill, useLoad } from './parts';
import { WALLET_LABELS } from './SetupWallet';
import type { Overview } from './types';

/**
 * Signers and threshold (v2 brief 4.1, 5.5): who signs for the business
 * wallet and how many must. The signers are the owners' passkeys, recorded
 * when the wallet was registered; changing them is a request the current
 * signers approve, then the new signers confirm.
 */
export default function SignersCard({ overview, onChanged }: { overview: Overview; onChanged: () => void }) {
  const s = overview.signers;
  const lost = s ? lostPasskey(s) : null;
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [request, setRequest] = useState<SigningView | null>(null);
  // A change the owners signed whose next step never opened: it is opened from here, or nothing on the page would say it is waiting.
  const stalled = useLoad<{ stalled: { purpose: string; next: string } | null }>(overview.canManage ? '/api/wallet/business/continue' : null, 'The change of signers could not be read. Nothing was changed.');
  const waiting = stalled.data?.stalled?.next ?? null;

  async function openNext() {
    setBusy(true);
    setError(null);
    const answer = await call<{ request?: SigningView }>('/api/wallet/business/continue', { method: 'POST', body: {} });
    setBusy(false);
    if (!answer.ok || !answer.body?.request) {
      setError(errorText(answer, 'The next step could not be opened. Nothing was changed. Try again in a moment.'));
      return;
    }
    stalled.reload();
    setRequest(answer.body.request);
    onChanged();
  }

  async function change() {
    setBusy(true);
    setError(null);
    const answer = await call<{ request?: SigningView }>('/api/wallet/business/rotation', { body: {} });
    setBusy(false);
    if (!answer.ok || !answer.body?.request) {
      setError(errorText(answer, 'The change of signers was not started. Nothing was changed.'));
      return;
    }
    setConfirming(false);
    setRequest(answer.body.request);
  }

  return (
    <Card id="signers" title="Signers and threshold">
      {!s ? (
        <Note>Your signers are not on record yet.</Note>
      ) : (
        <div className="space-y-3">
          <p className="jw-body">
            <span className="font-mono text-lg font-bold text-[var(--ink-outline)]">{s.needed ?? s.threshold} of {s.members.length}</span>{' '}
            {s.singleSigner ? 'One person can sign alone, because the business chose that.' : 'signatures are needed to move money from this wallet.'}
          </p>
          <ul className="space-y-1.5" aria-label="Signers">
            {s.members.map((m, i) => (
              <li key={`${m.name}-${i}`} className="flex min-h-11 items-center gap-3 rounded-xl bg-[var(--mint-well)] px-3 text-sm text-[var(--ink-text)]">
                <UserRound className="h-4 w-4 shrink-0 text-[var(--teal-base)]" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate font-semibold">{m.name}{m.you ? ' (you)' : ''}</span>
                <Pill tone="ok"><Fingerprint className="mr-1 h-3 w-3" aria-hidden="true" />Passkey</Pill>
              </li>
            ))}
            {(s.backups ?? []).map((b) => (
              <li key={`${b.kind}-${b.name}`} className="flex min-h-11 items-center gap-3 rounded-xl border border-dashed border-[var(--ink-faint)] px-3 text-sm text-[var(--ink-text)]">
                <KeyRound className="h-4 w-4 shrink-0 text-[var(--teal-base)]" aria-hidden="true" />
                <span className="min-w-0 flex-1 break-words font-semibold">{b.kind === 'spare' ? 'Your spare key' : `Backup key, ${b.name}`}</span>
                <span className="text-[13px] text-[var(--ink-body)]">Never pays</span>
              </li>
            ))}
          </ul>
          {lost ? <Note tone={lost.safe ? 'plain' : 'warn'}>{lost.text}</Note> : null}
        </div>
      )}
      {request ? (
        <div className="mt-3">
          <SignPanel initial={request} labels={WALLET_LABELS} onExecuted={onChanged} onRestart={() => setRequest(null)} />
        </div>
      ) : overview.canManage && waiting ? (
        <div className="mt-3 space-y-2">
          <Note tone="warn">{waiting === 'rotation_transfer' ? 'Your new wallet is ready. The money in the old one still has to be moved to it.' : 'Your owners approved a change of signers, but its next step did not open. Nothing was lost, and nothing moved.'} Open it, then the owners sign.</Note>
          {error ? <Note tone="error">{error}</Note> : null}
          <PrimaryButton type="button" disabled={busy} aria-busy={busy} onClick={() => void openNext()}>{busy ? 'Opening…' : 'Open the next step'}</PrimaryButton>
        </div>
      ) : overview.canManage ? (
        <div className="mt-3 space-y-2">
          {confirming ? (
            <div className="space-y-2 rounded-xl border border-[var(--mint-slab)] bg-[var(--surface-soft-row)] p-3">
              <Note>This makes today&rsquo;s owners, each with their passkey, the signers. The current signers approve it, then the new signers confirm. Until then nothing changes.</Note>
              {error ? <Note tone="error">{error}</Note> : null}
              <div className="flex flex-wrap gap-2">
                <PrimaryButton type="button" disabled={busy} onClick={() => void change()}>{busy ? 'Starting…' : 'Ask the signers to approve'}</PrimaryButton>
                <QuietButton type="button" onClick={() => setConfirming(false)}>Cancel</QuietButton>
              </div>
            </div>
          ) : (
            <QuietButton type="button" onClick={() => setConfirming(true)}>Change who signs</QuietButton>
          )}
        </div>
      ) : null}
    </Card>
  );
}
