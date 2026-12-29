'use client';

import { useState } from 'react';
import { CircleAlert, Loader2 } from 'lucide-react';

import { DECLINE_REASON_MIN, REASON_MAX } from '@/lib/limits/rules';
import { CHECK_METHODS } from '@/lib/wallet/lost-key-words';

type Choice = 'approve' | 'refuse';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--jd-teal)]';
const FIELD = 'mt-1.5 w-full rounded-lg border border-[var(--jd-sub)] bg-white px-3 py-2 text-base leading-6 text-[var(--jd-ink)] focus:border-[var(--jd-teal)] focus:outline-none focus:ring-2 focus:ring-[var(--jd-shadow)] sm:text-sm';

/** "video_call: what I saw" as staff read it. */
export function howWords(how: string): string {
  const method = CHECK_METHODS.find((m) => how.startsWith(`${m.code}: `));
  return method ? `${method.label}. ${how.slice(method.code.length + 2)}` : how;
}

export function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="font-bold text-[var(--jd-sub)]">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

/**
 * Is it really them? The one decision staff make about somebody who lost a key or their codes: yes with how they made
 * sure, or no with what did not fit. The words stay on record with their login.
 */
export default function IdentityDecision({ name, who, url, undecided, askNumber = false, words, onDecided }: {
  /** Of the fields on this card, so each label finds its own. */
  name: string;
  who: string;
  url: string;
  /** Nobody looked yet. After a yes it can still be stopped. */
  undecided: boolean;
  /** The person reads a number from their own screen, and there is no yes without it. */
  askNumber?: boolean;
  words: Record<Choice, string>;
  onDecided: (words: string | null) => Promise<void>;
}) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const [method, setMethod] = useState('');
  const [number, setNumber] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [here, setHere] = useState<string | null>(null);
  const short = reason.replace(/\s+/g, ' ').trim().length < DECLINE_REASON_MIN;
  const incomplete = choice === 'approve' && (!method || (askNumber && number.replace(/\D/g, '').length !== 8));
  const choices: Choice[] = undecided ? ['approve', 'refuse'] : ['refuse'];

  async function send() {
    if (!choice) return;
    setBusy(true);
    setHere(null);
    try {
      const response = await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: choice, method: method || null, reason, ...(askNumber ? { number } : {}) }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) setHere(body.error ?? 'The decision was not saved. Nothing was changed.');
      const saved = response.ok ? words[choice] : null;
      if (saved) {
        // The card stays while the request goes on, and what was typed belongs to the decision that is made.
        setChoice(null);
        setMethod('');
        setNumber('');
        setReason('');
      }
      await onDecided(saved);
    } catch {
      setHere('Could not reach Splashz. Refresh the list to see where this stands.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 border-t border-[var(--jd-line)] px-5 py-4">
      <div role="group" aria-label={`Decision for ${who}`} className="flex flex-wrap gap-2">
        {choices.map((value) => (
          <button key={value} type="button" aria-pressed={choice === value} onClick={() => setChoice(choice === value ? null : value)} className={`min-h-11 rounded-lg border px-4 text-[13px] font-bold ${FOCUS} ${choice === value ? 'border-[var(--jd-teal)] bg-[var(--jd-teal-deep)] text-white' : 'border-[var(--jd-line)] bg-white text-[var(--jd-ink)] hover:bg-[var(--jd-mint-bg)]'}`}>
            {value === 'approve' ? 'It is them' : undecided ? 'I am not sure' : 'Stop this request'}
          </button>
        ))}
      </div>
      {choice ? (
        <>
          {choice === 'approve' ? (
            <div className={askNumber ? 'grid gap-3 sm:grid-cols-2' : undefined}>
              <div>
                <label htmlFor={`${name}-method`} className="text-[13px] font-bold text-[var(--jd-ink)]">How did you make sure?</label>
                <select id={`${name}-method`} value={method} onChange={(e) => setMethod(e.target.value)} className={`${FIELD} min-h-11`}>
                  <option value="">Choose one</option>
                  {CHECK_METHODS.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}
                </select>
              </div>
              {askNumber ? (
                <div>
                  <label htmlFor={`${name}-number`} className="text-[13px] font-bold text-[var(--jd-ink)]">Request number they read to you</label>
                  <input id={`${name}-number`} value={number} onChange={(e) => setNumber(e.target.value)} inputMode="numeric" autoComplete="off" maxLength={11} placeholder="0000 0000" className={`${FIELD} min-h-11 tabular-nums`} />
                </div>
              ) : null}
            </div>
          ) : null}
          <div>
            <label htmlFor={`${name}-reason`} className="text-[13px] font-bold text-[var(--jd-ink)]">{choice === 'approve' ? 'What did you see?' : 'What did not fit?'}</label>
            <textarea id={`${name}-reason`} aria-describedby={`${name}-help`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={REASON_MAX} className={`${FIELD} min-h-24`} />
            <p id={`${name}-help`} className="mt-1 text-[13px] text-[var(--jd-sub)]">At least {DECLINE_REASON_MIN} characters. Kept on record with your login. The business never sees it.</p>
          </div>
          <div className="flex justify-end">
            <button type="button" disabled={busy || short || incomplete} onClick={() => void send()} className={`dash-btn ja-btn-sm ${choice === 'approve' ? '' : 'ja-btn-danger'}`}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {choice === 'approve' ? 'Save: it is them' : 'Close the request'}
            </button>
          </div>
        </>
      ) : null}
      {here ? (
        <p role="alert" className="flex items-start gap-2 rounded-lg bg-[var(--error-bg)] px-3 py-2 text-[13px] font-semibold text-[var(--error)]">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{here}</span>
        </p>
      ) : null}
    </div>
  );
}
