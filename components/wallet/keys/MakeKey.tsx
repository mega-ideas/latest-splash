'use client';

import { useId, useRef, useState } from 'react';
import { Check, Copy, KeyRound } from 'lucide-react';

import { PrimaryButton, QuietButton } from '@/components/transfer/ui';
import { Note } from '@/components/wallet/parts';
import { PasskeyConfirm, signErrorText, usePasskeyConfirm } from '@/components/wallet/PasskeyConfirm';
import { HOLDER_NAME_MAX, HOLDER_ROLES } from '@/lib/wallet/backup-words';
import type { BackupKind } from '@/lib/wallet/key-plan';
import { makeKey, signTextWith, type MadeKey } from '@/lib/wallet/other-key';

/**
 * Make a backup key or a spare: the browser shows a QR code, the other phone
 * scans it and keeps the key, and then that key signs once so a key that does
 * not work is found today and not on the bad day. Each of the two is its own
 * tap, because a browser opens a key window only from one.
 */
export default function MakeKey({ kind, rpId, company, onDone, onCancel }: { kind: BackupKind; rpId: string; company: string; onDone: () => void; onCancel?: () => void }) {
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const made = useRef<MadeKey | null>(null);
  const ids = useId();
  const spare = kind === 'spare';
  const holder = name.trim();
  const ready = spare || (holder.length >= 2 && role !== '');

  const test = usePasskeyConfirm<{ ok: true }>({
    failure: 'The key was not saved. Try again.',
    sign: (message) => {
      if (!made.current) throw new Error('Make the key again.');
      return signTextWith(made.current, message);
    },
    onDone,
  });

  async function make() {
    setBusy(true);
    setError(null);
    try {
      made.current = await makeKey({ rpId, on: 'another_device', label: `${spare ? 'Splashz spare key' : 'Splashz backup key'}${company ? `, ${company}` : ''}` });
    } catch (e) {
      setBusy(false);
      setError((e as { name?: string })?.name === 'NotAllowedError' ? 'You closed the window, so no key was made.' : signErrorText(e));
      return;
    }
    setBusy(false);
    const { publicKey, credentialId } = made.current;
    await test.ask({ url: '/api/wallet/keys', body: { kind, holderName: spare ? null : holder, holderRole: spare ? null : role, publicKey, credentialId } });
  }

  if (test.pending) {
    return (
      <PasskeyConfirm step={{ ...test, cancel: () => { made.current = null; test.cancel(); } }} action={spare ? 'Test the spare key' : `Test ${holder}’s key`} whose="That key">
        <p className="jw-body">The key is made. {spare ? 'Scan the code once more with the same device' : `${holder} scans the code once more with the same phone`}, so we know it works.</p>
      </PasskeyConfirm>
    );
  }

  return (
    <form
      className="jw-soft space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !busy) void make();
      }}
    >
      {spare ? (
        <p className="jw-body">Use a second device of your own: another phone, or a security key you lock away. Not this device, or you lose both together.</p>
      ) : (
        <>
          <p className="jw-body">Do this with that person beside you. This screen shows a code, they scan it with their phone, and the key stays on their phone. A security key works too.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor={`${ids}-name`} className="jw-h">Who keeps it</label>
              <input id={`${ids}-name`} value={name} onChange={(e) => setName(e.target.value)} maxLength={HOLDER_NAME_MAX} autoComplete="off" required className="h-11 w-full rounded-xl border-2 border-[var(--ink-faint)] bg-white px-3 text-base text-[var(--ink-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--mint-jade-text)]" />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`${ids}-role`} className="jw-h">Who they are</label>
              <select id={`${ids}-role`} value={role} onChange={(e) => setRole(e.target.value)} required className="h-11 w-full rounded-xl border-2 border-[var(--ink-faint)] bg-white px-3 text-base text-[var(--ink-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--mint-jade-text)]">
                <option value="">Choose one</option>
                {HOLDER_ROLES.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
              </select>
            </div>
          </div>
        </>
      )}
      <div aria-live="polite">{error || test.error ? <Note tone="error">{error ?? test.error?.text}</Note> : null}</div>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={!ready || busy || test.busy}>
          <KeyRound className="h-4 w-4" aria-hidden="true" />
          {busy ? 'Waiting for the other device…' : spare ? 'Make my spare key' : 'Make the key'}
        </PrimaryButton>
        {onCancel ? <QuietButton type="button" onClick={onCancel}>Not now</QuietButton> : null}
      </div>
    </form>
  );
}

/** A few lines the owner can send to the person who keeps the key, so they know what they have. */
export function NoteForHolder({ company }: { company: string }) {
  const [copied, setCopied] = useState(false);
  const text = `You keep the backup key for ${company ? `${company}'s` : 'our'} Splashz wallet. It is on your phone, saved as a passkey for Splashz.\n\nIt cannot move money. It is only for the day one of us loses a key: we call you, you hear our voice, and you scan one code.\n\nPlease keep your phone's account safe, and tell us before you change or reset the phone. Nobody from Splashz will ever ask you to use it. If someone else does, call us first.`;
  return (
    <button
      type="button"
      className="jw-btn jw-btn-quiet"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2500);
        });
      }}
    >
      {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
      <span aria-live="polite">{copied ? 'Copied' : 'Copy a note for them'}</span>
    </button>
  );
}
