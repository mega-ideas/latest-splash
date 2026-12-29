/**
 * Finds, on the page as it is now, the thing a step is about: a button by the words on it, a box by its label, or a part of the page.
 * It only looks. It never presses, fills in or reads what somebody typed.
 */
import type { GuideStep } from '../../content/guides.ts';

const clean = (text: string | null | undefined): string => (text ?? '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();

/** 2 when the words are all there is, 1 when they come first and end as a word ("Approve" is in "Approve the payment", not in "Approved"). */
export function wordsMatch(text: string | null | undefined, words: string): 0 | 1 | 2 {
  const t = clean(text);
  const w = clean(words);
  if (!t || !w) return 0;
  if (t === w) return 2;
  return t.startsWith(w) && !/[\p{L}\p{N}]/u.test(t.charAt(w.length)) ? 1 : 0;
}

const PRESSABLE = 'button, a[href], summary, [role="tab"], [role="radio"], [role="button"], label';
/** The guide itself and Zeke's own panel are never the answer. */
const NOT_HERE = '[data-guide-ui], .fz-panel, .fz-dock';

const shown = (el: Element): boolean => el.getClientRects().length > 0 && !el.closest('[inert]') && getComputedStyle(el).visibility !== 'hidden';

/** The thing itself, or, when it sits in a folded part of the page, the title that opens that part. */
function orItsFold(el: Element): Element | null {
  if (el.closest(NOT_HERE)) return null;
  if (shown(el)) return el;
  const fold = el.closest('details:not([open])')?.querySelector(':scope > summary');
  return fold && shown(fold) ? fold : null;
}

/** The words on a thing with a space between its parts: a box with a title and a description reads "Get paid Send an invoice". */
function textOf(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  return Array.from(node.childNodes, textOf).join(' ');
}

/** A box whose title is these words, whatever stands before it ("0 to review"). */
const hasTitle = (el: Element, words: string): boolean => Array.from(el.querySelectorAll('*')).some((part) => wordsMatch(part.textContent, words) === 2);

/** Where to look, nearest first: an open window, the page, then the menu and the top bar. */
function rooms(): Element[] {
  const windows = Array.from(document.querySelectorAll('[aria-modal="true"]')).filter(shown);
  const main = document.querySelector('main');
  return [...windows, ...(main ? [main] : []), document.body];
}

function pressable(words: string): Element | null {
  for (const room of rooms()) {
    let second: Element | null = null;
    for (const el of room.querySelectorAll(PRESSABLE)) {
      const match = Math.max(wordsMatch(textOf(el), words), wordsMatch(el.getAttribute('aria-label'), words)) || (hasTitle(el, words) ? 1 : 0);
      if (match === 0) continue;
      const at = orItsFold(el);
      if (at && match === 2) return at;
      if (at) second ??= at;
    }
    if (second) return second;
  }
  return null;
}

function box(label: string): Element | null {
  for (const room of rooms()) {
    for (const el of room.querySelectorAll('label')) {
      if (wordsMatch(textOf(el), label) === 0) continue;
      const control = el.control ?? (el.htmlFor ? document.getElementById(el.htmlFor) : null);
      const at = control && orItsFold(control);
      if (at) return at;
    }
    for (const el of room.querySelectorAll('input, textarea, select, [role="radiogroup"], [role="group"], fieldset')) {
      if (wordsMatch(el.getAttribute('aria-label'), label) === 0 && wordsMatch(el.querySelector(':scope > legend')?.textContent, label) === 0) continue;
      const at = orItsFold(el);
      if (at) return at;
    }
  }
  return null;
}

/** A title stands for the box it is the title of, when that box is small enough to see at once. */
function wholePart(el: Element): Element {
  if (!/^H[1-4]$/.test(el.tagName)) return el;
  const part = el.closest('section, article, aside, details');
  const height = part?.getBoundingClientRect().height ?? 0;
  return part && height > 0 && height < window.innerHeight * 0.7 ? part : el;
}

/** "The title of the page" is a place for the step a person is at. For a later step it would put a number where nothing is yet. */
const ANYWHERE = /^#(dashboard|staff)-content/;

export function findStep(step: GuideStep, current = true): Element | null {
  for (const words of step.press ?? []) {
    const at = pressable(words);
    if (at) return at;
  }
  if (step.field) {
    const at = box(step.field);
    if (at) return at;
  }
  for (const selector of step.look ?? []) {
    if (!current && ANYWHERE.test(selector)) continue;
    for (const el of document.querySelectorAll(selector)) {
      const at = orItsFold(el);
      if (at) return at === el ? wholePart(el) : at;
    }
  }
  return null;
}
