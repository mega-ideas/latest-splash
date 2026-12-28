import '@/styles/jade-staff-signin.css';

import Image from 'next/image';
import { Building2, Check, Globe2, LockKeyhole } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * The frame the staff sign-in and "choose your password" pages sit in: a teal
 * story panel beside a white form, one slab card around both. It looks like
 * the customer sign-in but is its own file, so neither can change the other,
 * and it has no link back to the public site.
 */
const POINTS = ['Your own login', 'Two people for big decisions'];

export default function StaffAuthShell({ title, description, children }: { title: string; description: ReactNode; children: ReactNode }) {
  return (
    <main className="staff-auth">
      <header className="staff-auth-header">
        <div className="staff-auth-header-row">
          <span className="staff-auth-brand">
            <Image src="/jade/splash-logo.png" alt="" width={36} height={36} priority />
            <span>
              <strong>Splashz</strong>
              <small>Staff console</small>
            </span>
          </span>
          <span className="staff-auth-secure"><LockKeyhole aria-hidden="true" /> Staff only</span>
        </div>
      </header>

      <div className="staff-auth-frame">
        <section className="staff-auth-shell">
          <aside className="staff-auth-visual">
            <p className="staff-auth-kicker"><Globe2 aria-hidden="true" /> Splashz staff</p>
            <h2 className="staff-auth-headline">Your name on every decision.</h2>
            <p className="staff-auth-lede">Business checks, held money, limits and customer messages, for the people who run Splashz.</p>
            <div className="staff-auth-art">
              <Image src="/jade/auth-keys.webp" alt="" width={306} height={300} priority />
            </div>
            <ul className="staff-auth-points">
              {POINTS.map((point) => (
                <li key={point}><span aria-hidden="true"><Check /></span>{point}</li>
              ))}
            </ul>
          </aside>

          <section className="staff-auth-panel">
            <div className="staff-auth-inner">
              <div className="staff-auth-heading">
                <p><Building2 aria-hidden="true" /> Staff console</p>
                <h1>{title}</h1>
                <span>{description}</span>
              </div>
              {children}
            </div>
          </section>
        </section>

        <p className="staff-auth-legal">
          © 2026 Move Labs Tech Sdn Bhd. Splashz is software, operating as a SaaS. It never holds your money. Not available to US persons.
        </p>
      </div>
    </main>
  );
}
