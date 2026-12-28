'use client';

import { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Lock, Mail } from 'lucide-react';

import StaffAuthShell from '@/components/admin/StaffAuthShell';
import { adminConsolePath } from '@/lib/admin-routing';

export default function AdminLoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function login(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const response = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };

      if (!response.ok) {
        setError(body.error ?? 'The email or password is not right.');
        return;
      }

      window.location.assign(adminConsolePath('/', window.location.hostname));
    } catch {
      setError('Could not reach Splashz. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <StaffAuthShell
      title="Staff sign in"
      description="Use your own staff login. Forgot your password? Ask another staff member to send you a new link."
    >
      <form onSubmit={login} className="staff-auth-form">
        <label className="staff-auth-field" htmlFor="staff-email">
          <span>Staff email</span>
          <div>
            <Mail aria-hidden="true" />
            <input id="staff-email" type="email" required autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} />
          </div>
        </label>

        <label className="staff-auth-field" htmlFor="staff-password">
          <span>Password</span>
          <div>
            <Lock aria-hidden="true" />
            <input id="staff-password" type={showPassword ? 'text' : 'password'} required autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
            <button type="button" className="staff-auth-reveal" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
              {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </button>
          </div>
        </label>

        {error ? <p className="staff-auth-error" role="alert">{error}</p> : null}

        <button type="submit" disabled={loading} className="staff-auth-submit">
          {loading ? 'Signing in...' : 'Sign in'}
          {!loading ? <ArrowRight aria-hidden="true" /> : null}
        </button>
      </form>
    </StaffAuthShell>
  );
}
