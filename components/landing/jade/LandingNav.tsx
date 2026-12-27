'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowUp, BookOpen, ChevronDown, Handshake, KeyRound, Menu, MoonStar, ReceiptText, Send, X, type LucideIcon } from 'lucide-react';

import { ContactButton } from './Bits';
import { nameOf, useNow } from './useNow';

type Item = { label: string; line: string; icon: LucideIcon; href?: string; soon?: boolean };
type Entry = { label: string; href: string } | { label: string; groups: { title?: string; items: Item[] }[] };

const NAV: Entry[] = [
  {
    label: 'Product',
    groups: [
      {
        items: [
          { label: 'Pay out', line: 'One payment, or a whole batch', icon: Send, href: '#pay-out' },
          { label: 'Get paid', line: 'Invoices with a payment link', icon: ReceiptText, href: '#get-paid' },
          { label: 'Treasury', line: 'Idle dollars, and Bulan for more', icon: MoonStar, href: '#treasury' },
        ],
      },
    ],
  },
  { label: 'How it works', href: '#how' },
  { label: 'Routes', href: '#routes' },
  { label: 'Why Splashz', href: '#why' },
  {
    label: 'Access',
    groups: [
      {
        title: 'Builders',
        items: [
          { label: 'Builder access', line: 'Prepare payments from your system', icon: KeyRound, href: '#build' },
          { label: 'Documentation', line: 'The guide to the Splashz API', icon: BookOpen, soon: true },
        ],
      },
      { title: 'Partners', items: [{ label: 'Become a partner', line: 'Bank payouts, wallets, accounting', icon: Handshake, href: '#partners' }] },
    ],
  },
];

function Card({ item, onGo }: { item: Item; onGo: () => void }) {
  const inside = (
    <>
      <span className="jln-menu-ico" aria-hidden>
        <item.icon size={19} />
      </span>
      <span>
        <b>
          {item.label}
          {item.soon ? <span className="jl-pill jl-pill-next">Soon</span> : null}
        </b>
        <small>{item.line}</small>
      </span>
    </>
  );
  if (!item.href) return <span className="jln-menu-item" data-off>{inside}</span>;
  return (
    <a className="jln-menu-item" href={item.href} onClick={onGo}>
      {inside}
    </a>
  );
}

/** One entry with a drop-down: opens on hover with a mouse, on press everywhere, and closes with Escape. */
function Drop({ entry }: { entry: Extract<Entry, { groups: unknown }> }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const late = useRef(0);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      box.current?.querySelector('button')?.focus();
    };
    window.addEventListener('pointerdown', away);
    window.addEventListener('focusin', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('focusin', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  useEffect(() => () => window.clearTimeout(late.current), []);
  const hover = (to: boolean) => (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    window.clearTimeout(late.current);
    if (to) setOpen(true);
    else late.current = window.setTimeout(() => setOpen(false), 140);
  };
  return (
    <div ref={box} className="jln-drop" data-open={open || undefined} onPointerEnter={hover(true)} onPointerLeave={hover(false)}>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={(e) => setOpen((v) => (e.detail > 0 && window.matchMedia('(hover: hover)').matches ? true : !v))}>
        {entry.label}
        <ChevronDown size={16} strokeWidth={2.4} aria-hidden />
      </button>
      <div id={id} className="jln-menu" inert={!open} data-wide={entry.groups.length > 1 || undefined}>
        {entry.groups.map((g, k) => (
          <div key={k}>
            {g.title ? <p>{g.title}</p> : null}
            {g.items.map((it) => (
              <Card key={it.label} item={it} onGo={() => setOpen(false)} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

const Links = () => (
  <div className="jl-nav-links">
    {NAV.map((e) =>
      'href' in e ? (
        <a key={e.label} href={e.href}>
          {e.label}
        </a>
      ) : (
        <Drop key={e.label} entry={e} />
      ),
    )}
  </div>
);

const End = ({ children }: { children?: React.ReactNode }) => (
  <div className="jl-nav-end">
    <Link href="/login" className="jl-nav-login">
      Log in
    </Link>
    <Link href="/signup" className="jl-btn jl-btn-gold jl-btn-sm">
      Open an account
    </Link>
    {children}
  </div>
);

/**
 * The menu. As before there are two, one live at a time: a clear one over the
 * hero and the floating white bar after it (JadeNav). New (Sky, 25 Dec 2026):
 * Product and Access open a drop-down. While the page stands still the bar folds
 * into a small button with the name of the section, so nothing covers the words;
 * any scroll opens it up again, but not in Routes (Sky, 26 Dec 2026).
 */
export default function LandingNav() {
  const [solid, setSolid] = useState(false);
  const [phone, setPhone] = useState(false);
  const [far, setFar] = useState(false);
  const [open, setOpen] = useState(false);
  const topRef = useRef<HTMLSpanElement>(null);
  const farRef = useRef<HTMLSpanElement>(null);
  const { id, moving } = useNow();
  /** The pointer or the keyboard is in the menu, or someone pressed the small button: it stays. */
  const [over, setOver] = useState(false);
  const [asked, setAsked] = useState(false);
  const late = useRef(0);
  useEffect(() => () => window.clearTimeout(late.current), []);
  const rests = (ms: number) => {
    window.clearTimeout(late.current);
    late.current = window.setTimeout(() => setAsked(false), ms);
  };
  const ask = () => {
    if (phone) return setOpen(true);
    setAsked(true);
    rests(5000);
  };

  useEffect(() => {
    const top = topRef.current;
    const deep = farRef.current;
    if (!top || !deep) return;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.target === top) setSolid(!e.isIntersecting);
        else setFar(!e.isIntersecting && e.boundingClientRect.top < 0);
      }
    });
    io.observe(top);
    io.observe(deep);
    const mq = window.matchMedia('(max-width: 899px)');
    const sync = () => setPhone(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => {
      io.disconnect();
      mq.removeEventListener('change', sync);
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);

  const bar = solid || phone;
  // In Routes it stays small even while the page moves, and opens only for the pointer (Sky, 26 Dec 2026).
  const rest = bar && id !== 'top' && (!moving || id === 'routes') && !over && !asked && !open;
  return (
    <>
      <span ref={topRef} className="jl-nav-sentinel" aria-hidden />
      <span ref={farRef} className="jl-nav-sentinel jl-nav-sentinel-far" aria-hidden />
      <div
        className="jl-nav-shell jln-shell"
        data-bar={bar}
        data-rest={rest || undefined}
        onFocus={(e) => e.target.matches(':focus-visible') && !e.target.matches('.jln-here') && setOver(true)}
        onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOver(false)}
      >
        <button type="button" className="jln-here" inert={!rest} aria-label={`${nameOf(id)}. Open the menu`} onClick={ask} onPointerEnter={(e) => e.pointerType === 'mouse' && ask()}>
          <Image src="/jade/splash-logo.png" alt="" width={26} height={26} />
          <b key={id}>{nameOf(id)}</b>
          <Menu size={18} strokeWidth={2.4} aria-hidden />
        </button>
        <nav className="jl-nav jl-nav-hero" aria-label="Main" inert={bar} aria-hidden={bar || undefined}>
          <Link href="/" className="jl-brand" aria-label="Splashz home">
            <Image src="/jade/splash-logo-white.png" alt="" width={43} height={43} priority />
            Splashz
          </Link>
          <Links />
          <End />
        </nav>
        <nav className="jl-nav jl-nav-bar" data-solid="true" aria-label="Main" inert={!bar || rest} aria-hidden={!bar || rest || undefined} onPointerEnter={(e) => e.pointerType === 'mouse' && setOver(true)} onPointerLeave={(e) => {
          setOver(false);
          // The pointer has gone: it folds up again at once, not after the five seconds a press gives.
          if (e.pointerType === 'mouse') rests(350);
        }}>
          <Link href="/" className="jl-brand" aria-label="Splashz home">
            <Image src="/jade/splash-logo.png" alt="" width={36} height={36} priority />
            Splashz
          </Link>
          <Links />
          <End>
            <button type="button" className="jl-nav-menu" aria-expanded={open} aria-controls="jln-sheet" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen((v) => !v)}>
              {open ? <X size={20} aria-hidden /> : <Menu size={20} aria-hidden />}
            </button>
          </End>
        </nav>
        <div id="jln-sheet" className="jl-nav-sheet jln-sheet" data-open={open} hidden={!open}>
          {NAV.map((e) =>
            'href' in e ? (
              <a key={e.label} href={e.href} onClick={() => setOpen(false)}>
                {e.label}
              </a>
            ) : (
              <div key={e.label} className="jln-sheet-group">
                <p>{e.label}</p>
                {e.groups.flatMap((g) => g.items).map((it) => (
                  <Card key={it.label} item={it} onGo={() => setOpen(false)} />
                ))}
              </div>
            ),
          )}
          <Link href="/login" onClick={() => setOpen(false)}>
            Log in
          </Link>
          <ContactButton className="jln-sheet-talk">Talk to us</ContactButton>
        </div>
      </div>
      {far && (id === 'notes' || id === 'faq' || id === 'cta') ? (
        <a href="#top" className="jl-totop jl-btn jl-btn-white jl-btn-sm" aria-label="Back to top">
          <ArrowUp size={18} aria-hidden />
        </a>
      ) : null}
    </>
  );
}
