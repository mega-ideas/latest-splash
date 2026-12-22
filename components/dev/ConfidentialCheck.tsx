'use client';

/**
 * The confidential check, a developer tool. One button per step. Every step
 * runs through /api/dev/confidential-check, which holds the partner key, keeps
 * the order and the limits, and removes secrets. The passkey signs here, in
 * this browser. Nothing is retried by itself.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import LocalTime from '@/components/LocalTime';
import PasskeyEnrolment from '@/components/auth/PasskeyEnrolment';
import { call } from '@/components/transfer/api';
import { Field, PrimaryButton, QuietButton, TextInput } from '@/components/transfer/ui';
import { ALL_STEPS, answers, logText, resultMarkdown, STEP_ORDER, STEPS, unitsText, type RunView, type StepId, type StepStatus } from '@/lib/confidential-check/result';

type SignRequest = { payload: string; challenge: string; rpId: string };
type Context = { email: string; account: { accountId: string; rpId: string } | null; apiKeySet: boolean; defaults: { amountIn: string; amountOut: string }; run: RunView | null };
type Reply = { run: RunView | null; sign: SignRequest | null; error?: string; code?: string };

const API = '/api/dev/confidential-check';
const POLL_MS = 5000;
const STATUS_TEXT: Record<StepStatus, string> = { not_run: 'Not run', needs_confirm: 'Needs your confirmation', waiting: 'Waiting for NEAR', passed: 'Passed', noted: 'No answer', failed: 'Failed' };
const STATUS_CLASS: Record<StepStatus, string> = { not_run: 'text-slate-600', needs_confirm: 'text-amber-800', waiting: 'text-sky-800', passed: 'text-emerald-800', noted: 'text-slate-600', failed: 'text-red-700' };
const CARD = 'space-y-3 rounded-xl border border-slate-300 bg-white p-4';

const b64u = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function fromB64u(text: string): Uint8Array<ArrayBuffer> {
  const plain = text.replace(/-/g, '+').replace(/_/g, '/');
  const bytes = atob(plain + '='.repeat((4 - (plain.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(bytes.length));
  for (let i = 0; i < bytes.length; i += 1) out[i] = bytes.charCodeAt(i);
  return out;
}

/**
 * The passkey signs the message shown. Its challenge must be that message's
 * own hash, worked out here. No credential id is named: enrolment saves the
 * passkey's Sui address in that field, not its WebAuthn id. The server takes
 * only the signature of the passkey that owns the account. Null: cancelled.
 */
async function askPasskey(sign: SignRequest) {
  if (!window.PublicKeyCredential) throw new Error('This browser cannot use a passkey.');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sign.payload));
  if (b64u(digest) !== sign.challenge) throw new Error('The message to sign did not match what was shown. Nothing was signed.');
  const credential = (await navigator.credentials.get({ publicKey: { challenge: fromB64u(sign.challenge), rpId: sign.rpId, userVerification: 'required', timeout: 120_000 } }).catch(() => null)) as PublicKeyCredential | null;
  if (!credential) return null;
  const r = credential.response as AuthenticatorAssertionResponse;
  return { clientDataJSON: b64u(r.clientDataJSON), authenticatorData: b64u(r.authenticatorData), signature: b64u(r.signature) };
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [said, setSaid] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid('Copied.');
    } catch {
      setSaid('The browser would not copy. Select the text instead.');
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <QuietButton type="button" onClick={() => void copy()}>{label}</QuietButton>
      <span className="text-sm text-slate-700" aria-live="polite">{said}</span>
    </span>
  );
}

export default function ConfidentialCheck() {
  const [ctx, setCtx] = useState<Context | null>(null);
  const [run, setRun] = useState<RunView | null>(null);
  const [sign, setSign] = useState<SignRequest | null>(null);
  const [problem, setProblem] = useState('');
  const [needSignIn, setNeedSignIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [amountIn, setAmountIn] = useState('');
  const [amountOut, setAmountOut] = useState('');
  const [bnb, setBnb] = useState('');
  const [sui, setSui] = useState('');
  const [paid, setPaid] = useState('');
  const [eye, setEye] = useState({ R4: false, R5: false, BACK: false });
  const [host, setHost] = useState('');
  const working = useRef(false);

  const load = useCallback(async () => {
    const a = await call<Context>(API);
    if (!a.ok || !a.body) {
      setProblem(a.status === 404 ? 'Not available: signed out, or your email is not on the list for this tool.' : 'This server could not be read.');
      return;
    }
    const c = a.body;
    setCtx(c);
    setRun(c.run);
    setHost(window.location.hostname);
    setAmountIn((v) => v || c.run?.amountIn || c.defaults.amountIn);
    setAmountOut((v) => v || c.run?.amountOut || c.defaults.amountOut);
    setBnb((v) => v || c.run?.bnbAddress || '');
    setSui((v) => v || c.run?.suiAddress || '');
  }, []);
  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    return () => clearTimeout(first);
  }, [load]);

  const send = useCallback(async (body: Record<string, unknown>): Promise<Reply | null> => {
    if (working.current) return null;
    working.current = true;
    setBusy(true);
    setProblem('');
    const a = await call<Reply>(API, { body });
    working.current = false;
    setBusy(false);
    if (!a.body) {
      setProblem(a.status === 0 ? 'Could not reach this server. Reload the page to see where the run is before you do anything else.' : `This server answered ${a.status}.`);
      return null;
    }
    if (a.body.run) setRun(a.body.run);
    setSign(a.body.sign ?? null);
    setNeedSignIn(a.body.code === 'sign_in_first');
    if (a.body.error) setProblem(a.body.error);
    return a.body;
  }, []);

  /** The step NEAR is working on, looked up every few seconds. A look moves nothing. */
  const waiting = run ? ALL_STEPS.find((s) => run.steps[s].status === 'waiting') ?? null : null;
  useEffect(() => {
    if (!waiting || needSignIn) return undefined;
    const timer = setInterval(() => void send({ action: 'status', step: waiting }), POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, needSignIn, send]);

  const confirmed = async () => {
    const c = run?.confirm;
    if (!c) return;
    const confirm = { amount: c.amount, asset: c.asset, recipient: c.recipient };
    if (c.action !== 'sign') {
      await send({ action: 'confirm', step: c.step, confirm });
      return;
    }
    if (!sign) return;
    let assertion;
    try {
      assertion = await askPasskey(sign);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'The passkey could not sign.');
      return;
    }
    if (!assertion) {
      setProblem('The passkey prompt was closed. Nothing was signed or sent.');
      return;
    }
    await send({ action: 'signed', step: c.step, confirm, assertion });
  };

  const download = () => {
    if (!run) return;
    const url = URL.createObjectURL(new Blob([resultMarkdown(run, eye)], { type: 'text/markdown' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'CONFIDENTIAL-CHECK-RESULT.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const wrongSite = Boolean(ctx?.account && host && host !== ctx.account.rpId);
  const canRun = (step: StepId) => {
    if (!run || busy || waiting) return false;
    if (step === 'BACK') return true;
    if (run.stoppedAt) return false;
    const { status } = run.steps[step];
    return (status === 'not_run' || status === 'needs_confirm') && STEP_ORDER.slice(0, STEP_ORDER.indexOf(step)).every((s) => run.steps[s].status === 'passed' || run.steps[s].status === 'noted');
  };

  const confirmPanel = run?.confirm ? (
    <div className="space-y-3 rounded-lg border-2 border-amber-600 bg-amber-50 p-4">
      <p className="font-semibold text-slate-900">{run.confirm.heading}</p>
      <dl className="grid gap-x-4 gap-y-1 text-sm text-slate-900 sm:grid-cols-[max-content_1fr]">
        <dt className="font-semibold">Amount</dt><dd>{run.confirm.amountText}</dd>
        <dt className="font-semibold">Coin</dt><dd className="break-all">{run.confirm.assetLabel}{run.confirm.asset === 'none' ? '' : ` (${run.confirm.asset})`}</dd>
        <dt className="font-semibold">To</dt><dd className="break-all">{run.confirm.recipientLabel}{run.confirm.recipient === 'none' ? '' : `: ${run.confirm.recipient}`}</dd>
      </dl>
      <PrimaryButton type="button" disabled={busy || (run.confirm.action === 'sign' && !sign)} onClick={() => void confirmed()}>{run.confirm.button}</PrimaryButton>
      {run.confirm.action === 'sign' && !sign ? <p className="text-sm text-slate-900">The page was reloaded. Run this step again to sign.</p> : null}
    </div>
  ) : null;

  return (
    <main className="mx-auto max-w-4xl space-y-6 bg-slate-50 px-4 py-8 text-slate-800">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold text-slate-900">Confidential check</h1>
        <p className="text-sm">A developer tool, never in production. It checks whether the NEAR Intents account made from your passkey can hold a private balance, read it, and pay from it to BNB Chain. This is mainnet: R2, R4, R5 and sending back move real money, at most 5 USDT or 5 USDC in one step.</p>
        <p className="text-sm">What goes in and what comes out are still public on BNB Chain and Sui, and one payment in and one out are easy to match. This checks that the steps work, not how private they are.</p>
        <p className="text-sm">Not available to US persons.</p>
      </header>

      {problem ? <p role="alert" className="rounded-lg border border-red-700 bg-red-50 p-3 text-sm text-red-800">{problem}</p> : null}

      <section className={CARD} aria-labelledby="cc-r1">
        <h2 id="cc-r1" className="text-lg font-bold text-slate-900">R1. {STEPS.R1.title}</h2>
        {ctx ? (
          <>
            {ctx.account ? (
              <div className="space-y-2 text-sm">
                <p className="break-all font-mono text-slate-900">{ctx.account.accountId}</p>
                <CopyButton text={ctx.account.accountId} label="Copy the account" />
                <p><strong>Keep this passkey.</strong> It belongs to {ctx.account.rpId} on this device, and it is the only thing that can move money out of this account. Do not remove it until the balance reads zero.</p>
              </div>
            ) : (
              <div className="space-y-3">
                <PasskeyEnrolment />
                <QuietButton type="button" onClick={() => void load()}>I have set it up: show the account</QuietButton>
              </div>
            )}
            {wrongSite ? <p className="text-sm text-red-700">This page is open on {host}, but the passkey belongs to {ctx.account?.rpId}. Open it there.</p> : null}
            <p className="text-sm">Signed in as {ctx.email}. Partner key: {ctx.apiKeySet ? 'set on the server, never sent to this page.' : 'not set on the server. Set NEAR_INTENTS_API_KEY and restart.'}</p>
          </>
        ) : problem ? null : <p className="text-sm">Reading.</p>}
        {ctx?.account ? (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (waiting && !window.confirm('A step is still waiting and money may be on its way. Copy the log first. Start a new run anyway?')) return;
              void send({ action: 'start', bnbAddress: bnb, suiAddress: sui, amountIn, amountOut, discard: Boolean(waiting) });
            }}
          >
            <Field label="Your own BNB Chain address" hint="You send from it, and R4 pays it" htmlFor="cc-bnb"><TextInput id="cc-bnb" mono required value={bnb} onChange={(e) => setBnb(e.target.value.trim())} placeholder="0x..." /></Field>
            <Field label="Your own Sui address" hint="R5 pays it" htmlFor="cc-sui"><TextInput id="cc-sui" mono required value={sui} onChange={(e) => setSui(e.target.value.trim())} placeholder="0x..." /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Money in, smallest unit" hint={`${unitsText(amountIn, 18)} USDT`} htmlFor="cc-in"><TextInput id="cc-in" mono required inputMode="numeric" value={amountIn} onChange={(e) => setAmountIn(e.target.value.trim())} /></Field>
              <Field label="First payment out, smallest unit" hint={`${unitsText(amountOut, 6)} USDC`} htmlFor="cc-out"><TextInput id="cc-out" mono required inputMode="numeric" value={amountOut} onChange={(e) => setAmountOut(e.target.value.trim())} /></Field>
            </div>
            <PrimaryButton type="submit" disabled={busy || wrongSite}>{run ? 'Start a new run' : 'Start the run'}</PrimaryButton>
          </form>
        ) : null}
      </section>

      {run ? (
        <section className={CARD} aria-labelledby="cc-session">
          <h2 id="cc-session" className="text-lg font-bold text-slate-900">Sign in to NEAR</h2>
          <p className="text-sm">NEAR gives no Confidential quote, not even a dry one, until your passkey has signed in. It lasts 15 minutes. Do this before S1, and again whenever a step says so.</p>
          {run.confirm?.step === 'sign-in' && sign ? confirmPanel : <QuietButton type="button" disabled={busy} onClick={() => void send({ action: 'sign-in' })}>Sign in to NEAR</QuietButton>}
        </section>
      ) : null}

      {run ? ALL_STEPS.filter((id) => id !== 'R1').map((id) => {
        const s = run.steps[id];
        return (
          <section key={id} className={CARD} aria-labelledby={`cc-${id}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id={`cc-${id}`} className="text-lg font-bold text-slate-900">{id === 'BACK' ? '' : `${id}. `}{STEPS[id].title}</h2>
              <span className={`text-sm font-semibold ${STATUS_CLASS[s.status]}`} aria-live="polite">{id === 'R2' && s.status === 'noted' ? 'Arrived, by the balance' : STATUS_TEXT[s.status]}{s.nearStatus ? ` (${s.nearStatus})` : ''}</span>
            </div>
            <p className="text-sm">Passes when: {STEPS[id].pass}</p>
            {id === 'BACK' ? <p className="text-sm">The way out. It works at any point while no other step is waiting, also after the run has stopped. It sends everything in your Confidential balance, up to 5 USDC at a time, to <span className="break-all font-mono">{run.suiAddress}</span>. It needs the same passkey signature as R4, so if NEAR refuses that signature, this cannot work either. That is what P2 is for.</p> : null}
            {s.status === 'not_run' || s.status === 'needs_confirm' || (id === 'BACK' && s.status !== 'waiting') ? <PrimaryButton type="button" disabled={!canRun(id)} onClick={() => void send({ action: 'begin', step: id })}>{id === 'BACK' ? 'Send it back to my Sui address' : s.status === 'needs_confirm' ? `Run ${id} again from the start` : `Run ${id}`}</PrimaryButton> : null}
            {run.confirm?.step === id ? confirmPanel : null}

            {id === 'R2' && run.deposit && s.status === 'waiting' ? (
              <div className="space-y-2 rounded-lg border-2 border-sky-800 bg-sky-50 p-4 text-sm text-slate-900">
                <p>Send exactly <strong>{run.deposit.amountText}</strong> on <strong>BNB Chain</strong>, from your own wallet {run.bnbAddress}, to:</p>
                <p className="break-all font-mono text-base font-semibold">{run.deposit.address}</p>
                <CopyButton text={run.deposit.address} label="Copy the deposit address" />
                <p>Check it character by character in your wallet. A wrong address, coin or chain loses the money.</p>
                <p>Send before <strong><LocalTime value={run.deposit.sendBefore} format="time" /></strong>, once only. After that, do not send.</p>
              </div>
            ) : null}
            {id === 'R2' && s.status === 'not_run' && canRun('R2') ? (
              <details className="text-sm">
                <summary className="cursor-pointer font-semibold">I already sent the money in an earlier run</summary>
                <div className="mt-2 space-y-2">
                  <Field label="The deposit address you sent to" htmlFor="cc-paid"><TextInput id="cc-paid" mono value={paid} onChange={(e) => setPaid(e.target.value.trim())} placeholder="0x..." /></Field>
                  <QuietButton type="button" disabled={busy || !paid} onClick={() => void send({ action: 'resume', depositAddress: paid })}>Look it up instead of sending again</QuietButton>
                </div>
              </details>
            ) : null}
            {s.status === 'waiting' ? <QuietButton type="button" disabled={busy} onClick={() => void send({ action: 'status', step: id })}>Check the status now</QuietButton> : null}
            {id === 'R3' && s.status === 'passed' && run.privateBalance ? <p className="text-sm font-semibold text-slate-900">Private balance, last read: {unitsText(run.privateBalance, 6)} USDC, Confidential</p> : null}
            {s.nearError ? <div className="space-y-1 text-sm"><p className="font-semibold text-red-700">NEAR&rsquo;s exact words</p><pre className="overflow-auto whitespace-pre-wrap break-words rounded-lg bg-red-50 p-3 text-xs text-red-900">{s.nearError}</pre></div> : null}
            {s.notes.length ? <ul className="list-disc space-y-1 pl-5 text-sm">{s.notes.map((n, i) => <li key={i} className="break-words">{n}</li>)}</ul> : null}
            {s.txs.map((t) => <p key={t.hash} className="break-all text-sm">{t.chain}, {t.what}: <a className="font-mono font-semibold text-sky-800 underline" href={t.url} target="_blank" rel="noreferrer">{t.hash}</a></p>)}
            {(id === 'R4' || id === 'R5' || id === 'BACK') && s.txs.length ? (
              <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={eye[id]} onChange={(e) => setEye((v) => ({ ...v, [id]: e.target.checked }))} />I checked it on the explorer: my address, the token contract and the amount are right</label>
            ) : null}
            {id === 'S2' && s.status === 'passed' ? (
              <div className="space-y-2">
                <QuietButton type="button" disabled={busy || Boolean(run.stoppedAt) || Boolean(waiting)} onClick={() => void send({ action: 'minimum' })}>Find the minimum (dry quotes, moves nothing)</QuietButton>
                {run.minimums.map((m) => <p key={m.lane} className="text-sm">{m.lane}: {m.lowestAccepted ? `${m.lowestAccepted} was quoted` : 'nothing was quoted'}{m.firstRefused ? `, ${m.firstRefused} was refused. ${m.nearError}` : ', and nothing smaller was refused.'}</p>)}
              </div>
            ) : null}
          </section>
        );
      }) : null}

      {run ? (
        <section className={CARD} aria-labelledby="cc-result">
          <h2 id="cc-result" className="text-lg font-bold text-slate-900">Result</h2>
          {run.stoppedAt ? <p className="text-sm font-semibold text-red-700">The run stopped at {run.stoppedAt}. Write down NEAR&rsquo;s words. Do not run a failing real step more than once more.</p> : null}
          {run.stoppedAt && run.steps.R2.status === 'passed' ? <p className="text-sm">The USDC that R2 delivered and that has not been paid out is still in your Confidential balance. Only this passkey can move it, so keep the passkey. Use &ldquo;Send it back to my Sui address&rdquo; above.</p> : null}
          <ul className="space-y-1 text-sm">{answers(run).map((a) => <li key={a.id}><strong>{a.id}.</strong> {a.question} {a.answer}</li>)}</ul>
          <PrimaryButton type="button" onClick={download}>Download result</PrimaryButton>
        </section>
      ) : null}

      {run ? (
        <section className={CARD} aria-labelledby="cc-log">
          <h2 id="cc-log" className="text-lg font-bold text-slate-900">Log</h2>
          <p className="text-sm">Every request and answer as it was, with the partner key, your session and the passkey&rsquo;s signature removed. It holds your full addresses, so share the downloaded result instead.</p>
          <CopyButton text={logText(run)} label="Copy the log" />
          {run.log.map((e, i) => (
            <details key={i} className="rounded-lg border border-slate-300 p-3">
              <summary className="cursor-pointer text-sm font-semibold">{e.step} {e.label}: {'status' in e.response ? `HTTP ${e.response.status}` : 'no answer'}</summary>
              <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-slate-100 p-3 text-xs">{JSON.stringify(e.request, null, 2)}</pre>
              <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-slate-100 p-3 text-xs">{JSON.stringify(e.response, null, 2)}</pre>
            </details>
          ))}
        </section>
      ) : null}
    </main>
  );
}
