'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import Image from 'next/image';
import { ArrowRight, Blocks, CircleHelp, MoonStar, ReceiptText, Send, type LucideIcon } from 'lucide-react';

import { AskButton } from './Ask';
import { BatchScreen, HistoryScreen, InvoiceScreen, SendScreen } from './AppScreen';
import PartnerScene from './PartnerScene';
import TreasuryModal from './TreasuryModal';
import TreasuryScene from './TreasuryScene';
import { useNear } from './useNow';

const L = (n: string) => `/jade/landing/${n}.webp`;

/** A photo of the work, with the dashboard screen that does it in front. */
const Desk = ({ photo, children }: { photo: string; children: ReactNode }) => (
  <div className="jln-desk">
    <span className="jln-photo">
      <Image src={L(photo)} alt="" width={724} height={362} sizes="620px" />
    </span>
    {children}
  </div>
);

type Job = { t: string; b: string; art: ReactNode; id?: string };
type Panel = { id: string; title: string; status: 'Ready' | 'Coming' | 'Early access'; line: string; icon: LucideIcon; jobs?: Job[] };

const SAMPLE = (
  <pre className="jln-code" aria-label="Sample API request">
    <b>POST</b> /v1/payments{'\n'}
    {'{'}
    {'\n'}  <i>&quot;to&quot;</i>: &quot;biz_kinabalu&quot;,{'\n'}  <i>&quot;amount&quot;</i>: &quot;5000.00&quot;,{'\n'}  <i>&quot;asset&quot;</i>: &quot;USDC&quot;{'\n'}
    {'}'}
    {'\n\n'}
    <b>201</b> status: awaiting_approval
  </pre>
);

const PANELS: Panel[] = [
  {
    id: 'pay-out',
    title: 'Pay out',
    status: 'Ready',
    line: 'To suppliers and teams you check once and save.',
    icon: Send,
    jobs: [
      { t: 'Pay a supplier before the ship leaves', b: 'USDC lands in seconds, with the invoice attached to the receipt.', art: <Desk photo="photo-port"><SendScreen /></Desk> },
      { t: 'Pay forty people in one batch', b: 'Upload a sheet, check every row, and approve once.', art: <Desk photo="photo-desk"><BatchScreen /></Desk> },
    ],
  },
  {
    id: 'get-paid',
    title: 'Get paid',
    status: 'Ready',
    line: 'By customers anywhere, straight into your own wallet.',
    icon: ReceiptText,
    jobs: [
      { t: 'Send an invoice with a payment link', b: 'Your customer pays in USDC on Sui, straight to your own wallet. When the exact amount lands, the invoice closes.', art: <Desk photo="photo-cafe"><InvoiceScreen /></Desk> },
      { t: 'Find any payment later', b: 'Money in and money out sit in one list, each with its receipt.', art: <Desk photo="photo-desk"><HistoryScreen /></Desk> },
    ],
  },
  { id: 'treasury', title: 'Treasury', status: 'Coming', line: 'Put the dollars you don’t need today to work.', icon: MoonStar },
  {
    id: 'build',
    title: 'Build with us',
    status: 'Early access',
    line: 'Connect your own system, or bring your service to Splashz businesses.',
    icon: Blocks,
    jobs: [
      { t: 'For builders', b: 'One API call prepares a payment from your system. Your owners still approve it in Splashz.', art: <div className="jln-codeart">{SAMPLE}</div> },
      { t: 'For partners', b: 'Bank payouts, wallets or accounting: plug in once and reach every business on Splashz.', art: <PartnerScene />, id: 'partners' },
    ],
  },
];

/** Where a link in the menu lands: which panel, and which job inside it. */
const FROM_HASH: Record<string, [number, number]> = Object.fromEntries(PANELS.flatMap((p, k) => [[p.id, [k, 0]], ...(p.jobs ?? []).flatMap((j, n) => (j.id ? [[j.id, [k, n]]] : []))]));

/**
 * What Splashz does, as a presentation (Sky, 25 Dec 2026): four panels in a
 * row. One is open; the others wait as spines. The jobs inside a panel change
 * the screen beside them, drawn after the real dashboard (AppScreen).
 */
export default function ProductDeck() {
  const [open, setOpen] = useState(0);
  const [job, setJob] = useState(0);
  const [modal, setModal] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  /** The pictures of the closed panels are drawn when the deck is on the screen, not before. */
  const near = useNear(root, '0px');

  const show = (k: number, n = 0) => {
    setOpen(k);
    setJob(n);
  };
  useEffect(() => {
    const read = () => {
      const to = FROM_HASH[window.location.hash.slice(1)];
      if (!to) return;
      show(to[0], to[1]);
      root.current?.closest('section')?.scrollIntoView({ block: 'start' });
    };
    read();
    // The same menu link pressed twice changes no address, so nothing else would say so.
    const again = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.('a[href^="#"]');
      if (link?.getAttribute('href') === window.location.hash) read();
    };
    window.addEventListener('hashchange', read);
    document.addEventListener('click', again);
    return () => {
      window.removeEventListener('hashchange', read);
      document.removeEventListener('click', again);
    };
  }, []);

  const onKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const to = (open + step + PANELS.length) % PANELS.length;
    show(to);
    root.current?.querySelectorAll<HTMLElement>('.jln-spine')[to]?.focus();
  };

  return (
    <div ref={root} className="jln-deck">
      {PANELS.map((p, k) => {
        const on = open === k;
        const next = PANELS[(k + 1) % PANELS.length];
        const n = on ? job : 0;
        return (
          <article key={p.id} className="jln-panel" data-panel={p.id} data-on={on || undefined}>
            <h3>
              <button type="button" className="jln-spine" aria-expanded={on} aria-controls={`deck-${p.id}`} onClick={() => show(k)} onKeyDown={onKey}>
                <p.icon size={24} strokeWidth={2.2} aria-hidden />
                <span>{p.title}</span>
              </button>
            </h3>
            <div id={`deck-${p.id}`} className="jln-panel-clip" inert={!on}>
              <div className="jln-panel-in">
                <div className="jln-panel-words">
                  <span className={`jl-pill ${p.status === 'Ready' ? 'jl-pill-live' : 'jl-pill-next'}`}>{p.status}</span>
                  <p className="jln-panel-title" data-long={p.title.length > 9 || undefined} aria-hidden>
                    {p.title}.
                  </p>
                  <p className="jln-panel-line">{p.line}</p>
                  {p.jobs ? (
                    <div className="jln-jobs" role="group" aria-label={`${p.title}: pick one to see it`}>
                      {p.jobs.map((j, i) => (
                        <button key={j.t} type="button" aria-pressed={n === i} onClick={() => setJob(i)}>
                          <b>{j.t}</b>
                          <ArrowRight size={20} aria-hidden />
                          <span>{j.b}</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <dl className="jln-two">
                      <div>
                        <dt>
                          <Image src="/jade/splash-logo-white.png" alt="" width={26} height={26} /> On Splashz
                        </dt>
                        <dd>For the dollars left over this month. Same wallet, same owners, same approvals as your payments.</dd>
                      </div>
                      <div>
                        <dt>
                          <Image src="/jade/landing/bulan.svg" alt="" width={26} height={26} unoptimized /> On Bulan
                        </dt>
                        <dd>Our treasury house, for bigger amounts and a treasury team. Orders can keep their amounts private.</dd>
                      </div>
                    </dl>
                  )}
                  <div className="jln-panel-foot">
                    {p.id === 'treasury' ? (
                      <button type="button" className="jl-btn jl-btn-gold" onClick={() => setModal(true)}>
                        <CircleHelp size={18} aria-hidden /> How Treasury works
                      </button>
                    ) : p.id === 'build' ? (
                      <AskButton kind={n === 0 ? 'builder' : 'partner'} className="jl-btn jl-btn-gold">
                        {n === 0 ? 'Join early access' : 'Become a partner'}
                      </AskButton>
                    ) : null}
                    <button type="button" className="jln-next" onClick={() => show((k + 1) % PANELS.length)}>
                      Next: {next.title} <ArrowRight size={17} aria-hidden />
                    </button>
                  </div>
                </div>
                <div className="jln-panel-art" aria-hidden={p.id !== 'build' || undefined}>
                  {!on && !near ? null : p.jobs ? (
                    p.jobs.map((j, i) => (
                      <div key={j.t} className="jln-art" data-on={n === i || undefined}>
                        {j.art}
                      </div>
                    ))
                  ) : (
                    <TreasuryScene />
                  )}
                </div>
              </div>
            </div>
          </article>
        );
      })}
      {modal ? <TreasuryModal onClose={() => setModal(false)} /> : null}
    </div>
  );
}
