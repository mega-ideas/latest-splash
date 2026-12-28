'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardCheck, FileText, Loader2, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';

import AdminPageHead, { AdminFigures } from '@/components/admin/AdminPageHead';
import LocalTime from '@/components/LocalTime';
import type { KybCaseRecord, KybReviewState } from '@/lib/server/kyb';

type Props = {
  initialCases: KybCaseRecord[];
};

const stateLabels: Record<KybReviewState, string> = {
  SUBMITTED: 'Submitted',
  IN_REVIEW: 'In review',
  NEEDS_INFORMATION: 'Needs info',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
};

function stateClass(state: KybReviewState) {
  if (state === 'NEEDS_INFORMATION') return 'border-[var(--gold-light)] bg-[var(--gold-tint)] text-[var(--gold-ink)]';
  if (state === 'APPROVED') return 'border-[var(--jd-line)] bg-[var(--jd-mint-bg)] text-[var(--jd-sub)]';
  if (state === 'REJECTED') return 'border-[var(--error)] bg-[var(--error-bg)] text-[var(--error)]';
  return 'border-[var(--jd-line)] bg-white text-[var(--jd-sub)]';
}

export default function AdminKybConsole({ initialCases }: Props) {
  const [cases, setCases] = useState(initialCases);
  const [selectedId, setSelectedId] = useState(initialCases[0]?.id ?? '');
  const [note, setNote] = useState('');
  const [loadingAction, setLoadingAction] = useState<KybReviewState | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const selected = useMemo(() => cases.find((item) => item.id === selectedId) ?? cases[0] ?? null, [cases, selectedId]);

  async function refreshCases() {
    setRefreshing(true);

    try {
      const response = await fetch('/api/admin/kyb', { cache: 'no-store' });
      const body = await response.json() as { cases?: KybCaseRecord[]; error?: string };

      if (!response.ok || !body.cases) {
        throw new Error(body.error ?? 'KYB queue refresh failed');
      }

      setCases(body.cases);
      setSelectedId((current) => body.cases?.some((item) => item.id === current) ? current : body.cases?.[0]?.id ?? '');
      toast.success('KYB queue refreshed');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'KYB queue refresh failed';
      toast.error(message);
    } finally {
      setRefreshing(false);
    }
  }

  async function updateCase(state: KybReviewState) {
    if (!selected) return;
    setLoadingAction(state);

    try {
      const response = await fetch(`/api/admin/kyb/${selected.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state, note, assignedTo: 'staff@splash.finance' }),
      });
      const body = await response.json() as { case?: KybCaseRecord; error?: string };

      if (!response.ok || !body.case) {
        throw new Error(body.error ?? 'KYB review update failed');
      }

      setCases((current) => current.map((item) => (item.id === body.case?.id ? body.case : item)));
      setSelectedId(body.case.id);
      setNote('');
      toast.success(`KYB case marked ${String(stateLabels[state] ?? state).toLowerCase()}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'KYB review update failed';
      toast.error(message);
    } finally {
      setLoadingAction(null);
    }
  }

  const pendingCount = cases.filter((item) => item.state === 'SUBMITTED' || item.state === 'IN_REVIEW' || item.state === 'NEEDS_INFORMATION').length;
  const approvedCount = cases.filter((item) => item.state === 'APPROVED').length;
  const rejectedCount = cases.filter((item) => item.state === 'REJECTED').length;

  return (
    <div className="space-y-6">
      <AdminPageHead
        title="KYB approval verification"
        aside={<AdminFigures items={[{ label: 'Pending', value: pendingCount }, { label: 'Approved', value: approvedCount }, { label: 'Rejected', value: rejectedCount }]} />}
      >
        Check the business registration, directors, owners behind the company, and sanctions or PEP flags. Write down why you approved or refused.
      </AdminPageHead>

      <section className="grid items-start gap-6 xl:grid-cols-[0.95fr_1.35fr]">
        <div className="dash-surface p-4">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">Review queue</h2>
            <button type="button" disabled={refreshing} onClick={() => void refreshCases()} className="dash-btn dash-btn-ghost ja-btn-sm">
              {refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <ClipboardCheck className="h-4 w-4 text-[var(--jd-teal)]" />}
              Refresh
            </button>
          </div>
          <div className="space-y-3">
            {cases.map((item) => (
              <button key={item.id} type="button" onClick={() => setSelectedId(item.id)} className={`w-full rounded-2xl border p-4 text-left transition ${selected?.id === item.id ? 'border-[var(--jd-teal)] bg-[var(--jd-mint-bg)]' : 'border-[var(--jd-line)] hover:border-[var(--jd-teal)]'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate font-bold text-[var(--jd-ink)]">{item.businessName}</div>
                    <div className="mt-1 font-mono text-[13px] text-[var(--jd-sub)]">{item.registrationNumber}</div>
                  </div>
                  <span className={`shrink-0 rounded-full border px-2.5 py-1 text-[13px] font-bold ${stateClass(item.state)}`}>{stateLabels[item.state]}</span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-[13px] text-[var(--jd-sub)]">
                  <div>Risk: {plain(item.riskTier)}</div>
                  <div>Access: {plain(item.corridorAccess)}</div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {selected && (
          <div className="space-y-5">
            <section className="dash-surface p-6">
              <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                <div>
                  <div className="text-[13px] font-bold text-[var(--jd-teal)]">{selected.id}</div>
                  <h2 className="mt-2 text-2xl font-black text-[var(--jd-ink)]">{selected.businessName}</h2>
                  <p className="mt-1 text-sm text-[var(--jd-sub)]">Registration number {selected.registrationNumber}</p>
                </div>
                <span className={`self-start rounded-full border px-3 py-1 text-[13px] font-bold ${stateClass(selected.state)}`}>{stateLabels[selected.state]}</span>
              </div>

              <div className="mt-6 grid gap-3 md:grid-cols-4">
                <Info label="Risk tier" value={plain(selected.riskTier)} />
                <Info label="Corridor access" value={plain(selected.corridorAccess)} />
                <Info label="Assigned to" value={selected.assignedTo ?? 'Unassigned'} />
                <Info label="Sumsub applicant" value={selected.sumsubApplicantId ?? 'Not linked'} />
              </div>
            </section>

            <section className="grid items-start gap-5 lg:grid-cols-2">
              <div className="dash-surface p-5">
                <div className="mb-4 flex items-center gap-2 font-bold text-[var(--jd-ink)]"><FileText className="h-5 w-5 text-[var(--jd-teal)]" /> Documents</div>
                <div className="space-y-3">
                  {selected.documents.map((document) => (
                    <div key={document.sha256} className="rounded-xl border border-[var(--jd-line)] bg-[var(--jd-mint-bg)] p-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-bold text-[var(--jd-ink)]">{document.name}</div>
                          <div className="mt-1 text-[13px] text-[var(--jd-sub)]">{plain(document.kind).replace('Ssm', 'SSM').replace(' id', ' ID')}, {(document.size / 1024).toFixed(1)} KB</div>
                        </div>
                        <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[13px] font-bold text-[var(--jd-sub)]">{plain(document.virusScanResult)}</span>
                      </div>
                      <div className="mt-2 break-all font-mono text-[13px] text-[var(--jd-sub)]">SHA-256 {document.sha256}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="dash-surface p-5">
                <div className="mb-4 flex items-center gap-2 font-bold text-[var(--jd-ink)]"><ShieldAlert className="h-5 w-5 text-[var(--gold-ink)]" /> Manual decision</div>
                <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={5} aria-label="Reason for this decision" placeholder="Why you approve, refuse, or need more" className="w-full resize-none rounded-xl border border-[var(--jd-sub)] bg-white px-4 py-3 text-sm outline-none focus:border-[var(--jd-teal)]" />
                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  <ActionButton state="IN_REVIEW" label="Start review" loadingAction={loadingAction} onClick={updateCase} />
                  <ActionButton state="NEEDS_INFORMATION" label="Request info" loadingAction={loadingAction} onClick={updateCase} />
                  <ActionButton state="APPROVED" label="Approve KYB" loadingAction={loadingAction} onClick={updateCase} />
                  <ActionButton state="REJECTED" label="Reject KYB" loadingAction={loadingAction} onClick={updateCase} />
                </div>
                <div className="mt-4 rounded-xl border border-[var(--warn)] bg-[var(--warn-bg)] p-3 text-[13px] leading-5 text-[var(--jd-sub)]">
                  <AlertTriangle className="mr-2 inline h-4 w-4 text-[var(--warn)]" /> Approval opens this customer’s access in Splashz. The contracts still check every transfer on their own.
                </div>
              </div>
            </section>

            <section className="dash-surface p-5">
              <div className="mb-4 flex items-center gap-2 font-bold text-[var(--jd-ink)]"><CheckCircle2 className="h-5 w-5 text-[var(--jd-teal)]" /> Audit trail</div>
              <div className="space-y-3">
                {selected.auditTrail.map((event) => (
                  <div key={event.id} className="rounded-xl bg-[var(--jd-mint-bg)] p-3 text-sm">
                    <div className="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
                      <span className="font-bold text-[var(--jd-ink)]">{event.action}</span>
                      <span className="text-[13px] text-[var(--jd-sub)]"><LocalTime value={event.createdAt} /></span>
                    </div>
                    <div className="mt-1 text-[13px] text-[var(--jd-sub)]">{event.actor}{event.note ? ` · ${event.note}` : ''}</div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </section>
    </div>
  );
}

/** 'NEEDS_INFORMATION' → 'Needs information'. */
function plain(value: string) {
  const words = value.replaceAll('_', ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-[var(--jd-mint-bg)] p-3">
      <div className="text-[13px] font-bold text-[var(--jd-sub)]">{label}</div>
      <div className="mt-1 truncate text-sm font-bold text-[var(--jd-ink)]">{value}</div>
    </div>
  );
}

function ActionButton({ state, label, loadingAction, onClick }: { state: KybReviewState; label: string; loadingAction: KybReviewState | null; onClick: (state: KybReviewState) => Promise<void> }) {
  const isLoading = loadingAction === state;

  return (
    <button type="button" disabled={Boolean(loadingAction)} onClick={() => void onClick(state)} className={`dash-btn ja-btn-sm ${state === 'APPROVED' ? '' : state === 'REJECTED' ? 'ja-btn-danger' : 'dash-btn-ghost'}`}>
      {isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
      {label}
    </button>
  );
}
