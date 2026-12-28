'use client';

import { useState } from 'react';
import { Play, RefreshCw } from 'lucide-react';

import { call, errorText, type SigningView } from '@/components/transfer/api';
import { PrimaryButton, QuietButton } from '@/components/transfer/ui';
import { Card, Loading, Note, useLoad } from './parts';
import WalletSignPanel, { InlineRequest, WALLET_LABELS } from './WalletSignPanel';

const OPEN = ['collecting', 'submitting', 'unknown'];
const TITLE = 'Your owners sign the wallet';
const REGISTER_LABELS = { ...WALLET_LABELS, working: 'Registering your wallet', done: 'Your wallet is live', doneNote: 'Your balance opens on this page.' };

/**
 * The last setup step: the founder's nomination landed, and the owners'
 * wallet registers itself, signed by enough owners. Its request is signed
 * here, in the step. If the step was executed and the next one never opened
 * (lib/server/wallet-continue.ts), an owner opens it with Continue setup.
 */
export default function FinishWallet({ owner, onChanged }: { owner: boolean; onChanged: () => void }) {
  const business = useLoad<{ requests: Array<{ id: string; purpose: string; status: string }> }>('/api/wallet/business', 'Your wallet setup could not be read. Nothing was changed.');
  const resume = useLoad<{ stalled: { purpose: string; next: string } | null }>('/api/wallet/business/continue', 'Your wallet setup could not be read. Nothing was changed.');
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [request, setRequest] = useState<SigningView | null>(null);

  function handleReload() {
    business.reload();
    resume.reload();
    onChanged();
  }

  async function handleContinue() {
    setIsBusy(true);
    setError(null);
    const answer = await call<{ request?: SigningView }>('/api/wallet/business/continue', { method: 'POST', body: {} });
    setIsBusy(false);
    if (!answer.ok || !answer.body?.request) {
      setError(errorText(answer, 'The next step could not be opened. Nothing was changed. Try again in a moment.'));
      return;
    }
    setRequest(answer.body.request);
  }

  if (request) {
    return (
      <Card id="finish-wallet" title={TITLE} unfolded>
        <WalletSignPanel initial={request} labels={REGISTER_LABELS} onExecuted={onChanged} onRestart={() => { setRequest(null); handleReload(); }} />
      </Card>
    );
  }
  if (business.loading || resume.loading) return <Card id="finish-wallet" title={TITLE} unfolded><Loading label="Reading your wallet setup…" /></Card>;
  if (!business.data || !resume.data) {
    return (
      <Card id="finish-wallet" title={TITLE} unfolded>
        <div className="space-y-3">
          <Note tone="error">{business.error ?? resume.error}</Note>
          <QuietButton type="button" onClick={handleReload}><RefreshCw className="h-4 w-4" aria-hidden="true" />Try again</QuietButton>
        </div>
      </Card>
    );
  }

  const open = business.data.requests.find((r) => r.purpose === 'register_wallet' && OPEN.includes(r.status)) ?? null;
  if (open) {
    return (
      <Card id="finish-wallet" title={TITLE} unfolded>
        <InlineRequest id={open.id} labels={REGISTER_LABELS} onExecuted={onChanged} onRestart={handleReload} />
      </Card>
    );
  }

  const isStalled = Boolean(resume.data.stalled);
  return (
    <Card id="finish-wallet" title={TITLE} unfolded>
      <div className="space-y-3">
        {isStalled ? (
          <>
            <Note tone="warn">The first step is signed, but the next one did not open. Nothing was lost, and nothing moved. {owner ? 'Continue the setup to open it for your owners.' : 'An owner continues the setup on this page.'}</Note>
            <div aria-live="polite">{error ? <Note tone="error">{error}</Note> : null}</div>
            {owner ? (
              <PrimaryButton type="button" disabled={isBusy} aria-busy={isBusy} onClick={() => void handleContinue()}>
                <Play className="h-4 w-4" aria-hidden="true" />
                {isBusy ? 'Opening…' : 'Continue setup'}
              </PrimaryButton>
            ) : null}
          </>
        ) : (
          <>
            <Note>Your owners’ signatures are with the network. This page shows your balance as soon as the wallet is registered.</Note>
            <QuietButton type="button" onClick={handleReload}><RefreshCw className="h-4 w-4" aria-hidden="true" />Check again</QuietButton>
          </>
        )}
      </div>
    </Card>
  );
}
