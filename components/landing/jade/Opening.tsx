'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Image from 'next/image';

import { dropHeld, StepCard } from '@/components/loading/JadeLoader';

import { LOGOS } from './Money';
import { isOpen, openUp } from './opened';
import { drawAll } from './useNow';

/** On screen at least this long the first time, so it never flashes, and at most this long, whatever the connection does. */
const [LEAST, MOST] = [1200, 12_000];
/** The pictures the styles paint, which are in no tag. The test in tests/landing-opening.test.mjs keeps this list equal to the styles. */
const PAINTED = ['grain-gs85.png', 'grain-gs95.png', 'grain-peach-half.png', 'sea.webp'].map((f) => `/jade/landing/${f}`);
const SEEN = 'splashz-opened';
/** The page itself and its prices are here when this is drawn, so those two steps are done; the third is done when it is. */
const STEPS = ['Getting the website ready', "Getting today's prices ready", 'Getting the pictures ready'];

const wait = (ms: number) => new Promise<void>((done) => window.setTimeout(done, ms));
/** The browser may refuse to keep anything (a private window): then every visit is a first one. */
const seen = (write?: true) => {
  try {
    if (write) window.sessionStorage.setItem(SEEN, '1');
    return window.sessionStorage.getItem(SEEN) === '1';
  } catch {
    return false;
  }
};

/** Every picture of the page, each one ready to be painted at once: also the ones further down, which would wait for the scroll. */
function pictures(): (() => Promise<unknown>)[] {
  const tags = [...document.querySelectorAll<HTMLImageElement>('.jln img')];
  const drawn = [...document.querySelectorAll('.jln svg image')].map((el) => el.getAttribute('href'));
  const files = new Set([...PAINTED, ...LOGOS, ...drawn].filter((f): f is string => Boolean(f)));
  return [
    ...tags.map((img) => () => {
      img.loading = 'eager';
      return img.decode();
    }),
    ...[...files].map((src) => () => Object.assign(new window.Image(), { src }).decode()),
  ];
}

/**
 * The opening screen of the home page (Sky, 27 Dec 2026): it may take a few
 * seconds, but once it opens nothing on the page is still missing and the
 * scroll does not stall. Behind it the fonts and every picture are loaded and
 * the big drawings are made. It opens the moment that is done; a slow
 * connection is let in after MOST with whatever is there. If the scripts never
 * run, the styles take it away by themselves.
 */
export default function Opening() {
  const root = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState<'on' | 'leaving' | 'gone'>(() => (isOpen() ? 'gone' : 'on'));

  // The route's own loading screen may still be fading on top: this one goes on from there.
  useLayoutEffect(() => {
    if (isOpen()) return;
    dropHeld();
    const page = document.documentElement;
    page.dataset.opening = '';
    return () => {
      delete page.dataset.opening;
    };
  }, []);

  useEffect(() => {
    if (isOpen()) return;
    let over = false;
    const bar = root.current?.querySelector<HTMLElement>('.jload-bar');
    const show = (part: number) => bar?.style.setProperty('transform', `scaleX(${(0.3 + 0.7 * part).toFixed(3)})`);
    const load = async () => {
      await document.fonts.ready;
      await drawAll(() => over);
      const all = pictures();
      let had = 0;
      // A picture that fails is not waited for.
      await Promise.all(all.map((one) => one().catch(() => undefined).then(() => show(++had / all.length))));
    };
    void Promise.race([load(), wait(MOST)])
      .then(() => {
        const since = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0;
        return wait(Math.max(60, (seen() ? 0 : LEAST) - (performance.now() - since)));
      })
      .then(() => {
        if (over) return;
        seen(true);
        delete document.documentElement.dataset.opening;
        setNow('leaving');
        openUp();
        window.setTimeout(() => setNow('gone'), 460);
      });
    return () => {
      over = true;
    };
  }, []);

  if (now === 'gone') return null;
  return (
    <div ref={root} className="jload jload-site jopen" data-leaving={now === 'leaving' || undefined}>
      <div className="jload-mark" aria-hidden="true">
        <span className="jload-halo" />
        <span className="jload-ring" />
        <Image src="/jade/splash-logo.png" alt="" width={74} height={74} sizes="74px" priority />
      </div>
      <div className="jload-head" role="status" aria-live="polite">
        <p className="jload-name">Splashz</p>
        <p>One moment while the page gets ready.</p>
      </div>
      <StepCard steps={STEPS} done={now === 'leaving' ? 3 : 2} />
    </div>
  );
}
