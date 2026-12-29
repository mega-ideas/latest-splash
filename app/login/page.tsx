'use client';

import CodeStep, { type CodeWays } from '@/components/auth/CodeStep';
import SetCodesStep from '@/components/auth/SetCodesStep';
import ZkLoginButton from '@/components/auth/ZkLoginButton';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ArrowRight, Eye, EyeOff, Lock, Mail } from 'lucide-react';
import { toast } from 'sonner';

import { safeApproveReturn } from '@/lib/approve/link';
import IsometricAuthShell from '@/components/auth/IsometricAuthShell';
import SplashLoading from '@/components/SplashLoading';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);
  const [error, setError] = useState('');
  /** The password was right, and this device still needs a code (lib/server/sign-in-codes.ts). */
  const [ways, setWays] = useState<CodeWays | null>(null);
  /** An owner without codes: they are set up before anything opens. */
  const [setUp, setSetUp] = useState<null | 'first' | 'again'>(null);

  const canSubmit = email.trim().length > 0 && password.length >= 6 && !isSubmitting;

  function enter() {
    toast.success('Signed in securely');
    setAuthorizing(true);
    // Linked to one request's Approve screen: back to it. Only that shape; anything else is Home.
    const returnTo = safeApproveReturn(new URLSearchParams(window.location.search).get('next'));
    router.push(returnTo ?? '/welcome');
    router.refresh();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    setIsSubmitting(true);
    setError('');

    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, remember }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string; next?: string; again?: boolean; ways?: CodeWays };

      if (!response.ok) {
        throw new Error(body.error ?? 'Unable to sign in. Check your credentials and try again.');
      }

      if (body.next === 'set_codes') setSetUp(body.again ? 'again' : 'first');
      else if (body.next === 'code') setWays(body.ways ?? { devices: 0, passkey: null });
      else enter();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Unable to sign in. Check your credentials and try again.';
      setError(message);
      toast.error(message);
    } finally {
      setIsSubmitting(false);
    }
  }

  if (authorizing) return <SplashLoading label="Securing your session" />;
  if (setUp) return <SetCodesStep again={setUp === 'again'} onDone={enter} onRestart={() => { setSetUp(null); setPassword(''); }} />;
  if (ways) return <CodeStep ways={ways} onDone={enter} onRestart={() => { setWays(null); setPassword(''); }} />;

  return (
    <IsometricAuthShell
      eyebrow="Business workspace"
      title="Welcome back."
      description="Sign in to pay, get paid and see every record."
      story="signin"
      art="machine"
    >
      <form onSubmit={onSubmit} className="iso-auth-form">
        <label className="iso-auth-field" htmlFor="login-email">
          <span>Business email</span>
          <div>
            <Mail aria-hidden="true" />
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              placeholder="name@company.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
        </label>

        <label className="iso-auth-field" htmlFor="login-password">
          <span>Password</span>
          <div>
            <Lock aria-hidden="true" />
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              required
              minLength={6}
              autoComplete="current-password"
              placeholder="Your password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <button
              type="button"
              className="iso-auth-reveal"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </button>
          </div>
        </label>

        <div className="iso-auth-options">
          <label>
            <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
            Stay up to 30 days. Signs out after 15 idle minutes.
          </label>
          <Link href="/forgot-password">Forgot password?</Link>
        </div>

        {error ? <p className="iso-auth-error" role="alert">{error}</p> : null}

        <button type="submit" disabled={!canSubmit} className="iso-auth-submit">
          {isSubmitting ? 'Signing in...' : 'Sign in to workspace'}
          {!isSubmitting ? <ArrowRight aria-hidden="true" /> : null}
        </button>
      </form>

      <ZkLoginButton onError={setError} />

      <p className="iso-auth-switch">
        New to Splashz? <Link href="/signup">Create a business account</Link>
      </p>
    </IsometricAuthShell>
  );
}
