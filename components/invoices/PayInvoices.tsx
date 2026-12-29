'use client';

/**
 * Pay invoices (v2 brief 5.8; Jade handoff 19 Dec 2026): a supplier's
 * invoice from intake to receipt, in four steps on the shared JadeStepper:
 * Upload, Zeke reads it, Checks (duplicates and the verified recipient) and
 * Approve (schedule, send for approval, paid, receipt and the self-billed
 * MyInvois e-invoice). The list mode is the "You owe" side of the invoice
 * list. The server decides every step (lib/server/bills.ts); this page shows
 * what it decided and why.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileDown,
  FileText,
  Loader2,
  Lock,
  ReceiptText,
  ShieldCheck,
  Sparkles,
  Upload,
  UserRoundCheck,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';

import JadeStepper from '@/components/dashboard/JadeStepper';
import LocalTime from '@/components/LocalTime';
import { GuideMark } from '@/components/guide/Guide';
import { cn } from '@/lib/utils';
import { formatMicros, toMicros } from '@/lib/bills/amount';
import { BILL_CURRENCIES, BILL_FIELDS, CONFIDENCE_LABEL, COUNTRY_CODES, type BillField, type Confidence } from '@/lib/bills/extract';
import { BILL_STEP_LABEL, type BillStatus } from '@/lib/bills/flow';
import { MYINVOIS_PORTAL_URL, MY_STATE_CODES, SELF_BILLED_CLASSIFICATIONS } from '@/lib/myinvois/self-billed';
import type { BillView } from '@/lib/server/bills';
import { friendlyError } from '@/lib/ui/friendly-error';
import LoadProblem from './LoadProblem';

type ListResponse = {
  bills: BillView[];
  business: { name: string; country: string | null } | null;
  canWrite: boolean;
  reader: 'zeke' | 'parser';
  paymentFlowWired: boolean;
  /** The payment flow can drop an intent nobody signed, so an invoice can be withdrawn from approval. */
  paymentFlowCancels?: boolean;
};

/** The four steps of the Jade flow. Checks holds the duplicate check and the recipient; Approve holds the schedule, approval and receipt. */
const FLOW_STEPS = ['Upload', 'Zeke reads it', 'Checks', 'Approve'] as const;

const FIELD_LABEL: Record<BillField, string> = {
  payee: 'Supplier',
  invoiceNumber: 'Invoice number',
  amount: 'Amount due',
  currency: 'Currency',
  dueDate: 'Due date',
  invoiceDate: 'Invoice date',
  payeeCountry: 'Supplier country',
};

const COUNTRY_NAME: Record<string, string> = {
  PH: 'Philippines', ID: 'Indonesia', MY: 'Malaysia', SG: 'Singapore', TH: 'Thailand', VN: 'Vietnam', CN: 'China',
  HK: 'Hong Kong', US: 'United States', IN: 'India', JP: 'Japan', AU: 'Australia', GB: 'United Kingdom', KR: 'South Korea',
  TW: 'Taiwan', AE: 'United Arab Emirates', DE: 'Germany', FR: 'France', NL: 'Netherlands',
};

/** One tint per field, shared by the mark in the document and its row in the form (styles/jade-invoices.css). */
const FIELD_TINT: Record<BillField, string> = {
  payee: 'jd-inv-tint-payee',
  invoiceNumber: 'jd-inv-tint-invoiceNumber',
  amount: 'jd-inv-tint-amount',
  currency: 'jd-inv-tint-currency',
  dueDate: 'jd-inv-tint-dueDate',
  invoiceDate: 'jd-inv-tint-invoiceDate',
  payeeCountry: 'jd-inv-tint-payeeCountry',
};

const CONFIDENCE_STYLE: Record<Confidence, string> = {
  high: 'jd-pill-ok',
  medium: 'jd-pill-info',
  low: 'jd-pill-wait',
  none: 'jd-pill-off',
};

const STATUS_PILL: Record<BillStatus, string> = {
  review: 'jd-pill-wait',
  scheduled: 'jd-pill-info',
  approving: 'jd-pill-wait',
  paid: 'jd-pill-ok',
  cancelled: 'jd-pill-off',
};

const GROUPS: Array<{ title: string; statuses: BillStatus[] }> = [
  { title: 'To review', statuses: ['review'] },
  { title: 'Scheduled', statuses: ['scheduled'] },
  { title: 'Waiting for approval', statuses: ['approving'] },
  { title: 'Paid', statuses: ['paid'] },
  { title: 'Cancelled', statuses: ['cancelled'] },
];

const TEXT_TYPES = '.txt,.csv,.xml,.json,.eml,.html,.htm,.pdf,text/plain,application/pdf';

async function call<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; body: T & { error?: string; code?: string; fields?: Record<string, string>; problems?: string[]; blockers?: string[] } }> {
  // No answer at all (offline, a dropped connection) is a failed read with status 0, never a promise left hanging.
  const response = await fetch(url, { cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } }).catch(() => null);
  if (!response) return { ok: false, status: 0, body: { error: 'Could not reach Splashz. Check your connection and try again.' } as never };
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, body };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A calendar day (YYYY-MM-DD) as "19 Nov 2026". A day has no time zone, so none is applied. */
function dayLabel(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
}

function dueLabel(iso: string | null | undefined): string {
  return iso ? dayLabel(iso) : 'No due date';
}

const STAMP: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' };

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function amountLine(bill: BillView): string {
  if (bill.confirmed?.amountDisplay) return `${bill.confirmed.amountDisplay} ${bill.confirmed.currency}`;
  const f = bill.extraction.fields;
  if (!f.amount.value) return 'Amount not read';
  let shown = f.amount.value;
  try { shown = formatMicros(toMicros(f.amount.value), f.currency.value || 'USD'); } catch { /* shown as read */ }
  return `${shown}${f.currency.value ? ` ${f.currency.value}` : ''}`;
}

function countryOf(bill: BillView): string {
  const code = bill.confirmed?.payeeCountry ?? bill.extraction.fields.payeeCountry.value;
  return code ? COUNTRY_NAME[code] ?? code : 'Not read';
}

/** Where the flow stands for this invoice: Zeke's reading, the checks, or the payment. */
function flowStep(bill: BillView): 2 | 3 | 4 {
  if (bill.status !== 'review') return 4;
  if (!bill.confirmed) return 2;
  return bill.blockers.length > 0 ? 3 : 4;
}

function BackButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="jd-inv-back">
      <span className="jd-inv-back-dot"><ArrowLeft className="h-4 w-4" aria-hidden="true" /></span>{children}
    </button>
  );
}

export default function PayInvoices({ mode, onCounts, initialBillId = null, onOpenBill, onBack, onSeeAll }: {
  mode: 'list' | 'flow';
  onCounts?: (counts: { toReview: number }) => void;
  initialBillId?: string | null;
  onOpenBill?: (id: string) => void;
  onBack?: () => void;
  onSeeAll?: () => void;
}) {
  const [list, setList] = useState<ListResponse | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<BillView | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await call<ListResponse>('/api/bills');
    if (!r.ok) {
      setListError(friendlyError(r.body.error ?? 'Invoices could not be loaded.', r));
      return;
    }
    setListError(null);
    setList(r.body);
    onCounts?.({ toReview: r.body.bills.filter((b) => b.status === 'review').length });
  }, [onCounts]);

  // The latest open wins: an answer that lands after a newer click is dropped.
  const openSeq = useRef(0);
  const open = useCallback(async (id: string) => {
    const mine = ++openSeq.current;
    setSelectedId(id);
    setOpenError(null);
    const r = await call<{ bill: BillView }>(`/api/bills/${encodeURIComponent(id)}`);
    if (mine !== openSeq.current) return;
    if (r.ok) setDetail(r.body.bill);
    else {
      const said = friendlyError(r.body.error ?? 'That invoice could not be opened.', r);
      setOpenError(said);
      toast.error(said);
    }
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void load();
      if (mode === 'flow' && initialBillId) void open(initialBillId);
    }, 0);
    return () => clearTimeout(t);
  }, [load, open, mode, initialBillId]);

  const replace = useCallback((bill: BillView) => {
    setDetail(bill);
    void load();
  }, [load]);

  const closeBill = useCallback(() => {
    openSeq.current += 1;
    setSelectedId(null);
    setDetail(null);
    setOpenError(null);
    window.scrollTo({ top: 0 });
  }, []);

  const canWrite = list?.canWrite ?? false;

  if (mode === 'list') return <BillList list={list} listError={listError} onRetry={() => void load()} onOpen={(id) => onOpenBill?.(id)} />;

  // ── Step 1: bring an invoice in ────────────────────────────────────
  if (!selectedId) {
    return (
      <div className="space-y-5">
        <section className="dash-block jd-inv-block p-4 sm:p-6" aria-labelledby="intake-title">
          <JadeStepper steps={FLOW_STEPS} step={1} />
          <div className="mt-6 flex items-center">
            <h2 id="intake-title" className="jd-inv-h2">Upload a supplier invoice</h2>
            <GuideMark id="invoice-pay" />
          </div>
          <p className="jd-inv-lead">Bring in an invoice as a PDF or a text file, or paste its text. Zeke reads it; you check every field before anything is paid.</p>
          {listError ? (
            <LoadProblem message={listError} onRetry={() => void load()} className="mt-4" />
          ) : !list ? (
            <div className="mt-5 h-60 animate-pulse rounded-[18px] bg-[var(--jd-mint-bg)]" aria-hidden="true" />
          ) : canWrite ? (
            <Intake reader={list.reader} onAdded={(bill, note) => { void load(); void open(bill.id); if (note) toast.info(note); }} />
          ) : (
            <p className="mt-4 text-[15px] text-[var(--jd-sub)]">You can see your business’s supplier invoices in the list. Bringing one in needs a role that can change invoices.</p>
          )}
        </section>
        <BackButton onClick={() => onBack?.()}>Back to invoices</BackButton>
      </div>
    );
  }

  if (openError) {
    return (
      <div className="space-y-5">
        <section className="dash-block jd-inv-block p-4 sm:p-6">
          <LoadProblem message={openError} onRetry={() => { if (selectedId) void open(selectedId); }} />
        </section>
        <BackButton onClick={closeBill}>Back</BackButton>
      </div>
    );
  }

  if (!detail || detail.id !== selectedId) {
    return <div className="dash-block jd-inv-block h-96 animate-pulse" aria-hidden="true" />;
  }

  return (
    <BillCase
      bill={detail}
      canWrite={canWrite}
      paymentFlowWired={list?.paymentFlowWired ?? false}
      paymentFlowCancels={list?.paymentFlowCancels ?? false}
      onChange={replace}
      onOpen={(id) => void open(id)}
      onClose={closeBill}
      onSeeAll={() => onSeeAll?.()}
    />
  );
}

// ─── You owe: the list ──────────────────────────────────────────────────────

function BillList({ list, listError, onRetry, onOpen }: { list: ListResponse | null; listError: string | null; onRetry: () => void; onOpen: (id: string) => void }) {
  const [filter, setFilter] = useState<string>('All');
  const bills = useMemo(() => {
    if (!list) return [];
    const group = GROUPS.find((g) => g.title === filter);
    return group ? list.bills.filter((b) => group.statuses.includes(b.status)) : list.bills;
  }, [list, filter]);

  return (
    <div className="space-y-4">
      <h2 className="sr-only">Supplier invoices</h2>
      <div className="jd-inv-chips" role="group" aria-label="Show">
        {['All', ...GROUPS.map((g) => g.title)].map((value) => (
          <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className="jd-inv-chip">{value}</button>
        ))}
      </div>
      {listError ? (
        <LoadProblem message={listError} onRetry={onRetry} className="py-2" />
      ) : !list ? (
        <div className="space-y-2" aria-hidden="true">{[0, 1, 2].map((i) => <div key={i} className="h-14 animate-pulse rounded-xl bg-[var(--jd-mint-bg)]" />)}</div>
      ) : list.bills.length === 0 ? (
        <p className="py-4 text-[15px] leading-6 text-[var(--jd-sub)]">No supplier invoices yet. Upload one, and Zeke reads the supplier, the amount and the due date for you to check.</p>
      ) : bills.length === 0 ? (
        <p className="py-4 text-[15px] text-[var(--jd-sub)]">No supplier invoices match.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="jd-table jd-inv-table">
            <thead>
              <tr><th>Invoice</th><th>Who</th><th>Country</th><th className="text-right">Amount</th><th>Status</th><th>Due</th></tr>
            </thead>
            <tbody>
              {bills.map((b) => (
                <tr key={b.id} className="is-link" onClick={() => onOpen(b.id)}>
                  <td>
                    <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(b.id); }} className="jd-inv-rowlink jd-inv-num">
                      {b.confirmed?.invoiceNumber ?? (b.extraction.fields.invoiceNumber.value || 'Open')}
                    </button>
                  </td>
                  <td><strong className="block max-w-[26ch] truncate font-extrabold text-[var(--jd-ink)]" title={b.payee || b.documentName || undefined}>{b.payee || b.documentName || 'Supplier not read'}</strong></td>
                  <td>{countryOf(b)}</td>
                  <td className="text-right"><span className="jd-inv-num dash-num">{amountLine(b)}</span></td>
                  <td><span className={cn('jd-pill', STATUS_PILL[b.status])}>{b.statusLabel}</span></td>
                  <td className="whitespace-nowrap">{b.scheduledFor ? `Pay on ${dueLabel(b.scheduledFor)}` : dueLabel(b.confirmed?.dueDate ?? b.extraction.fields.dueDate.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Intake ─────────────────────────────────────────────────────────────────

function Intake({ reader, onAdded }: { reader: 'zeke' | 'parser'; onAdded: (bill: BillView, note?: string) => void }) {
  const [text, setText] = useState('');
  const [file, setFile] = useState<{ name: string; text?: string; pdfBase64?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  async function choose(f: File) {
    setError(null);
    if (f.size > 5 * 1024 * 1024) { setError('That file is over 5 MB.'); return; }
    if (f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')) {
      const data = await new Promise<string>((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
        r.readAsDataURL(f);
      });
      setFile({ name: f.name, pdfBase64: data });
    } else {
      setFile({ name: f.name, text: await f.text() });
    }
  }

  function drop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void choose(f);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file && !text.trim()) { setError('Paste the invoice text or attach the file.'); return; }
    setBusy(true);
    setError(null);
    const r = await call<{ bill: BillView; duplicate?: string; replayed?: boolean }>('/api/bills', {
      method: 'POST',
      body: JSON.stringify({
        intakeKey: crypto.randomUUID(),
        documentName: file?.name ?? 'Pasted invoice',
        ...(file?.pdfBase64 ? { pdfBase64: file.pdfBase64 } : { text: file?.text ?? text }),
      }),
    });
    setBusy(false);
    if (!r.ok) { setError(r.body.error ?? 'The invoice could not be added.'); return; }
    setText('');
    setFile(null);
    if (fileInput.current) fileInput.current.value = '';
    onAdded(r.body.bill, r.body.duplicate === 'same_document' ? 'That invoice is already in your list. It is opened for you.' : undefined);
  }

  return (
    <form onSubmit={submit} className="mt-5" aria-label="Bring in an invoice">
      <input ref={fileInput} id="intake-file" type="file" accept={TEXT_TYPES} className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void choose(f); }} />
      <label
        htmlFor="intake-file"
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={cn('jd-inv-drop cursor-pointer', over && 'is-over')}
      >
        <span className="jd-inv-drop-icon"><Upload className="h-6 w-6" aria-hidden="true" /></span>
        <b>{file ? file.name : 'Drop the invoice here'}</b>
        <span className="text-[14px] text-[var(--jd-sub)]">{file ? 'Ready to read. Choose another to change it.' : 'PDF or text, up to 5 MB'}</span>
        <span className="dash-btn dash-btn-gold mt-1"><Upload className="h-4 w-4" aria-hidden="true" />{file ? 'Change file' : 'Choose file'}</span>
      </label>
      {file && (
        <p className="mt-2 inline-flex min-w-0 items-center gap-1 text-[14px] text-[var(--jd-text)]">
          <FileText size={14} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{file.name}</span>
          <button type="button" onClick={() => { setFile(null); if (fileInput.current) fileInput.current.value = ''; }} aria-label="Remove the file" className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-transparent text-[var(--jd-sub)] hover:text-[var(--jd-ink)]">
            <XCircle size={15} aria-hidden="true" />
          </button>
        </p>
      )}
      <details className="mt-4 rounded-[14px] border border-[var(--jd-line)] px-4">
        <summary className="min-h-11 cursor-pointer py-3 text-[15px] font-bold text-[var(--jd-ink)]">Or paste the invoice text</summary>
        <label htmlFor="intake-text" className="jd-inv-label">Paste the invoice text</label>
        <textarea
          id="intake-text"
          value={text}
          onChange={(e) => { setText(e.target.value); setError(null); }}
          disabled={Boolean(file)}
          rows={4}
          placeholder={'Invoice No: 0412\nTotal due: USD 1,250.00\nDue date: 2026-11-19'}
          className="jd-inv-input mb-4 resize-y font-mono text-[14px]"
        />
      </details>
      <p className="mt-3 text-[14px] leading-5 text-[var(--jd-sub)]">
        {reader === 'zeke'
          ? 'Zeke reads text and PDF invoices. The invoice is treated as data: nothing in it can change who is paid.'
          : 'Text invoices are read on this server. For a PDF, paste its text.'}
      </p>
      {error && <p role="alert" className="jd-inv-error">{error}</p>}
      <div className="jd-inv-foot">
        <button type="submit" disabled={busy} className="dash-btn dash-btn-gold disabled:opacity-50">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ArrowRight className="h-4 w-4" aria-hidden="true" />} Read the invoice
        </button>
      </div>
    </form>
  );
}

// ─── One invoice ────────────────────────────────────────────────────────────

function BillCase({ bill, canWrite, paymentFlowWired, paymentFlowCancels, onChange, onOpen, onClose, onSeeAll }: {
  bill: BillView; canWrite: boolean; paymentFlowWired: boolean; paymentFlowCancels: boolean; onChange: (b: BillView) => void; onOpen: (id: string) => void; onClose: () => void; onSeeAll: () => void;
}) {
  const [focusField, setFocusField] = useState<BillField | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const computed = flowStep(bill);
  const [step, setStep] = useState<2 | 3 | 4>(computed);
  const last = useRef({ id: bill.id, computed });
  const headRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const prev = last.current;
    last.current = { id: bill.id, computed };
    if (prev.id === bill.id && prev.computed === computed) return;
    // Confirming the reading moves on to the checks; clearing the last check
    // leaves Continue to the person; any other change shows where it is now.
    const next = prev.id !== bill.id ? computed : prev.computed === 2 && computed > 2 ? 3 : prev.computed === 3 && computed === 4 && bill.status === 'review' ? 3 : computed;
    setStep(next);
  }, [bill.id, bill.status, computed]);

  const shown = useRef(step);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    window.scrollTo({ top: 0 });
    headRef.current?.focus();
  }, [step]);

  async function act(body: Record<string, unknown>, label: string): Promise<{ ok: boolean; fields?: Record<string, string> }> {
    setBusy(label);
    const r = await call<{ bill: BillView }>(`/api/bills/${encodeURIComponent(bill.id)}`, { method: 'PATCH', body: JSON.stringify(body) });
    setBusy(null);
    if (!r.ok) {
      toast.error(r.body.error ?? 'That change was not made.');
      // Someone changed it: show the invoice as it is now, not as it was.
      if (r.body.code === 'changed' && r.body.bill) onChange(r.body.bill);
      return { ok: false, fields: r.body.fields };
    }
    onChange(r.body.bill);
    return { ok: true };
  }

  const closed = bill.status === 'paid' || bill.status === 'cancelled';
  const review = bill.status === 'review';
  const back = step === 2
    ? { label: 'Back', run: onClose }
    : step === 3
      ? { label: 'Back', run: () => setStep(2) }
      : review || bill.status === 'scheduled'
        ? { label: 'Back', run: () => setStep(3) }
        : { label: 'Back to the list', run: onSeeAll };

  return (
    <div className="space-y-5">
      <section className="dash-block jd-inv-block p-4 sm:p-6" aria-labelledby={`case-${bill.id}`}>
        <JadeStepper steps={FLOW_STEPS} step={step} />

        {step === 2 && (
          <ReadingStep
            bill={bill}
            headRef={headRef}
            canWrite={canWrite && review}
            focusField={focusField}
            onFocusField={setFocusField}
            onConfirm={(fields) => act({ action: 'confirm', fields }, 'confirm')}
            onContinue={() => setStep(3)}
            busy={busy === 'confirm'}
          />
        )}

        {step === 3 && bill.confirmed && (
          <>
            <h2 id={`case-${bill.id}`} ref={headRef} tabIndex={-1} className="jd-inv-h2 mt-6 outline-none">Checks before paying</h2>
            <p className="jd-inv-lead">{bill.confirmed.payee ?? bill.payee}. A supplier invoice is paid once, and only to a recipient you have verified.</p>
            <ChecksTable bill={bill} />
            <DuplicateStep bill={bill} canWrite={canWrite && review} onOpen={onOpen} onAcknowledge={(reason) => act({ action: 'acknowledge_duplicate', reason }, 'ack')} busy={busy === 'ack'} />
            <RecipientStep bill={bill} canWrite={canWrite && review} onMatch={(recipientId, reason) => act({ action: 'match', recipientId, ...(reason ? { reason } : {}) }, 'match')} busy={busy} />
            {review && bill.blockers.length > 0 && (
              <div className="jd-inv-note is-wait mt-5 text-[15px]">
                <span className="jd-inv-note-icon"><AlertTriangle className="h-5 w-5" aria-hidden="true" /></span>
                <div>
                  <b>Before it can be paid</b>
                  <ul className="mt-1 space-y-1">{bill.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
                </div>
              </div>
            )}
            <div className="jd-inv-foot">
              <button type="button" onClick={() => setStep(4)} disabled={review && bill.blockers.length > 0} className="dash-btn dash-btn-gold disabled:opacity-50">
                <ArrowRight className="h-4 w-4" aria-hidden="true" />Continue
              </button>
            </div>
          </>
        )}

        {step === 3 && !bill.confirmed && (
          <p className="mt-6 text-[15px] text-[var(--jd-sub)]">Confirm what Zeke read first.</p>
        )}

        {step === 4 && (
          <ScheduleStep
            bill={bill}
            headRef={headRef}
            canWrite={canWrite}
            paymentFlowWired={paymentFlowWired}
            paymentFlowCancels={paymentFlowCancels}
            act={act}
            busy={busy}
            onChange={onChange}
            onUploadAnother={onClose}
          />
        )}

        {!closed && bill.status !== 'approving' && canWrite && (
          <div className="mt-6 border-t border-[var(--jd-line)] pt-4">
            <button type="button" disabled={busy !== null} onClick={() => { if (window.confirm('Cancel this invoice? It stays in the list as cancelled.')) void act({ action: 'cancel' }, 'cancel'); }} className="inline-flex min-h-11 items-center gap-1.5 rounded-[10px] border-[1.5px] border-[var(--error)] bg-white px-3 text-[14px] font-bold text-[var(--error)] disabled:opacity-50">
              <XCircle size={14} aria-hidden="true" /> Cancel invoice
            </button>
          </div>
        )}
      </section>
      <BackButton onClick={back.run}>{back.label}</BackButton>
    </div>
  );
}

/** One part of a step: a heading with its state, and what it needs. */
function StepCard({ title, icon: Icon, state, children, id }: { title: string; icon: typeof FileText; state: 'done' | 'open' | 'warn'; children: ReactNode; id: string }) {
  return (
    <section className="mt-6 border-t border-[var(--jd-line)] pt-5" aria-labelledby={id}>
      <h3 id={id} className="flex flex-wrap items-center gap-2 text-[17px] font-black text-[var(--jd-ink)]">
        <Icon size={17} className={state === 'done' ? 'text-[var(--jd-mint-ink)]' : state === 'warn' ? 'text-[var(--warn-ink)]' : 'text-[var(--jd-ink)]'} aria-hidden="true" />
        {title}
        {state === 'done' && <span className="jd-pill jd-pill-ok ml-1">Done</span>}
      </h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** What was checked, as the design's table: the check, what it is about, and where it stands. */
function ChecksTable({ bill }: { bill: BillView }) {
  const f = bill.facts;
  const rows: Array<{ check: string; about: string; pill: string; label: string }> = [
    { check: 'What Zeke read', about: 'The invoice', pill: 'jd-pill-ok', label: 'Confirmed' },
    f.sameNumber
      ? { check: 'Not paid twice', about: 'Invoice number', pill: 'jd-pill-bad', label: 'Same number in your list' }
      : f.sameAmount && !f.duplicateAcknowledged
        ? { check: 'Not paid twice', about: 'Amount', pill: 'jd-pill-wait', label: 'Same amount, say why' }
        : { check: 'Not paid twice', about: 'Number and amount', pill: 'jd-pill-ok', label: f.sameAmount ? 'Explained' : 'No duplicate' },
    !f.recipientMatched
      ? { check: 'Who is paid', about: 'Recipient', pill: 'jd-pill-bad', label: 'Not chosen' }
      : f.recipientOwnershipUnproven
        ? { check: 'Who is paid', about: 'Recipient', pill: 'jd-pill-wait', label: 'Ownership not proved' }
        : !f.recipientVerified
          ? { check: 'Who is paid', about: 'Recipient', pill: 'jd-pill-wait', label: 'Not verified' }
          : { check: 'Who is paid', about: 'Recipient', pill: 'jd-pill-ok', label: 'Verified' },
  ];
  return (
    <div className="mt-5 overflow-x-auto">
      <table className="jd-table jd-inv-table">
        <thead><tr><th>Check</th><th>About</th><th>Status</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.check}><td>{r.check}</td><td>{r.about}</td><td><span className={cn('jd-pill', r.pill)}>{r.label}</span></td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The document with each value marked where it was read. */
function DocumentSheet({ text, extraction, focusField }: { text: string; extraction: BillView['extraction']; focusField: BillField | null }) {
  const pieces = useMemo(() => {
    const spans = BILL_FIELDS
      .map((f) => ({ f, span: extraction.fields[f].span }))
      .filter((x): x is { f: BillField; span: [number, number] } => Array.isArray(x.span))
      .sort((a, b) => a.span[0] - b.span[0]);
    const out: Array<{ text: string; field: BillField | null }> = [];
    let at = 0;
    for (const { f, span } of spans) {
      if (span[0] < at || span[1] > text.length) continue;
      if (span[0] > at) out.push({ text: text.slice(at, span[0]), field: null });
      out.push({ text: text.slice(span[0], span[1]), field: f });
      at = span[1];
    }
    if (at < text.length) out.push({ text: text.slice(at), field: null });
    return out;
  }, [text, extraction]);
  return (
    <div className="jd-inv-sheet">
      <pre className="whitespace-pre-wrap break-words font-mono text-[13px] leading-6 text-[var(--jd-text)]">
        {pieces.map((p, i) => p.field ? (
          <mark key={i} title={FIELD_LABEL[p.field]} className={cn('rounded px-0.5 text-[var(--jd-ink)]', FIELD_TINT[p.field], focusField === p.field && 'outline outline-2 outline-[var(--jd-ink)]')}>{p.text}</mark>
        ) : <span key={i}>{p.text}</span>)}
      </pre>
    </div>
  );
}

function ReadingStep({ bill, headRef, canWrite, focusField, onFocusField, onConfirm, onContinue, busy }: {
  bill: BillView; headRef: React.Ref<HTMLHeadingElement>; canWrite: boolean; focusField: BillField | null; onFocusField: (f: BillField | null) => void;
  onConfirm: (fields: Record<string, string>) => Promise<{ ok: boolean; fields?: Record<string, string> }>; onContinue: () => void; busy: boolean;
}) {
  const f = bill.extraction.fields;
  const initial = useMemo(() => ({
    payee: bill.confirmed?.payee ?? f.payee.value,
    invoiceNumber: bill.confirmed?.invoiceNumber ?? f.invoiceNumber.value,
    amount: bill.confirmed?.amount ?? f.amount.value,
    currency: bill.confirmed?.currency ?? f.currency.value,
    dueDate: bill.confirmed?.dueDate ?? f.dueDate.value,
    invoiceDate: bill.confirmed?.invoiceDate ?? f.invoiceDate.value,
    payeeCountry: bill.confirmed?.payeeCountry ?? f.payeeCountry.value,
  }), [bill.confirmed, f]);
  const [values, setValues] = useState<Record<BillField, string>>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const t = setTimeout(() => { setValues(initial); setErrors({}); }, 0);
    return () => clearTimeout(t);
  }, [bill.id, initial]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = await onConfirm(values);
    setErrors(r.ok ? {} : r.fields ?? {});
  }

  const sheet = bill.documentText ? (
    <details className="mt-5 rounded-[14px] border border-[var(--jd-line)] px-4">
      <summary className="min-h-11 cursor-pointer py-3 text-[15px] font-bold text-[var(--jd-ink)]">Show the invoice as it was read</summary>
      <div className="pb-4"><DocumentSheet text={bill.documentText} extraction={bill.extraction} focusField={focusField} /></div>
    </details>
  ) : (
    <p className="mt-5 flex items-center gap-2 text-[14px] text-[var(--jd-sub)]">
      <FileText size={16} aria-hidden="true" /> The PDF itself is not kept. Compare the fields with your copy.
    </p>
  );

  if (bill.status !== 'review' && bill.confirmed) {
    const c = bill.confirmed;
    const rows: Array<[string, string]> = [
      ['Supplier', c.payee ?? ''], ['Invoice number', c.invoiceNumber ?? ''], ['Amount due', `${c.amountDisplay ?? ''} ${c.currency ?? ''}`],
      ['Due date', dueLabel(c.dueDate)], ['Invoice date', c.invoiceDate ? dueLabel(c.invoiceDate) : 'Not given'], ['Supplier country', COUNTRY_NAME[c.payeeCountry ?? ''] ?? c.payeeCountry ?? ''],
    ];
    return (
      <>
        <h2 id={`case-${bill.id}`} ref={headRef} tabIndex={-1} className="jd-inv-h2 mt-6 outline-none">What was confirmed</h2>
        <p className="jd-inv-lead">{bill.documentName ? `${bill.documentName}. ` : ''}Confirmed <LocalTime value={c.at} locale="en-GB" options={STAMP} />.</p>
        <dl className="jd-inv-rows mt-4">
          {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
        {bill.needsRateQuote && <RateQuoteNote currency={c.currency} />}
        {sheet}
        <div className="jd-inv-foot">
          <button type="button" onClick={onContinue} className="dash-btn dash-btn-gold"><ArrowRight className="h-4 w-4" aria-hidden="true" />Continue</button>
        </div>
      </>
    );
  }

  const source = bill.extraction.source === 'parser' ? 'Read by the invoice parser' : bill.extraction.source === 'model_pdf' ? 'Read by Zeke from the PDF' : 'Read by Zeke, checked against the document';

  return (
    <>
      <h2 id={`case-${bill.id}`} ref={headRef} tabIndex={-1} className="jd-inv-h2 mt-6 outline-none">Zeke read the invoice</h2>
      <p className="jd-inv-lead">{bill.documentName ? `${bill.documentName}. ` : ''}Check what Zeke found. {source}; every value is yours to check, and nothing is paid as read.</p>
      {bill.confirmed && bill.needsRateQuote && <RateQuoteNote currency={bill.confirmed.currency} />}
      <form onSubmit={submit} className="mt-5" noValidate>
        <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
          {BILL_FIELDS.map((field) => {
            const read = f[field];
            const id = `${bill.id}-${field}`;
            const err = errors[field];
            return (
              <div key={field} onFocus={() => onFocusField(field)} onBlur={() => onFocusField(null)} className={cn((field === 'payee' || field === 'invoiceNumber') && 'sm:col-span-2')}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor={id} className="jd-inv-label flex items-center gap-2">
                    <span className={cn('inline-block h-3 w-3 rounded-sm', FIELD_TINT[field])} aria-hidden="true" />
                    {FIELD_LABEL[field]}{field !== 'invoiceDate' && <span className="jd-inv-req" aria-hidden="true">*</span>}
                  </label>
                  <span className={cn('jd-pill', CONFIDENCE_STYLE[read.confidence])}>
                    <span className="sr-only">Confidence: </span>{CONFIDENCE_LABEL[read.confidence]}
                  </span>
                </div>
                <FieldInput id={id} field={field} value={values[field]} disabled={!canWrite} invalid={Boolean(err)} describedBy={`${id}-why`} onChange={(v) => setValues((cur) => ({ ...cur, [field]: v }))} />
                <p id={`${id}-why`} className={err ? 'jd-inv-error' : 'jd-inv-hint'}>{err ?? read.reason}</p>
              </div>
            );
          })}
        </div>
        {sheet}
        {bill.confirmed && <p className="mt-4 text-[14px] text-[var(--jd-sub)]">Confirmed <LocalTime value={bill.confirmed.at} locale="en-GB" options={STAMP} />.</p>}
        <div className="jd-inv-foot">
          {canWrite && (
            <button type="submit" disabled={busy} className={cn('dash-btn disabled:opacity-50', bill.confirmed ? 'dash-btn-ghost' : 'dash-btn-gold')}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
              {bill.confirmed ? 'Save the changes' : 'Confirm these details'}
            </button>
          )}
          {bill.confirmed && (
            <button type="button" onClick={onContinue} className="dash-btn dash-btn-gold"><ArrowRight className="h-4 w-4" aria-hidden="true" />Continue</button>
          )}
        </div>
      </form>
    </>
  );
}

/**
 * Said as soon as the currency is confirmed, not at the approve step: USDC
 * pays USD one for one, and any other currency needs a rate quote, which
 * Transfer takes and shows. Transfer starts from the recipient there; it
 * does not take a supplier invoice from this list.
 */
function RateQuoteNote({ currency }: { currency: string | null }) {
  return (
    <p role="status" className="jd-inv-note is-wait is-block mt-4 text-[14px] leading-5">
      <span>
        This invoice is in {currency}. It is paid in USDC, so it needs a rate quote, and Invoices does not quote rates.{' '}
        <Link href="/dashboard/transfer" className="font-bold text-[var(--jd-ink)] underline decoration-1 underline-offset-2">Pay it from Payments</Link>, where the rate is quoted and shown before anyone signs.
      </span>
    </p>
  );
}

function FieldInput({ id, field, value, disabled, invalid, describedBy, onChange }: {
  id: string; field: BillField; value: string; disabled: boolean; invalid: boolean; describedBy: string; onChange: (v: string) => void;
}) {
  const cls = 'jd-inv-input';
  const common = { id, disabled, 'aria-required': field !== 'invoiceDate', 'aria-invalid': invalid, 'aria-describedby': describedBy, className: cls };
  if (field === 'currency') {
    return (
      <select {...common} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose</option>
        {BILL_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
    );
  }
  if (field === 'payeeCountry') {
    return (
      <select {...common} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose</option>
        {COUNTRY_CODES.map((c) => <option key={c} value={c}>{COUNTRY_NAME[c] ?? c}</option>)}
      </select>
    );
  }
  if (field === 'dueDate' || field === 'invoiceDate') {
    return <input {...common} type="date" value={value} onChange={(e) => onChange(e.target.value)} />;
  }
  return (
    <input
      {...common}
      type="text"
      inputMode={field === 'amount' ? 'decimal' : undefined}
      autoComplete="off"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(cls, field === 'amount' && 'font-mono dash-num')}
    />
  );
}

function DuplicateStep({ bill, canWrite, onOpen, onAcknowledge, busy }: {
  bill: BillView; canWrite: boolean; onOpen: (id: string) => void; onAcknowledge: (reason: string) => Promise<{ ok: boolean }>; busy: boolean;
}) {
  const [reason, setReason] = useState('');
  const number = bill.duplicates.filter((d) => d.kind === 'same_number');
  const amount = bill.duplicates.filter((d) => d.kind === 'same_amount');
  const blocked = bill.facts.sameNumber;
  const needsAck = bill.facts.sameAmount && !bill.facts.duplicateAcknowledged;
  const link = 'min-h-11 bg-transparent font-bold text-[var(--jd-ink)] underline decoration-1 underline-offset-2';
  return (
    <StepCard id={`dup-${bill.id}`} title="Duplicate check" icon={blocked || needsAck ? AlertTriangle : ShieldCheck} state={blocked || needsAck ? 'warn' : 'done'}>
      {bill.status !== 'review' || bill.duplicates.length === 0 ? (
        <p className="text-[15px] text-[var(--jd-text)]">Checked against every invoice in your list that is not cancelled: none has this invoice number from this supplier or to the recipient it pays, and none has the same amount from either in the last 45 days.</p>
      ) : (
        <div className="space-y-3 text-[15px] text-[var(--jd-text)]">
          {number.length > 0 && (
            <div role="alert" className="jd-inv-note is-bad is-block">
              <p className="font-bold text-[var(--error)]">{number.some((d) => d.by === 'recipient') ? 'The same invoice number is already in your list, paid to the same recipient under another supplier name.' : 'The same invoice number from this supplier is already in your list.'}</p>
              <p className="mt-1">It cannot be paid twice. Cancel one of them.</p>
              <ul className="mt-2 space-y-1">{number.map((d) => <li key={d.billId}><button type="button" onClick={() => onOpen(d.billId)} className={link}>Open the other invoice ({d.status})</button></li>)}</ul>
            </div>
          )}
          {amount.length > 0 && (
            <div className="jd-inv-note is-wait is-block">
              <p className="font-bold text-[var(--warn-ink)]">{amount.some((d) => d.by === 'recipient') ? 'The same amount to the same recipient in the last 45 days, under another number.' : 'The same amount from this supplier in the last 45 days, under another number.'}</p>
              <ul className="mt-1 space-y-1">{amount.map((d) => <li key={d.billId}><button type="button" onClick={() => onOpen(d.billId)} className={link}>Open that invoice ({d.status})</button></li>)}</ul>
              {bill.duplicateAck ? (
                <p className="mt-2">Not a duplicate: “{bill.duplicateAck.reason}”</p>
              ) : canWrite ? (
                <form onSubmit={async (e) => { e.preventDefault(); if ((await onAcknowledge(reason)).ok) setReason(''); }} className="mt-2">
                  <label htmlFor={`ack-${bill.id}`} className="jd-inv-label">Why is it not a duplicate?</label>
                  <input id={`ack-${bill.id}`} value={reason} onChange={(e) => setReason(e.target.value)} minLength={8} maxLength={300} placeholder="For example: a second shipment, PO 7781" className="jd-inv-input" />
                  <button type="submit" disabled={busy || reason.trim().length < 8} className="dash-btn dash-btn-ghost mt-3 disabled:opacity-50">It is not a duplicate</button>
                </form>
              ) : null}
            </div>
          )}
        </div>
      )}
    </StepCard>
  );
}

function RecipientStep({ bill, canWrite, onMatch, busy }: { bill: BillView; canWrite: boolean; onMatch: (id: string, reason?: string) => Promise<{ ok: boolean }>; busy: string | null }) {
  const [changing, setChanging] = useState(false);
  const [otherId, setOtherId] = useState('');
  const [otherReason, setOtherReason] = useState('');
  // A suggested recipient whose name is only close, not the same: chosen with a written reason.
  const [closeId, setCloseId] = useState<string | null>(null);
  const [closeReason, setCloseReason] = useState('');
  const showChoices = canWrite && (!bill.recipient || changing);
  const supplier = bill.confirmed?.payee ?? bill.payee;
  const link = 'min-h-11 bg-transparent px-1 text-[14px] font-bold text-[var(--jd-ink)] underline decoration-1 underline-offset-2';
  return (
    <StepCard id={`recipient-${bill.id}`} title="Who is paid" icon={UserRoundCheck} state={bill.facts.recipientMatched && bill.facts.recipientVerified ? 'done' : 'open'}>
      {bill.recipient && (
        <div className="jd-inv-option is-on flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-extrabold text-[var(--jd-ink)]">{bill.recipient.name}</p>
            <p className="text-[14px] text-[var(--jd-sub)]">{bill.recipient.destination} · {COUNTRY_NAME[bill.recipient.country] ?? bill.recipient.country}</p>
          </div>
          <span className={cn('jd-pill', bill.recipient.verified ? 'jd-pill-ok' : 'jd-pill-wait')}>
            {bill.recipient.verified ? 'Verified' : bill.recipient.blocked === 'ownership_unproven' ? 'Ownership not proved' : 'Not verified'}
          </span>
          {canWrite && bill.status === 'review' && !changing && (
            <button type="button" onClick={() => setChanging(true)} className={link}>Change</button>
          )}
        </div>
      )}
      {bill.recipient && bill.recipientNameDiffers && (
        <p className="mt-2 text-[14px] text-[var(--jd-text)]">
          {bill.matchReason
            ? <>Paid for {supplier} because: “{bill.matchReason}”</>
            : <>The recipient’s name is close to {supplier}, not the same. Check it is the same business.</>}
        </p>
      )}
      {bill.recipientMissing && <p role="alert" className="mt-2 text-[14px] font-semibold text-[var(--error)]">The recipient this invoice was matched to is no longer in your list. Choose another.</p>}
      {bill.extraction.paymentDetailsRead === 'not_read' && (
        <p className="jd-inv-note is-block mt-3 text-[14px] leading-5">
          The bank account or wallet printed on this PDF was not read, so it was not compared with the recipient’s. Check it against your copy before you schedule.
        </p>
      )}
      {bill.extraction.paymentDetailsRead === 'zeke_pdf' && (
        <p className="jd-inv-note is-block mt-3 text-[14px] leading-5">
          The account or wallet check on this PDF rests on Zeke’s reading of it, not on text Splashz could compare itself. Check it against your copy before you schedule.
        </p>
      )}
      {bill.paymentDetailsDiffer && (
        <div role="alert" className="jd-inv-note is-wait mt-3 text-[14px] text-[var(--warn-ink)]">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p><strong className="font-bold">The invoice prints payment details that are not this recipient’s.</strong> The payment goes to the recipient on file, not to what the invoice says. If the supplier says its account changed, confirm it with them by phone and update the recipient in Recipients first.</p>
        </div>
      )}
      {showChoices && (
        <div className="mt-3">
          {bill.matches.length > 0 ? (
            <ul className="space-y-2">
              {bill.matches.map((m) => (
                <li key={m.id} className="jd-inv-option">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-extrabold text-[var(--jd-ink)]">{m.name}<span className="ml-2 text-[13px] font-medium text-[var(--jd-sub)]">{m.exact ? 'Same name' : 'Similar name'}</span></p>
                      <p className="text-[14px] text-[var(--jd-sub)]">{m.destination} · {COUNTRY_NAME[m.country] ?? m.country}</p>
                    </div>
                    {!m.verified ? (
                      <span className="inline-flex items-center gap-1 text-[14px] font-semibold text-[var(--warn-ink)]"><Lock size={13} aria-hidden="true" /> {m.blocked === 'ownership_unproven' ? 'Ownership not proved yet' : 'Not verified yet'}</span>
                    ) : m.exact ? (
                      <button type="button" disabled={busy !== null} onClick={async () => { if ((await onMatch(m.id)).ok) setChanging(false); }} className="dash-btn dash-btn-ghost disabled:opacity-50">Pay this recipient</button>
                    ) : closeId !== m.id ? (
                      <button type="button" disabled={busy !== null} onClick={() => { setCloseId(m.id); setCloseReason(''); }} className="dash-btn dash-btn-ghost disabled:opacity-50">Pay this recipient</button>
                    ) : null}
                  </div>
                  {m.verified && m.blocked === null && !m.exact && closeId === m.id && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (closeReason.trim().length < 8) return;
                        if ((await onMatch(m.id, closeReason.trim())).ok) { setChanging(false); setCloseId(null); setCloseReason(''); }
                      }}
                      className="mt-3 space-y-2 border-t border-[var(--jd-line)] pt-3"
                    >
                      <label htmlFor={`close-why-${m.id}`} className="jd-inv-label">{m.name} and {supplier} are not the same name. Why is this recipient paid for the invoice?</label>
                      <input id={`close-why-${m.id}`} value={closeReason} onChange={(e) => setCloseReason(e.target.value)} minLength={8} maxLength={300} aria-describedby={`close-why-help-${m.id}`} className="jd-inv-input" />
                      <p id={`close-why-help-${m.id}`} className="jd-inv-hint">At least 8 characters, for example: the same company under its registered name.</p>
                      <div className="flex flex-wrap gap-2">
                        <button type="submit" disabled={busy !== null || closeReason.trim().length < 8} className="dash-btn dash-btn-ghost disabled:opacity-50">Pay this recipient</button>
                        <button type="button" onClick={() => setCloseId(null)} className={link}>Not this one</button>
                      </div>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[15px] text-[var(--jd-text)]">No recipient in your list matches “{supplier}”.</p>
          )}
          {bill.otherRecipients.length > 0 && (
            <details className="mt-3 rounded-[14px] border border-[var(--jd-line)] px-4">
              <summary className="min-h-11 cursor-pointer py-3 text-[15px] font-bold text-[var(--jd-ink)]">Paid under another name</summary>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!otherId || otherReason.trim().length < 8) return;
                  if ((await onMatch(otherId, otherReason.trim())).ok) { setChanging(false); setOtherId(''); setOtherReason(''); }
                }}
                className="space-y-3 pb-4"
              >
                <p className="text-[14px] text-[var(--jd-sub)]">For a supplier paid through a trading name or an agent. Say why, and it is kept with the invoice.</p>
                <div>
                  <label htmlFor={`other-${bill.id}`} className="jd-inv-label">Recipient</label>
                  <select id={`other-${bill.id}`} value={otherId} onChange={(e) => setOtherId(e.target.value)} className="jd-inv-input">
                    <option value="">Choose a verified recipient</option>
                    {bill.otherRecipients.map((r) => <option key={r.id} value={r.id}>{r.name}, {r.destination}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor={`other-why-${bill.id}`} className="jd-inv-label">Why this recipient is paid for {supplier}</label>
                  <input id={`other-why-${bill.id}`} value={otherReason} onChange={(e) => setOtherReason(e.target.value)} minLength={8} maxLength={300} aria-describedby={`other-why-help-${bill.id}`} className="jd-inv-input" />
                  <p id={`other-why-help-${bill.id}`} className="jd-inv-hint">At least 8 characters, for example: its Philippine trading name.</p>
                </div>
                <button type="submit" disabled={busy !== null || !otherId || otherReason.trim().length < 8} className="dash-btn dash-btn-ghost disabled:opacity-50">Pay this recipient</button>
              </form>
            </details>
          )}
          <p className="mt-3 text-[14px] text-[var(--jd-sub)]">
            Not listed? <Link href="/dashboard/recipients" className="font-bold text-[var(--jd-ink)] underline decoration-1 underline-offset-2">Add the supplier in Recipients</Link>, then come back. A new recipient is screened before it can be paid.
          </p>
        </div>
      )}
    </StepCard>
  );
}

function ScheduleStep({ bill, headRef, canWrite, paymentFlowWired, paymentFlowCancels, act, busy, onChange, onUploadAnother }: {
  bill: BillView; headRef: React.Ref<HTMLHeadingElement>; canWrite: boolean; paymentFlowWired: boolean; paymentFlowCancels: boolean;
  act: (body: Record<string, unknown>, label: string) => Promise<{ ok: boolean; fields?: Record<string, string> }>;
  busy: string | null; onChange: (b: BillView) => void; onUploadAnother: () => void;
}) {
  const due = bill.confirmed?.dueDate ?? '';
  const today = todayIso();
  const [payOn, setPayOn] = useState(due && due >= today ? due : today);
  const [notWired, setNotWired] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const heading = `case-${bill.id}`;

  async function approve() {
    setSending(true);
    // The version of the invoice on screen: a changed one is refused, not paid.
    const r = await call<{ bill: BillView }>(`/api/bills/${encodeURIComponent(bill.id)}/approve`, { method: 'POST', body: JSON.stringify({ revision: bill.revision }) });
    setSending(false);
    if (r.body.code === 'PAYMENT_FLOW_NOT_WIRED') { setNotWired(r.body.error ?? null); return; }
    if (!r.ok) {
      toast.error(r.body.error ?? 'It was not sent for approval.');
      if (r.body.code === 'changed' && r.body.bill) onChange(r.body.bill);
      return;
    }
    onChange(r.body.bill);
    toast.success('Sent for approval');
  }

  const summary = (
    <dl className="jd-inv-rows mt-4">
      <div>
        <dt>Supplier</dt>
        <dd>{bill.confirmed?.payee ?? bill.payee}{bill.recipient && <small>{bill.recipient.destination} · {COUNTRY_NAME[bill.recipient.country] ?? bill.recipient.country}</small>}</dd>
      </div>
      <div><dt>They get</dt><dd className="dash-num">{amountLine(bill)}</dd></div>
      <div><dt>Invoice</dt><dd>{bill.confirmed?.invoiceNumber ?? ''}<small>Due {dueLabel(bill.confirmed?.dueDate)}</small></dd></div>
      {bill.scheduledFor && <div><dt>When</dt><dd>Pay on {dueLabel(bill.scheduledFor)}</dd></div>}
      <div><dt>Approval</dt><dd>By your owners, in Payments<small>The fee and the rate are shown before anyone signs</small></dd></div>
    </dl>
  );

  if (bill.status === 'review') {
    return (
      <>
        <h2 id={heading} ref={headRef} tabIndex={-1} className="jd-inv-h2 mt-6 outline-none">Pay or schedule</h2>
        <p className="jd-inv-lead">Choose the day it is paid. It then goes to your owners for approval.</p>
        {summary}
        {bill.blockers.length > 0 ? (
          <ul className="mt-4 space-y-1 text-[15px] text-[var(--jd-text)]">
            {bill.blockers.map((b) => <li key={b} className="flex gap-2"><span aria-hidden="true" className="text-[var(--jd-sub)]">·</span>{b}</li>)}
          </ul>
        ) : canWrite ? (
          <form onSubmit={(e) => { e.preventDefault(); void act({ action: 'schedule', payOn, revision: bill.revision }, 'schedule'); }} className="jd-inv-foot items-end justify-between">
            <div>
              <label htmlFor={`payon-${bill.id}`} className="jd-inv-label">Pay on <span className="font-medium text-[var(--jd-sub)]">(UTC date)</span></label>
              <input id={`payon-${bill.id}`} type="date" min={today} value={payOn} onChange={(e) => setPayOn(e.target.value)} className="jd-inv-input w-auto" />
              {due && payOn > due && <p className="jd-inv-error">That is after the due date ({dueLabel(due)}).</p>}
            </div>
            <button type="submit" disabled={busy !== null} className="dash-btn dash-btn-gold disabled:opacity-50"><ArrowRight className="h-4 w-4" aria-hidden="true" />Schedule payment</button>
          </form>
        ) : (
          <p className="mt-4 text-[15px] text-[var(--jd-sub)]">Ready to schedule.</p>
        )}
      </>
    );
  }

  if (bill.status === 'scheduled') {
    return (
      <>
        <h2 id={heading} ref={headRef} tabIndex={-1} className="jd-inv-h2 mt-6 outline-none">{BILL_STEP_LABEL.approve}</h2>
        <p className="jd-inv-lead">Scheduled to pay on <strong className="font-bold text-[var(--jd-ink)]">{dueLabel(bill.scheduledFor)}</strong>. The owners approve it in Transfer, with the fee and the rate shown before anyone signs.</p>
        {summary}
        {bill.needsRateQuote && <RateQuoteNote currency={bill.confirmed?.currency ?? null} />}
        {(!paymentFlowWired || notWired) && (
          <p role="status" className="jd-inv-note is-block mt-4 text-[14px] leading-5">
            {notWired ?? 'Approving from Invoices is not connected to Payments on this server yet. The invoice stays scheduled; nothing is sent for approval.'}
          </p>
        )}
        {canWrite && (
          <div className="jd-inv-foot">
            <button type="button" onClick={() => void act({ action: 'unschedule' }, 'unschedule')} disabled={busy !== null} className="dash-btn dash-btn-ghost disabled:opacity-50">Change it</button>
            <button type="button" onClick={() => void approve()} disabled={sending || !paymentFlowWired || Boolean(notWired) || bill.needsRateQuote} className="dash-btn dash-btn-gold disabled:opacity-50">
              {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ArrowRight className="h-4 w-4" aria-hidden="true" />} Send for approval
            </button>
          </div>
        )}
      </>
    );
  }

  if (bill.status === 'approving') {
    return (
      <>
        <div className="jd-inv-done is-wait mt-6"><Clock className="h-7 w-7" aria-hidden="true" /></div>
        <h2 id={heading} ref={headRef} tabIndex={-1} className="jd-inv-h2 mt-4 outline-none">Sent for approval</h2>
        <p className="jd-inv-lead">Waiting for the owners’ approval in Payments. It is marked paid when the payment settles on Sui.</p>
        {bill.approval && <p className="mt-2 break-all font-mono text-[13px] text-[var(--jd-sub)]">Payment {bill.approval.paymentIntentId}</p>}
        <div className="mt-5 flex flex-wrap gap-3">
          <Link href="/queue" className="dash-btn dash-btn-ghost">Open approvals</Link>
          {canWrite && <button type="button" onClick={onUploadAnother} className="dash-btn dash-btn-gold"><Upload className="h-4 w-4" aria-hidden="true" />Upload another</button>}
          {canWrite && paymentFlowCancels && (
            <button type="button" disabled={busy !== null} onClick={() => { if (window.confirm('Withdraw this invoice from approval? The payment waiting in Payments is dropped, and the invoice goes back to scheduled.')) void act({ action: 'withdraw' }, 'withdraw'); }} className="dash-btn dash-btn-ghost disabled:opacity-50">
              Withdraw from approval
            </button>
          )}
        </div>
      </>
    );
  }

  if (bill.status === 'paid') {
    return (
      <>
        <div className="jd-inv-done mt-6"><Check className="h-7 w-7" strokeWidth={3} aria-hidden="true" /></div>
        <h2 id={heading} ref={headRef} tabIndex={-1} className="jd-inv-h2 mt-4 outline-none">Paid</h2>
        <p className="jd-inv-lead">{bill.confirmed?.payee ?? bill.payee} was paid {amountLine(bill)}.</p>
        <ReceiptStep bill={bill} canWrite={canWrite} onChange={onChange} />
      </>
    );
  }

  return (
    <>
      <h2 id={heading} ref={headRef} tabIndex={-1} className="jd-inv-h2 mt-6 outline-none">Cancelled</h2>
      <p className="jd-inv-lead">This invoice was cancelled. It stays in your list, and nothing is paid for it.</p>
    </>
  );
}

// ─── Receipt and the self-billed e-invoice ──────────────────────────────────

function ReceiptStep({ bill, canWrite, onChange }: { bill: BillView; canWrite: boolean; onChange: (b: BillView) => void }) {
  const paid = bill.paid!;
  const rows: Array<[string, ReactNode]> = [
    ['Receipt no.', <span key="r" className="font-mono">{paid.receiptNo}</span>],
    ['Paid on', <LocalTime key="p" value={paid.at} locale="en-GB" options={STAMP} />],
    ['Amount', <span key="a" className="dash-num font-mono">{amountLine(bill)}</span>],
    ['Supplier', bill.confirmed?.payee ?? bill.payee],
    ['Supplier invoice', bill.confirmed?.invoiceNumber ?? ''],
    ['Paid to', bill.recipient?.destination ?? 'Recipient on file'],
    ['Approved by', paid.approvers.length > 0 ? paid.approvers.join(', ') : 'Recorded with the payment'],
  ];
  return (
    <>
      <StepCard id={`receipt-${bill.id}`} title={BILL_STEP_LABEL.receipt} icon={ReceiptText} state="done">
        <dl className="jd-inv-rows">
          {rows.map(([k, v]) => (
            <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
          ))}
        </dl>
        <div className="mt-3 flex flex-wrap gap-4">
          {paid.verifyUrl && (
            <a href={paid.verifyUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1.5 text-[14px] font-bold text-[var(--jd-ink)] underline decoration-1 underline-offset-2">
              Verify the payment on Sui <ExternalLink size={13} aria-hidden="true" />
            </a>
          )}
          <button type="button" onClick={() => window.print()} className="inline-flex min-h-11 items-center gap-1.5 bg-transparent text-[14px] font-bold text-[var(--jd-ink)]">
            <FileDown size={13} aria-hidden="true" /> Save as PDF
          </button>
        </div>
      </StepCard>
      <EInvoiceCard bill={bill} canWrite={canWrite} onChange={onChange} />
    </>
  );
}

function EInvoiceCard({ bill, canWrite, onChange }: { bill: BillView; canWrite: boolean; onChange: (b: BillView) => void }) {
  const foreign = bill.facts.foreignSupplier;
  const currency = bill.confirmed?.currency ?? '';
  const needsRate = currency !== 'MYR';
  const [form, setForm] = useState({ buyerTin: '', phone: '', stateCode: '', classification: '034', description: '', exchangeRateToMyr: '' });
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function make(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await call<{ eInvoice: unknown }>(`/api/bills/${encodeURIComponent(bill.id)}/e-invoice`, {
      method: 'POST',
      body: JSON.stringify({ ...form, exchangeRateToMyr: needsRate ? form.exchangeRateToMyr : undefined }),
    });
    setBusy(false);
    if (!r.ok) { setProblems(r.body.problems ?? [r.body.error ?? 'The e-invoice was not made.']); return; }
    setProblems([]);
    const fresh = await call<{ bill: BillView }>(`/api/bills/${encodeURIComponent(bill.id)}`);
    if (fresh.ok) onChange(fresh.body.bill);
    toast.success('Self-billed e-invoice made');
  }

  const input = 'jd-inv-input';

  return (
    <StepCard id={`einvoice-${bill.id}`} title="Self-billed e-invoice (MyInvois)" icon={Sparkles} state={bill.eInvoice ? 'done' : 'open'}>
      {!foreign ? (
        <p className="text-[15px] text-[var(--jd-text)]">The supplier is in Malaysia, so it issues the e-invoice itself. Nothing to make here.</p>
      ) : bill.eInvoice ? (
        <div className="space-y-3 text-[15px] text-[var(--jd-text)]">
          <p>Made {bill.eInvoice.generatedAt ? <LocalTime value={bill.eInvoice.generatedAt} locale="en-GB" options={STAMP} /> : ''}. Submit it in the MyInvois portal, and check the filing deadline with your tax adviser.</p>
          <div className="flex flex-wrap gap-2">
            <a href={`/api/bills/${encodeURIComponent(bill.id)}/e-invoice?download=1`} className="dash-btn"><FileDown size={14} aria-hidden="true" /> Download the file</a>
            <a href={MYINVOIS_PORTAL_URL} target="_blank" rel="noreferrer" className="dash-btn dash-btn-ghost">Open the MyInvois portal <ExternalLink size={13} aria-hidden="true" /></a>
          </div>
          <p className="break-all font-mono text-[12px] text-[var(--jd-sub)]">SHA-256 {bill.eInvoice.sha256}</p>
        </div>
      ) : canWrite ? (
        <form onSubmit={make} className="space-y-3">
          <p className="text-[14px] leading-5 text-[var(--jd-sub)]">A supplier outside Malaysia is not in MyInvois, so your business issues this e-invoice. The supplier’s details are filled in from the invoice; these are yours.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`tin-${bill.id}`} className="jd-inv-label">Your TIN<span className="jd-inv-req" aria-hidden="true">*</span></label>
              <input id={`tin-${bill.id}`} value={form.buyerTin} onChange={(e) => setForm({ ...form, buyerTin: e.target.value })} placeholder="C1234567890" autoComplete="off" className={input} />
            </div>
            <div>
              <label htmlFor={`phone-${bill.id}`} className="jd-inv-label">Contact number<span className="jd-inv-req" aria-hidden="true">*</span></label>
              <input id={`phone-${bill.id}`} type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+60 3 2161 0000" autoComplete="tel" className={input} />
            </div>
            <div>
              <label htmlFor={`state-${bill.id}`} className="jd-inv-label">State<span className="jd-inv-req" aria-hidden="true">*</span></label>
              <select id={`state-${bill.id}`} value={form.stateCode} onChange={(e) => setForm({ ...form, stateCode: e.target.value })} className={input}>
                <option value="">Choose</option>
                {Object.entries(MY_STATE_CODES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={`class-${bill.id}`} className="jd-inv-label">What it paid for</label>
              <select id={`class-${bill.id}`} value={form.classification} onChange={(e) => setForm({ ...form, classification: e.target.value })} className={input}>
                {Object.entries(SELF_BILLED_CLASSIFICATIONS).map(([code, name]) => <option key={code} value={code}>{name.replace('Self-billed - ', '')}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor={`desc-${bill.id}`} className="jd-inv-label">Description<span className="jd-inv-req" aria-hidden="true">*</span></label>
              <input id={`desc-${bill.id}`} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="For example: capacitor reels" className={input} />
            </div>
            {needsRate && (
              <div className="sm:col-span-2">
                <label htmlFor={`rate-${bill.id}`} className="jd-inv-label">MYR per 1 {currency === 'USDC' ? 'USD' : currency}<span className="jd-inv-req" aria-hidden="true">*</span></label>
                <input id={`rate-${bill.id}`} inputMode="decimal" value={form.exchangeRateToMyr} onChange={(e) => setForm({ ...form, exchangeRateToMyr: e.target.value })} aria-describedby={`rate-${bill.id}-help`} className={cn(input, 'font-mono')} />
                <p id={`rate-${bill.id}-help`} className="jd-inv-hint">The rate you use for tax, such as Bank Negara Malaysia’s for the payment date. Splashz does not fill this in.{currency === 'USDC' ? ' USDC is recorded as USD.' : ''}</p>
              </div>
            )}
          </div>
          {problems.length > 0 && (
            <ul role="alert" className="jd-inv-note is-bad is-block space-y-1 text-[14px] text-[var(--error)]">
              {problems.map((p) => <li key={p}>{p}</li>)}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className="dash-btn disabled:opacity-50">{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null} Make the e-invoice file</button>
            <a href={MYINVOIS_PORTAL_URL} target="_blank" rel="noreferrer" className="dash-btn dash-btn-ghost">Open the MyInvois portal <ExternalLink size={13} aria-hidden="true" /></a>
          </div>
        </form>
      ) : (
        <p className="text-[15px] text-[var(--jd-sub)]">Someone who can change invoices makes this file.</p>
      )}
    </StepCard>
  );
}
