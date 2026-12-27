'use client';

import { useRef, useState, type CSSProperties } from 'react';

import { ChevronDown } from 'lucide-react';

import { ContactButton } from './Bits';
import { useArrive } from './useNow';
import Zeke from './Zeke';

import '@/styles/jade-ask.css';

/** `short` is the answer in one sentence, taken out of `a`: it stands large, the rest of `a` under it. */
export type Question = { q: string; short: string; a: string };

const ROW = 3;
/** An answer with a list in it, as the price list has, is set as one: what comes before, a line for each, and what comes after. */
function Answer({ text }: { text: string }) {
  const parts = text.split(' · ');
  if (parts.length < 2) return <div><span>{tie(text)}</span></div>;
  const cut = parts[0].lastIndexOf(': ') + 1;
  const [last, ...after] = parts[parts.length - 1].split(/\. (?=[A-Z])/);
  return (
    <div>
      {cut ? <span>{tie(parts[0].slice(0, cut))}</span> : null}
      <ul>
        {[parts[0].slice(cut).trim(), ...parts.slice(1, -1), last].map((p) => <li key={p}>{p}</li>)}
      </ul>
      <span>{tie(after.join('. '))}</span>
    </div>
  );
}
/** A number stays on the line of what it counts. */
const tie = (s: string) => s.replace(/(\d) (?=US)/g, '$1\u00a0');
/** Where Zeke looks when a sheet is picked: along its face, to the column, and up or down to the strip. */
const look = (k: number | null) => (k === null ? [3, 0] : [2 + (k % ROW) * 3, k < ROW ? -4 : 5]);

/**
 * Questions, answered on paper (Sky, 26 Dec 2026): Zeke prints two strips of
 * folding paper, and every sheet is one question with its short answer in large type.
 * They unfold when they come into view, and his eyes follow. After that
 * nothing has to be opened; the sheet under the pointer stands up straight, and
 * Zeke looks at it.
 */
export default function AskPaper({ faq }: { faq: Question[] }) {
  const root = useRef<HTMLElement>(null);
  const out = useArrive(root);
  const [on, setOn] = useState<number | null>(null);
  /** On a phone the sheets are folded: the question and its short answer. A tap unfolds the rest of one. */
  const [open, setOpen] = useState(0);
  return (
    <section id="faq" ref={root} className="jln-sec jla" data-out={out || undefined} aria-labelledby="faq-h">
      <div className="jl-wrap jla-in">
        <div className="jla-side">
          <h2 id="faq-h" className="jl-h2">
            Zeke <em>answers</em>
          </h2>
          <p className="jla-who">
            <b>Zeke, Splashz AI</b>
            I draft payments from your invoices. A person on your team approves them.
          </p>
          <div className="jla-zeke" data-nod={on === null ? undefined : on % 2 ? 'b' : 'a'}>
            <Zeke look={look(on)} />
          </div>
          <p className="jla-unsure">
            Still unsure? <ContactButton className="jl-link">Talk to us</ContactButton>.
          </p>
        </div>
        <div className="jla-press">
          <i className="jla-machine" aria-hidden />
          <div className="jla-roll">
            <div className="jla-paper" onPointerLeave={() => setOn(null)}>
              {[0, 1].map((row) => (
                <dl key={row} className="jla-strip">
                  {faq.slice(row * ROW, (row + 1) * ROW).map((f, i) => {
                    const k = row * ROW + i;
                    return (
                      <div key={f.q} className="jla-fold" data-on={on === k || undefined} data-open={open === k || undefined} style={{ '--n': k } as CSSProperties} onPointerEnter={(e) => e.pointerType === 'mouse' && setOn(k)}>
                        <dt>
                          {f.q}
                          <button type="button" className="jla-more" aria-expanded={open === k} aria-label={`More: ${f.q}`} onClick={() => setOpen((v) => (v === k ? -1 : k))}>
                            <ChevronDown size={20} strokeWidth={2.6} aria-hidden />
                          </button>
                        </dt>
                        <dd>
                          <b>{f.short}</b>{' '}
                          <Answer text={f.a.replace(f.short, '').trim()} />
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
