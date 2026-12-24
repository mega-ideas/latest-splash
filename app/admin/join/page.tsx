'use client';

import Image from 'next/image';
import { useState } from 'react';
import { BadgeCheck, CircleAlert, Loader2 } from 'lucide-react';

import { adminConsolePath } from '@/lib/admin-routing';

const FIELD = 'mt-1.5 min-h-12 w-full rounded-lg border border-[#326273]/80 bg-white px-3 text-base text-[#1F4452] focus:border-[#0d6370] focus:outline-none focus:ring-2 focus:ring-[#0d6370]/25';
const BUTTON = 'inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#0d6370] px-4 text-sm font-black text-white hover:bg-[#1F4452] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0d6370] disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Where a staff link lands: the person chooses their own password. The token is
 * read from after the `#`, which never reaches a server log, and is taken out
 * of the address bar once it is used.
 */
export default function StaffJoinPage() {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password !== again) {
      setError('The two passwords are not the same.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/admin/staff/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: window.location.hash.slice(1), password }),
      });
      const body = (await response.json().catch(() => ({}))) as { email?: string; error?: string };
      if (!response.ok || !body.email) {
        setError(body.error ?? 'Your password was not saved. Try again.');
        return;
      }
      window.history.replaceState(null, '', window.location.pathname);
      setPassword('');
      setAgain('');
      setEmail(body.email);
    } catch {
      setError('Could not reach Splash. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-[#EEF4F5] p-4">
      <section className="w-full max-w-md rounded-2xl border border-[#326273]/20 bg-white p-6 text-[#1F4452] sm:p-8">
        <Image src="/splash-main-icon.png" alt="Splash" width={48} height={47} className="h-auto w-10" priority />
        {email ? (
          <div role="status">
            <h1 className="mt-5 flex items-center gap-2 text-2xl font-black tracking-tight">
              <BadgeCheck className="h-6 w-6 shrink-0 text-[#0d6370]" aria-hidden="true" />
              Your password is set
            </h1>
            <p className="mt-2 text-sm leading-6">Sign in with <strong className="break-all">{email}</strong> and the password you just chose.</p>
            <button type="button" onClick={() => window.location.assign(adminConsolePath('/login', window.location.hostname))} className={`mt-6 ${BUTTON}`}>Go to sign in</button>
          </div>
        ) : (
          <form onSubmit={save}>
            <h1 className="mt-5 text-2xl font-black tracking-tight">Choose your password</h1>
            <p id="staff-password-rule" className="mt-2 text-sm leading-6">At least 12 characters, with a letter and a number. Nobody else at Splash can see it.</p>
            <label className="mt-5 block text-sm font-bold">
              New password
              <input type="password" autoComplete="new-password" minLength={12} maxLength={256} required aria-describedby="staff-password-rule" value={password} onChange={(e) => setPassword(e.target.value)} className={FIELD} />
            </label>
            <label className="mt-4 block text-sm font-bold">
              Type it again
              <input type="password" autoComplete="new-password" minLength={12} maxLength={256} required value={again} onChange={(e) => setAgain(e.target.value)} className={FIELD} />
            </label>
            {error ? (
              <p role="alert" className="mt-4 flex items-start gap-2 rounded-lg bg-[var(--error-bg)] px-3 py-2 text-sm font-semibold text-[var(--error)]">
                <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </p>
            ) : null}
            <button type="submit" disabled={busy} className={`mt-6 ${BUTTON}`}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Save password
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
