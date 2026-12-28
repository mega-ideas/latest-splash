'use client';

import '@/styles/jade-radar.css';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Atom, Check, ChevronRight, Hourglass, X } from 'lucide-react';

import { lookedAt, type SecurityStatus, type WatchLine } from '@/lib/security/status';
import { closeSecurity, openSecurity, useSecurity } from '@/lib/security/use-security';

/**
 * The security radar (Sky, 28 Dec 2026): a button in the top bar whose dot is the result of a real read, and the panel
 * it opens. First what Splashz watches, each line with the time it was last looked at. Then what this person can still
 * do to make the account safer, the most useful step first with its button.
 *
 * What it says, and when it may say it, is lib/security/status.ts. Styles: styles/jade-radar.css.
 */

const LEVEL_WORDS: Record<SecurityStatus['level'], string> = {
  good: 'all good',
  next: 'steps to do',
  alert: 'something needs a look',
};

function RadarMark({ level, large = false }: { level: SecurityStatus['level'] | 'unknown'; large?: boolean }) {
  return (
    <span className={`jr-mark ${large ? 'is-large' : ''}`} data-level={level} aria-hidden="true">
      <i className="jr-sweep" />
      <i className="jr-dot" />
    </span>
  );
}

/** The button. `bar` is the desktop top bar's; `phone` sits on the phone's dark header. */
export function SecurityButton({ where = 'bar' }: { where?: 'bar' | 'phone' }) {
  const { status, open } = useSecurity();
  const level = status?.level ?? 'unknown';
  const left = status ? status.total - status.done : 0;
  const words = status ? `Security, ${LEVEL_WORDS[status.level]}${left > 0 ? `, ${left} left` : ''}` : 'Security';
  return (
    <button
      type="button"
      onClick={openSecurity}
      className={where === 'bar' ? 'jd-btn jd-btn-white jr-btn' : 'jr-btn-phone'}
      aria-label={words}
      aria-haspopup="dialog"
      aria-expanded={open}
      title="Security"
    >
      <RadarMark level={level} />
      {where === 'bar' && <span className="jr-btn-word">Security</span>}
    </button>
  );
}

const STATE_WORDS: Record<WatchLine['state'], string> = { on: 'On', late: 'Late', off: 'Not started', alert: 'Look' };

/** The panel. Rendered once, by the shell; the buttons only open it. */
export function SecurityPanel() {
  const { status, failed, open } = useSecurity();
  const path = usePathname();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);

  // It is drawn in the shell root, so it covers the sidebar as well (as the notifications drawer is).
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() => setHost(anchor.current?.closest<HTMLElement>('.jd') ?? document.body));
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') closeSecurity();
      if (event.key !== 'Tab' || !box.current) return;
      const stops = box.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), summary');
      if (stops.length === 0) return;
      const first = stops[0];
      const last = stops[stops.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKey);
      setHost(null);
      back?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (host) close.current?.focus();
  }, [host]);

  // A link in the panel leads somewhere: the panel does not follow.
  useEffect(() => closeSecurity, [path]);

  return (
    <>
      <span ref={anchor} hidden />
      {open && host
        ? createPortal(
            <>
              <button type="button" tabIndex={-1} aria-hidden="true" className="jd-scrim" onClick={closeSecurity} />
              <div ref={box} className="jd-drawer jr-panel" role="dialog" aria-modal="true" aria-labelledby="jr-title">
                <header className="jr-head">
                  <RadarMark level={status?.level ?? 'unknown'} large />
                  <div className="min-w-0">
                    <p className="jr-kicker">Security</p>
                    <h2 id="jr-title">{status?.headline ?? (failed ? 'Could not be read just now' : 'Checking')}</h2>
                    <p className="jr-sub">{status?.detail ?? (failed ? 'Nothing has changed. Try again in a moment.' : 'One moment.')}</p>
                  </div>
                  <button ref={close} type="button" onClick={closeSecurity} className="jr-close" aria-label="Close security">
                    <X size={20} aria-hidden="true" />
                  </button>
                </header>
                <div className="jr-body">{status ? <Body status={status} /> : null}</div>
                <footer className="jr-foot">
                  <Link href="/dashboard/settings/security" onClick={closeSecurity} className="jd-btn jd-btn-white w-full">
                    Open security settings
                    <ArrowRight size={18} aria-hidden="true" />
                  </Link>
                </footer>
              </div>
            </>,
            host,
          )
        : null}
    </>
  );
}

function Body({ status }: { status: SecurityStatus }) {
  const [now] = useState(() => Date.now());
  return (
    <>
      <section aria-labelledby="jr-watch">
        <h3 id="jr-watch">What we watch for you</h3>
        <ul className="jr-watch">
          {status.watching.map((line) => (
            <li key={line.id} data-state={line.state}>
              <span className="jr-light" aria-hidden="true" />
              <div className="min-w-0">
                <b>{line.title}</b>
                <p>{line.detail}</p>
              </div>
              <span className="jr-when">{line.at && line.state !== 'off' ? lookedAt(line.at, now) : STATE_WORDS[line.state]}</span>
            </li>
          ))}
        </ul>
      </section>

      <SafetySteps status={status} onGo={closeSecurity} />

      <section className="jr-quantum" aria-labelledby="jr-quantum">
        <Atom size={22} aria-hidden="true" />
        <div>
          <h3 id="jr-quantum">{status.quantum.title}</h3>
          <p>{status.quantum.detail}</p>
        </div>
      </section>

      <WhoLooksAfter lines={status.care} />
    </>
  );
}

/** Who looks after the keys and the code, and what is not done yet. Shared with the Security page. */
export function WhoLooksAfter({ lines }: { lines: SecurityStatus['care'] }) {
  return (
    <section aria-labelledby="jr-care" className="jr-care">
      <h3 id="jr-care">How Splashz is kept safe</h3>
      <ul>
        {lines.map((line) => (
          <li key={line.id} data-done={line.done}>
            {line.done ? <Check size={18} aria-hidden="true" /> : <Hourglass size={18} aria-hidden="true" />}
            <span>
              <b>{line.title}</b>
              <small>{line.detail}</small>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What is left to do, the first step with its button. Shared with the Security page. */
export function SafetySteps({ status, onGo }: { status: SecurityStatus; onGo?: () => void }) {
  const left = status.steps.filter((step) => !step.done);
  const done = status.steps.filter((step) => step.done);
  const [first, ...rest] = left;
  return (
    <section aria-labelledby="jr-steps" className="jr-steps">
      <div className="jr-steps-head">
        <h3 id="jr-steps">Make your account safer</h3>
        <span>{status.done} of {status.total} done</span>
      </div>
      <div className="jr-meter" role="img" aria-label={`${status.done} of ${status.total} steps done`}>
        {status.steps.map((step, i) => (
          <i key={step.id} data-on={i < status.done} />
        ))}
      </div>
      {first ? (
        <div className="jr-next">
          <p className="jr-next-kicker">Do this next</p>
          <b>{first.title}</b>
          <p>{first.why}</p>
          <Link href={first.href} onClick={onGo} className="jd-btn jd-btn-dark">
            {first.action}
            <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </div>
      ) : (
        <p className="jr-all">You have done everything we suggest. We will tell you here if that changes.</p>
      )}
      {rest.length > 0 && (
        <ul className="jr-rest" aria-label="After that">
          {rest.map((step) => (
            <li key={step.id}>
              <Link href={step.href} onClick={onGo}>
                <span>
                  <b>{step.title}</b>
                  <small>{step.why}</small>
                </span>
                <ChevronRight size={18} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {done.length > 0 && (
        <details className="jr-done">
          <summary>
            {done.length} done
            <ChevronRight size={16} aria-hidden="true" />
          </summary>
          <ul>
            {done.map((step) => (
              <li key={step.id}>
                <Check size={16} aria-hidden="true" />
                {step.title}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
