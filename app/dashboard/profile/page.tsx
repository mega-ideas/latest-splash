'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  Building2,
  Clock3,
  Globe2,
  Loader2,
  Mail,
  Phone,
  Save,
  ShieldCheck,
  Undo2,
  UserRound,
  XCircle,
} from 'lucide-react';

import ApprovalFlow from '@/components/approvals/ApprovalFlow';
import DashPageHeader from '@/components/dashboard/DashPageHeader';
import LocalTime from '@/components/LocalTime';
import '@/styles/jade-profile.css';

// Mirrors lib/server/customer-profile.ts (client copy of the wire types).
type AccountTier = 'TIER_1' | 'TIER_2' | 'TIER_3';

type Profile = {
  email: string;
  displayName: string;
  organization: string;
  phone: string;
  country: string;
  timezone: string;
  tier: AccountTier;
  updatedAt: string;
};

type ChangeFields = Partial<Pick<Profile, 'displayName' | 'organization' | 'phone' | 'country' | 'timezone' | 'tier'>>;

type ChangeRequest = {
  id: string;
  state: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  changes: ChangeFields;
  before: ChangeFields;
  note: string | null;
  submittedAt: string;
  decidedAt: string | null;
  decisionReason: string | null;
};

const TIERS: Array<{ id: AccountTier; name: string; blurb: string }> = [
  { id: 'TIER_3', name: 'Tier 3 · Starter', blurb: 'Default onboarding tier. Standard corridor limits with every payout reviewed.' },
  { id: 'TIER_2', name: 'Tier 2 · Growth', blurb: 'Raised daily limits and batch payouts once your payment history is established.' },
  { id: 'TIER_1', name: 'Tier 1 · Prime', blurb: 'Highest limits, treasury tools, and priority review. Granted after compliance sign-off.' },
];

const FIELD_LABELS: Record<string, string> = {
  displayName: 'Display name',
  organization: 'Organization',
  phone: 'Phone',
  country: 'Country',
  timezone: 'Timezone',
  tier: 'Account tier',
};

const COUNTRIES: Array<[string, string]> = [
  ['MY', 'Malaysia'], ['PH', 'Philippines'], ['ID', 'Indonesia'], ['SG', 'Singapore'],
  ['VN', 'Vietnam'], ['TH', 'Thailand'], ['HK', 'Hong Kong'], ['AU', 'Australia'],
];

const tierName = (tier: AccountTier | string | undefined) =>
  TIERS.find((t) => t.id === tier)?.name ?? String(tier ?? '');

const fieldValue = (field: string, value: unknown) =>
  field === 'tier' ? tierName(value as AccountTier) : String(value || 'Not set');

export default function ProfilePage() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [pending, setPending] = useState<ChangeRequest | null>(null);
  const [history, setHistory] = useState<ChangeRequest[]>([]);
  const [draft, setDraft] = useState<ChangeFields>({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  // The exact request awaiting a WhatsApp approval; the retry sends it unchanged.
  const [approvalFor, setApprovalFor] = useState<Record<string, unknown> | null>(null);

  // A failed read is said in words with a retry, never an endless spinner.
  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch('/api/profile', { cache: 'no-store' }).catch(() => null);
    if (!response || !response.ok) { setLoadFailed(true); return; }
    const body = await response.json() as { profile: Profile; pendingRequest: ChangeRequest | null; history: ChangeRequest[] };
    setProfile(body.profile);
    setPending(body.pendingRequest);
    setHistory(body.history.filter((r) => r.state !== 'PENDING'));
  }, []);

  useEffect(() => {
    const timeout = setTimeout(() => void load(), 0);
    return () => clearTimeout(timeout);
  }, [load]);

  const merged = useMemo(() => profile ? { ...profile, ...draft } : null, [profile, draft]);
  const dirtyFields = useMemo(() => {
    if (!profile) return [];
    return (Object.keys(draft) as Array<keyof ChangeFields>).filter((k) => draft[k] !== undefined && draft[k] !== profile[k]);
  }, [draft, profile]);

  function edit<K extends keyof ChangeFields>(field: K, value: ChangeFields[K]) {
    setMessage(null);
    setDraft((current) => ({ ...current, [field]: value }));
  }

  async function submitForReview(exact?: Record<string, unknown>) {
    if (!profile || (!exact && dirtyFields.length === 0)) return;
    setBusy(true);
    setMessage(null);
    try {
      const payload: Record<string, unknown> = exact ?? { note };
      if (!exact) for (const field of dirtyFields) payload[field] = draft[field];
      const response = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await response.json();
      if (response.status === 428 && body.code === 'approval_required') {
        // WhatsApp approvals are on: this exact change needs a code + passkey.
        setApprovalFor(payload);
        return;
      }
      if (!response.ok) throw new Error(body.error ?? 'Unable to submit the change request.');
      setApprovalFor(null);
      setDraft({});
      setNote('');
      setMessage({ kind: 'ok', text: 'Saved for review. Our admin team will approve or decline it shortly.' });
      await load();
    } catch (error) {
      setMessage({ kind: 'error', text: error instanceof Error ? error.message : 'Unable to submit the change request.' });
    } finally {
      setBusy(false);
    }
  }

  async function cancelPending() {
    setBusy(true);
    try {
      const response = await fetch('/api/profile', { method: 'DELETE' });
      if (!response.ok) throw new Error((await response.json()).error ?? 'Unable to cancel.');
      setMessage({ kind: 'ok', text: 'Change request withdrawn.' });
      await load();
    } catch (error) {
      setMessage({ kind: 'error', text: error instanceof Error ? error.message : 'Unable to cancel.' });
    } finally {
      setBusy(false);
    }
  }

  if (!profile || !merged) {
    if (loadFailed) {
      return (
        <div className="jd-pf mx-auto w-full max-w-6xl space-y-6">
          <DashPageHeader title="Profile" />
          <section className="jd-pf-card" aria-labelledby="profile-failed-title">
            <div>
              <h2 id="profile-failed-title" className="jd-pf-h2">Your profile did not load</h2>
              <p role="alert" className="jd-pf-sub">Nothing has changed. Check your connection and try again.</p>
            </div>
            <div>
              <button type="button" onClick={() => { setLoadFailed(false); void load(); }} className="jd-pf-btn is-primary">Try again</button>
            </div>
          </section>
        </div>
      );
    }
    return (
      <div className="jd-pf">
        <p role="status" className="jd-pf-loading">
          <Loader2 className="h-5 w-5 motion-safe:animate-spin" aria-hidden="true" /> Loading profile…
        </p>
      </div>
    );
  }

  const locked = Boolean(pending);

  return (
    <div className="jd-pf mx-auto w-full max-w-6xl space-y-6">
      <DashPageHeader
        title="Profile"
        description="Review your details anytime. Edits go to our admin team first, and nothing changes until they approve it."
      />

      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind === 'ok' ? 'jd-pf-msg is-ok' : 'jd-pf-msg is-bad'}>
          {message.text}
        </p>
      )}

      {approvalFor ? (
        <section className="jd-pf-card" aria-labelledby="profile-approval-title">
          <div>
            <h2 id="profile-approval-title" className="jd-pf-h2">Approve this change</h2>
            <p className="jd-pf-sub">
              Your workspace approves profile changes with a WhatsApp code and a passkey. The code goes to your confirmed number, or to the main admin if you have none.
            </p>
          </div>
          <ApprovalFlow purpose="PROFILE_CHANGE" payload={approvalFor} onApproved={() => void submitForReview(approvalFor)} />
          <div>
            <button type="button" onClick={() => setApprovalFor(null)} className="jd-pf-btn">Cancel</button>
          </div>
        </section>
      ) : null}

      {/* ── Pending review ticket ────────────────────────────── */}
      {pending && (
        <section className="jd-pf-card is-wait" aria-labelledby="profile-pending-title">
          <div className="jd-pf-wait-head">
            <h2 id="profile-pending-title" className="jd-pf-h3 inline-flex items-center gap-2">
              <Clock3 className="h-5 w-5" aria-hidden="true" />
              Waiting for admin approval
            </h2>
            <span className="jd-pf-small">
              Submitted <LocalTime value={pending.submittedAt} />
            </span>
          </div>
          <dl className="jd-pf-changes">
            {Object.entries(pending.changes).map(([field, next]) => (
              <div key={field} className="jd-pf-change">
                <dt>{FIELD_LABELS[field] ?? field}</dt>
                <dd className="jd-pf-was m-0">
                  <span className="sr-only">Was </span>
                  {fieldValue(field, (pending.before as Record<string, unknown>)[field])}
                </dd>
                <span aria-hidden="true" className="jd-pf-arrow"><ArrowRight className="h-4 w-4" /></span>
                <dd className="jd-pf-now m-0">
                  <span className="sr-only">Becomes </span>
                  {fieldValue(field, next)}
                </dd>
              </div>
            ))}
          </dl>
          {pending.note && <p className="jd-pf-sub">Note to reviewer: “{pending.note}”</p>}
          <div>
            <button type="button" onClick={cancelPending} disabled={busy} className="jd-pf-btn">
              <Undo2 className="h-4 w-4" aria-hidden="true" />
              Withdraw request
            </button>
          </div>
        </section>
      )}

      <section className="jd-pf-card" aria-label="Your details">
        <div className="jd-pf-grid">
          {/* ── Profile of record ─────────────────────────────── */}
          <div className="jd-pf-record h-fit">
            <div className="jd-pf-who">
              <span className="jd-pf-ini" aria-hidden="true">
                {profile.displayName.split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || 'S'}
              </span>
              <div className="min-w-0">
                <span className="jd-pf-name">{profile.displayName}</span>
                <span className="jd-pf-org">{profile.organization}</span>
              </div>
            </div>

            <span className="jd-pf-tier">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              {tierName(profile.tier)}
            </span>

            <dl className="jd-pf-facts">
              <RecordRow icon={Mail} label="Email (sign-in)" value={profile.email} />
              <RecordRow icon={Phone} label="Phone" value={profile.phone || 'Not set'} />
              <RecordRow icon={Globe2} label="Country" value={COUNTRIES.find(([c]) => c === profile.country)?.[1] ?? profile.country} />
              <RecordRow icon={Building2} label="Timezone" value={profile.timezone || 'Not set'} />
            </dl>

            <p className="jd-pf-foot">
              <BadgeCheck className="h-4 w-4" aria-hidden="true" />
              <span>
                This is your profile of record, the version our admin team has approved.
                {profile.updatedAt && new Date(profile.updatedAt).getTime() > 0
                  ? <> Last approved change <LocalTime value={profile.updatedAt} format="date" />.</>
                  : ' No approved changes yet.'}
              </span>
            </p>
          </div>

          {/* ── Edit form (maker side) ────────────────────────── */}
          <form
            className="jd-pf-form"
            aria-labelledby="profile-edit-title"
            onSubmit={(event) => { event.preventDefault(); void submitForReview(); }}
          >
            <div>
              <h2 id="profile-edit-title" className="jd-pf-h2 inline-flex items-center gap-2">
                <UserRound className="h-6 w-6" aria-hidden="true" />
                Edit details
              </h2>
              <p className="jd-pf-sub">
                {locked
                  ? 'Editing is paused while your current request is in review.'
                  : 'Change what you need, then save it for review.'}
              </p>
            </div>

            <fieldset disabled={locked || busy} className="jd-pf-fields">
              <TextField label="Display name" value={merged.displayName} onChange={(v) => edit('displayName', v)} />
              <TextField label="Organization" value={merged.organization} onChange={(v) => edit('organization', v)} />
              <TextField label="Phone" value={merged.phone} placeholder="+60 12 345 6789" onChange={(v) => edit('phone', v)} />
              <label className="jd-pf-field">
                <span className="jd-pf-label">Country</span>
                <select
                  value={merged.country}
                  onChange={(event) => edit('country', event.target.value)}
                  className="jd-pf-input"
                >
                  {COUNTRIES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                </select>
              </label>
              <TextField label="Timezone" value={merged.timezone} placeholder="Asia/Kuala_Lumpur" onChange={(v) => edit('timezone', v)} className="is-wide" />
            </fieldset>

            {/* Tier request */}
            <fieldset className="m-0 min-w-0 border-0 p-0">
              <legend className="jd-pf-label">Account tier</legend>
              <p className="jd-pf-sub">Request a different tier. Upgrades apply only after compliance approves.</p>
              <div className="jd-pf-tiers mt-3">
                {TIERS.map((tier) => {
                  const selected = merged.tier === tier.id;
                  const current = profile.tier === tier.id;
                  return (
                    <button
                      key={tier.id}
                      type="button"
                      aria-pressed={selected}
                      disabled={locked || busy}
                      onClick={() => edit('tier', tier.id)}
                      className="jd-pf-tier-opt"
                    >
                      <span className="flex items-center justify-between gap-2">
                        <b>{tier.name}</b>
                        {current && <span className="jd-pf-current">Current</span>}
                      </span>
                      <span>{tier.blurb}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {/* Note + submit */}
            <label className="jd-pf-field">
              <span className="jd-pf-label">Note to reviewer (optional)</span>
              <textarea
                value={note}
                disabled={locked || busy}
                onChange={(event) => setNote(event.target.value)}
                rows={2}
                placeholder="Anything that helps us review faster, such as why you need Tier 1."
                className="jd-pf-input"
              />
            </label>

            <div className="jd-pf-actions">
              <button
                type="submit"
                disabled={locked || busy || dirtyFields.length === 0}
                className="jd-pf-btn is-primary"
              >
                {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
                Save for review
              </button>
              {dirtyFields.length > 0 && !locked && (
                <>
                  <button
                    type="button"
                    onClick={() => { setDraft({}); setMessage(null); }}
                    className="jd-pf-link"
                  >
                    Discard changes
                  </button>
                  <span className="jd-pf-small">
                    {dirtyFields.length} field{dirtyFields.length > 1 ? 's' : ''} will be sent for approval
                  </span>
                </>
              )}
            </div>
          </form>
        </div>
      </section>

      {/* ── Past requests ───────────────────────────────────── */}
      {history.length > 0 && (
        <section className="jd-pf-card" aria-labelledby="profile-history-title">
          <h2 id="profile-history-title" className="jd-pf-h2">Review history</h2>
          <div className="jd-pf-table-wrap">
            <table className="jd-pf-table">
              <thead>
                <tr>
                  <th scope="col">Result</th>
                  <th scope="col">What changed</th>
                  <th scope="col">Asked</th>
                  <th scope="col">Decided</th>
                </tr>
              </thead>
              <tbody>
                {history.map((request) => (
                  <tr key={request.id}>
                    <td><StateBadge state={request.state} /></td>
                    <td>
                      {Object.keys(request.changes).map((f) => FIELD_LABELS[f] ?? f).join(', ')}
                      {request.decisionReason && (
                        <span className="jd-pf-small block">Reviewer: “{request.decisionReason}”</span>
                      )}
                    </td>
                    <td className="is-sub"><LocalTime value={request.submittedAt} format="date" /></td>
                    <td className="is-sub">{request.decidedAt ? <LocalTime value={request.decidedAt} format="date" /> : 'Not yet'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function RecordRow({ icon: Icon, label, value }: { icon: typeof Mail; label: string; value: string }) {
  return (
    <div className="jd-pf-fact">
      <Icon className="h-4 w-4" aria-hidden="true" />
      <div className="min-w-0">
        <dt>{label}</dt>
        <dd>{value}</dd>
      </div>
    </div>
  );
}

function TextField({ label, value, onChange, placeholder, className = '' }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <label className={`jd-pf-field ${className}`}>
      <span className="jd-pf-label">{label}</span>
      <input
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="jd-pf-input"
      />
    </label>
  );
}

function StateBadge({ state }: { state: ChangeRequest['state'] }) {
  const styles: Record<ChangeRequest['state'], string> = {
    PENDING: 'jd-pf-pill is-wait',
    APPROVED: 'jd-pf-pill is-ok',
    REJECTED: 'jd-pf-pill is-bad',
    CANCELLED: 'jd-pf-pill is-off',
  };
  const icons: Record<ChangeRequest['state'], typeof BadgeCheck> = {
    PENDING: Clock3,
    APPROVED: BadgeCheck,
    REJECTED: XCircle,
    CANCELLED: Undo2,
  };
  const Icon = icons[state];
  return (
    <span className={styles[state]}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {state.charAt(0) + state.slice(1).toLowerCase()}
    </span>
  );
}
