'use client';

import { useCallback, useEffect, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import AdminPageHead, { AdminFigures } from '@/components/admin/AdminPageHead';
import LocalTime from '@/components/LocalTime';
import { documentLabel, VOLUME_BANDS } from '@/lib/compliance/company-check';
import type { PausableBusiness, StaffCase, StaffCaseSummary } from '@/lib/server/company-check';

type Lists = { cases: StaffCaseSummary[]; businesses: PausableBusiness[] };
type Reply = { error?: string; warning?: string };

const STATUS_WORDS: Record<string, string> = {
  submitted: 'Waiting for you',
  more_needed: 'Asked for more',
  approved: 'Approved',
  rejected: 'Rejected',
};
const HISTORY_WORDS: Record<string, string> = {
  submitted: 'Sent for checking',
  document_added: 'Added a file',
  document_removed: 'Removed a file',
  document_opened: 'Opened a file',
  approved: 'Approved',
  rejected: 'Rejected',
  more_needed: 'Asked for more',
  paused: 'Paused the business',
  unpaused: 'Unpaused the business',
  verify_prepared: 'Made the signing for the account',
};
const ROLE_WORDS = { director: 'Director', owner: 'Owner', both: 'Director and owner' } as const;
const AREA = 'w-full resize-none rounded-xl border border-[var(--jd-sub)] bg-white px-4 py-3 text-base outline-none focus:border-[var(--jd-teal)] focus-ring';

const countryName = (code: string) => (code ? new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code : 'Not given');

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...init });
  const body = (await response.json().catch(() => ({}))) as T & Reply;
  if (!response.ok) throw new Error(body.error ?? 'That did not work. Try again.');
  return body;
}

const post = (method: 'POST' | 'PATCH', body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** Splashz's own company check: the cases businesses sent, and pausing a business. */
export default function AdminCompanyChecks() {
  const [lists, setLists] = useState<Lists | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState<StaffCase | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [pausing, setPausing] = useState<string | null>(null);
  const [pauseReason, setPauseReason] = useState('');

  const load = useCallback(async () => {
    try {
      setLists(await call<Lists>('/api/admin/company-check'));
      setProblem(null);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The company checks could not be loaded.');
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const show = (id: string) =>
    run(async () => {
      setOpen((await call<{ case: StaffCase }>(`/api/admin/company-check/${id}`)).case);
      setReason('');
    });

  const decide = (decision: 'approve' | 'reject' | 'more') =>
    run(async () => {
      if (!open) return;
      const reply = await call<Reply>(`/api/admin/company-check/${open.id}`, post('PATCH', { decision, reason }));
      if (reply.warning) toast.warning(reply.warning);
      else toast.success(decision === 'approve' ? 'Approved' : decision === 'reject' ? 'Rejected' : 'Asked for more');
      await load();
      await show(open.id);
    });

  const pause = (business: PausableBusiness) =>
    run(async () => {
      const paused = business.lifecycle !== 'SUSPENDED';
      await call('/api/admin/company-check/pause', post('POST', { orgId: business.orgId, paused, reason: pauseReason }));
      toast.success(paused ? `${business.name} is paused` : `${business.name} can move money again`);
      setPausing(null);
      setPauseReason('');
      await load();
    });

  const count = (status: string) => lists?.cases.filter((c) => c.status === status).length ?? 0;
  const form = open?.form;

  return (
    <div className="mb-10 space-y-6">
      <AdminPageHead
        title="Company checks"
        aside={<AdminFigures items={[{ label: 'Waiting', value: count('submitted') }, { label: 'Asked for more', value: count('more_needed') }, { label: 'Approved', value: count('approved') }]} />}
      >
        Splashz&apos;s own check. Every document you open is recorded with your name and the time.
      </AdminPageHead>

      {problem && <p role="alert" className="dash-surface p-4 font-bold text-[var(--error)]">{problem}</p>}

      <section className="grid items-start gap-6 xl:grid-cols-[0.95fr_1.35fr]">
        <div className="dash-surface p-4">
          <h2 className="mb-3 text-[19px] font-black text-[var(--jd-ink)]">Cases</h2>
          {!lists && !problem && <p role="status" className="text-sm text-[var(--jd-sub)]">Loading…</p>}
          {lists && lists.cases.length === 0 && <p className="text-sm text-[var(--jd-sub)]">No business has sent a case yet.</p>}
          <ul className="space-y-2">
            {lists?.cases.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => void show(c.id)}
                  aria-pressed={open?.id === c.id}
                  className={`focus-ring w-full rounded-xl border-2 px-4 py-3 text-left ${open?.id === c.id ? 'border-[var(--jd-ink)] bg-[var(--jd-mint-bg)]' : 'border-[var(--jd-line)] bg-white'}`}
                >
                  <span className="block font-bold text-[var(--jd-ink)]">{c.companyName}</span>
                  <span className="block text-sm text-[var(--jd-sub)]">
                    {countryName(c.country)}. {STATUS_WORDS[c.status] ?? c.status}
                    {c.submittedAt && <>. <LocalTime value={c.submittedAt} /></>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>

        {open && form ? (
          <div className="space-y-4">
            <div className="dash-surface p-5">
              <h2 className="text-[19px] font-black text-[var(--jd-ink)]">{form.legalName}</h2>
              <p className="mb-4 text-sm text-[var(--jd-sub)]">{STATUS_WORDS[open.status] ?? open.status}. Sent by {open.submittedBy ?? 'the business'}.</p>
              <Facts
                items={[
                  ['Registration number', form.registrationNumber],
                  ['Country', countryName(form.country)],
                  ...(form.runFrom ? [['Run from', `${countryName(form.runFrom)}, they say. Ask for proof of the office, staff and bank there before you approve.`] as [string, string]] : []),
                  ['Registered address', [form.addressLine, form.city, form.postcode].filter(Boolean).join(', ')],
                  ['Business', form.businessActivity],
                  ['Website', form.website || 'None'],
                  ['Monthly volume', VOLUME_BANDS.find((b) => b.value === form.volumeBand)?.label ?? 'Not given'],
                  ['Source of funds', form.sourceOfFunds],
                  ['Declarations', form.declarations.truthful && form.declarations.notUsPerson && form.declarations.consent ? 'All three made' : 'Not complete'],
                ]}
              />
            </div>

            <div className="dash-surface p-5">
              <h3 className="mb-3 font-black text-[var(--jd-ink)]">Directors and owners</h3>
              <ul className="space-y-4">
                {form.people.map((p) => (
                  <li key={p.id}>
                    <p className="mb-2 font-bold text-[var(--jd-ink)]">{p.fullName}, {ROLE_WORDS[p.role]}</p>
                    <Facts
                      items={[
                        ['Date of birth', p.dateOfBirth],
                        ['Nationality', countryName(p.nationality)],
                        ['ID or passport', p.idNumber],
                        ['Share', p.sharePercent ? `${p.sharePercent} percent` : 'Not given'],
                      ]}
                    />
                  </li>
                ))}
              </ul>
            </div>

            <div className="dash-surface p-5">
              <h3 className="mb-3 font-black text-[var(--jd-ink)]">Documents</h3>
              <ul className="space-y-2">
                {open.documents.map((d) => (
                  <li key={d.id}>
                    <a className="focus-ring flex min-h-11 items-center gap-3 rounded-xl border-2 border-[var(--jd-line)] bg-white px-4 py-2" href={`/api/admin/company-check/${open.id}/documents/${d.id}`} download>
                      <Download className="h-4 w-4 shrink-0 text-[var(--jd-teal)]" aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-[var(--jd-ink)]">
                          {documentLabel(d.kind, form.country)}
                          {d.personId && `: ${form.people.find((p) => p.id === d.personId)?.fullName ?? 'person removed'}`}
                        </span>
                        <span className="block text-sm text-[var(--jd-sub)] [overflow-wrap:anywhere]">{d.fileName}, {Math.max(1, Math.round(d.sizeBytes / 1024))} KB</span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            {open.status === 'submitted' && (
              <div className="dash-surface p-5">
                <h3 className="mb-3 font-black text-[var(--jd-ink)]">Decision</h3>
                <label className="mb-3 block text-sm font-bold text-[var(--jd-ink)]">
                  Reason. Needed to reject or ask for more, and the business reads it.
                  <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={4} className={`mt-2 ${AREA}`} />
                </label>
                <div className="flex flex-wrap gap-3">
                  <button type="button" disabled={busy} onClick={() => void decide('approve')} className="dash-btn dash-btn-gold">
                    {busy && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                    Approve
                  </button>
                  <button type="button" disabled={busy} onClick={() => void decide('more')} className="dash-btn dash-btn-ghost">Ask for more</button>
                  <button type="button" disabled={busy} onClick={() => void decide('reject')} className="dash-btn dash-btn-ghost">Reject</button>
                </div>
              </div>
            )}

            <div className="dash-surface p-5">
              <h3 className="mb-3 font-black text-[var(--jd-ink)]">What happened</h3>
              <ul className="space-y-2 text-sm text-[var(--jd-ink)]">
                {open.history.map((h, index) => (
                  <li key={index}>
                    <span className="font-bold">{HISTORY_WORDS[h.action] ?? h.action}</span> by {h.by}, <LocalTime value={h.at} />
                    {h.note && <span className="block text-[var(--jd-sub)] [overflow-wrap:anywhere]">{h.note}</span>}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : (
          <p className="dash-surface p-6 text-sm text-[var(--jd-sub)]">Choose a case to read it.</p>
        )}
      </section>

      <section className="dash-surface p-5">
        <h2 className="text-[19px] font-black text-[var(--jd-ink)]">Pause a business</h2>
        <p className="mb-3 text-sm text-[var(--jd-sub)]">A paused business cannot move money. It is told, with your reason.</p>
        {lists && lists.businesses.length === 0 && <p className="text-sm text-[var(--jd-sub)]">No business is approved yet.</p>}
        <ul className="space-y-3">
          {lists?.businesses.map((b) => (
            <li key={b.orgId}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="font-bold text-[var(--jd-ink)]">
                  {b.name}
                  {b.lifecycle === 'SUSPENDED' && <span className="ml-2 text-sm text-[var(--error)]">Paused</span>}
                </span>
                <button type="button" aria-expanded={pausing === b.orgId} onClick={() => { setPausing(pausing === b.orgId ? null : b.orgId); setPauseReason(''); }} className="dash-btn dash-btn-ghost ja-btn-sm">
                  {b.lifecycle === 'SUSPENDED' ? 'Unpause' : 'Pause'}
                </button>
              </div>
              {pausing === b.orgId && (
                <div className="mt-2 space-y-2">
                  <label className="block text-sm font-bold text-[var(--jd-ink)]">
                    Reason
                    <textarea value={pauseReason} onChange={(event) => setPauseReason(event.target.value)} rows={2} className={`mt-1 ${AREA}`} />
                  </label>
                  <button type="button" disabled={busy || pauseReason.trim().length < 5} onClick={() => void pause(b)} className="dash-btn dash-btn-gold ja-btn-sm">
                    {b.lifecycle === 'SUSPENDED' ? `Unpause ${b.name}` : `Pause ${b.name}`}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Facts({ items }: { items: [string, string][] }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2">
      {items.map(([term, value]) => (
        <div key={term} className="min-w-0">
          <dt className="text-sm text-[var(--jd-sub)]">{term}</dt>
          <dd className="font-bold text-[var(--jd-ink)] [overflow-wrap:anywhere]">{value || 'Not given'}</dd>
        </div>
      ))}
    </dl>
  );
}
