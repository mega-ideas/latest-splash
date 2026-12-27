'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Clock3 } from 'lucide-react';

import { call, errorText } from '@/components/transfer/api';
import { Field, PrimaryButton, QuietButton, TextInput } from '@/components/transfer/ui';
import { formatUsdc } from '@/lib/fees/copy';
import { EVM_TX_HASH as TX_HASH, NO_WALLET_WORDS, browserWallet, shortAddress as short, walletErrorWords as walletError, type Eip1193 } from '@/lib/funding/evm-wallet';
import { Address, Note } from './parts';

type EvmCall = { to: string; data: string; value: string };
export type CctpBurnPlan = { chain: string; chainId: number; chainIdHex: string; amountMinor: string; approve: EvmCall; burn: EvmCall };
type Stage = 'awaiting_burn' | 'attesting' | 'ready_to_mint' | 'checking' | 'arrived' | 'mismatch';
type Status = { stage?: Stage; reason?: string; mintsMinor?: string; txHash?: string | null };

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/** Wait for a transaction to be included, and say whether it succeeded. */
async function included(eth: Eip1193, hash: string): Promise<boolean> {
  for (let i = 0; i < 150; i += 1) {
    const receipt = (await eth.request({ method: 'eth_getTransactionReceipt', params: [hash] }).catch(() => null)) as { status?: string } | null;
    if (receipt?.status) return receipt.status === '0x1';
    await sleep(2000);
  }
  return false;
}

/**
 * USDC from another chain, by Circle's CCTP. The business signs twice in its
 * own wallet on the source chain (allow the exact amount, then send it);
 * Circle confirms; Splash sends the last step on Sui and pays its fee. The
 * destination is the business wallet the top-up was made for: it is shown
 * here and checked against the transaction before the wallet is asked.
 * The wallet that is connected must be the saved one it was made for: USDC
 * that has left the other chain cannot be stopped, only held on arrival.
 */
export default function CctpTopUp({ intentId, destination, chainLabel, wait, burn, from: savedFrom, onArrived }: { intentId: string; destination: string; chainLabel: string; wait: string | null; burn: CctpBurnPlan; /** The saved wallet this top-up was made for: the only one it is sent from. */ from: { label: string; address: string } | null; onArrived: (mintedMinor: string | null) => void }) {
  const [status, setStatus] = useState<Status>({});
  const [account, setAccount] = useState<string | null>(null);
  const [step, setStep] = useState<'idle' | 'connecting' | 'approving' | 'burning' | 'reporting'>('idle');
  const [allowed, setAllowed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manualHash, setManualHash] = useState('');
  const minting = useRef(false);
  const told = useRef(false);
  const url = `/api/wallet/funding/intents/${encodeURIComponent(intentId)}/cctp`;

  // The burn must name this top-up's wallet: all 32 bytes of it, in the calldata.
  const namesWallet = burn.burn.data.toLowerCase().includes(destination.toLowerCase().replace(/^0x/, ''));

  const refresh = useCallback(async () => {
    const answer = await call<Status>(url);
    if (answer.ok && answer.body) setStatus(answer.body);
    return answer.body ?? null;
  }, [url]);

  // Where it stands when the page opens: a top-up already under way carries on from there.
  useEffect(() => {
    let live = true;
    void (async () => {
      const answer = await call<Status>(url);
      if (live && answer.ok && answer.body) setStatus(answer.body);
    })();
    return () => { live = false; };
  }, [url]);

  // Once the burn is reported, keep asking until it arrives. Splash sends the mint as soon as Circle confirms.
  useEffect(() => {
    if (status.stage !== 'attesting' && status.stage !== 'ready_to_mint' && status.stage !== 'checking') return;
    let stop = false;
    const tick = async () => {
      if (stop) return;
      if (status.stage === 'ready_to_mint' && !minting.current) {
        minting.current = true;
        const sent = await call<{ mintsMinor?: string }>(`/api/wallet/funding/intents/${encodeURIComponent(intentId)}/cctp/mint`, { body: {} });
        minting.current = false;
        if (!sent.ok && sent.status !== 409) setError(errorText(sent, 'The last step was not sent yet. Your money is safe; we will try again.'));
        else setError(null);
      }
      if (!stop) await refresh();
    };
    const timer = window.setInterval(() => void tick(), status.stage === 'ready_to_mint' ? 6000 : 10000);
    if (status.stage === 'ready_to_mint') void tick();
    return () => { stop = true; window.clearInterval(timer); };
  }, [status.stage, intentId, refresh]);

  useEffect(() => {
    if (status.stage === 'arrived' && !told.current) {
      told.current = true;
      onArrived(status.mintsMinor ?? null);
    }
  }, [status.stage, status.mintsMinor, onArrived]);

  async function report(hash: string) {
    setStep('reporting');
    const answer = await call(url, { body: { txHash: hash } });
    setStep('idle');
    if (!answer.ok) {
      setError(errorText(answer, 'We could not record that transaction. Paste its hash below to carry on.'));
      setManualHash(hash);
      return;
    }
    setError(null);
    await refresh();
  }

  async function run() {
    const eth = browserWallet();
    if (!eth) {
      setError(NO_WALLET_WORDS);
      return;
    }
    if (!namesWallet) {
      setError('This transfer does not name your Splashz Wallet, so it was not sent. Start a new top-up.');
      return;
    }
    setError(null);
    try {
      setStep('connecting');
      const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
      const from = accounts?.[0];
      if (!from) throw Object.assign(new Error('no account'), { code: 4001 });
      // Before anything is allowed or sent: another wallet's money would arrive and then be held.
      if (!savedFrom || from.toLowerCase() !== savedFrom.address.toLowerCase()) {
        setAccount(null);
        setStep('idle');
        setError(savedFrom
          ? `Your wallet is open on ${short(from)}, which is not the wallet this top-up is from. Choose ${short(savedFrom.address)} (${savedFrom.label}) in it, then try again. Nothing was sent.`
          : 'This top-up does not say which of your saved wallets it is from, so nothing was sent. Start over and choose one.');
        return;
      }
      setAccount(from);
      await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: burn.chainIdHex }] });
      const on = (await eth.request({ method: 'eth_chainId' })) as string;
      if (Number(on) !== burn.chainId) throw Object.assign(new Error('wrong chain'), { code: 4902 });

      if (!allowed) {
        setStep('approving');
        const approval = (await eth.request({ method: 'eth_sendTransaction', params: [{ from, to: burn.approve.to, data: burn.approve.data, value: '0x0' }] })) as string;
        if (!(await included(eth, approval))) {
          setStep('idle');
          setError(`The allowance did not go through on ${chainLabel}. Nothing was sent; try again.`);
          return;
        }
        setAllowed(true);
      }

      setStep('burning');
      const sent = (await eth.request({ method: 'eth_sendTransaction', params: [{ from, to: burn.burn.to, data: burn.burn.data, value: '0x0' }] })) as string;
      // Report the hash at once: if this page closes now, the top-up can still be followed.
      await report(sent);
    } catch (e) {
      setStep('idle');
      setError(walletError(e));
    }
  }

  const stage = status.stage ?? 'awaiting_burn';
  const amount = `${formatUsdc(BigInt(burn.amountMinor))} USDC`;
  const working = step !== 'idle';
  const rows: Array<{ label: string; detail: string; state: 'done' | 'now' | 'next' }> = [
    { label: 'Connect your wallet', detail: account ? `${short(account)}, on ${chainLabel}` : savedFrom ? `${savedFrom.label}, ${short(savedFrom.address)}, on ${chainLabel}` : `On ${chainLabel}`, state: account || stage !== 'awaiting_burn' ? 'done' : step === 'connecting' ? 'now' : 'next' },
    { label: `Allow exactly ${amount}`, detail: 'Circle’s contract may take this amount and no more.', state: allowed || stage !== 'awaiting_burn' ? 'done' : step === 'approving' ? 'now' : 'next' },
    { label: 'Send it to your Splashz Wallet', detail: `Leaves ${chainLabel}. You pay ${chainLabel}’s network fee.`, state: stage !== 'awaiting_burn' ? 'done' : step === 'burning' || step === 'reporting' ? 'now' : 'next' },
    { label: 'Circle confirms', detail: wait ? `${wait.charAt(0).toUpperCase()}${wait.slice(1)} from ${chainLabel}. You can close this page.` : 'You can close this page.', state: stage === 'attesting' ? 'now' : stage === 'ready_to_mint' || stage === 'checking' || stage === 'arrived' ? 'done' : 'next' },
    { label: 'Arrives in your Splashz Wallet', detail: 'Splashz sends this step and pays its fee.', state: stage === 'ready_to_mint' ? 'now' : stage === 'checking' || stage === 'arrived' ? 'done' : 'next' },
    { label: 'Checked', detail: 'We check the wallet that sent it. You can spend it as soon as this clears.', state: stage === 'checking' ? 'now' : stage === 'arrived' ? 'done' : 'next' },
  ];

  return (
    <div className="space-y-3 jw-panel" aria-live="polite">
      <p className="jw-h">{stage === 'arrived' ? 'It is in your Splashz Wallet' : stage === 'checking' ? 'Arrived, being checked' : `Sending ${amount} from ${chainLabel}`}</p>
      <div className="text-[13px] text-[var(--ink-text)]">
        <p>It can only arrive at your Splashz Wallet. Check this address when your wallet asks:</p>
        <div className="mt-1"><Address value={destination} /></div>
      </div>
      <ol className="divide-y divide-[var(--mint-slab)]">
        {rows.map((r) => (
          <li key={r.label} className="flex items-start gap-3 py-2.5">
            <span className={`jw-dot ${r.state === 'done' ? 'jw-dot-done' : r.state === 'now' ? 'jw-dot-now' : 'jw-dot-next'}`} aria-hidden="true">
              {r.state === 'done' ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : <Clock3 className="h-3.5 w-3.5" />}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-[var(--ink-outline)]">{r.label}<span className="sr-only">: {r.state === 'done' ? 'done' : r.state === 'now' ? 'in progress' : 'not started'}</span></span>
              <span className="block jw-sub">{r.detail}</span>
            </span>
          </li>
        ))}
      </ol>
      {stage === 'mismatch' ? <Note tone="error">That transaction is not this top-up: {status.reason ?? 'Circle has no matching transfer'}. If you sent a different one, paste its hash below.</Note> : null}
      {error ? <Note tone="error">{error}</Note> : null}
      {stage === 'awaiting_burn' || stage === 'mismatch' ? (
        <>
          {stage === 'awaiting_burn' ? (
            <PrimaryButton type="button" disabled={working} onClick={() => void run()}>
              {step === 'connecting' ? 'Opening your wallet…' : step === 'approving' ? 'Waiting for the allowance…' : step === 'burning' ? 'Approve it in your wallet…' : step === 'reporting' ? 'Recording…' : allowed ? 'Send it now' : account ? 'Continue in your wallet' : 'Connect your wallet'}
            </PrimaryButton>
          ) : null}
          <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
            <Field label={`Already sent it? Paste the ${chainLabel} transaction hash`} htmlFor="cctp-hash" hint="Starts with 0x">
              <TextInput id="cctp-hash" value={manualHash} onChange={(e) => setManualHash(e.target.value.trim())} mono spellCheck={false} autoComplete="off" />
            </Field>
            <QuietButton type="button" disabled={working || !TX_HASH.test(manualHash)} onClick={() => void report(manualHash)}>Follow it</QuietButton>
          </div>
        </>
      ) : null}
    </div>
  );
}
