'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

import LocalTime from '@/components/LocalTime';
import IsometricAuthShell from '@/components/auth/IsometricAuthShell';
import { CODE_RESET_NOTE_MAX, CODE_RESET_NOTE_MIN } from '@/lib/auth/code-reset-words';
import { post } from '@/lib/auth/second-thing';
import type { HelpWire } from '@/lib/server/code-resets';

/**
 * Every device and every recovery code is gone. The person asks Splashz for new codes here, and comes back to this same
 * screen to see how far it is (lib/server/code-resets.ts). The request number is on it for the call with our staff.
 */
export default function AskForCodes({ help: before, onBack, onRestart }: { help: HelpWire | null; onBack: () => void; onRestart: () => void }) {
  const [help, setHelp] = useState(before);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const ready = note.replace(/\s+/g, ' ').trim().length >= CODE_RESET_NOTE_MIN;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    const { ok, body } = await post('/api/auth/code', { help: note });
    setBusy(false);
    if (ok) setHelp(body.help as HelpWire);
    else {
      setError(body.error ?? 'That did not work. Try again.');
      setOver(body.code === 'start_again');
    }
  }

  if (help?.state === 'checking') {
    return (
      <IsometricAuthShell key="checking" eyebrow="Request sent" title="We will call you" description="We call you on the number we already have for you, to make sure it is you." story="signin" art="keys">
        <div className="iso-auth-form">
          <p className="iso-auth-number"><span>Your request number</span><strong>{help.number}</strong></p>
          <div className="iso-auth-where">
            <p>Read it to us on the call. It is not a sign-in code and it opens nothing.</p>
            <p>We never ask for your password or a 6-digit code.</p>
            <p><strong>To see it again:</strong> sign in here, in this same browser.</p>
          </div>
          <button type="button" className="iso-auth-oauth" onClick={onBack}>I found a code after all</button>
        </div>
      </IsometricAuthShell>
    );
  }

  if (help?.state === 'waiting' && help.opensAt) {
    return (
      <IsometricAuthShell key="waiting" eyebrow="We know it is you" title="One day to wait" description="We wait 24 hours, so there is time to stop this if somebody else asked for it." story="signin" art="keys">
        <div className="iso-auth-form">
          <p className="iso-auth-number"><span>You can set new codes from</span><strong className="iso-auth-when"><LocalTime value={help.opensAt} options={{ weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }} /></strong></p>
          <div className="iso-auth-where">
            <p>Sign in then, in this same browser. You have seven days for it.</p>
            <p>If you find a code before that and sign in with it, this request ends.</p>
          </div>
          <button type="button" className="iso-auth-oauth" onClick={onBack}>I found a code after all</button>
        </div>
      </IsometricAuthShell>
    );
  }

  return (
    <IsometricAuthShell key="ask" eyebrow="No device and no code" title="Ask us for new codes" description="For when your phone, your laptop and your recovery codes are all gone." story="signin" art="keys">
      <form onSubmit={submit} className="iso-auth-form">
        {help && !over ? (
          <p className="iso-auth-error" role="status">
            {help.state === 'refused' ? 'We could not make sure it was you, so your last request is closed. You can ask again.' : 'Your last request ended. It was stopped, it ran out, or the password changed. You can ask again.'}
          </p>
        ) : null}
        {over ? null : (
          <>
            <ol className="iso-auth-steps">
              <li>We call you on the number we already have.</li>
              <li>Then 24 hours pass, for your safety.</li>
              <li>You set new codes here, in this same browser.</li>
            </ol>
            <label className="iso-auth-field" htmlFor="lost-note">
              <span>What happened to your devices?</span>
              <div>
                <textarea id="lost-note" required rows={3} maxLength={CODE_RESET_NOTE_MAX} placeholder="My bag was taken, with my phone and laptop in it." value={note} onChange={(event) => setNote(event.target.value)} aria-describedby="lost-note-stolen" />
              </div>
            </label>
            <p id="lost-note-stolen" className="iso-auth-where">
              <span><strong>Stolen?</strong> <Link href="/forgot-password">Set a new password</Link> first, then ask. A new password also signs those devices out.</span>
            </p>
          </>
        )}

        {error ? <p className="iso-auth-error" role="alert">{error}</p> : null}

        {over ? (
          <button type="button" className="iso-auth-submit" onClick={onRestart}>Back to sign in</button>
        ) : (
          <button type="submit" disabled={!ready || busy} className="iso-auth-submit">
            {busy ? 'Sending...' : 'Ask for new codes'}
            {busy ? null : <ArrowRight aria-hidden="true" />}
          </button>
        )}
      </form>
      {over ? null : (
        <div className="iso-auth-providers iso-auth-other">
          <button type="button" className="iso-auth-plain" onClick={onBack}>I have a code</button>
        </div>
      )}
    </IsometricAuthShell>
  );
}
