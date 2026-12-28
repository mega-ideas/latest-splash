'use client';

import { Field, SelectInput, TextInput } from '@/components/transfer/ui';
import { DECLARATION_NOTE_MAX, DECLARATION_OTHER_NOTE_MIN, FUNDING_SOURCE_OPTIONS } from '@/lib/funding/declaration';

export type DeclarationValue = { sourceOfFunds: string; note: string; ownFunds: boolean };
export const EMPTY_DECLARATION: DeclarationValue = { sourceOfFunds: '', note: '', ownFunds: false };

/** Whether the declaration can be sent: a source, the business's own money, and a few words for "Other". */
export function declarationReady(v: DeclarationValue): boolean {
  if (!v.ownFunds || !FUNDING_SOURCE_OPTIONS.some((o) => o.code === v.sourceOfFunds)) return false;
  return v.sourceOfFunds !== 'other' || v.note.trim().length >= DECLARATION_OTHER_NOTE_MIN;
}

/** What the routes take as `declaration`. */
export function declarationBody(v: DeclarationValue) {
  return { sourceOfFunds: v.sourceOfFunds, note: v.note.trim() || undefined, ownFunds: v.ownFunds };
}

/**
 * Where this money is from. Asked on every top-up and kept with it. The
 * business says it once, in its own name; nothing here is pre-ticked.
 */
export function DeclarationFields({ id, business, value, onChange }: { id: string; business: string | null; value: DeclarationValue; onChange: (next: DeclarationValue) => void }) {
  const other = value.sourceOfFunds === 'other';
  return (
    <fieldset className="space-y-3">
      <legend className="sr-only">Where this money is from</legend>
      <Field label="Where is this money from?" htmlFor={`${id}-source`}>
        <SelectInput id={`${id}-source`} value={value.sourceOfFunds} onChange={(e) => onChange({ ...value, sourceOfFunds: e.target.value })}>
          <option value="">Choose one</option>
          {FUNDING_SOURCE_OPTIONS.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
        </SelectInput>
      </Field>
      {other || value.note ? (
        <Field label={other ? 'Say where it is from' : 'Note'} hint={other ? 'A few words' : 'Optional'} htmlFor={`${id}-note`}>
          <TextInput id={`${id}-note`} value={value.note} maxLength={DECLARATION_NOTE_MAX} onChange={(e) => onChange({ ...value, note: e.target.value })} autoComplete="off" />
        </Field>
      ) : null}
      <label htmlFor={`${id}-own`} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-[var(--mint-slab)] bg-white p-3 text-[13px] leading-5 text-[var(--ink-text)]">
        <input id={`${id}-own`} type="checkbox" checked={value.ownFunds} onChange={(e) => onChange({ ...value, ownFunds: e.target.checked })} className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--teal-base)]" />
        <span><strong>This money belongs to {business ?? 'our business'}.</strong> We are sending it from our own account or wallet.</span>
      </label>
    </fieldset>
  );
}
