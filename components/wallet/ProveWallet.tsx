'use client';

import { useId, useState } from 'react';

import { call, errorText } from '@/components/transfer/api';
import { Field, PrimaryButton, QuietButton, TextInput } from '@/components/transfer/ui';
import { connectWallet, discoverWallets, signMessageWithWallet, type AcceptedWallet } from '@/lib/wallet/sui-signers';
import { signErrorText } from './PasskeyConfirm';
import { Address, Note } from './parts';
import type { FundingSource } from './types';

/**
 * Prove a saved wallet: the business signs Splashz's message with it. Nothing
 * is sent from the wallet and no money moves. The server checks the signature
 * against the address that was saved, so another account does not prove it.
 */
export default function ProveWallet({ source, onClose, onProven }: { source: FundingSource; onClose: () => void; onProven: () => void }) {
  const [challenge, setChallenge] = useState<{ id: string; message: string; expiresAt: string } | null>(null);
  const [signature, setSignature] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wallets, setWallets] = useState<AcceptedWallet[] | null>(null);
  const signatureId = useId();

  async function start() {
    setBusy(true);
    setError(null);
    const answer = await call<{ challenge?: { id: string; message: string; expiresAt: string } }>(`/api/wallet/funding/sources/${encodeURIComponent(source.id)}/challenge`, { method: 'POST', body: {} });
    if (!answer.ok || !answer.body?.challenge) {
      setBusy(false);
      setError(errorText(answer, 'The message could not be prepared.'));
      return;
    }
    setChallenge(answer.body.challenge);
    if (source.chain === 'SUI') setWallets(await discoverWallets());
    setBusy(false);
  }

  async function verify(sig: string) {
    if (!challenge) return;
    setBusy(true);
    setError(null);
    const answer = await call(`/api/wallet/funding/sources/${encodeURIComponent(source.id)}/verify`, { body: { challengeId: challenge.id, signature: sig.trim() } });
    setBusy(false);
    if (!answer.ok) {
      setError(errorText(answer, 'That signature did not prove the wallet. Ask for a new message and try again.'));
      setChallenge(null);
      return;
    }
    onProven();
  }

  /**
   * Sign the message in the browser's own wallet: MetaMask (or another EVM
   * wallet) for an EVM address, TronLink for a Tron one, Phantom (or another
   * Solana wallet) for a Solana one. Signing a message
   * sends nothing and moves no money. The server checks the signature against
   * the address that was added, so the wrong account simply does not prove it.
   */
  async function signInBrowser() {
    if (!challenge) return;
    setError(null);
    type Evm = { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> };
    type Tron = { request?: (a: { method: string }) => Promise<unknown>; tronWeb?: { defaultAddress?: { base58?: string | false }; trx: { signMessageV2: (m: string) => Promise<string> } } };
    type Solana = { connect: () => Promise<{ publicKey: { toString: () => string } }>; signMessage: (m: Uint8Array, display: 'utf8') => Promise<{ signature: Uint8Array }> };
    const page = window as unknown as { ethereum?: Evm; tronLink?: Tron; tronWeb?: Tron['tronWeb']; phantom?: { solana?: Solana }; solana?: Solana };
    const hexOf = (bytes: Uint8Array) => `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
    try {
      if (source.chain === 'SOLANA') {
        const solana = page.phantom?.solana ?? page.solana;
        if (!solana) return setError('No Solana wallet was found in this browser. Sign the message in your wallet and paste the signature.');
        const { publicKey } = await solana.connect();
        if (publicKey.toString() !== source.address) return setError('That is not the wallet you added. Choose the account with the address you added.');
        const { signature: signed } = await solana.signMessage(new TextEncoder().encode(challenge.message), 'utf8');
        await verify(hexOf(signed));
        return;
      }
      if (source.chain === 'EVM') {
        if (!page.ethereum) return setError('No EVM wallet was found in this browser. Sign the message in your wallet and paste the signature.');
        const accounts = (await page.ethereum.request({ method: 'eth_requestAccounts' })) as string[];
        const account = accounts.find((a) => a.toLowerCase() === (source.address ?? '').toLowerCase());
        if (!account) return setError('That is not the wallet you added. Choose the account with the address you added.');
        await verify(String(await page.ethereum.request({ method: 'personal_sign', params: [hexOf(new TextEncoder().encode(challenge.message)), account] })));
      } else {
        await page.tronLink?.request?.({ method: 'tron_requestAccounts' });
        const tronWeb = page.tronLink?.tronWeb ?? page.tronWeb;
        if (!tronWeb) return setError('TronLink was not found in this browser. Sign the message in your wallet and paste the signature.');
        if (tronWeb.defaultAddress?.base58 !== source.address) return setError('That is not the wallet you added. Choose the account with the address you added.');
        await verify(await tronWeb.trx.signMessageV2(challenge.message));
      }
    } catch (e) {
      setError(signErrorText(e));
    }
  }

  async function signWith(accepted: AcceptedWallet) {
    if (!challenge) return;
    setError(null);
    try {
      const account = await connectWallet(accepted);
      if (source.address && account.address.toLowerCase() !== source.address.toLowerCase()) {
        setError('That is not the wallet you added. Choose the account with the address you added.');
        return;
      }
      await verify(await signMessageWithWallet(accepted, account, challenge.message));
    } catch (e) {
      setError(signErrorText(e));
    }
  }

  return (
    <div className="space-y-3 jw-soft" aria-live="polite">
      <h3 className="jw-h">Prove {source.label} is yours</h3>
      {source.address ? <Address value={source.address} /> : null}
      {!challenge ? (
        <>
          <Note>Splashz gives you a short message. You sign it with this wallet; nothing is sent from the wallet and no money moves. The message works once and lapses after 15 minutes.</Note>
          {error ? <Note tone="error">{error}</Note> : null}
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="button" disabled={busy} onClick={() => void start()}>{busy ? 'Preparing…' : 'Get the message'}</PrimaryButton>
            <QuietButton type="button" onClick={onClose}>Cancel</QuietButton>
          </div>
        </>
      ) : (
        <>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-white p-3 font-mono text-[13px] leading-5 text-[var(--ink-outline)]">{challenge.message}</pre>
          {wallets && wallets.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {wallets.map((w) => <QuietButton key={w.kind} type="button" disabled={busy} onClick={() => void signWith(w)}>Sign with {w.label}</QuietButton>)}
            </div>
          ) : null}
          {source.chain !== 'SUI' ? (
            <div className="flex flex-wrap gap-2">
              <QuietButton type="button" disabled={busy} onClick={() => void signInBrowser()}>{source.chain === 'TRON' ? 'Sign with TronLink' : 'Sign with your browser wallet'}</QuietButton>
            </div>
          ) : null}
          <Field label="Or paste the signature" hint={source.chain === 'SUI' ? 'From your wallet' : 'Signed with this wallet'} htmlFor={signatureId}>
            <TextInput id={signatureId} value={signature} onChange={(e) => setSignature(e.target.value)} mono spellCheck={false} autoComplete="off" />
          </Field>
          {source.chain === 'EVM' || source.chain === 'TRON' ? <Note>A shared contract wallet such as Safe cannot be proven, because it has no single signature to check.</Note> : null}
          {error ? <Note tone="error">{error}</Note> : null}
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="button" disabled={busy || signature.trim().length < 20} onClick={() => void verify(signature)}>{busy ? 'Checking…' : 'Check the signature'}</PrimaryButton>
            <QuietButton type="button" onClick={onClose}>Cancel</QuietButton>
          </div>
        </>
      )}
    </div>
  );
}
