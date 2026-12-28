import '@/styles/jade-landing.css';
import '@/styles/jade-pages.css';

import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Menu, X } from 'lucide-react';

import { BRAND } from '@/content/brand';

/*
 * The frame the reading pages share: trust, privacy, terms and the notes
 * (Sky, 26 Dec 2026). A white bar like the landing's, whose links go back to
 * the landing's sections, and the landing's footer.
 */
const LINKS = [
  ['Product', '/#product'],
  ['How it works', '/#how'],
  ['Routes', '/#routes'],
  ['Why Splashz', '/#why'],
  ['Access', '/#build'],
] as const;

const Links = () =>
  LINKS.map(([label, href]) => (
    <a key={href} href={href}>
      {label}
    </a>
  ));

const FOOT = [
  { id: 'jp-product', title: 'Product', links: [['Pay out', '/#pay-out'], ['Get paid', '/#get-paid'], ['Treasury', '/#treasury'], ['Routes', '/#routes']] },
  { id: 'jp-company', title: 'Company', links: [['Trust', '/trust'], ['Security', '/notes/security'], ['Contact', `mailto:${BRAND.supportEmail}`]] },
  { id: 'jp-legal', title: 'Legal', links: [['Terms', '/terms-of-service'], ['Privacy', '/privacy-policy']] },
] as const;

/** `call` puts the invitation to open an account on top of the footer. */
export default function PageFrame({ call = false, children }: { call?: boolean; children: ReactNode }) {
  return (
    <div className="jl jp">
      <a className="jp-skip" href="#page">
        Skip to the page
      </a>
      <header className="jp-shell">
        <div className="jp-bar">
          <Link href="/" className="jp-brand" aria-label="Splashz home">
            <Image src="/jade/splash-logo.png" alt="" width={28} height={28} priority />
            Splashz
          </Link>
          <nav className="jp-links" aria-label="Main">
            <Links />
          </nav>
          <div className="jp-end">
            <Link href="/login" className="jp-login">
              Log in
            </Link>
            <Link href="/signup" className="jl-btn jl-btn-gold jl-btn-sm">
              Open an account
            </Link>
            <details className="jp-menu">
              <summary aria-label="Menu">
                <Menu size={23} aria-hidden />
                <X size={23} aria-hidden />
              </summary>
              <nav aria-label="Menu">
                <Links />
                <Link href="/login">Log in</Link>
              </nav>
            </details>
          </div>
        </div>
      </header>

      <main id="page">{children}</main>

      <footer className="jp-teal jp-foot">
        <div className="jp-wrap">
          {call ? (
            <div className="jp-call">
              <div>
                <h2>
                  Open your <em>business wallet</em>
                </h2>
                <p>It is ready as soon as your business check passes.</p>
              </div>
              <Link href="/signup" className="jl-btn jl-btn-gold">
                Open an account
              </Link>
            </div>
          ) : null}
          <div className="jp-foot-grid">
            <div>
              <span className="jp-brand">
                <Image src="/jade/splash-logo-white.png" alt="" width={30} height={30} />
                Splashz
              </span>
              <p>Stablecoin payments for businesses. Built on Sui.</p>
            </div>
            {FOOT.map((col) => (
              <nav key={col.id} aria-labelledby={col.id}>
                <h3 id={col.id}>{col.title}</h3>
                <ul>
                  {col.links.map(([label, href]) => (
                    <li key={href}>
                      <a href={href}>{label}</a>
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
          <p className="jp-word" aria-hidden>
            splashz.
          </p>
          <div className="jp-last">
            <span>{BRAND.copyright()} Splashz is software, operating as a SaaS. It never holds your money. Not available to US persons.</span>
            <span>
              {BRAND.founders.map((p, i) => (
                <span key={p.name}>
                  {i ? ' · ' : null}
                  <a href={p.x} target="_blank" rel="noopener noreferrer" aria-label={`${p.name} on X (opens in a new tab)`}>
                    <b>{p.name}</b>
                  </a>{' '}
                  {p.role}
                </span>
              ))}
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
