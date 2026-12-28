'use client';

import { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, Clock3, Loader2, RefreshCcw, ShieldQuestion, Undo2, UserRoundCheck, XCircle } from 'lucide-react';

import AdminPageHead from '@/components/admin/AdminPageHead';
import LocalTime from '@/components/LocalTime';

type ChangeFields = Record<string, string>;

type AdminProfileRequest = {
  id: string;
  email: string;
  state: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  changes: ChangeFields;
  before: ChangeFields;
  note: string | null;
  submittedAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionReason: string | null;
  currentProfile: { displayName: string; organization: string; tier: string };
};

const FIELD_LABELS: Record<string, string> = {
  displayName: 'Display name',
  organization: 'Organization',
  phone: 'Phone',
  country: 'Country',
  timezone: 'Timezone',
  tier: 'Account tier',
};

const TIER_LABELS: Record<string, string> = {
  TIER_1: 'Tier 1 · Prime',
  TIER_2: 'Tier 2 · Growth',
  TIER_3: 'Tier 3 · Starter',
};

const display = (field: string, value: string | undefined) =>
  field === 'tier' ? (TIER_LABELS[value ?? ''] ?? value ?? '-') : (value || '-');

export default function AdminProfileRequests({ initialRequests }: { initialRequests: AdminProfileRequest[] }) {
  const [requests, setRequests] = useState(initialRequests);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const response = await fetch('/api/admin/profile-requests', { cache: 'no-store' });
    if (response.ok) {
      const body = await response.json() as { requests: AdminProfileRequest[] };
      setRequests(body.requests);
    }
  }, []);

  useEffect(() => {
    const interval = window.setInterval(() => { void refresh(); }, 30_000);
    return () => window.clearInterval(interval);
  }, [refresh]);

  async function decide(id: string, action: 'approve' | 'reject') {
    setBusyId(id);
    setError(null);
    try {
      const response = await fetch(`/api/admin/profile-requests/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, reason: reasons[id] ?? '' }),
      });
      if (!response.ok) throw new Error((await response.json()).error ?? 'Decision failed.');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decision failed.');
    } finally {
      setBusyId(null);
    }
  }

  const pending = requests.filter((r) => r.state === 'PENDING');
  const decided = requests.filter((r) => r.state !== 'PENDING').slice(0, 12);

  return (
    <div className="space-y-6">
      <AdminPageHead
        title="Profile change requests"
        aside={(
          <button type="button" onClick={() => void refresh()} className="dash-btn dash-btn-ghost ja-btn-sm">
            <RefreshCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
        )}
      >
        What a customer changes on their profile applies only after you approve it, tier moves included.
      </AdminPageHead>

      {error && (
        <div className="rounded-xl border border-[var(--error)] bg-[var(--error-bg)] px-4 py-3 text-sm font-semibold text-[var(--error)]">{error}</div>
      )}

      {pending.length === 0 ? (
        <div className="ja-empty px-6 py-10 text-center">
          <ShieldQuestion className="mx-auto h-8 w-8 text-[var(--jd-teal)]" />
          <p className="mt-3 text-sm font-bold text-[var(--jd-ink)]">No requests waiting for review</p>
          <p className="mt-1 text-[13px] text-[var(--jd-text)]">New customer profile edits will appear here for approval.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {pending.map((request) => (
            <article key={request.id} className="overflow-hidden dash-surface">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--jd-line)] bg-[var(--jd-mint-bg)] px-5 py-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--jd-teal-deep)] text-[13px] font-black text-white">
                    {request.currentProfile.displayName.slice(0, 2).toUpperCase()}
                  </span>
                  <div>
                    <div className="text-sm font-black text-[var(--jd-ink)]">{request.currentProfile.organization}</div>
                    <div className="text-[13px] text-[var(--jd-text)]">{request.email} · {TIER_LABELS[request.currentProfile.tier] ?? request.currentProfile.tier}</div>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-[13px] font-bold text-[var(--gold-ink)]">
                  <Clock3 className="h-3.5 w-3.5" />
                  <LocalTime value={request.submittedAt} />
                </div>
              </div>

              <div className="space-y-2 px-5 py-4">
                {Object.entries(request.changes).map(([field, next]) => (
                  <div key={field} className="grid items-center gap-2 rounded-lg bg-[var(--jd-mint-bg)] px-3 py-2.5 text-sm sm:grid-cols-[130px_1fr_auto_1fr]">
                    <span className="text-[13px] font-black text-[var(--jd-text)]">{FIELD_LABELS[field] ?? field}</span>
                    <span className="font-semibold text-[var(--jd-text)] line-through decoration-[var(--jd-sub)]">{display(field, request.before[field])}</span>
                    <span aria-hidden="true" className="hidden text-[var(--jd-teal)] sm:block">→</span>
                    <span className="font-black text-[var(--jd-ink)]">{display(field, next)}</span>
                  </div>
                ))}
                {request.note && (
                  <p className="pt-1 text-[13px] text-[var(--jd-text)]">Customer note: “{request.note}”</p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-[var(--jd-line)] px-5 py-3">
                <input
                  value={reasons[request.id] ?? ''}
                  onChange={(event) => setReasons((c) => ({ ...c, [request.id]: event.target.value }))}
                  aria-label="Decision note, optional, shown to the customer"
                  placeholder="Decision note (optional, shown to the customer)"
                  className="min-h-11 min-w-[220px] flex-1 rounded-lg border border-[var(--jd-sub)] bg-white px-3 py-2 text-[13px] text-[var(--jd-ink)] focus:border-[var(--jd-teal)] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={busyId === request.id}
                  onClick={() => void decide(request.id, 'approve')}
                  className="dash-btn ja-btn-sm"
                >
                  {busyId === request.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserRoundCheck className="h-3.5 w-3.5" />}
                  Approve &amp; apply
                </button>
                <button
                  type="button"
                  disabled={busyId === request.id}
                  onClick={() => void decide(request.id, 'reject')}
                  className="dash-btn ja-btn-sm ja-btn-danger"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Reject
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {decided.length > 0 && (
        <section>
          <h2 className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">Recently decided</h2>
          <div className="mt-2 space-y-1.5">
            {decided.map((request) => (
              <div key={request.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-white/70 px-4 py-2.5 text-[13px]">
                <StateBadge state={request.state} />
                <span className="font-bold text-[var(--jd-ink)]">{request.email}</span>
                <span className="text-[var(--jd-text)]">{Object.keys(request.changes).map((f) => FIELD_LABELS[f] ?? f).join(', ')}</span>
                <span className="ml-auto text-[var(--jd-text)]">
                  {request.decidedBy ? `${request.decidedBy} · ` : ''}
                  {request.decidedAt ? <LocalTime value={request.decidedAt} /> : ''}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function StateBadge({ state }: { state: AdminProfileRequest['state'] }) {
  const map = {
    PENDING: ['bg-[var(--gold-tint)] text-[var(--gold-ink)]', Clock3],
    APPROVED: ['bg-[var(--jd-mint-bg)] text-[var(--jd-teal)]', BadgeCheck],
    REJECTED: ['bg-[var(--error-bg)] text-[var(--error)]', XCircle],
    CANCELLED: ['bg-[var(--jd-line)] text-[var(--jd-sub)]', Undo2],
  } as const;
  const [cls, Icon] = map[state];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-black ${cls}`}>
      <Icon className="h-3 w-3" />
      {state.charAt(0) + state.slice(1).toLowerCase()}
    </span>
  );
}
