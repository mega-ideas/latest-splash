'use client';

import { suiVisionTxUrl } from '@/lib/explorer';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CircleAlert, CircleCheck, ClipboardCheck, Copy, Database, ExternalLink, FileText, Loader2, Lock, ShieldCheck, Timer } from 'lucide-react';
import { toast } from 'sonner';

import DashPageHeader from '@/components/dashboard/DashPageHeader';
import LocalTime from '@/components/LocalTime';
import type { AuditReceipt, InvoiceRecord, SweepJob, TransferIntentRecord } from '@/lib/server/operations';
import type { SealPolicy } from '@/lib/server/seal';
import '@/styles/jade-profile.css';

type AuditView = { transfer: TransferIntentRecord; receipt: AuditReceipt; invoice: InvoiceRecord | null; sweepJob: SweepJob | null; policy: SealPolicy | null };

const KICKER = 'Private to the world, provable to the auditor';

function BackLink() {
  return (
    <Link href="/dashboard/history" className="jd-hx-back">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      Back to History
    </Link>
  );
}

export default function AuditPage({ params }: { params: Promise<{ intentId: string }> }) {
  const [intentId, setIntentId] = useState('');
  const [view, setView] = useState<AuditView | null>(null);
  const [failed, setFailed] = useState(false);
  const [verifyState, setVerifyState] = useState<'idle' | 'loading' | 'verified' | 'mismatch' | 'sealed' | 'error'>('idle');
  useEffect(() => { void params.then(({ intentId: id }) => setIntentId(id)); }, [params]);

  const load = useCallback(() => {
    if (!intentId) return;
    void fetch(`/api/audit/${intentId}`)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error('not ok'))))
      .then(setView)
      .catch(() => setFailed(true));
  }, [intentId]);
  useEffect(() => { load(); }, [load]);

  async function verify() {
    setVerifyState('loading');
    try {
      const response = await fetch(`/api/audit/${intentId}`, { method: 'POST' });
      const result = (await response.json()) as { verified?: boolean; code?: string };
      // A refusal is not a mismatch: only an answer that compared the two hashes may say they differ.
      if (!response.ok) setVerifyState(result.code === 'auditor_only' ? 'sealed' : 'error');
      else setVerifyState(result.verified ? 'verified' : 'mismatch');
    } catch {
      setVerifyState('error');
    }
  }

  if (!view) {
    return (
      <div className="jd-hx jd-au mx-auto w-full max-w-5xl space-y-5">
        <BackLink />
        <DashPageHeader kicker={KICKER} title="Audit trail" />
        <section className="dash-block jd-hx-card">
          {failed ? (
            <div className="jd-hx-empty">
              <span className="jd-hx-empty-icon" aria-hidden="true"><CircleAlert className="h-6 w-6" /></span>
              <h2 className="jd-hx-empty-title">This audit record did not open</h2>
              <p role="alert" className="jd-hx-empty-text">It may not exist, or the connection dropped. Nothing was changed.</p>
              <button type="button" onClick={() => { setFailed(false); load(); }} className="dash-btn jd-hx-btn">Try again</button>
            </div>
          ) : (
            <p role="status" className="jd-au-result is-ok">
              <Loader2 className="h-5 w-5 motion-safe:animate-spin" aria-hidden="true" />
              Loading audit chain...
            </p>
          )}
        </section>
      </div>
    );
  }

  const rows = [
    { icon: ClipboardCheck, label: 'Funding', value: view.receipt.funding ? `${view.receipt.funding.method} / ${view.receipt.funding.asset ?? view.receipt.funding.provider ?? 'bank'}` : 'Legacy USD' },
    { icon: FileText, label: 'Invoice', value: view.invoice?.id ?? 'Not linked' },
    { icon: Database, label: 'Walrus blob', value: view.receipt.walrusBlobId ?? 'Not stored' },
    { icon: Lock, label: 'Seal policy', value: view.receipt.sealPolicyId ?? 'Not encrypted' },
    { icon: ShieldCheck, label: 'Seal allowlist', value: view.policy?.allowlist.join(', ') ?? 'Policy unavailable' },
    { icon: ClipboardCheck, label: 'Approval', value: view.receipt.approvedBy ? `${view.receipt.approvedBy} · ${view.receipt.approvedAt}` : 'Authorization recorded in status history' },
    { icon: ShieldCheck, label: 'Sui digest', value: view.receipt.suiTxDigest ?? 'Pending' },
    { icon: Timer, label: 'Sweep proof', value: view.sweepJob ? `${view.sweepJob.partnerPayoutRef} · held ${((view.sweepJob.heldDurationMs ?? 0) / 1000).toFixed(1)}s` : 'No sweep required' },
  ];

  return (
    <div className="jd-hx jd-au mx-auto w-full max-w-5xl space-y-5">
      <BackLink />
      <DashPageHeader
        kicker={KICKER}
        title="Audit trail"
        description={<span className="jd-au-id">{intentId}</span>}
        actions={
          <button type="button" onClick={verify} disabled={verifyState === 'loading'} className="dash-btn dash-btn-gold jd-hx-btn">
            {verifyState === 'loading' ? 'Verifying...' : 'Verify document hash'}
          </button>
        }
      />

      <div aria-live="polite">
        {verifyState === 'verified' ? <p className="jd-au-result is-ok"><CircleCheck className="h-5 w-5" aria-hidden="true" />Hash verified</p> : null}
        {verifyState === 'mismatch' ? <p className="jd-au-result is-bad"><CircleAlert className="h-5 w-5" aria-hidden="true" />Hash mismatch</p> : null}
        {verifyState === 'sealed' ? <p role="status" className="jd-au-result"><Lock className="h-5 w-5" aria-hidden="true" />This file is sealed. Only an invited auditor can open it, so it cannot be checked here.</p> : null}
        {verifyState === 'error' ? <p className="jd-au-result is-bad"><CircleAlert className="h-5 w-5" aria-hidden="true" />The check did not finish. Try Verify document hash again.</p> : null}
      </div>

      <section aria-labelledby="audit-record" className="dash-block jd-hx-card">
        <h2 id="audit-record" className="jd-au-h2">Record</h2>
        <dl className="jd-au-rows">
          {rows.map(({ icon: Icon, label, value }) => (
            <div key={label} className="jd-au-row">
              <Icon className="h-4 w-4" aria-hidden="true" />
              <div className="min-w-0">
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            </div>
          ))}
        </dl>
        <div className="jd-au-links">
          {view.receipt.suiTxDigest && (
            <a href={suiVisionTxUrl(view.receipt.suiTxDigest)} target="_blank" rel="noreferrer" className="dash-btn dash-btn-ghost jd-hx-btn">
              Open Sui proof <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          )}
          {view.receipt.suiTxDigest && (
            <button type="button" onClick={() => { void navigator.clipboard.writeText(view.receipt.suiTxDigest!); toast.success('Sui digest copied'); }} className="dash-btn dash-btn-ghost jd-hx-btn">
              <Copy className="h-4 w-4" aria-hidden="true" /> Copy Sui digest
            </button>
          )}
          <button type="button" onClick={() => { void navigator.clipboard.writeText(intentId); toast.success('Intent ID copied'); }} className="dash-btn dash-btn-ghost jd-hx-btn">
            <Copy className="h-4 w-4" aria-hidden="true" /> Copy intent ID
          </button>
        </div>
      </section>

      <section aria-labelledby="audit-snapshot" className="dash-block jd-hx-card">
        <h2 id="audit-snapshot" className="jd-au-h2">Zeke extraction snapshot</h2>
        <pre className="jd-au-pre">{JSON.stringify(view.receipt.extractionSnapshot ?? { status: 'No extraction snapshot linked' }, null, 2)}</pre>
      </section>

      <section aria-labelledby="audit-history" className="dash-block jd-hx-card">
        <h2 id="audit-history" className="jd-au-h2">Status history</h2>
        <ol className="jd-au-steps">
          {view.receipt.statusHistory.map((event, index) => (
            <li key={`${event.state}-${event.at}`} className="jd-au-step">
              <span className="jd-au-step-n" aria-hidden="true">{index + 1}</span>
              <strong>{event.state}</strong>
              <span className="jd-au-step-at"><LocalTime value={event.at} /></span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
