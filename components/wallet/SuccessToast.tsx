'use client';

import { useEffect, useRef } from 'react';
import { Check, X } from 'lucide-react';

/** Two soft bell notes, made in the browser (no file). Silent if the browser will not allow sound. */
export function playSuccessTone() {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ac = new Ctor();
    const t0 = ac.currentTime + 0.02;
    for (const [freq, at, len] of [[987.77, 0, 0.16], [1318.51, 0.11, 0.42]] as const) {
      const gain = ac.createGain();
      gain.gain.setValueAtTime(0.0001, t0 + at);
      gain.gain.exponentialRampToValueAtTime(0.2, t0 + at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len + 0.35);
      gain.connect(ac.destination);
      const tone = ac.createOscillator();
      tone.type = 'sine';
      tone.frequency.value = freq;
      tone.connect(gain);
      tone.start(t0 + at);
      tone.stop(t0 + at + len + 0.4);
    }
    window.setTimeout(() => void ac.close().catch(() => undefined), 1500);
  } catch {
    // Sound is a nicety; the words on screen are the message.
  }
}

/**
 * The moment a top-up lands: a tick that draws itself, the amount, and a
 * short tone. It closes itself, on Done, on Escape or on a click outside, and
 * never traps the page. With reduced motion it appears without moving.
 */
export function SuccessToast({ open, title, line, amount, onClose }: { open: boolean; title: string; line: string; amount: string; onClose: () => void }) {
  const done = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    playSuccessTone();
    done.current?.focus();
    const timer = window.setTimeout(onClose, 3200);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { window.clearTimeout(timer); window.removeEventListener('keydown', onKey); };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="success-toast-wrap" role="status" aria-live="polite" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="success-toast">
        <span className="success-toast-ring" aria-hidden="true">
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        </span>
        <p className="text-lg font-extrabold text-[#0c3e48]">{title}</p>
        <p className="mt-1 text-sm text-[#1F4452]">{line}</p>
        <p className="mt-2 font-mono text-xl font-bold text-[#0c3e48]">{amount}</p>
        <button ref={done} type="button" onClick={onClose} className="mt-4 inline-flex h-11 items-center justify-center rounded-xl border border-[#326273]/25 bg-white px-5 text-sm font-semibold text-[#1F4452] hover:border-[#0d6370] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0d6370]">Done</button>
      </div>
    </div>
  );
}

/** Two low notes going down: something did not go through. */
export function playFailTone() {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ac = new Ctor();
    const t0 = ac.currentTime + 0.02;
    for (const [freq, at, len] of [[392.0, 0, 0.16], [311.13, 0.14, 0.34]] as const) {
      const gain = ac.createGain();
      gain.gain.setValueAtTime(0.0001, t0 + at);
      gain.gain.exponentialRampToValueAtTime(0.18, t0 + at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len + 0.3);
      gain.connect(ac.destination);
      const tone = ac.createOscillator();
      tone.type = 'sine';
      tone.frequency.value = freq;
      tone.connect(gain);
      tone.start(t0 + at);
      tone.stop(t0 + at + len + 0.35);
    }
    window.setTimeout(() => void ac.close().catch(() => undefined), 1500);
  } catch {
    // The words on screen are the message.
  }
}

/**
 * Something did not go through. Unlike a success it does not close itself:
 * the person chooses to try again, or to look at what happened first (the
 * underlined link closes this and leaves the detail on the page behind it).
 */
export function FailToast({ open, title = 'Not successful', line, amount, onRetry, onSee }: { open: boolean; title?: string; line: string; amount?: string; onRetry: () => void; onSee: () => void }) {
  const retry = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    playFailTone();
    retry.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onSee(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onSee]);
  if (!open) return null;
  return (
    <div className="success-toast-wrap" role="alertdialog" aria-modal="true" aria-label={title} onClick={(e) => { if (e.target === e.currentTarget) onSee(); }}>
      <div className="success-toast fail-toast">
        <span className="success-toast-ring" aria-hidden="true">
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M7 7l10 10M17 7L7 17" /></svg>
        </span>
        <p className="text-lg font-extrabold text-[#0c3e48]">{title}</p>
        <p className="mt-1 text-sm text-[#1F4452]">{line}</p>
        {amount ? <p className="mt-2 font-mono text-xl font-bold text-[#0c3e48]">{amount}</p> : null}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-4">
          <button ref={retry} type="button" onClick={onRetry} className="inline-flex h-11 items-center justify-center rounded-xl bg-[#0d6370] px-5 text-sm font-bold text-white hover:bg-[#073d49] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0d6370]">Try again</button>
          <button type="button" onClick={onSee} className="inline-flex min-h-11 items-center text-sm font-semibold text-[#1F4452] underline underline-offset-4 hover:text-[#0c3e48] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0d6370]">See what happened</button>
        </div>
      </div>
    </div>
  );
}

/**
 * Why it did not go through: what the business sent, what happened, where the
 * money is now. Opened from "See what happened"; closed by the X at the top
 * right, by Escape or by a click outside.
 */
export function FailDetail({ open, lead, rows, onClose, onRetry }: { open: boolean; lead: string; rows: Array<{ label: string; value: string; mono?: boolean }>; onClose: () => void; onRetry: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="success-toast-wrap" role="dialog" aria-modal="true" aria-labelledby="fail-detail-title" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="fail-detail">
        <button ref={close} type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-xl text-[#0c3e48] hover:bg-[#326273]/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0d6370]"><X className="h-5 w-5" aria-hidden="true" /></button>
        <h3 id="fail-detail-title" className="mr-12 text-lg font-extrabold text-[#0c3e48]">What happened</h3>
        <p className="mt-1.5 text-sm leading-6 text-[#1F4452]">{lead}</p>
        <dl className="mt-3 divide-y divide-[#326273]/15 border-y border-[#326273]/15 text-sm">
          {rows.map((r) => (
            <div key={r.label} className="flex justify-between gap-4 py-2.5">
              <dt className="text-[#326273]">{r.label}</dt>
              <dd className={`text-right font-bold text-[#0c3e48] ${r.mono ? 'font-mono' : ''}`}>{r.value}</dd>
            </div>
          ))}
        </dl>
        <button type="button" onClick={onRetry} className="mt-4 inline-flex h-11 items-center justify-center rounded-xl bg-[#0d6370] px-5 text-sm font-bold text-white hover:bg-[#073d49] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0d6370]">Try again</button>
      </div>
    </div>
  );
}

/** The same tick, small, for the right of a "done" heading. */
export function SuccessMark() {
  return <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--mint-jade)] text-white" aria-hidden="true"><Check className="h-6 w-6" strokeWidth={3} /></span>;
}
