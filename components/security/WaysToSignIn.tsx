'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';

import { MARK } from '@/components/auth/ZkLoginButton';
import { beginProviderSignIn } from '@/lib/auth/begin-sign-in';
import type { WaysIn } from '@/lib/auth/linked-sign-in';
import { PROVIDER_NAME, SIGN_IN_PROVIDERS, type OfferedProvider, type SignInProvider } from '@/lib/auth/sign-in-providers';
import { securityChanged } from '@/lib/security/use-security';

/**
 * Every way this person can sign in, and one button to add another (Sky, 28 Dec 2026: someone who signed up with
 * Microsoft should have Google as a spare). Connecting proves who you are and nothing else: it moves no money and gives
 * no one a role. The rules are the server's (lib/auth/linked-sign-in.ts). A provider this site cannot finish a sign-in
 * with is not offered.
 */
export default function WaysToSignIn() {
  const [ways, setWays] = useState<WaysIn | null>(null);
  const [offered, setOffered] = useState<OfferedProvider[]>([]);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<SignInProvider | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const [mine, params] = await Promise.all([
      fetch('/api/auth/identities', { cache: 'no-store' }).then((r) => (r.ok ? (r.json() as Promise<WaysIn>) : null)).catch(() => null),
      fetch('/api/auth/zklogin/params', { cache: 'no-store' }).then((r) => (r.ok ? (r.json() as Promise<{ enabled: boolean; providers?: OfferedProvider[] }>) : null)).catch(() => null),
    ]);
    return { mine, providers: params?.enabled ? params.providers ?? [] : [] };
  }, []);

  useEffect(() => {
    let live = true;
    void load().then(({ mine, providers }) => {
      if (!live) return;
      setWays(mine);
      setFailed(mine === null);
      setOffered(providers);
    });
    return () => {
      live = false;
    };
  }, [load]);

  async function connect(entry: OfferedProvider) {
    setBusy(entry.provider);
    setError('');
    try {
      await beginProviderSignIn(entry, 'connect');
    } catch {
      setBusy(null);
      setError(`${PROVIDER_NAME[entry.provider]} could not be opened. Reload the page and try again.`);
    }
  }

  async function remove(provider: SignInProvider) {
    setBusy(provider);
    setError('');
    try {
      const res = await fetch('/api/auth/identities', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider }) });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? 'It was not removed. Try again.');
        return;
      }
      const { mine } = await load();
      setWays(mine);
      securityChanged();
    } catch {
      setError('Splashz could not be reached, so nothing was removed.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section id="sign-in" className="dash-block jd-sec-card" aria-labelledby="ways-title">
      <h2 id="ways-title" className="jd-sec-h2">Ways to sign in</h2>
      <p className="jd-sec-text">Have two. If one account is closed or locked, you still get in with the other. Use the accounts your company gave you, not private ones.</p>
      {failed ? (
        <p className="jd-sec-error" role="alert">These could not be read just now. Reload the page to try again.</p>
      ) : !ways ? (
        <p className="jd-sec-text" role="status">Reading…</p>
      ) : (
        <ul className="jd-sec-ways">
          <li>
            <span className="jd-sec-way-mark" aria-hidden="true"><KeyRound size={18} /></span>
            <span><b>Email and password</b><small>{ways.password ? 'Set' : 'Not set'}</small></span>
            {ways.password ? <span className="jd-pill jd-pill-ok">On</span> : <Link href="/forgot-password" className="dash-btn dash-btn-ghost jd-sec-btn">Set a password</Link>}
          </li>
          {SIGN_IN_PROVIDERS.map((provider) => {
            const Mark = MARK[provider];
            const mine = ways.accounts.find((a) => a.provider === provider);
            const entry = offered.find((o) => o.provider === provider);
            if (!mine && !entry) return null;
            return (
              <li key={provider}>
                <span className="jd-sec-way-mark" aria-hidden="true"><Mark /></span>
                <span><b>{PROVIDER_NAME[provider]}</b><small>{mine ? mine.email ?? 'Connected' : 'Not connected'}</small></span>
                {mine ? (
                  mine.canRemove ? (
                    <button type="button" className="dash-btn dash-btn-ghost jd-sec-btn" onClick={() => void remove(provider)} disabled={busy !== null}>
                      {busy === provider ? 'Removing…' : 'Remove'}
                    </button>
                  ) : (
                    <span className="jd-pill jd-pill-ok">On</span>
                  )
                ) : (
                  <button type="button" className="dash-btn jd-sec-btn" onClick={() => entry && void connect(entry)} disabled={busy !== null}>
                    {busy === provider ? 'Opening…' : `Connect ${PROVIDER_NAME[provider]}`}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && <p className="jd-sec-error" role="alert">{error}</p>}
    </section>
  );
}
