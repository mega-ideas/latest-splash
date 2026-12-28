'use client';

import { useState } from 'react';
import { ArrowRight, Check, Lock } from 'lucide-react';

import StaffAuthShell from '@/components/admin/StaffAuthShell';
import { adminConsolePath } from '@/lib/admin-routing';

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
      setError('Could not reach Splashz. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  if (email) {
    return (
      <StaffAuthShell title="Your password is set" description={<>Sign in with <strong className="break-all">{email}</strong> and the password you just chose.</>}>
        <button type="button" onClick={() => window.location.assign(adminConsolePath('/login', window.location.hostname))} className="staff-auth-submit">
          <Check aria-hidden="true" /> Go to sign in
        </button>
      </StaffAuthShell>
    );
  }

  return (
    <StaffAuthShell
      title="Choose your password"
      description={<span id="staff-password-rule">At least 12 characters, with a letter and a number. Nobody else at Splashz can see it.</span>}
    >
      <form onSubmit={save} className="staff-auth-form">
        <label className="staff-auth-field" htmlFor="staff-new-password">
          <span>New password</span>
          <div>
            <Lock aria-hidden="true" />
            <input id="staff-new-password" type="password" autoComplete="new-password" minLength={12} maxLength={256} required aria-describedby="staff-password-rule" value={password} onChange={(event) => setPassword(event.target.value)} />
          </div>
        </label>
        <label className="staff-auth-field" htmlFor="staff-password-again">
          <span>Type it again</span>
          <div>
            <Lock aria-hidden="true" />
            <input id="staff-password-again" type="password" autoComplete="new-password" minLength={12} maxLength={256} required value={again} onChange={(event) => setAgain(event.target.value)} />
          </div>
        </label>
        {error ? <p className="staff-auth-error" role="alert">{error}</p> : null}
        <button type="submit" disabled={busy} className="staff-auth-submit">
          {busy ? 'Saving...' : 'Save password'}
          {!busy ? <ArrowRight aria-hidden="true" /> : null}
        </button>
      </form>
    </StaffAuthShell>
  );
}
