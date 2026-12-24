'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Clock3 } from 'lucide-react';

import { call, errorText } from '@/components/transfer/api';
import { Field, PrimaryButton, QuietButton, TextInput } from '@/components/transfer/ui';
import { formatUsdc } from '@/lib/fees/copy';
import { Address, Note } from './parts';

type EvmCall = { to: string; data: string; value: string };
export type CctpBurnPlan = { chain: string; chainId: number; chainIdHex: string; amountMinor: string; approve: EvmCall; burn: EvmCall };
type Stage = 'awaiting_burn' | 'attesting' | 'ready_to_mint' | 'checking' | 'arrived' | 'mismatch';
type Status = { stage?: Stage; reason?: string; mintsMinor?: string; txHash?: string | null };
type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };

const TX_HASH = /^0x[0-9a-fA-F]{64}$/;
const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
const short = (v: string) => `${v.slice(0, 6)}…${v.slice(-4)}`;

/** What the wallet said, in words a person can act on. Never the raw error. */
function walletError(error: unknown): string {
  const code = (error as { code?: number } | null)?.code;
  if (code === 4001) return 'You declined it in your wallet. Nothing was sent.';
  if (code === 4902) return 'Your wallet does not have this network yet. Add it in your wallet, then try again.';
  if (code === -32002) return 'Your wallet is already waiting for you. Open it to continue.';
  return 'Your wallet did not complete that. Nothing was sent; try again.';
}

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
 */
export default function CctpTopUp({ intentId, destination, chainLabel, wait, burn, onArrived }: { intentId: string; destination: string; chainLabel: string; wait: string | null; burn: CctpBurnPlan; onArrived: (mintedMinor: string | null) => void }) {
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
    const eth = (window as unknown as { ethereum?: Eip1193 }).ethereum;
    if (!eth) {
      setError('No wallet was found in this browser. Open this page in a browser with your wallet (MetaMask, Rabby, Coinbase Wallet), or in your wallet’s own browser.');
      return;
    }
    if (!namesWallet) {
      setError('This transfer does not name your Splash Wallet, so it was not sent. Start a new top-up.');
      return;
    }
    setError(null);
    try {
      setStep('connecting');
      const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
      const from = accounts?.[0];
      if (!from) throw Object.assign(new Error('no account'), { code: 4001 });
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
    { label: 'Connect your wallet', detail: account ? `${short(account)} · ${chainLabel}` : `On ${chainLabel}`, state: account || stage !== 'awaiting_burn' ? 'done' : step === 'connecting' ? 'now' : 'next' },
    { label: `Allow exactly ${amount}`, detail: 'Circle’s contract may take this amount and no more.', state: allowed || stage !== 'awaiting_burn' ? 'done' : step === 'approving' ? 'now' : 'next' },
    { label: 'Send it to your Splash Wallet', detail: `Leaves ${chainLabel}. You pay ${chainLabel}’s network fee.`, state: stage !== 'awaiting_burn' ? 'done' : step === 'burning' || step === 'reporting' ? 'now' : 'next' },
    { label: 'Circle confirms', detail: wait ? `${wait.charAt(0).toUpperCase()}${wait.slice(1)} from ${chainLabel}. You can close this page.` : 'You can close this page.', state: stage === 'attesting' ? 'now' : stage === 'ready_to_mint' || stage === 'checking' || stage === 'arrived' ? 'done' : 'next' },
    { label: 'Arrives in your Splash Wallet', detail: 'Splash sends this step and pays its fee.', state: stage === 'ready_to_mint' ? 'now' : stage === 'checking' || stage === 'arrived' ? 'done' : 'next' },
    { label: 'Checked', detail: 'We check the wallet that sent it. You can spend it as soon as this clears.', state: stage === 'checking' ? 'now' : stage === 'arrived' ? 'done' : 'next' },
  ];

  return (
    <div className="space-y-3 rounded-xl border border-[#326273]/15 bg-white p-4" aria-live="polite">
      <p className="text-sm font-bold text-[#0c3e48]">{stage === 'arrived' ? 'It is in your Splash Wallet' : stage === 'checking' ? 'Arrived, being checked' : `Sending ${amount} from ${chainLabel}`}</p>
      <div className="text-[13px] text-[#1F4452]">
        <p>It can only arrive at your Splash Wallet. Check this address when your wallet asks:</p>
        <div className="mt-1"><Address value={destination} /></div>
      </div>
      <ol className="divide-y divide-[#326273]/10">
        {rows.map((r) => (
          <li key={r.label} className="flex items-start gap-3 py-2.5">
            <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${r.state === 'done' ? 'bg-[var(--mint-jade)] text-white' : r.state === 'now' ? 'bg-[var(--warn-bg)] text-[var(--warn-ink)]' : 'border border-[#326273]/25 text-transparent'}`} aria-hidden="true">
              {r.state === 'done' ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : <Clock3 className="h-3.5 w-3.5" />}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-[#0c3e48]">{r.label}<span className="sr-only">: {r.state === 'done' ? 'done' : r.state === 'now' ? 'in progress' : 'not started'}</span></span>
              <span className="block text-[13px] text-[#326273]">{r.detail}</span>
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
