'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, ChevronDown, Copy } from 'lucide-react';

import { ASK, ASK_MAX, askCountries, askEmail, askErrors, countryName, type AskFields, type AskKind } from '@/lib/landing/ask';
import { Modal } from './Bits';
import PartnerScene from './PartnerScene';
import BuilderScene from './BuilderScene';
import Zeke from './Zeke';

/** The same event as ContactButton (jade/Bits), with what the visitor came for. A plain ContactButton opens "Talk to us". */
const OPEN = 'jl:contact';
type Door = { kind: AskKind; about?: string };

export function AskButton({ kind, about, className, children }: Door & { className?: string; children: ReactNode }) {
  return (
    <button type="button" className={className} onClick={() => window.dispatchEvent(new CustomEvent<Door>(OPEN, { detail: { kind, about } }))}>
      {children}
    </button>
  );
}

const KINDS: AskKind[] = ['builder', 'partner', 'talk'];
const EMPTY: AskFields = { name: '', email: '', company: '', country: '', about: '', website: '', message: '' };

function Field({ label, error, wide, children }: { label: string; error?: string; wide?: boolean; children: (id: string, describedBy?: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="jln-field" data-wide={wide || undefined} data-bad={!!error || undefined}>
      <label htmlFor={id}>{label}</label>
      {children(id, error ? `${id}-e` : undefined)}
      {error ? (
        <p id={`${id}-e`} className="jln-field-err">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type Step = 'write' | 'sending' | 'failed' | 'busy' | 'sent';

/** One form for builders, partners and questions. It goes straight to our inbox (app/api/ask); the visitor never leaves the page. */
export default function AskModal({ supportEmail }: { supportEmail: string }) {
  const [door, setDoor] = useState<AskKind | null>(null);
  const [f, setF] = useState<AskFields>(EMPTY);
  const [bad, setBad] = useState<ReturnType<typeof askErrors>>({});
  const [step, setStep] = useState<Step>('write');
  const trap = useRef<HTMLInputElement>(null);
  /** Counts the openings, so an answer that comes back late cannot change a form opened after it. */
  const opening = useRef(0);
  const done = useRef(false);
  const [copied, setCopied] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const doneBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (step === 'sent') doneBtn.current?.focus();
  }, [step]);

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<Door | null>).detail;
      setDoor(d?.kind ?? 'talk');
      const again = done.current;
      setF((was) => ({ ...was, about: d?.about ?? '', message: again ? '' : was.message }));
      done.current = false;
      opening.current += 1;
      setBad({});
      setStep('write');
      setCopied(false);
    };
    window.addEventListener(OPEN, on);
    return () => window.removeEventListener(OPEN, on);
  }, []);
  if (!door) return null;

  const a = ASK[door];
  const mail = askEmail(door, f);
  const set = (k: keyof AskFields) => (e: { target: { value: string } }) => {
    const v = e.target.value;
    setF((was) => ({ ...was, [k]: v }));
    if (bad[k]) setBad((was) => ({ ...was, [k]: undefined }));
  };
  const turn = (k: AskKind) => {
    setDoor(k);
    setF((was) => ({ ...was, about: '' }));
    setBad({});
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (step === 'sending') return;
    const show = (errs: ReturnType<typeof askErrors>) => {
      setBad(errs);
      const first = Object.keys(EMPTY).find((k) => errs[k as keyof AskFields]);
      if (first) form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return !!first;
    };
    if (show(askErrors(f))) return;
    const mine = opening.current;
    const now = (next: Step) => {
      if (opening.current === mine) setStep(next);
    };
    setStep('sending');
    try {
      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...f, kind: door, fax: trap.current?.value ?? '' }),
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) {
        if (opening.current === mine) done.current = true;
        return now('sent');
      }
      if (res.status === 429) return now('busy');
      const errs = res.status === 400 ? ((await res.json().catch(() => null)) as { errors?: ReturnType<typeof askErrors> } | null)?.errors : null;
      now(errs && show(errs) ? 'write' : 'failed');
    } catch {
      now('failed');
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`To: ${supportEmail}\nSubject: ${mail.subject}\n\n${mail.body}`);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  const { near, rest } = askCountries();
  const plain = (k: 'name' | 'email' | 'company' | 'website', label: string, more: Record<string, string>) => (
    <Field label={label} error={bad[k]}>
      {(id, by) => <input id={id} name={k} value={f[k]} onChange={set(k)} aria-invalid={!!bad[k]} aria-describedby={by} maxLength={ASK_MAX[k]} {...more} />}
    </Field>
  );

  return (
    <Modal title={step === 'sent' ? 'Sent. Thank you.' : a.title} className="jln-askbox" onClose={() => setDoor(null)}>
      <div className="jln-askbox-side" data-kind={door} aria-hidden>
        <div className="jln-askbox-art">{door === 'partner' ? <PartnerScene /> : door === 'builder' ? <BuilderScene /> : <Zeke />}</div>
        <p>{a.lead}</p>
      </div>
      {step === 'sent' ? (
        <div className="jln-askbox-main">
          <p>
            Your message is with our team. A person will write back to <b>{f.email.trim()}</b>.
          </p>
          <div className="jln-mail">
            <b>{f.about}</b>
            <pre>{[`${f.company.trim()}, ${countryName(f.country)}`, f.message.trim()].join('\n\n')}</pre>
          </div>
          <div className="jln-askbox-foot">
            <button ref={doneBtn} type="button" className="jl-btn jl-btn-gold" onClick={() => setDoor(null)}>
              <Check size={18} aria-hidden /> Done
            </button>
          </div>
        </div>
      ) : (
        <form ref={form} className="jln-askbox-main" onSubmit={submit} noValidate>
          <div className="jln-doors" role="group" aria-label="I am writing as">
            {KINDS.map((k) => (
              <button key={k} type="button" aria-pressed={door === k} onClick={() => turn(k)}>
                {ASK[k].tab}
              </button>
            ))}
          </div>
          <div className="jln-fields">
            {plain('name', 'Your name', { autoComplete: 'name' })}
            {plain('email', 'Work email', { type: 'email', autoComplete: 'email', inputMode: 'email' })}
            {plain('company', 'Company', { autoComplete: 'organization' })}
            <Field label="Country" error={bad.country}>
              {(id, by) => (
                <span className="jln-pick">
                  <select id={id} name="country" value={f.country} onChange={set('country')} aria-invalid={!!bad.country} aria-describedby={by}>
                    <option value="">Pick one</option>
                    <optgroup label="Common choices">
                      {near.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="All countries">
                      {rest.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.name}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                  <ChevronDown size={18} aria-hidden />
                </span>
              )}
            </Field>
            <Field label={a.pick} error={bad.about} wide={door === 'talk'}>
              {(id, by) => (
                <span className="jln-pick">
                  <select id={id} name="about" value={f.about} onChange={set('about')} aria-invalid={!!bad.about} aria-describedby={by}>
                    <option value="">Pick one</option>
                    {a.options.map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                  <ChevronDown size={18} aria-hidden />
                </span>
              )}
            </Field>
            {door === 'talk' ? null : plain('website', 'Website (optional)', { inputMode: 'url', autoComplete: 'url' })}
            <Field label="Message" error={bad.message} wide>
              {(id, by) => (
                <>
                  <small id={`${id}-h`}>{a.hint}</small>
                  <textarea id={id} name="message" rows={3} value={f.message} onChange={set('message')} maxLength={ASK_MAX.message} aria-invalid={!!bad.message} aria-describedby={[`${id}-h`, by].filter(Boolean).join(' ')} />
                </>
              )}
            </Field>
          </div>
          {/* A trap for bots: nobody sees it, and a filled one is sent nowhere. */}
          <input ref={trap} type="text" name="fax" className="jln-trap" tabIndex={-1} autoComplete="off" aria-hidden defaultValue="" />
          {step === 'failed' || step === 'busy' ? (
            <div className="jln-askbox-oops" role="alert">
              <p>
                {step === 'busy' ? 'Too many messages from this network. Try again in an hour' : 'It did not go through. Try again'}, or write to <a href={`mailto:${supportEmail}`}>{supportEmail}</a>.
              </p>
              <button type="button" onClick={copy}>
                {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />} {copied ? 'Copied' : 'Copy what I wrote'}
              </button>
            </div>
          ) : null}
          <div className="jln-askbox-foot">
            <button type="submit" className="jl-btn jl-btn-gold" aria-disabled={step === 'sending'}>
              {step === 'sending' ? (
                'Sending'
              ) : (
                <>
                  Send <ArrowRight size={18} aria-hidden />
                </>
              )}
            </button>
            <p>
              It goes straight to our team, and we use it only to answer you (<Link href="/privacy-policy">privacy</Link>). Splashz is not available to US persons.
            </p>
          </div>
        </form>
      )}
    </Modal>
  );
}
