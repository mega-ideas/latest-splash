'use client';

import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Check, Lock, ShieldCheck } from 'lucide-react';

import '@/styles/jade-loading.css';

/*
 * The loading screen (Jade handoff, Loading.dc.html, 19 Dec 2026), with two
 * faces: the signed-in app (teal, "Securing your session") and the public
 * site (light, tiny, CSS only).
 *
 * Its three steps tick one after another in about a second (CSS, timed by
 * --at on each row). It never blocks: when the route is ready React removes
 * this screen, and if that happens before MIN_MS a still copy of it stays on
 * top, carrying on from the same moment, until the steps have finished; then
 * it fades. So a fast route waits at most MIN_MS in all, and a slow route is
 * shown the moment it is ready.
 */
const MIN_MS = 1200;

/** A copy left on screen after the real loader went, while its steps finish. */
let held: { node: HTMLElement; start: number; timer: number } | null = null;
let mountedBefore = false;

/** Takes away a copy that is still on top: the home page's own opening screen goes on from there (components/landing/jade/Opening.tsx). */
export function dropHeld() {
  if (!held) return;
  window.clearTimeout(held.timer);
  held.node.remove();
  held = null;
}

const APP_PREFIXES = ['/dashboard', '/login', '/signup', '/settings', '/queue', '/admin', '/approve', '/verify-email', '/reset-password', '/forgot-password', '/onboarding'];

type Variant = 'app' | 'site';

const STEPS: Record<Variant, readonly string[]> = {
  // Only what is true on every signed-in route (no second factor at sign-in).
  app: ['Secure connection', 'Checking your sign-in', 'Opening your workspace'],
  site: ['Getting the website ready', "Getting today's prices ready", 'Getting the pictures ready'],
};

export function variantFor(pathname: string | null): Variant {
  const p = pathname ?? '/';
  return APP_PREFIXES.some((x) => p === x || p.startsWith(`${x}/`)) ? 'app' : 'site';
}

/** The marks, as Image elements with pixel sizes (a full-size preload would be reused elsewhere). */
export type LoaderMarks = { brand: ReactNode; app: ReactNode; site: ReactNode };

const DEFAULT_MARKS: LoaderMarks = {
  brand: <Image src="/jade/splash-logo-white.png" alt="" width={32} height={32} sizes="32px" priority />,
  app: <Image src="/jade/splash-logo-white.png" alt="" width={74} height={74} sizes="74px" priority />,
  site: <Image src="/jade/splash-logo.png" alt="" width={74} height={74} sizes="74px" priority />,
};

export default function JadeLoader({ variant, title, marks = DEFAULT_MARKS }: { variant?: Variant; title?: string; marks?: LoaderMarks }) {
  const pathname = usePathname();
  const v = variant ?? variantFor(pathname);
  const ref = useRef<HTMLDivElement>(null);
  const start = useRef(0);

  // Before the first paint: take over from a copy still on screen, so the
  // steps carry on instead of starting again.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (held) {
      start.current = held.start;
      window.clearTimeout(held.timer);
      held.node.remove();
      held = null;
      el.style.setProperty('--jload-elapsed', `${Math.round(performance.now() - start.current)}ms`);
    } else if (!mountedBefore) {
      // First page load: the loader has been on screen since it was painted.
      const fcp = performance.getEntriesByName('first-contentful-paint')[0];
      start.current = fcp ? fcp.startTime : performance.now();
    } else {
      start.current = performance.now();
    }
    mountedBefore = true;

    return () => {
      const left = MIN_MS - (performance.now() - start.current);
      if (left <= 0 || typeof document === 'undefined') return;
      const copy = el.cloneNode(true) as HTMLElement;
      copy.classList.add('is-held');
      copy.setAttribute('aria-hidden', 'true');
      copy.removeAttribute('id');
      copy.style.setProperty('--jload-elapsed', `${Math.round(performance.now() - start.current)}ms`);
      copy.querySelectorAll('a').forEach((a) => a.setAttribute('tabindex', '-1'));
      document.body.appendChild(copy);
      const timer = window.setTimeout(() => {
        copy.classList.add('is-leaving');
        window.setTimeout(() => {
          copy.remove();
          if (held?.node === copy) held = null;
        }, 200);
      }, left);
      held = { node: copy, start: start.current, timer };
    };
  }, []);

  // The public site's light background follows the pointer (a soft mint
  // spot). One listener, one CSS variable pair, nothing under reduced motion.
  useEffect(() => {
    const el = ref.current;
    if (!el || v !== 'site' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    const move = (e: PointerEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        el.style.setProperty('--mx', `${e.clientX}px`);
        el.style.setProperty('--my', `${e.clientY}px`);
      });
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', move);
    };
  }, [v]);

  const card = <StepCard steps={STEPS[v]} />;

  // Two separate trees, so each face's colours only ever sit on its own
  // background (and the contrast audit reads them that way).
  if (v === 'site') {
    return (
      // The home page goes on with an opening screen of its own, which waits for its pictures: this one never says they are ready.
      <div ref={ref} className={pathname === '/' ? 'jload jload-site is-home' : 'jload jload-site'}>
        <div className="jload-mark" aria-hidden="true">
          <span className="jload-halo" />
          <span className="jload-ring" />
          {marks.site}
        </div>
        <div className="jload-head" role="status" aria-live="polite">
          <h1>{title ?? 'Splashz'}</h1>
          <p>One moment while the page gets ready.</p>
        </div>
        {card}
      </div>
    );
  }

  return (
    <div ref={ref} className="jload jload-app">
      <div className="jload-top">
        <div className="jload-top-row">
          <span className="jload-brand">
            {marks.brand}
            Splashz
          </span>
          <span className="jload-secure">
            <Lock size={15} strokeWidth={2} aria-hidden="true" />
            <span>Secure workspace</span>
          </span>
        </div>
      </div>
      <div className="jload-mark" aria-hidden="true">
        <span className="jload-halo" />
        <span className="jload-ring" />
        {marks.app}
      </div>
      <div className="jload-head" role="status" aria-live="polite">
        <h1>{title ?? 'Securing your session'}</h1>
        <p>Opening your workspace. This takes a few seconds.</p>
      </div>
      {card}
      <div className="jload-foot">
        <span className="jload-promise">
          <ShieldCheck size={17} strokeWidth={2} aria-hidden="true" />
          Splashz never holds your money. Your business wallet stays yours.
        </span>
        <span className="jload-links">
          <Link href="/login">Back to sign in</Link>
          <Link href="/dashboard" className="is-gold">
            Continue to Home
          </Link>
        </span>
      </div>
    </div>
  );
}

/** The white card of steps, the same on both faces. The steps tick by the clock, or, with `done`, when they are done. */
export function StepCard({ steps, done }: { steps: readonly string[]; done?: number }) {
  return (
    <div className="jload-card" aria-hidden="true">
      {steps.map((s, k) => (
        <div key={s} className="jload-row" data-done={(done !== undefined && k < done) || undefined} style={{ '--at': `${300 + k * 330}ms` } as CSSProperties}>
          <span className="jload-icon">
            <span className="jload-off">
              <span className="jload-spin" />
            </span>
            <span className="jload-on">
              <span className="jload-tick">
                <Check size={13} strokeWidth={3} />
              </span>
            </span>
          </span>
          <span className="jload-txt">{s}</span>
        </div>
      ))}
      <div className="jload-track">
        <div className="jload-bar" />
      </div>
    </div>
  );
}
