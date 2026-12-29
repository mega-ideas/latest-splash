'use client';

/**
 * The small parts the Wallet page's sections share, so they cannot drift:
 * a card, a status pill (colour never carries the meaning alone: every pill
 * has words), a loader that says what failed, and one clipboard button.
 */
import { useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowLeft, Check, ChevronDown, CircleAlert, Copy, Loader2 } from 'lucide-react';

import { usePhone } from '@/components/dashboard/Device';
import { GuideMark } from '@/components/guide/Guide';
import { call, errorText } from '@/components/transfer/api';
import { GUIDE_OF_PART } from '@/lib/guide/pages';
import { OPEN_SECTION_EVENT, foldsOnPhone, sectionFromHash } from '@/lib/wallet-page/phone';
import { loadView, type LoadState } from '@/lib/settings-page/load-state';
import type { Tone } from '@/lib/wallet-page/labels';
import '@/styles/jade-wallet-sub.css';

export function Card({ id, title, aside, children, className = '', unfolded = false }: { id?: string; title: string; aside?: ReactNode; children: ReactNode; className?: string; /** Never fold: the card is the whole page (Add funds and Withdraw open as their own step page). */ unfolded?: boolean }) {
  const heading = id ? `${id}-title` : undefined;
  const phone = usePhone();
  // On a phone every section but what waits for a signature folds under its own title (v2 brief 5.10).
  if (phone && !unfolded && foldsOnPhone(id)) return <FoldedCard id={id as string} heading={heading as string} title={title} aside={aside} className={className}>{children}</FoldedCard>;
  return (
    <section id={id} aria-labelledby={heading} className={`dash-surface scroll-mt-24 p-4 sm:p-5 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center">
          <h2 id={heading} className={unfolded ? 'jw-title-lg' : 'jw-title'}>{title}</h2>
          {id && GUIDE_OF_PART[id] ? <GuideMark id={GUIDE_OF_PART[id]} /> : null}
        </div>
        {aside}
      </div>
      <div className={unfolded ? 'mt-4' : 'mt-3'}>{children}</div>
    </section>
  );
}

/**
 * A section folded under its title: the title row is a 56px target, the body
 * opens under it. A link to it (a hash in the address, or Add funds and
 * Withdraw on the balance) opens it and brings it into view.
 */
function FoldedCard({ id, heading, title, aside, className, children }: { id: string; heading: string; title: string; aside?: ReactNode; className: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const reveal = () => {
      setOpen(true);
      window.requestAnimationFrame(() => box.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
    };
    if (sectionFromHash(window.location.hash) === id) reveal();
    const onHash = () => {
      if (sectionFromHash(window.location.hash) === id) reveal();
    };
    const onOpen = (event: Event) => {
      if ((event as CustomEvent<string>).detail === id) reveal();
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener(OPEN_SECTION_EVENT, onOpen);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener(OPEN_SECTION_EVENT, onOpen);
    };
  }, [id]);
  return (
    <details ref={box} id={id} open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className={`dash-surface group scroll-mt-20 ${className}`}>
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--mint-jade-text)] [&::-webkit-details-marker]:hidden">
        <h2 id={heading} className="jw-title">{title}</h2>
        <span className="flex items-center gap-2">
          {aside}
          <ChevronDown className="h-5 w-5 text-[var(--ink-outline)] transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
        </span>
      </summary>
      <div className="border-t border-[var(--mint-slab)] px-4 pb-4 pt-3">{children}</div>
    </details>
  );
}

const TONES: Record<Tone, string> = {
  ok: 'bg-[var(--ok-bg)] text-[var(--teal-base)]',
  wait: 'bg-[var(--warn-bg)] text-[var(--warn-ink)]',
  bad: 'bg-[var(--error-bg)] text-[var(--error)]',
};

export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  // max-w-full: a label such as "Declined by A, B and 1 more" can be wider than a phone, so it wraps inside its row instead of running past it. rounded-2xl is the same stadium as rounded-full on one line and a soft box on two.
  return <span className={`inline-flex max-w-full shrink-0 items-center rounded-2xl px-2.5 py-1 text-left text-[13px] font-semibold leading-snug ${TONES[tone]}`}>{children}</span>;
}

export function Note({ children, tone = 'plain' }: { children: ReactNode; tone?: 'plain' | 'warn' | 'error' }) {
  if (tone === 'error') {
    return (
      <p role="alert" className="flex items-start gap-2 rounded-xl border border-[var(--error)]/30 bg-[var(--error-bg)] p-3 text-sm font-medium leading-5 text-[var(--error)]">
        <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{children}</span>
      </p>
    );
  }
  return <p className={`text-sm leading-[1.55] ${tone === 'warn' ? 'rounded-xl border border-[var(--warn)] bg-[var(--warn-bg)] p-3 text-[var(--ink-text)]' : 'text-[var(--ink-body)]'}`}>{children}</p>;
}

export function Loading({ label }: { label: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-[var(--ink-body)]">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      {label}
    </p>
  );
}

/** One GET, with a reload. A failure is a sentence, never a blank card. */
export function useLoad<T>(url: string | null, failure: string, explain?: (status: number, text: string) => string) {
  const [state, setState] = useState<LoadState<T>>({ url: null, data: null, error: null });
  const [tick, setTick] = useState(0);
  // The words for a failure are read when it happens. They are not a reason to ask again: a caller that writes `explain` in place
  // hands over a new function on every render, and asking again on that would never stop.
  const words = useEffectEvent((answer: Parameters<typeof errorText>[0] & { status: number }) => (explain ? explain(answer.status, errorText(answer, '')) : errorText(answer, failure)));
  useEffect(() => {
    if (!url) return;
    let live = true;
    void call<T & { error?: string }>(url).then((answer) => {
      if (!live) return;
      if (!answer.ok || !answer.body) setState({ url, data: null, error: words(answer) });
      else setState({ url, data: answer.body, error: null });
    });
    return () => {
      live = false;
    };
  }, [url, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  // Waiting for an answer to this address (or for the address itself) is loading, never an empty answer.
  return { ...loadView(state, url), reload };
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        });
      }}
      className="jw-icon-btn"
    >
      {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
      <span className="sr-only" aria-live="polite">{copied ? 'Copied' : ''}</span>
    </button>
  );
}

/** A full address in groups, for reading aloud or comparing; the copy button carries the exact value. */
export function Address({ value }: { value: string }) {
  return <code className="min-w-0 break-all font-mono text-sm leading-5 text-[var(--ink-outline)]">{value}</code>;
}

/** Where a top-up is once its way in is chosen: the address or form is in front of the person, money is on its way, or it is in the wallet. */
export type FlowStage = 'send' | 'arriving' | 'arrived';

/**
 * Where a person is in Add funds or Withdraw (Jade, 19 Dec 2026): a numbered
 * track, done steps ticked, the current one marked for a screen reader too.
 * `at` is the current step's index; `at === steps.length` means all are done.
 */
export function Stepper({ steps, at, label }: { steps: string[]; at: number; label: string }) {
  const done = at >= steps.length;
  const now = Math.min(at, steps.length - 1);
  const fill = steps.length > 1 ? `${(Math.min(at, steps.length - 1) / (steps.length - 1)) * 100}%` : '0%';
  return (
    <div className="rounded-2xl border-2 border-[var(--ink-outline)] bg-[var(--mint-well)] px-4 pb-4 pt-3 shadow-[-3px_3px_0_var(--mint-slab)]">
      <div className="flex items-center justify-between gap-3">
        <span className="rounded-full bg-[var(--teal-base)] px-3 py-0.5 text-[13px] font-bold text-white">{done ? 'All steps done' : `Step ${now + 1} of ${steps.length}`}</span>
        {!done && now + 1 < steps.length ? <span className="text-[13px] text-[var(--ink-sub)]">Next: <b className="text-[var(--ink-outline)]">{steps[now + 1]}</b></span> : null}
      </div>
      <ol aria-label={label} className="relative mt-3 grid" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
        <span aria-hidden="true" className="absolute top-[17px] h-1 rounded bg-[var(--mint-slab)]" style={{ left: `${50 / steps.length}%`, right: `${50 / steps.length}%` }}>
          <span className="block h-full rounded bg-[var(--mint-jade)] transition-[width] duration-300 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none" style={{ width: done ? '100%' : fill }} />
        </span>
        {steps.map((step, i) => {
          const state = done || i < now ? 'done' : i === now ? 'now' : 'later';
          return (
            <li key={step} aria-current={state === 'now' ? 'step' : undefined} className="relative z-[1] flex flex-col items-center gap-1 text-center">
              <span className={`flex h-9 w-9 items-center justify-center rounded-full text-[13px] font-bold ${state === 'done' ? 'border-2 border-[var(--ink-outline)] bg-[var(--mint-jade-text)] text-white' : state === 'now' ? 'border-2 border-[var(--ink-outline)] bg-[var(--teal-base)] text-white' : 'border-2 border-dashed border-[var(--ink-faint)] bg-white text-[var(--ink-faint)]'}`}>
                {state === 'done' ? <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" /> : i + 1}
              </span>
              <span className="text-[13px] font-bold text-[var(--ink-outline)]">{step}<span className="sr-only">{state === 'done' ? ', done' : state === 'now' ? ', current step' : ''}</span></span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Back to the Wallet from Add funds or Withdraw. Clearing the address's step returns the page to the Wallet, and the browser's Back does the same. */
export function BackToWallet() {
  return (
    <a href="#" onClick={(e) => { e.preventDefault(); window.history.pushState(null, '', window.location.pathname + window.location.search); window.dispatchEvent(new HashChangeEvent('hashchange')); }} className="jw-back">
      <BackArrow />Back to Wallet
    </a>
  );
}

/** One step back inside a flow: the same button as Back to Wallet, saying where it goes. */
export function BackButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button type="button" onClick={onClick} className="jw-back"><BackArrow />{children}</button>;
}

function BackArrow() {
  return <span className="jw-back-arrow" aria-hidden="true"><ArrowLeft className="h-5 w-5" strokeWidth={2.5} /></span>;
}

/**
 * A yes/no the person chose on this device (a tip closed, the address hidden),
 * kept in localStorage. It holds a display choice only, never money or an
 * address. Before the page is in the browser, and where storage is blocked,
 * it is the fallback.
 */
const FLAG_EVENT = 'splash:wallet-flag';
const FLAG_MEMORY = new Map<string, boolean>();
export function useStoredFlag(key: string, fallback: boolean): [boolean, (next: boolean) => void] {
  const subscribe = useCallback((onChange: () => void) => {
    window.addEventListener('storage', onChange);
    window.addEventListener(FLAG_EVENT, onChange);
    return () => {
      window.removeEventListener('storage', onChange);
      window.removeEventListener(FLAG_EVENT, onChange);
    };
  }, []);
  const read = () => {
    try {
      const v = window.localStorage.getItem(key);
      if (v !== null) return v === '1';
    } catch {
      // Storage blocked: the in-page choice below stands in.
    }
    return FLAG_MEMORY.get(key) ?? fallback;
  };
  const value = useSyncExternalStore(subscribe, read, () => fallback);
  const set = useCallback((next: boolean) => {
    FLAG_MEMORY.set(key, next);
    try {
      window.localStorage.setItem(key, next ? '1' : '0');
    } catch {
      // Storage blocked: the choice lasts until the page is left.
    }
    window.dispatchEvent(new Event(FLAG_EVENT));
  }, [key]);
  return [value, set];
}

/** A fresh idempotency key. It is made once per attempt and kept until the attempt is over, so a retry is never a second payment. */
export function newKey(prefix: string): string {
  const bytes = new Uint8Array(12);
  window.crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}
