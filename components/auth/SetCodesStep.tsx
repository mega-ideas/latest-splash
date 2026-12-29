'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, ShieldCheck } from 'lucide-react';

import CodeQr from '@/components/auth/CodeQr';
import IsometricAuthShell from '@/components/auth/IsometricAuthShell';
import { downloadRecovery, recoveryText } from '@/lib/auth/recovery-file';
import { post } from '@/lib/auth/second-thing';
import { onPhone } from '@/lib/auth/this-device';

const URL_ = '/api/auth/code';

/**
 * An owner's first sign-in: codes are set up before anything opens (lib/server/sign-in-codes.ts). Two screens: the code
 * app, then the recovery codes. The session starts with the first right code; the second screen only makes sure the
 * recovery codes are kept. `again` is somebody who lost them all and whom Splashz made sure of (lib/server/code-resets.ts):
 * the same two screens, and the old codes end with the first right one.
 */
export default function SetCodesStep({ again = false, onDone, onRestart }: { again?: boolean; onDone: () => void; onRestart: () => void }) {
  const [app, setApp] = useState<{ secret: string; uri: string } | null>(null);
  const [kept, setKept] = useState<string[] | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const [copied, setCopied] = useState(false);
  // Each start makes a new secret and the last one counts, so it is asked for once. In development React runs an effect twice.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void post(URL_, { setUp: 'start' }).then(({ ok, body }) => {
      if (ok) setApp({ secret: String(body.secret), uri: String(body.uri) });
      else {
        setError(body.error ?? 'Codes could not be set up. Sign in again.');
        setOver(true);
      }
    });
  }, []);

  const ready = /^\d{6}$/.test(code.replace(/\s/g, ''));
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    const { ok, body } = await post(URL_, { setUp: 'confirm', code });
    setBusy(false);
    setCode('');
    if (ok) setKept(body.recoveryCodes as string[]);
    else {
      setError(body.error ?? 'That did not work. Try again.');
      setOver(body.code === 'start_again');
    }
  }

  if (kept) {
    return (
      <IsometricAuthShell key="keep" eyebrow="Last step" title="Keep these codes" description="You see them this one time. Each one signs you in once, if you lose your phone and your laptop." story="signin" art="keys">
        <div className="iso-auth-form">
          <ul className="iso-auth-codes" aria-label="Your recovery codes">{kept.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
          <p className="iso-auth-where">Keep them on paper or in your password manager, not on this device.</p>
          <div className="iso-auth-pair">
            <button type="button" className="iso-auth-oauth" onClick={() => void navigator.clipboard?.writeText(recoveryText(kept)).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy'}</button>
            <button type="button" className="iso-auth-oauth" onClick={() => downloadRecovery(kept)}>Download</button>
          </div>
          <button type="button" className="iso-auth-submit" onClick={onDone}>I have kept them <ArrowRight aria-hidden="true" /></button>
        </div>
      </IsometricAuthShell>
    );
  }

  const phone = onPhone();
  return (
    <IsometricAuthShell key="app" eyebrow={again ? 'We know it is you' : 'One time only'} title={again ? 'Set up new codes' : 'Protect your sign-in'} description={again ? 'We made sure it is you. When this works, your old codes and your old devices stop.' : 'An owner can move company money, so a password alone is not enough. Your phone gives you a 6-digit code.'} story="signin" art="keys">
      <form onSubmit={submit} className="iso-auth-form">
        {over ? null : app ? (
          <>
            <div className="iso-auth-app">
              {phone ? null : <CodeQr value={app.uri} className="iso-auth-qr" />}
              <div className="iso-auth-where">
                <p><strong>iPhone:</strong> {phone ? 'press the button and choose Passwords.' : 'point the camera at it and choose Passwords.'}</p>
                <p><strong>Android:</strong> use Google Authenticator or Microsoft Authenticator.</p>
              </div>
            </div>
            {phone ? <a href={app.uri} className="iso-auth-oauth">Open my code app</a> : null}
            <details className="iso-auth-key">
              <summary>Type it in instead</summary>
              <p>Account: Splashz. Key: <code>{app.secret}</code></p>
            </details>
            <label className="iso-auth-field" htmlFor="set-code">
              <span>6-digit code from the app</span>
              <div>
                <ShieldCheck aria-hidden="true" />
                <input id="set-code" required autoComplete="one-time-code" inputMode="numeric" maxLength={7} placeholder="000 000" value={code} onChange={(event) => setCode(event.target.value)} />
              </div>
            </label>
          </>
        ) : (
          <p className="iso-auth-where" role="status">Making your code…</p>
        )}

        {error ? <p className="iso-auth-error" role="alert">{error}</p> : null}

        {over ? (
          <button type="button" className="iso-auth-submit" onClick={onRestart}>Back to sign in</button>
        ) : (
          <button type="submit" disabled={!ready || busy || !app} className="iso-auth-submit">
            {busy ? 'Checking...' : 'Turn on and sign in'}
            {busy ? null : <ArrowRight aria-hidden="true" />}
          </button>
        )}
      </form>
    </IsometricAuthShell>
  );
}
