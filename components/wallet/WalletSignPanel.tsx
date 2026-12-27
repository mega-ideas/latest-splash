'use client';

import { usePasskeyDialog } from '@/components/auth/PasskeyDialog';
import type { SigningView } from '@/components/transfer/api';
import SignPanel, { type SignLabels } from '@/components/transfer/SignPanel';
import { Loading, Note, useLoad } from './parts';

export const WALLET_LABELS: SignLabels = {
  working: 'Sending your change',
  done: 'Signed and sent',
  doneNote: 'The change is on your business account. If there is a next step, it opens here.',
  deadNote: 'Nothing was changed. You can start again.',
  restart: 'Start again',
};

/**
 * The shared SignPanel, on the Wallet page: when this person has no passkey
 * yet, the passkey dialog opens here instead of sending them to Settings.
 * Setting it up signs nothing; the review stays open and they sign with
 * their own tap.
 */
export default function WalletSignPanel({ initial, labels = WALLET_LABELS, onExecuted, onRestart }: { initial: SigningView; labels?: SignLabels; onExecuted: () => void; onRestart: () => void }) {
  const passkey = usePasskeyDialog();
  return (
    <>
      <SignPanel initial={initial} labels={labels} onExecuted={onExecuted} onRestart={onRestart} onNeedPasskey={() => passkey.ask()} />
      {passkey.dialog}
    </>
  );
}

/**
 * A wallet step's request, read by its id and shown in the step itself (not
 * in a list somewhere else). Someone who is not one of its signers reads that
 * the owners are signing it.
 */
export function InlineRequest({ id, labels, onExecuted, onRestart }: { id: string; labels?: SignLabels; onExecuted: () => void; onRestart: () => void }) {
  const request = useLoad<{ request: SigningView }>(`/api/wallet/signing-requests/${encodeURIComponent(id)}`, 'This step could not be loaded. Nothing was changed. Reload the page to try again.', explainRequest);
  if (request.loading) return <Loading label="Reading this step…" />;
  if (!request.data) return <Note tone={request.error === NOT_YOURS ? 'plain' : 'error'}>{request.error}</Note>;
  return <WalletSignPanel key={request.data.request.id} initial={request.data.request} labels={labels} onExecuted={onExecuted} onRestart={onRestart} />;
}

const NOT_YOURS = 'The owners are signing this step on their own devices. This page moves on when they have.';

function explainRequest(status: number, text: string): string {
  if (status === 404) return NOT_YOURS;
  return text || 'This step could not be loaded. Nothing was changed. Reload the page to try again.';
}
