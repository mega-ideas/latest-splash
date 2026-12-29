'use client';

import '@/styles/jade-guide.css';

import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useEffectEvent, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Check, ChevronDown, ExternalLink, ListChecks, Minus, MousePointerClick, X } from 'lucide-react';

import type { Guide, GuideStep } from '@/content/guides';
import { findStep } from '@/lib/guide/find';
import { offerNow, readPlace, readQuiet, writePlace, writeQuiet } from '@/lib/guide/pace';
import { guidesByGroup, guidesForPage, pageOf } from '@/lib/guide/pages';

/**
 * The guides (Sky, 29 Dec 2026), for people who need to be shown: one step at a time, with the step's number on the real button.
 *
 * ─── What a person sees ─────────────────────────────────────────────────────
 *
 * A Guide button with a question mark, in the same place on every page, and a small question mark beside the parts of a page that have
 * a guide of their own. Pressing one opens a card with one step: what to press, what to type, and what happens next. The number of the
 * step stands on the button itself, and the next numbers stand on theirs. Pressing the right button moves the guide on by itself.
 *
 * The card is not a window over the page: the page stays usable, because the person does the work on it while they read. It steps to
 * the other side when it would cover the button it is talking about.
 *
 * ─── What it never does ─────────────────────────────────────────────────────
 *
 * It never presses or fills in anything, and it never reads what somebody typed. It also never moves by itself for people who asked
 * their device for less movement.
 *
 * The offer ("Need help?") is in GuideOffer. When it shows is in lib/guide/pace.ts.
 */

type View = { kind: 'closed' } | { kind: 'menu'; done: boolean } | { kind: 'steps'; id: string; step: number };

type GuideWire = {
  /** Opens the guides of this page, or the guide itself when there is only one. */
  open: () => void;
  start: (id: string) => void;
  name: (id: string) => string | null;
  /** The card is on the screen at full size. */
  showing: boolean;
  /** Zeke is offering a guide now, so his other reminder waits. */
  offering: boolean;
};

const GuideContext = createContext<GuideWire | null>(null);
export const useGuide = (): GuideWire | null => useContext(GuideContext);

type Props = {
  guides: readonly Guide[];
  /** The address the guides know this page by. */
  page: string;
  /** Turns a guide's address into one that works on this host. */
  linkTo?: (href: string) => string;
  /** Zeke's name, when he is here to ask. Without it nothing is offered and nothing is asked. */
  zeke?: { name: string; ask: (question: string) => void } | null;
  /** Pages where Zeke does not offer: he is already there. */
  quietPages?: readonly string[];
  children: ReactNode;
};

export function GuideProvider({ guides, page, linkTo = (href) => href, zeke = null, quietPages = [], children }: Props) {
  const router = useRouter();
  const [view, setView] = useState<View>({ kind: 'closed' });
  const [folded, setFolded] = useState(false);
  const [quiet, setQuiet] = useState<boolean | null>(null);
  const [offerOn, setOfferOn] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  const here = useMemo(() => guidesForPage(guides, page), [guides, page]);
  const guide = view.kind === 'steps' ? guides.find((g) => g.id === view.id) ?? null : null;
  const offering = offerOn === page && view.kind === 'closed';

  // What this browser and this tab remember, read once the page is in the browser.
  const restore = useEffectEvent(() => {
    setQuiet(readQuiet(window.localStorage));
    const place = readPlace(window.sessionStorage, (id) => guides.find((g) => g.id === id)?.steps.length ?? 0);
    if (!place) return;
    setView({ kind: 'steps', id: place.id, step: place.step });
    setFolded(place.folded);
  });
  useEffect(() => {
    const timer = window.setTimeout(() => restore(), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const show = useCallback((next: View, fold = false) => {
    setView(next);
    setFolded(fold);
    setOfferOn(null);
    writePlace(window.sessionStorage, next.kind === 'steps' ? { id: next.id, step: next.step, folded: fold } : null);
  }, []);

  const goTo = useCallback((href: string) => {
    const target = linkTo(href);
    const hash = target.split('#')[1];
    if (pageOf(target) !== pageOf(window.location.pathname) || (target.includes('?') && !window.location.search)) router.push(target);
    else if (hash && window.location.hash !== `#${hash}`) window.location.hash = hash;
  }, [linkTo, router]);

  const start = useCallback((id: string) => {
    const chosen = guides.find((g) => g.id === id);
    if (!chosen) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    show({ kind: 'steps', id, step: 0 });
    goTo(chosen.start);
  }, [goTo, guides, show]);

  const open = useCallback(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (here.length === 1) show({ kind: 'steps', id: here[0].id, step: 0 });
    else show({ kind: 'menu', done: false });
  }, [here, show]);

  const close = useCallback(() => {
    show({ kind: 'closed' });
    if (opener.current?.isConnected) opener.current.focus();
  }, [show]);

  const keepQuiet = useCallback((next: boolean) => {
    writeQuiet(window.localStorage, next);
    setQuiet(next);
  }, []);

  const wire = useMemo<GuideWire>(() => ({
    open,
    start,
    name: (id) => guides.find((g) => g.id === id)?.name ?? null,
    showing: view.kind !== 'closed' && !folded,
    offering,
  }), [folded, guides, offering, open, start, view.kind]);

  const mayOffer = zeke !== null && quiet === false && view.kind === 'closed' && offerOn !== page && here.length > 0 && !quietPages.includes(page);

  return (
    <GuideContext.Provider value={wire}>
      {children}
      {mayOffer ? <WaitToOffer key={page} onOffer={() => setOfferOn(page)} /> : null}
      {offering && zeke ? (
        <GuideOffer
          name={zeke.name}
          about={here.length === 1 ? here[0].name : here[0].group}
          onShow={open}
          onClose={() => setOfferOn(null)}
          onQuiet={keepQuiet}
        />
      ) : null}
      {view.kind === 'menu' && !folded ? (
        <GuideMenu
          here={here}
          guides={guides}
          done={view.done}
          offers={zeke && quiet !== null ? { name: zeke.name, on: !quiet, set: (on) => keepQuiet(!on) } : null}
          onStart={start}
          onClose={close}
        />
      ) : null}
      {view.kind === 'steps' && guide ? (
        <GuideSteps
          key={guide.id}
          guide={guide}
          at={view.step}
          folded={folded}
          away={pageOf(guide.start) !== page}
          onFold={(fold) => show(view, fold)}
          onStep={(step) => show({ kind: 'steps', id: guide.id, step })}
          onDone={() => show({ kind: 'menu', done: true })}
          onMenu={() => show({ kind: 'menu', done: false })}
          onStart={start}
          onBackToPage={() => goTo(guide.start)}
          onClose={close}
          ask={zeke ? { name: zeke.name, now: (step) => { show(view, true); zeke.ask(`I am following “${guide.name}” and I am at “${step.title}”. What do I do?`); } } : null}
        />
      ) : null}
    </GuideContext.Provider>
  );
}

/** Drawn in the body, above the windows that open over the page (transfer/ui.tsx Modal). Inside the page's frame a window would cover it. */
function OnTop({ children }: { children: ReactNode }) {
  return createPortal(<div className="jd gd-top" data-guide-ui="">{children}</div>, document.body);
}

/* ── The buttons that open it ─────────────────────────────────────────── */

/** The Guide button: same words, same place, every page. */
export function GuideButton({ where = 'bar' }: { where?: 'bar' | 'phone' | 'page' }) {
  const guide = useGuide();
  if (!guide) return null;
  return (
    <button type="button" onClick={guide.open} className={`gd-btn is-${where}`} data-guide-button="" aria-label="Guide: show me the steps">
      <span className="gd-q" aria-hidden="true">?</span>
      <span className="gd-btn-word" aria-hidden="true">Guide</span>
    </button>
  );
}

/** A small question mark beside a title, for the guide of that part. */
export function GuideMark({ id }: { id: string }) {
  const guide = useGuide();
  const name = guide?.name(id);
  if (!guide || !name) return null;
  return (
    <button type="button" onClick={() => guide.start(id)} className="gd-mark" aria-label={`Show me the steps: ${name}`} title={`Show me the steps: ${name}`}>
      <span aria-hidden="true">?</span>
    </button>
  );
}

/* ── The offer ────────────────────────────────────────────────────────── */

const TOUCHES = ['pointerdown', 'keydown', 'input'] as const;

/** Counts the quiet seconds. It draws nothing. */
function WaitToOffer({ onOffer }: { onOffer: () => void }) {
  const offer = useEffectEvent(onOffer);
  useEffect(() => {
    let last = Date.now();
    const touch = () => { last = Date.now(); };
    for (const name of TOUCHES) document.addEventListener(name, touch, { capture: true, passive: true });
    const timer = window.setInterval(() => {
      const visible = document.visibilityState === 'visible';
      if (!visible) touch();
      // An open window, or Zeke's own panel: the person is busy with something that has their full attention.
      const busy = Array.from(document.querySelectorAll('[aria-modal="true"], .fz-panel:not(.is-closed)')).some((el) => el.getClientRects().length > 0 && !el.closest('[inert]'));
      if (offerNow({ now: Date.now(), lastTouch: last, visible, busy })) offer();
    }, 1_000);
    return () => {
      window.clearInterval(timer);
      for (const name of TOUCHES) document.removeEventListener(name, touch, { capture: true });
    };
  }, []);
  return null;
}

function GuideOffer({ name, about, onShow, onClose, onQuiet }: { name: string; about: string; onShow: () => void; onClose: () => void; onQuiet: (quiet: boolean) => void }) {
  const box = useRef<HTMLElement>(null);
  const away = useEffectEvent(onClose);
  // Going on with the page is an answer too: a press anywhere else puts it away.
  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !box.current?.contains(event.target)) away();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, []);
  return (
    <OnTop>
    <aside ref={box} className="gd-offer" aria-label={`${name} offers help`}>
      <span className="gd-face" aria-hidden="true"><Image src="/cinematic/agent-bot-cut.png" alt="" width={80} height={80} /></span>
      <p className="gd-offer-title">Need help?</p>
      <p className="gd-offer-text">I can show you which button to press, one step at a time: <b>{about}</b>.</p>
      <div className="gd-offer-row">
        <button type="button" className="gd-go" onClick={onShow}>Show me</button>
        <button type="button" className="gd-quiet" onClick={onClose}>Close</button>
      </div>
      <label className="gd-tick">
        <input type="checkbox" onChange={(event) => onQuiet(event.target.checked)} />
        Do not show me this again
      </label>
    </aside>
    </OnTop>
  );
}

/* ── The menu of guides ───────────────────────────────────────────────── */

function CardHead({ title, titleId, onFold, onClose }: { title: string; titleId: string; onFold?: () => void; onClose: () => void }) {
  return (
    <div className="gd-head">
      <span className="gd-q" aria-hidden="true">?</span>
      <h2 id={titleId} tabIndex={-1}>{title}</h2>
      {onFold ? <button type="button" className="gd-icon" onClick={onFold} aria-label="Make the guide small" title="Make the guide small"><Minus size={20} aria-hidden="true" /></button> : null}
      <button type="button" className="gd-icon" onClick={onClose} aria-label="Close the guide" title="Close the guide"><X size={20} aria-hidden="true" /></button>
    </div>
  );
}

const stepsWord = (guide: Guide) => `${guide.steps.length} steps`;

function GuideRow({ guide, onStart }: { guide: Guide; onStart: (id: string) => void }) {
  return (
    <li>
      <button type="button" className="gd-row" onClick={() => onStart(guide.id)}>
        <span><b>{guide.name}</b><small>{stepsWord(guide)}</small></span>
        <ArrowRight size={18} aria-hidden="true" />
      </button>
    </li>
  );
}

/** Focus goes to the title when a card opens, so a screen reader starts at its beginning. */
function useFocusOnOpen(id: string) {
  useEffect(() => {
    document.getElementById(id)?.focus({ preventScroll: true });
  }, [id]);
}

function GuideMenu({ here, guides, done, offers, onStart, onClose }: { here: Guide[]; guides: readonly Guide[]; done: boolean; offers: { name: string; on: boolean; set: (on: boolean) => void } | null; onStart: (id: string) => void; onClose: () => void }) {
  const titleId = useId();
  useFocusOnOpen(titleId);
  const others = guidesByGroup(guides.filter((g) => !here.includes(g)));
  return (
    <OnTop>
    <section className="gd-card" aria-labelledby={titleId} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
      <CardHead title={done ? 'You are finished' : 'What do you want to do?'} titleId={titleId} onClose={onClose} />
      <div className="gd-body">
        {done ? <p className="gd-text">That was the last step. Do you want to do something else?</p> : null}
        {here.length > 0 ? (
          <>
            <h3 className="gd-sub">On this page</h3>
            <ul className="gd-rows">{here.map((g) => <GuideRow key={g.id} guide={g} onStart={onStart} />)}</ul>
          </>
        ) : null}
        <h3 className="gd-sub">{here.length > 0 ? 'On other pages' : 'Choose a page'}</h3>
        {others.map((group) => (
          <details key={group.group} className="gd-fold">
            <summary>{group.group}<ChevronDown size={18} aria-hidden="true" /></summary>
            <ul className="gd-rows">{group.guides.map((g) => <GuideRow key={g.id} guide={g} onStart={onStart} />)}</ul>
          </details>
        ))}
        {offers ? (
          <label className="gd-tick is-switch">
            <input type="checkbox" checked={offers.on} onChange={(event) => offers.set(event.target.checked)} />
            {offers.name} offers help when I stop for a while
          </label>
        ) : null}
      </div>
    </section>
    </OnTop>
  );
}

/* ── One step at a time ───────────────────────────────────────────────── */

const LOOK_EVERY_MS = 250;
/** Long enough to see that the press worked, short enough that the next number is there when the eye looks for it. */
const MOVE_ON_AFTER_MS = 450;
const TOP_BAR = 84;

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Brings the thing into the free part of the screen. True when it was already there. */
function bringIntoView(el: Element, card: HTMLElement | null): boolean {
  const box = el.getBoundingClientRect();
  // On a phone, and for a row as wide as the page, the card hides what is beside it: the thing goes above the card.
  const main = document.querySelector('main')?.getBoundingClientRect().left ?? 0;
  const above = window.innerWidth < 768 || (box.left < main + 392 && box.right > window.innerWidth - 392);
  const sheet = card && above ? card.getBoundingClientRect().top - 12 : window.innerHeight - 24;
  if (box.top >= TOP_BAR && box.bottom <= sheet) return true;
  if (el.closest('[aria-modal="true"]')) el.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' });
  else window.scrollBy({ top: box.top - TOP_BAR - 28, behavior: calm() ? 'auto' : 'smooth' });
  return false;
}

type StepsProps = {
  guide: Guide;
  at: number;
  folded: boolean;
  /** The person is on another page than the one the guide starts on. */
  away: boolean;
  onFold: (folded: boolean) => void;
  onStep: (step: number) => void;
  onDone: () => void;
  onMenu: () => void;
  onStart: (id: string) => void;
  onBackToPage: () => void;
  onClose: () => void;
  ask: { name: string; now: (step: GuideStep) => void } | null;
};

function GuideSteps({ guide, at, folded, away, onFold, onStep, onDone, onMenu, onStart, onBackToPage, onClose, ask }: StepsProps) {
  const titleId = useId();
  const card = useRef<HTMLElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const targets = useRef<Array<Element | null>>([]);
  /** The steps whose thing is on the page now, as "0,2,3". Changed only when the answer changes. */
  const [present, setPresent] = useState('');
  /** Whether the page was looked at since this step opened: until then nothing is said to be missing. */
  const [looked, setLooked] = useState(-1);
  /** This step's button is there but cannot be pressed yet. */
  const [off, setOff] = useState(false);
  /** This step is in a window over the page. */
  const [inWindow, setInWindow] = useState(false);
  const step = guide.steps[at];
  const last = at === guide.steps.length - 1;
  const found = present.split(',').includes(String(at));
  useFocusOnOpen(titleId);

  // The card covers the lower part of the page, so the page gets room to scroll above it. It stands on the bar at the bottom,
  // which is the tab bar on most pages and a taller one with a button while paying.
  useEffect(() => {
    if (folded) return;
    document.body.classList.add('gd-open');
    return () => document.body.classList.remove('gd-open');
  }, [folded]);

  // Look for this step's thing and the next ones. One number for one thing: this step's wins, then the earliest.
  useEffect(() => {
    if (folded) return;
    // A page that is still opening, or getting its room below, may have nowhere to scroll yet: so a few times, then it is the person's.
    let tries = 5;
    const look = () => {
      const seen = new Set<Element>();
      const all = guide.steps.map((s, i) => (i < at ? null : findStep(s, i === at)));
      targets.current = all.map((el) => {
        if (!el || seen.has(el)) return null;
        seen.add(el);
        return el;
      });
      setPresent(targets.current.flatMap((el, i) => (el ? [i] : [])).join(','));
      setLooked(at);
      const now = targets.current[at];
      setOff(Boolean(now?.matches(':disabled, [aria-disabled="true"]')));
      setInWindow(Boolean(now?.closest('[aria-modal="true"]')));
      if (now && tries > 0) tries = bringIntoView(now, card.current) ? 0 : tries - 1;
    };
    const first = window.setTimeout(look, 60);
    const timer = window.setInterval(look, LOOK_EVERY_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [at, folded, guide]);

  // The numbers follow their buttons while the page scrolls. Written straight to the elements, never through React.
  useEffect(() => {
    if (folded) return;
    let frame = 0;
    const follow = () => {
      for (const mark of layer.current?.querySelectorAll<HTMLElement>('[data-at]') ?? []) {
        const el = targets.current[Number(mark.dataset.at)];
        const box = el?.getBoundingClientRect();
        if (!el || !box || box.width === 0) {
          mark.style.visibility = 'hidden';
          continue;
        }
        // Inside the page it slides under the top bar with its button. In a window, the menu or the bar itself it stays on top.
        const inPage = el.closest('main') !== null && el.closest('[aria-modal="true"]') === null;
        mark.style.visibility = 'visible';
        mark.style.zIndex = inPage ? '10' : '88';
        mark.style.transform = `translate(${Math.round(box.left)}px, ${Math.round(box.top)}px)`;
        if (mark.dataset.ring !== undefined) {
          mark.style.width = `${Math.round(box.width)}px`;
          mark.style.height = `${Math.round(box.height)}px`;
          mark.style.borderRadius = getComputedStyle(el).borderRadius;
          stepAside(box);
        }
        // The number of a button or a box stands in front of it, so it never hides the label above. A larger part has it on its corner.
        const small = box.height < 90;
        const title = /^H[1-4]$/.test(el.tagName);
        mark.dataset.beside = small ? 'yes' : 'no';
        mark.style.setProperty('--gd-in', `${Math.max((mark.dataset.ring !== undefined ? -32 : -21) - (title ? 14 : 0), 4 - Math.round(box.left))}px`);
        mark.style.setProperty('--gd-mid', `${Math.round(box.height / 2)}px`);
      }
      frame = window.requestAnimationFrame(follow);
    };
    // The card stands on the side where it hides less of the thing it is about, and moves only when that changes.
    const stepAside = (box: DOMRect) => {
      const panel = card.current;
      if (!panel || window.innerWidth < 768) return;
      const own = panel.getBoundingClientRect();
      if (box.bottom < own.top - 8 || box.top > own.bottom + 8) return;
      const hidden = (left: number) => Math.max(0, Math.min(box.right, left + own.width) - Math.max(box.left, left));
      const main = document.querySelector('main')?.getBoundingClientRect().left ?? 0;
      const onLeft = panel.dataset.side === 'left';
      const other = onLeft ? window.innerWidth - own.width - 20 : main + 20;
      if (hidden(own.left) > hidden(other)) panel.dataset.side = onLeft ? 'right' : 'left';
    };
    frame = window.requestAnimationFrame(follow);
    return () => window.cancelAnimationFrame(frame);
  }, [folded, present, at, inWindow]);

  // Pressing the right button is the step done.
  const moveOn = useEffectEvent(() => onStep(at + 1));
  const canMoveOn = Boolean(step.press) && !last && !folded;
  useEffect(() => {
    if (!canMoveOn) return;
    let timer = 0;
    const onClick = (event: MouseEvent) => {
      const el = targets.current[at];
      if (!el || el.tagName === 'SUMMARY' || !(event.target instanceof Node) || !el.contains(event.target)) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => moveOn(), MOVE_ON_AFTER_MS);
    };
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.clearTimeout(timer);
    };
  }, [at, canMoveOn]);

  if (folded) {
    return (
      <OnTop>
        <button type="button" className="gd-pill" onClick={() => onFold(false)}>
          <span className="gd-q" aria-hidden="true">{at + 1}</span>
          <span>Back to the guide<small>{guide.name}</small></span>
        </button>
      </OnTop>
    );
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    onClose();
  };
  const missing = looked === at && !found && !step.away && (step.press || step.field || step.look);

  const numbers = (
      <div ref={layer} aria-hidden="true" data-guide-ui="">
        {present === '' ? null : present.split(',').map(Number).map((i) => (
          i === at
            ? <span key={`ring-${i}`} data-at={i} data-ring="" className="gd-ring"><b className="gd-num is-now">{i + 1}</b></span>
            : <span key={i} data-at={i} className="gd-spot"><b className="gd-num">{i + 1}</b></span>
        ))}
      </div>
  );

  return (
    <>
      {/* In the page the numbers slide under the top bar with their buttons. In a window they belong on top of it. */}
      {inWindow ? <OnTop>{numbers}</OnTop> : numbers}
      <OnTop>
      <section ref={card} className="gd-card" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <CardHead title={guide.name} titleId={titleId} onFold={() => onFold(true)} onClose={onClose} />
        <ol className="gd-dots" aria-label="Steps">
          {guide.steps.map((s, i) => (
            <li key={s.title}>
              <button type="button" onClick={() => onStep(i)} aria-current={i === at ? 'step' : undefined} aria-label={`Step ${i + 1}: ${s.title}`} className={i < at ? 'is-done' : i === at ? 'is-now' : ''}>
                {i < at ? <Check size={16} strokeWidth={3} aria-hidden="true" /> : i + 1}
              </button>
            </li>
          ))}
        </ol>
        <div className="gd-body" aria-live="polite">
          <p className="gd-count">Step {at + 1} of {guide.steps.length}</p>
          <h3 className="gd-title">{step.title}</h3>
          <p className="gd-text">{step.body}</p>
          {step.example ? <p className="gd-example">For example <b>{step.example}</b></p> : null}
          {step.away ? <p className="gd-note"><ExternalLink size={18} aria-hidden="true" />You do this outside this page. Come back here after.</p> : null}
          {missing ? (
            <div className="gd-note is-wait">
              <p>
                {away ? 'This step is on another page.' : <>It is not on the page yet. {step.missing?.text ?? (at === 0 ? 'The page may still be opening. Wait a moment.' : 'Finish the step before this one first.')}</>}
              </p>
              {away ? <button type="button" className="gd-link" onClick={onBackToPage}>Take me there</button>
                : step.missing?.guide ? <button type="button" className="gd-link" onClick={() => onStart(step.missing?.guide as string)}>Show me that first</button> : null}
            </div>
          ) : null}
          {found && off ? <p className="gd-note is-wait">This button does not work yet. {at === 0 ? step.missing?.text : 'Finish the step before this one first.'}</p> : null}
          {found ? (
            <button type="button" className="gd-link" onClick={() => { const el = targets.current[at]; if (el) bringIntoView(el, card.current); layer.current?.querySelector('.gd-ring')?.animate?.(calm() ? [] : [{ scale: 1 }, { scale: 1.05 }, { scale: 1 }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' }); }}>
              <MousePointerClick size={18} aria-hidden="true" />Show me where
            </button>
          ) : null}
        </div>
        <div className="gd-foot">
          <button type="button" className="gd-quiet" disabled={at === 0} onClick={() => onStep(at - 1)}><ArrowLeft size={18} aria-hidden="true" />Back</button>
          <button type="button" className="gd-go" onClick={() => (last ? onDone() : onStep(at + 1))}>{last ? 'I am finished' : 'Next step'}{last ? <Check size={18} aria-hidden="true" /> : <ArrowRight size={18} aria-hidden="true" />}</button>
        </div>
        <div className="gd-more">
          {ask ? <button type="button" className="gd-link" onClick={() => ask.now(step)}>Ask {ask.name}</button> : null}
          <button type="button" className="gd-link" onClick={onMenu}><ListChecks size={18} aria-hidden="true" />All guides</button>
        </div>
      </section>
      </OnTop>
    </>
  );
}

/** The page a person is on, for a provider that has nothing to change about it. */
export function useHere(): string {
  return pageOf(usePathname() ?? '/');
}
