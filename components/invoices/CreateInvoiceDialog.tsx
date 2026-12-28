'use client';

/**
 * Create an invoice (Get paid, v2 brief 5.8; Jade handoff 19 Dec 2026). The
 * fields are the ones the form always had; the Jade page walks them in the
 * page, in three steps: the details, a preview of what the payer sees, and
 * the pay link ready to copy the moment the invoice exists.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, Copy, ExternalLink, FileText, Loader2, Lock, Pencil, Plus, QrCode } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';

import JadeStepper from '@/components/dashboard/JadeStepper';
import { cn } from '@/lib/utils';
import { ACTIVE_USD_CORRIDORS } from '@/lib/fx/corridors';
import { INVOICE_STATUS_LABEL } from '@/lib/invoices/status';
import type { InvoiceRecord } from '@/lib/server/operations';

type Form = { issuerOrg: string; payerOrgName: string; payerOrgEmail: string; amountUsd: string; targetCurrency: string; dueDate: string; memo: string };
type Errors = Partial<Record<keyof Form, string>>;

const STEPS = ['Details', 'Preview', 'Share the link'] as const;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dayLabel(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
}

function inDays(n: number): string {
  return new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
}

function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || 'IN';
}

function validate(form: Form): Errors {
  const e: Errors = {};
  if (form.issuerOrg.trim().length < 2) e.issuerOrg = 'Enter the name your payer knows you by.';
  if (form.payerOrgName.trim().length < 2) e.payerOrgName = 'Enter who is paying.';
  if (form.payerOrgEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.payerOrgEmail)) e.payerOrgEmail = 'That email address does not look right.';
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(form.amountUsd) || !/[1-9]/.test(form.amountUsd)) e.amountUsd = 'Enter an amount above zero with at most two decimals, like 1250.00.';
  if (!form.dueDate) e.dueDate = 'Choose a due date.';
  else if (form.dueDate < new Date().toISOString().slice(0, 10)) e.dueDate = 'The due date is in the past.';
  if (form.memo.length > 500) e.memo = 'Keep the note under 500 characters.';
  return e;
}

/** What a 409 create_key_reused names: the invoice already made under the key. */
type ExistingInvoice = Pick<InvoiceRecord, 'id' | 'amountUsd' | 'dueDate' | 'status' | 'payLinkSlug'> & { payerOrgName: string | null };

function BackButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="jd-inv-back">
      <span className="jd-inv-back-dot"><ArrowLeft className="h-4 w-4" aria-hidden="true" /></span>{children}
    </button>
  );
}

export default function CreateInvoiceDialog({ issuerName, documentsOpen, close, onCreated, onSeeAll, onNew }: {
  issuerName: string; documentsOpen: boolean; close: () => void; onCreated: () => void; onSeeAll: () => void; onNew: () => void;
}) {
  const [form, setForm] = useState<Form>({ issuerOrg: issuerName, payerOrgName: '', payerOrgEmail: '', amountUsd: '', targetCurrency: ACTIVE_USD_CORRIDORS[0]?.currency ?? 'PHP', dueDate: inDays(14), memo: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [documentBase64, setDocumentBase64] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<InvoiceRecord | null>(null);
  const [step, setStep] = useState<1 | 2>(1);
  // Whether the payer would find a wallet to pay: unknown until the server says.
  const [walletReady, setWalletReady] = useState<boolean | null>(null);
  const [walletReason, setWalletReason] = useState<'no_wallet' | 'unread' | null>(null);
  const [askDiscard, setAskDiscard] = useState(false);
  // One key for the invoice this form is creating, kept across retries, so
  // a second click or a retry after a dropped connection is answered with
  // the same invoice and pay link (lib/invoices/create-once.ts).
  const [createKey] = useState(() => crypto.randomUUID());
  const [submitError, setSubmitError] = useState<string | null>(null);
  // A 409 names the invoice already made under this form's key.
  const [existing, setExisting] = useState<ExistingInvoice | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const firstField = useRef<HTMLInputElement>(null);
  const headRef = useRef<HTMLHeadingElement>(null);
  // Typing something in, or attaching a file, is work a stray tap should not throw away.
  const [initial] = useState(form);
  const dirty = !created && (documentBase64 !== undefined || (Object.keys(form) as Array<keyof Form>).some((k) => form[k] !== initial[k]));
  const guard = useRef<() => void>(() => {});
  useEffect(() => { guard.current = () => { if (dirty) setAskDiscard(true); else close(); }; }, [dirty, close]);
  const requestClose = useCallback(() => guard.current(), []);
  const now = created ? 3 : step;

  useEffect(() => {
    firstField.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); requestClose(); }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [requestClose]);

  // A new step is announced by its heading.
  const seen = useRef(now);
  useEffect(() => {
    if (seen.current === now) return;
    seen.current = now;
    window.scrollTo({ top: 0 });
    headRef.current?.focus();
  }, [now]);

  const set = (key: keyof Form) => (value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  async function attach(file: File) {
    const reader = new FileReader();
    reader.onload = () => setDocumentBase64(String(reader.result).split(',')[1]);
    reader.readAsDataURL(file);
  }

  function showErrors(found: Errors): boolean {
    setErrors(found);
    if (Object.keys(found).length === 0) return false;
    const first = Object.keys(found)[0];
    setStep(1);
    requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>(`#ci-${first}`)?.focus());
    return true;
  }

  function preview(e: FormEvent) {
    e.preventDefault();
    if (!showErrors(validate(form))) setStep(2);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = validate(form);
    if (showErrors(found)) return;
    if (submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    setExisting(null);
    try {
      const response = await fetch('/api/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, payerOrgEmail: form.payerOrgEmail || '', documentBase64, createKey }),
      });
      const body = (await response.json().catch(() => ({}))) as { invoice?: InvoiceRecord; error?: string; code?: string; existing?: ExistingInvoice | null; receiveWallet?: { ready: boolean; reason?: 'no_wallet' | 'unread' } };
      setWalletReady(body.receiveWallet ? body.receiveWallet.ready : null);
      setWalletReason(body.receiveWallet?.reason ?? null);
      if (!response.ok || !body.invoice) {
        // Shown once, in the role=alert line under the button (no toast, so
        // a screen reader hears it once).
        if (body.code === 'create_key_reused') {
          setExisting(body.existing ?? null);
          setSubmitError(body.existing
            ? `An invoice was already created from this form: ${Number(body.existing.amountUsd).toLocaleString('en-US', { minimumFractionDigits: 2 })} USDC${body.existing.payerOrgName ? ` from ${body.existing.payerOrgName}` : ''}, with other details than these. Open it to check it before you send it, or go back and start a new one.`
            : 'An invoice was already created from this form, with other details. Go back and start a new one.');
        } else {
          setSubmitError(body.error ?? 'The invoice was not created. Try again.');
        }
        return;
      }
      setCreated(body.invoice);
      onCreated();
    } catch {
      setSubmitError('The connection dropped before Splashz answered. Try again: the invoice will not be made twice.');
    } finally {
      setSubmitting(false);
    }
  }

  const payLink = created ? `${window.location.origin}/pay/${created.payLinkSlug}` : '';
  const amountShown = useMemo(() => (Number(form.amountUsd) > 0 ? Number(form.amountUsd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0.00'), [form.amountUsd]);

  async function copyLink() {
    await navigator.clipboard.writeText(payLink);
    toast.success('Pay link copied');
    if (created && created.status === 'draft') {
      await fetch(`/api/invoices/${created.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'sent' }) });
      setCreated({ ...created, status: 'sent' });
      onCreated();
    }
  }

  const discard = askDiscard && (
    <div role="alertdialog" aria-labelledby="ci-discard" className="jd-inv-note is-wait mt-4 flex-wrap items-center justify-between text-[15px]">
      <p id="ci-discard" className="font-bold text-[var(--jd-ink)]">Leave without creating this invoice? What you typed is lost.</p>
      <div className="flex gap-2">
        <button type="button" autoFocus onClick={() => setAskDiscard(false)} className="dash-btn">Keep editing</button>
        <button type="button" onClick={close} className="dash-btn dash-btn-ghost">Leave it</button>
      </div>
    </div>
  );

  // ── Step 3: the pay link ──────────────────────────────────────────
  if (created) {
    return (
      <div ref={rootRef} className="space-y-5">
        <section className="dash-block jd-inv-block p-4 sm:p-6" aria-labelledby="ci-title">
          <JadeStepper steps={STEPS} step={3} />
          <div className="jd-inv-done mt-6"><Check className="h-7 w-7" strokeWidth={3} aria-hidden="true" /></div>
          <h2 id="ci-title" ref={headRef} tabIndex={-1} className="jd-inv-h2 mt-4 outline-none">Your invoice is ready</h2>
          <p className="jd-inv-lead">Share the pay link with your payer. It shows the amount, the due date and how to pay.</p>
          {walletReady === false ? (
            <div role="alert" className="jd-inv-note is-wait mt-4 text-[15px] leading-6">
              {walletReason === 'unread' ? (
                <p><strong className="font-bold text-[var(--jd-ink)]">This link cannot be shared just now.</strong> Your business wallet could not be read. The invoice is saved. Try again shortly from your invoice list.</p>
              ) : (
                <p><strong className="font-bold text-[var(--jd-ink)]">This invoice cannot be shared yet.</strong> It is paid into your business wallet, and your business does not have one yet. Set it up in <Link href="/dashboard/wallet" className="font-bold text-[var(--jd-ink)] underline underline-offset-2">Wallet</Link>, then copy the link from your invoice list.</p>
              )}
            </div>
          ) : (
            <>
              <label htmlFor="ci-link" className="jd-inv-label mt-5">Pay link</label>
              <div className="jd-inv-link-box mt-2">
                <input id="ci-link" readOnly value={payLink} onFocus={(e) => e.currentTarget.select()} />
                <button type="button" onClick={() => void copyLink()} className="dash-btn dash-btn-ghost"><Copy className="h-4 w-4" aria-hidden="true" /> Copy pay link</button>
              </div>
            </>
          )}
          <dl className="jd-inv-rows mt-5">
            <div><dt>Status</dt><dd><span className={cn('jd-pill', created.status === 'draft' ? 'jd-pill-off' : 'jd-pill-info')}>{INVOICE_STATUS_LABEL[created.status]}</span></dd></div>
            <div><dt>Payer</dt><dd>{created.payerOrgName}</dd></div>
            <div><dt>Amount</dt><dd className="dash-num">{Number(created.amountUsd).toLocaleString('en-US', { minimumFractionDigits: 2 })} USDC</dd></div>
            <div><dt>Due</dt><dd>{dayLabel(created.dueDate)}</dd></div>
          </dl>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button type="button" onClick={onSeeAll} className="dash-btn dash-btn-ghost"><FileText className="h-4 w-4" aria-hidden="true" />See all invoices</button>
            <button type="button" onClick={onNew} className="dash-btn dash-btn-gold"><Plus className="h-4 w-4" aria-hidden="true" />New invoice</button>
            <a href={payLink} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1.5 px-1 text-[15px] font-bold text-[var(--jd-mint-ink)] underline underline-offset-2">Open the pay page <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a>
          </div>
        </section>
      </div>
    );
  }

  // ── Step 2: what the payer sees ───────────────────────────────────
  if (step === 2) {
    return (
      <div ref={rootRef} className="space-y-5">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
          <section aria-labelledby="ci-preview" className="jd-inv-paper min-w-0">
            <h3 id="ci-preview" className="sr-only">What your payer sees</h3>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="jd-org-chip" aria-hidden="true">{initials(form.issuerOrg)}</span>
                <div>
                  <p className="text-[17px] font-extrabold text-[var(--jd-ink)]">{form.issuerOrg}</p>
                  <p className="text-[14px] text-[var(--jd-sub)]">Payment request</p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-[22px] font-black tracking-tight text-[var(--jd-ink)]">INVOICE</p>
                <p className="text-[13px] text-[var(--jd-sub)]">Number given when it is created</p>
              </div>
            </div>
            <div className="jd-inv-paper-rule mt-4 grid gap-3 pt-4 text-[14px] sm:grid-cols-2">
              <div>
                <p className="text-[var(--jd-sub)]">Bill to</p>
                <p className="font-extrabold text-[var(--jd-ink)]">{form.payerOrgName}</p>
                {form.payerOrgEmail && <p className="text-[var(--jd-text)]">{form.payerOrgEmail}</p>}
              </div>
              <div className="sm:text-right">
                <p className="text-[var(--jd-sub)]">Due</p>
                <p className="font-extrabold text-[var(--jd-ink)]">{dayLabel(form.dueDate)}</p>
              </div>
            </div>
            <table className="mt-5 w-full text-[14px] text-[var(--jd-text)]">
              <thead>
                <tr className="border-b border-[var(--jd-line)] text-left text-[var(--jd-sub)]"><th className="py-2 font-sans font-bold normal-case tracking-normal">What it is for</th><th className="py-2 text-right font-sans font-bold normal-case tracking-normal">USDC</th></tr>
              </thead>
              <tbody>
                <tr className="border-b border-[var(--jd-line)]"><td className="py-3 pr-3">{form.memo || 'Invoice'}</td><td className="py-3 text-right font-mono dash-num">{amountShown}</td></tr>
              </tbody>
            </table>
            <div className="mt-4 flex items-baseline justify-between gap-3 border-t-2 border-[var(--jd-ink)] pt-3">
              <span className="font-extrabold text-[var(--jd-ink)]">Total</span>
              <span className="dash-num font-mono text-[20px] font-bold text-[var(--jd-ink)]">{amountShown} USDC</span>
            </div>
            <p className="jd-inv-paper-link mt-4"><QrCode className="h-5 w-5 shrink-0 text-[var(--jd-ink)]" aria-hidden="true" />Pays in USDC on Sui, to your business wallet, from the pay link.</p>
          </section>

          <section className="dash-block jd-inv-block p-4 sm:p-5" aria-labelledby="ci-title">
            <JadeStepper steps={STEPS} step={2} />
            <h2 id="ci-title" ref={headRef} tabIndex={-1} className="jd-inv-h2 mt-5 outline-none">Looks right?</h2>
            <div className="jd-inv-note mt-4 text-[15px] leading-6">
              <span className="jd-inv-note-icon"><FileText className="h-5 w-5" aria-hidden="true" /></span>
              <div>
                <b>Nothing is sent yet</b>
                Splashz makes the invoice and its pay link. Your payer sees it when you share the link.
              </div>
            </div>
            <form onSubmit={submit} className="mt-5 flex flex-wrap gap-3">
              <button type="button" onClick={() => setStep(1)} className="dash-btn dash-btn-ghost"><Pencil className="h-4 w-4" aria-hidden="true" />Edit</button>
              <button type="submit" disabled={submitting} aria-describedby={submitError ? 'ci-submit-error' : undefined} className="dash-btn dash-btn-gold disabled:opacity-50">
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ArrowRight className="h-4 w-4" aria-hidden="true" />} {submitting ? 'Creating…' : 'Create invoice and pay link'}
              </button>
            </form>
            {submitError && (
              <p id="ci-submit-error" role="alert" className="jd-inv-error leading-snug">{submitError}</p>
            )}
            {existing && (
              <button type="button" onClick={() => { setCreated({ ...existing, payerOrgName: existing.payerOrgName ?? form.payerOrgName } as InvoiceRecord); onCreated(); }} className="dash-btn dash-btn-ghost mt-3 w-full">
                Open the invoice already made
              </button>
            )}
            {discard}
          </section>
        </div>
        <BackButton onClick={() => setStep(1)}>Back</BackButton>
      </div>
    );
  }

  // ── Step 1: the details ───────────────────────────────────────────
  return (
    <div ref={rootRef} className="space-y-5">
      <section className="dash-block jd-inv-block p-4 sm:p-6" aria-labelledby="ci-title">
        <JadeStepper steps={STEPS} step={1} />
        <h2 id="ci-title" ref={headRef} tabIndex={-1} className="jd-inv-h2 mt-6 outline-none">Invoice details</h2>
        <p className="jd-inv-lead">Your payer gets a pay link to pay you in USDC on Sui. Fields with * are needed.</p>
        {discard}
        <form onSubmit={preview} noValidate className="mt-5">
          <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
            <Field id="payerOrgName" label="Payer’s business" required error={errors.payerOrgName}>
              <input ref={firstField} id="ci-payerOrgName" autoComplete="organization" value={form.payerOrgName} onChange={(e) => set('payerOrgName')(e.target.value)} aria-invalid={Boolean(errors.payerOrgName)} aria-describedby="ci-payerOrgName-msg" className="jd-inv-input" />
            </Field>
            <Field id="payerOrgEmail" label="Their finance email" hint="Optional. Kept with the invoice." error={errors.payerOrgEmail}>
              <input id="ci-payerOrgEmail" type="email" autoComplete="email" value={form.payerOrgEmail} onChange={(e) => set('payerOrgEmail')(e.target.value)} aria-invalid={Boolean(errors.payerOrgEmail)} aria-describedby="ci-payerOrgEmail-msg" className="jd-inv-input" />
            </Field>
            <Field id="amountUsd" label="Amount (USDC)" required error={errors.amountUsd}>
              <input id="ci-amountUsd" inputMode="decimal" autoComplete="off" placeholder="1250.00" value={form.amountUsd} onChange={(e) => set('amountUsd')(e.target.value)} aria-invalid={Boolean(errors.amountUsd)} aria-describedby="ci-amountUsd-msg" className="jd-inv-input font-mono" />
            </Field>
            <Field id="targetCurrency" label="Settlement currency" hint="The local currency this invoice is recorded against.">
              <select id="ci-targetCurrency" value={form.targetCurrency} onChange={(e) => set('targetCurrency')(e.target.value)} aria-describedby="ci-targetCurrency-msg" className="jd-inv-input">
                {ACTIVE_USD_CORRIDORS.map((c) => <option key={c.currency} value={c.currency}>{c.currency}</option>)}
              </select>
            </Field>
            <Field id="memo" label="What it is for" hint="Shown to your payer." error={errors.memo} wide>
              <textarea id="ci-memo" rows={2} value={form.memo} onChange={(e) => set('memo')(e.target.value)} aria-invalid={Boolean(errors.memo)} aria-describedby="ci-memo-msg" className="jd-inv-input" />
            </Field>
            <Field id="dueDate" label="Due date" required error={errors.dueDate}>
              <input id="ci-dueDate" type="date" value={form.dueDate} onChange={(e) => set('dueDate')(e.target.value)} aria-invalid={Boolean(errors.dueDate)} aria-describedby="ci-dueDate-msg" className="jd-inv-input" />
            </Field>
            <Field id="issuerOrg" label="Your business name" required hint="As your payer knows you." error={errors.issuerOrg}>
              <input id="ci-issuerOrg" autoComplete="organization" value={form.issuerOrg} onChange={(e) => set('issuerOrg')(e.target.value)} aria-invalid={Boolean(errors.issuerOrg)} aria-describedby="ci-issuerOrg-msg" className="jd-inv-input" />
            </Field>
          </div>
          {documentsOpen && (
            <label className="jd-inv-option mt-4 flex cursor-pointer items-center gap-3 focus-within:border-[var(--jd-ink)]">
              <Lock className="h-5 w-5 text-[var(--jd-ink)]" aria-hidden="true" />
              <span className="text-[15px]"><strong className="block font-extrabold text-[var(--jd-ink)]">Attach the PDF (optional)</strong><span className="text-[14px] text-[var(--jd-sub)]">Encrypted before it is stored</span></span>
              <input type="file" accept=".pdf,image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void attach(f); }} />
              {documentBase64 && <Check className="ml-auto h-5 w-5 text-[var(--jd-mint-ink)]" aria-label="Attached" />}
            </label>
          )}
          <div className="jd-inv-foot">
            <button type="submit" className="dash-btn dash-btn-gold"><ArrowRight className="h-4 w-4" aria-hidden="true" />Preview</button>
          </div>
        </form>
      </section>
      <BackButton onClick={requestClose}>Back to invoices</BackButton>
    </div>
  );
}

function Field({ id, label, hint, error, required, wide, children }: { id: string; label: string; hint?: string; error?: string; required?: boolean; wide?: boolean; children: ReactNode }) {
  return (
    <div className={cn(wide && 'sm:col-span-2')}>
      <label htmlFor={`ci-${id}`} className="jd-inv-label">
        {label}{required && <span className="jd-inv-req" aria-hidden="true">*</span>}
      </label>
      {children}
      <p id={`ci-${id}-msg`} className={cn('min-h-4', error ? 'jd-inv-error' : 'jd-inv-hint')} role={error ? 'alert' : undefined}>
        {error ?? hint ?? ''}
      </p>
    </div>
  );
}
