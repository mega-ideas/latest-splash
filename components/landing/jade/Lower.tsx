import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Bot, Fingerprint } from 'lucide-react';

import { BRAND } from '@/content/brand';

import { ContactButton, Faq } from './Bits';
import type { JadeLandingProps } from './JadeLanding';
import SideName from './SideName';
import Zeke from './Zeke';

/** Sky, 25 Dec 2026: the page names the proof fee and says when it starts, not that there is no fee yet. */
const NOT_YET = "No Splash fee is charged yet. Once fees start, after 24 hours' public notice:";
const PROOF = "We charge a proof fee, which starts only after 24 hours' public notice:";

const L = (n: string) => `/jade/landing/${n}.webp`;

/** The four questions a business asks before it trusts anyone with money. The first is the one that matters most, so it is the biggest. */
const TRUST = [
  { cell: 'owners', img: 'trust-owners', w: 720, h: 772, q: 'Who can move our money?', a: "Only your owners. Your business wallet is your owners' multisig. Splash holds no key to it." },
  { cell: 'alone', img: 'trust-approve', w: 720, h: 510, q: 'Can Splash pay someone on its own?', a: 'No. Splash can only carry out a payment your owners approved, up to the amount and before the deadline they approved.' },
  { cell: 'guards', img: 'trust-guards', w: 720, h: 542, q: 'What stops a mistake?', a: 'Spending rules your owners sign: who can pay, who can be paid, and how much. Any owner can freeze the wallet.' },
  { cell: 'audit', img: 'trust-audit', w: 720, h: 426, q: 'What can we show an auditor?', a: 'A receipt for every payment, its documents encrypted, and a Sui transaction anyone can check.' },
];
const STEPS: [ReactNode, string, string][] = [
  [<Bot key="z" size={24} />, 'Zeke prepares', 'Payee, route and fee, as a draft'],
  [<Fingerprint key="p" size={24} />, 'A named person approves', 'From their own wallet'],
  [<Image key="s" src={L('token-sui')} alt="" width={30} height={30} />, 'Sui keeps the record', 'Receipt and transaction'],
];

/** The word that names the section, written on an invoice torn off the roll: the same paper as in the hero and in Zeke's hands. */
function Bill({ children }: { children: ReactNode }) {
  const teeth = Array.from({ length: 17 }, (_, k) => `L${(238 - k * 14 - 7).toFixed(0)} 146L${(238 - (k + 1) * 14).toFixed(0)} 138`).join('');
  const paper = `M0 8Q0 0 8 0H230Q238 0 238 8V138${teeth}Z`;
  return (
    <em className="jln-bill">
      <svg viewBox="-12 -4 256 166" aria-hidden>
        <path d={paper} transform="translate(-8 8)" className="jln-bill-under" />
        <path d={paper} className="jln-bill-paper" />
        <path d="M18 24h64M18 34h42" className="jln-bill-line" />
        <circle cx="210" cy="28" r="11" className="jln-bill-seal" />
        <path d="M205 28.4l3.6 3.8 6.6-7.6" className="jln-bill-tick" />
        <path d="M18 116h202" className="jln-bill-cut" />
        <path d="M18 127h70M174 127h46" className="jln-bill-line" />
      </svg>
      <span>{children}</span>
    </em>
  );
}

/** The X mark, as X publishes it (one path, 24×24), in the current colour. */
function XMark({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden focusable="false">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

/** The WhatsApp mark (Simple Icons, CC0; one path, 24×24), in the current colour. */
function WhatsAppMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden focusable="false">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413z" />
    </svg>
  );
}

/** The lower half of the page: who can move the money, the notes, the questions, the last call and the footer. */
export function Lower(p: JadeLandingProps) {
  return (
    <>
      <section id="trust" className="jl-paper jln-sec jln-trust" aria-labelledby="trust-h">
        <SideName side="right" name="Trust" />
        <div className="jl-wrap">
          <h2 id="trust-h" className="jl-h2">
            Only your <em>(trusted)</em> people can move your money.
          </h2>
          <p className="jln-lede">Splash is software. It carries out a payment only when your owners approved it, and only inside the rules they signed.</p>
          <div className="jln-bento">
            {TRUST.map((t) => (
              <article key={t.img} className="jl-card" data-cell={t.cell}>
                <div>
                  <h3>{t.q}</h3>
                  <p>{t.a}</p>
                </div>
                <Image src={L(t.img)} alt="" width={t.w} height={t.h} sizes="(max-width: 767px) 60vw, 460px" />
              </article>
            ))}
          </div>
          <div className="jln-track">
            <p>
              Automation assists.
              <br />
              People decide.
            </p>
            <ol>
              {STEPS.map(([icon, title, sub]) => (
                <li key={title}>
                  <i aria-hidden>{icon}</i>
                  <span>
                    <b>{title}</b>
                    <small>{sub}</small>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <section id="notes" className="jl-teal-glow jln-sec jln-notes-sec" aria-labelledby="notes-h">
        <div className="jl-wrap">
          <h2 id="notes-h" className="jl-h2">
            <Bill>Notes</Bill> from the desk.
          </h2>
          <p className="jln-lede">Short reads on how business money moves on Sui.</p>
            <div className="jl-tri">
              {[
                { href: '/notes/security', img: 'img-vault', e: 'Security', h: "Why Splash can't hold your money", b: 'Your funds sit in your own business wallet. Splash can only carry out what your owners approved.' },
                { href: '/notes/routes', img: 'img-routes-fiber', e: 'Routes', h: 'USDT on Tron, USDC on Sui', b: 'How money from another chain lands as one dollar balance.' },
                { href: '/notes/records', img: 'img-records-receipt', e: 'Records', h: 'What a payment receipt should prove', b: 'Who was paid, how much, who approved it, the Sui transaction and the documents.' },
              ].map((n) => (
                <Link key={n.href} href={n.href} className="jl-card jl-photo-card">
                  <Image src={L(n.img)} alt="" width={724} height={453} sizes="(max-width: 767px) 92vw, 420px" />
                  <p className="jl-eyebrow">{n.e}</p>
                  <h3>{n.h}</h3>
                  <p>{n.b}</p>
                  <span className="jl-read">
                    Read the note <ArrowRight size={15} aria-hidden />
                  </span>
                </Link>
              ))}
            </div>
        </div>
      </section>

      <section id="faq" className="jl-paper jln-sec jl-faq" aria-labelledby="faq-h">
          <div className="jl-wrap jl-faq-grid">
            <div>
              <h2 id="faq-h" className="jl-h2">
                Questions, answered.
              </h2>
              <p className="jl-faq-unsure">
                Still unsure? <ContactButton className="jl-link">Talk to us</ContactButton>.
              </p>
              <div className="jln-zeke">
                <Zeke />
                <p className="jl-card">
                  <b>Zeke, Splash AI</b>
                  I draft payments from your invoices. A person on your team approves them.
                </p>
              </div>
            </div>
            <div>
              <Faq items={p.faq.map((f) => ({ ...f, a: f.a.replace(NOT_YET, PROOF) }))} />
              <p className="jl-faq-unsure jl-faq-unsure-phone">
                Still unsure? <ContactButton className="jl-link">Talk to us</ContactButton>.
              </p>
            </div>
          </div>
      </section>

        <section id="cta" className="jl-cta-sec" aria-labelledby="cta-h">
          <div className="jl-wrap">
            <div className="jl-card jl-cta">
              <div>
                <h2 id="cta-h">
                  Send your first payment <span>today.</span>
                </h2>
                <p>Your wallet is ready as soon as your business check passes. No setup, no gas token.</p>
                <div className="jl-cta-btns">
                  <Link href="/signup" className="jl-btn jl-btn-gold">
                    Open an account <ArrowRight size={18} aria-hidden />
                  </Link>
                  <ContactButton className="jl-btn jl-btn-white">Talk to us</ContactButton>
                </div>
              </div>
              <div className="jl-cta-art">
                <Image src={L('art-cta-pool')} alt="" width={760} height={545} sizes="(max-width: 767px) 86vw, 520px" style={{ width: '100%', height: 'auto' }} />
              </div>
            </div>
          </div>
        </section>
    </>
  );
}

export function Footer(p: Pick<JadeLandingProps, 'copyright'>) {
  return (
      <footer className="jl-teal jl-footer">
        <div className="jl-wrap">
          <div className="jl-foot-grid">
            <div>
              <span className="jl-brand">
                <Image src="/jade/splash-logo-white.png" alt="" width={32} height={32} />
                Splash
              </span>
              <p>Stablecoin payments for businesses. Built on Sui.</p>
            </div>
            <nav className="jl-foot-col" aria-labelledby="f-prod">
              <h3 id="f-prod">Product</h3>
              <ul>
                <li><a href="#pay-out">Pay out</a></li>
                <li><a href="#get-paid">Get paid</a></li>
                <li><a href="#treasury">Treasury</a></li>
                <li><a href="#routes">Routes</a></li>
                <li><a href="#build">Access</a></li>
              </ul>
            </nav>
            <nav className="jl-foot-col" aria-labelledby="f-co">
              <h3 id="f-co">Company</h3>
              <ul>
                <li><Link href="/trust">Trust</Link></li>
                <li><Link href="/notes/security">Security</Link></li>
                <li><ContactButton>Contact</ContactButton></li>
              </ul>
            </nav>
            <nav className="jl-foot-col" aria-labelledby="f-legal">
              <h3 id="f-legal">Legal</h3>
              <ul>
                <li><Link href="/terms-of-service">Terms</Link></li>
                <li><Link href="/privacy-policy">Privacy</Link></li>
              </ul>
            </nav>
          </div>
          <div className="jl-wordmark-row">
            <p className="jl-wordmark" aria-hidden>
              splash.
            </p>
            <div className="jl-socials">
              <span className="jl-social" role="link" aria-disabled="true" aria-label="Splash on X, not open yet" title="Not open yet">
                <XMark size={16} />
              </span>
              <span className="jl-social" role="link" aria-disabled="true" aria-label="WhatsApp, not open yet" title="Not open yet">
                <WhatsAppMark size={20} />
              </span>
            </div>
          </div>
          <div className="jl-foot-bottom">
            <span>{p.copyright} Splash is software, operating as a SaaS. It never holds your money. Not available to US persons.</span>
            <span className="jl-founders">
              {BRAND.founders.map((f) => (
                <span key={f.name} className="jl-founder">
                  <a className="jl-founder-x" href={f.x} target="_blank" rel="noopener noreferrer" aria-label={`${f.name} on X (opens in a new tab)`}>
                    <XMark size={13} />
                  </a>
                  <b>{f.name}</b> {f.role}
                </span>
              ))}
            </span>
          </div>
        </div>
      </footer>
  );
}
