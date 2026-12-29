'use client';

import { useState, type FormEvent } from 'react';
import { ArrowRight, Fingerprint, ShieldCheck } from 'lucide-react';

import AskForCodes from '@/components/auth/AskForCodes';
import IsometricAuthShell from '@/components/auth/IsometricAuthShell';
import type { OwnPasskey } from '@/lib/auth/passkey-id';
import { post, withPasskey, type SecondAnswer, type SecondBody } from '@/lib/auth/second-thing';
import type { HelpWire } from '@/lib/server/code-resets';

export type CodeWays = { devices: number; passkey: OwnPasskey | null; help?: HelpWire | null };

/**
 * The second question at sign-in, on a device this person does not trust yet. The same screen after a password and after
 * Google. The answer opens the session on the server; nothing here decides anything.
 */
export default function CodeStep({ ways, onDone, onRestart }: { ways: CodeWays; onDone: () => void; onRestart: () => void }) {
  const [code, setCode] = useState('');
  const [trust, setTrust] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [busy, setBusy] = useState<null | 'code' | 'passkey'>(null);
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  /** Asking Splashz for new codes, or looking at how far that is. A request on its way is the first thing to see. */
  const [asking, setAsking] = useState(ways.help?.state === 'checking' || ways.help?.state === 'waiting');

  const send = (second: SecondBody) => post('/api/auth/code', { ...second, trust });
  const ready = recovery ? code.replace(/[\s-]/g, '').length === 16 : /^\d{6}$/.test(code.replace(/\s/g, ''));

  async function run(kind: 'code' | 'passkey', ask: () => Promise<SecondAnswer>) {
    setBusy(kind);
    setError('');
    const answer = await ask();
    if (answer.ok) {
      onDone();
      return;
    }
    setBusy(null);
    setCode('');
    setError(answer.body.error ?? 'That did not work. Try again.');
    setOver(answer.body.code === 'start_again');
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (ready && !busy) void run('code', () => send({ code }));
  }

  if (asking) return <AskForCodes help={ways.help ?? null} onBack={() => setAsking(false)} onRestart={onRestart} />;

  return (
    <IsometricAuthShell key="code" eyebrow="One more step" title="Enter your code" description="This device is new to us, so a password alone is not enough here." story="signin" art="machine">
      <form onSubmit={submit} className="iso-auth-form">
        {over ? null : (
          <>
            <label className="iso-auth-field" htmlFor="sign-in-code">
              <span>{recovery ? 'Recovery code' : '6-digit code'}</span>
              <div>
                <ShieldCheck aria-hidden="true" />
                <input
                  key={recovery ? 'recovery' : 'code'}
                  id="sign-in-code"
                  autoFocus
                  required
                  autoComplete="one-time-code"
                  inputMode={recovery ? 'text' : 'numeric'}
                  maxLength={recovery ? 24 : 7}
                  placeholder={recovery ? 'ABCD-EFGH-IJKL-MNOP' : '000 000'}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  aria-describedby="sign-in-code-where"
                />
              </div>
            </label>
            <div id="sign-in-code-where" className="iso-auth-where">
              {recovery ? (
                <p>One of the eight codes you wrote down when you turned this on. Each works once.</p>
              ) : (
                <>
                  <p><strong>On your phone:</strong> open your code app. On an iPhone it is Passwords.</p>
                  {ways.devices > 0 ? <p><strong>On a device you trust:</strong> open Splashz, then Settings, Security, Get a code.</p> : null}
                </>
              )}
            </div>
            <div className="iso-auth-options">
              <label>
                <input type="checkbox" checked={trust} onChange={(event) => setTrust(event.target.checked)} />
                This is my own device. Do not ask here again.
              </label>
            </div>
          </>
        )}

        {error ? <p className="iso-auth-error" role="alert">{error}</p> : null}

        {over ? (
          <button type="button" className="iso-auth-submit" onClick={onRestart}>Back to sign in</button>
        ) : (
          <button type="submit" disabled={!ready || busy !== null} className="iso-auth-submit">
            {busy === 'code' ? 'Checking...' : 'Sign in'}
            {busy === 'code' ? null : <ArrowRight aria-hidden="true" />}
          </button>
        )}
      </form>

      {over ? null : (
        <div className="iso-auth-providers iso-auth-other">
          {ways.passkey ? (
            <button type="button" className="iso-auth-oauth" disabled={busy !== null} onClick={() => ways.passkey && void run('passkey', () => withPasskey(send, ways.passkey as NonNullable<CodeWays['passkey']>))}>
              <Fingerprint aria-hidden="true" />
              {busy === 'passkey' ? 'Waiting for your passkey...' : 'Use my passkey instead'}
            </button>
          ) : null}
          <button type="button" className="iso-auth-plain" onClick={() => { setRecovery(!recovery); setCode(''); setError(''); }}>
            {recovery ? 'Use a 6-digit code' : 'I have none of my devices: use a recovery code'}
          </button>
          {recovery || ways.help ? (
            <button type="button" className="iso-auth-plain" onClick={() => setAsking(true)}>No recovery code either? Ask us</button>
          ) : null}
        </div>
      )}
    </IsometricAuthShell>
  );
}
