'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import { Network, X } from 'lucide-react';

import { POWERED_BY, type PoweredBy } from '@/content/rails';

// ─── Modal ─────────────────────────────────────────────────────────────────

export function Modal({ title, wide, className, onClose, children }: { title: string; wide?: boolean; className?: string; onClose: () => void; children: ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Kept in a ref: the step below runs once per opening. Run on every change, it
  // pulled the cursor out of the field someone was typing in.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const prev = document.documentElement.style.overflow;
    const opener = document.activeElement as HTMLElement | null;
    document.documentElement.style.overflow = 'hidden';
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
      if (e.key !== 'Tab' || !boxRef.current) return;
      const f = boxRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input, select, textarea');
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.documentElement.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
      opener?.focus();
    };
  }, []);
  // Drawn at the page root (Sky, 22 Dec 2026): a section is its own layer under
  // the floating bar, so a modal inside one opened beneath the bar.
  const host = document.querySelector('.jl');
  const modal = (
    <div className="jl-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={boxRef} className={`jl-modal${wide ? ' jl-modal-wide' : ''}${className ? ` ${className}` : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <button ref={closeRef} type="button" className="jl-modal-close" onClick={onClose} aria-label="Close">
          <X size={18} aria-hidden />
        </button>
        <h2 id={titleId}>{title}</h2>
        {children}
      </div>
    </div>
  );
  return host ? createPortal(modal, host) : modal;
}

// ─── Contact ───────────────────────────────────────────────────────────────

const OPEN_CONTACT = 'jl:contact';

/** Any "Talk to us" / "Contact" control: opens the one contact form on the page (Ask.tsx). */
export function ContactButton({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <button type="button" className={className} onClick={() => window.dispatchEvent(new Event(OPEN_CONTACT))}>
      {children}
    </button>
  );
}

// ─── Treasury ──────────────────────────────────────────────────────────────

export const INTEREST = 'Interest-based, not Shariah-compliant in our assessment.';

// ─── What moves your money ────────────────────────────────────────────────

/** A network logo on a dark chip: the logos are white wordmarks. */
function NetChip({ n, label }: { n: PoweredBy; label?: string }) {
  return (
    <span className="jl-pw-node">
      <span className="jl-pw-chip">
        <Image src={n.img} alt={n.wordmark ? n.name : ''} width={n.w} height={n.h} />
        {n.wordmark ? null : <b>{n.name}</b>}
      </span>
      {label ? <small>{label}</small> : null}
    </span>
  );
}

/**
 * Opens one modal that says what each network does (Sky, 22 Dec 2026). The
 * landing keeps one line; anyone curious clicks for the detail. It stands beside
 * the stories in money in (Sky, 26 Dec 2026).
 */
export function PoweredByButton() {
  const [open, setOpen] = useState(false);
  const [sui, proof, intents, bnb] = POWERED_BY;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <i aria-hidden>
          <Network size={24} />
        </i>
        <span>
          <b>What moves your money</b>
          <small>The networks underneath</small>
        </span>
      </button>
      {open ? (
        <Modal title="What moves your money" wide onClose={() => setOpen(false)}>
          <p>You see one dollar balance. Underneath, four networks each do one job.</p>
          <figure className="jl-pw-flow">
            <div className="jl-pw-row" role="img" aria-label={`Money comes in through ${intents.name}, settles on ${sui.name}, and goes out to a wallet on ${sui.name} or a supplier on ${bnb.name}. ${proof.name} keeps the proof of each payment.`}>
              <span className="jl-pw-node">
                <span className="jl-pw-coins">
                  <Image src="/jade/landing/coin-usdt.webp" alt="" width={30} height={30} />
                  <Image src="/jade/landing/coin-usdc.webp" alt="" width={30} height={30} />
                  <Image src="/jade/landing/coin-tron.webp" alt="" width={30} height={30} />
                </span>
                <small>Any token, other chains</small>
              </span>
              <span className="jl-pw-link" aria-hidden />
              <NetChip n={intents} label="Turns it into USDC" />
              <span className="jl-pw-link" aria-hidden />
              <span className="jl-pw-center">
                <NetChip n={sui} label="Your balance, settled" />
                <span className="jl-pw-down" aria-hidden />
                <NetChip n={proof} label="Proof kept" />
              </span>
              <span className="jl-pw-link" aria-hidden />
              <span className="jl-pw-out">
                <NetChip n={sui} label="Any wallet on Sui" />
                <NetChip n={bnb} label="Suppliers on BNB Chain" />
              </span>
            </div>
            <figcaption>Money in, settled, paid out. The proof of every payment is kept.</figcaption>
          </figure>
          <ul className="jl-pw-cards">
            {POWERED_BY.map((n) => (
              <li key={n.name} className="jl-modal-panel">
                <NetChip n={n} />
                <h3>{n.job}</h3>
                <p>{n.detail}</p>
              </li>
            ))}
          </ul>
          <p className="jl-pw-foot">Network costs are paid in USDC. You never need to hold any other token.</p>
        </Modal>
      ) : null}
    </>
  );
}
