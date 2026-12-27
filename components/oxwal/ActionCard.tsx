'use client';

import { AlertTriangle, CheckCircle2, PenLine, Send, ShieldCheck, XCircle } from 'lucide-react';

import { buildActionCardModel, type ActionCardProposal } from '@/lib/agent/action-card';

const actionLabels = {
  sign: 'Sign & approve',
  send: 'Send for approval',
  reject: 'Reject',
} as const;

/* Risk states use semantic tokens (W9.0 rule), never the brand
   accent. high=error, medium=warn, low=ok. Colours: styles/jade-zeke-cards.css. */
function riskClass(tone: ReturnType<typeof buildActionCardModel>['riskTone']) {
  if (tone === 'high') return 'zc-chip is-error';
  if (tone === 'medium') return 'zc-chip is-warn';
  return 'zc-chip is-ok';
}

function confidenceColor(tone: ReturnType<typeof buildActionCardModel>['riskTone'], hasUntrustedEvidence: boolean) {
  return tone === 'high' || hasUntrustedEvidence ? 'bg-[var(--warn)]' : 'bg-[var(--ok)]';
}

type ActionCardProps = {
  proposal: ActionCardProposal;
  /** View-only rendering for the chat thread: approval actions live in the
   *  queue, so the buttons are replaced by a status note. */
  readOnly?: boolean;
};

/**
 * A prepared payment, in full, in the Zeke thread (Jade: ink edge, white,
 * sentence-case labels, 13px or larger). Nothing here signs: in the thread it
 * is read-only and points at the queue.
 */
export default function ActionCard({ proposal, readOnly = false }: ActionCardProps) {
  const model = buildActionCardModel(proposal);
  const confidenceTone = confidenceColor(model.riskTone, model.hasUntrustedEvidence);

  return (
    <article className="zc-card">
      <div className="zc-top">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="zc-chip is-kind">{proposal.kind}</span>
            <span className={riskClass(model.riskTone)}>{proposal.explain.risk} risk</span>
            {model.hasUntrustedEvidence && (
              <span className="zc-chip is-warn border-[var(--warn)]">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                Untrusted data
              </span>
            )}
            {/* WS2 truth chip: evidence built on sample or modeled sources says so. */}
            {model.containsDemoData && (
              <span className="zc-chip is-warn border-[var(--warn)]">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                Contains sample data
              </span>
            )}
          </div>
          <h2 className="zc-title">{proposal.explain.recommendation}</h2>
          <p className="zc-ref">
            {proposal.id} - {proposal.status} - {proposal.corridor ?? 'NO_CORRIDOR'}
          </p>
          {/* Checked facts, not a score: what the approver should look at
              that the chips above do not already say. */}
          {model.reviewReasons.length > 0 && (
            <div className="zc-check">
              {/* Ink for the words; the icon in --warn-ink carries the caution, not colour alone. */}
              <p className="zc-check-title">
                <AlertTriangle className="h-4 w-4 text-[var(--warn-ink)]" aria-hidden="true" />
                Check before approving
              </p>
              <ul>
                {model.reviewReasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="zc-measure">
          <div className="flex items-center justify-between gap-3">
            <span className="zc-label">Confidence</span>
            <span className="zc-value">
              {model.confidencePercent === null ? 'Not measured' : `${model.confidencePercent}%`}
            </span>
          </div>
          {/* A bar only for a measured score: an empty or full bar for "not
              measured" would read as 0% or 100%. */}
          {model.confidencePercent !== null && (
            <div className="mt-2 h-2 zc-bar">
              <div className={`h-full rounded-full ${confidenceTone}`} style={{ width: `${model.confidencePercent}%` }} />
            </div>
          )}
          <div className="zc-approvers">
            <span className="zc-label">Approvers</span>
            <span className="zc-value">{model.approverText}</span>
          </div>
        </div>
      </div>

      <div className="zc-split">
        <section className="zc-section">
          <h3 className="zc-section-title">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            Impact table
          </h3>
          <div className="zc-table">
            <table className="w-full">
              <tbody>
                {model.impactRows.map((item) => (
                  <tr key={item.label}>
                    <th scope="row">{item.label}</th>
                    <td className="money">{item.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="zc-section">
          <h3 className="zc-section-title">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            Simulation deltas
          </h3>
          <div className="zc-rows">
            {model.simulationRows.map((item) => (
              <div key={`${item.label}-${item.value}`} className="zc-row">
                <span className="min-w-0 truncate">{item.label}</span>
                <span className={item.status === 'warning' ? 'money zc-row-value text-[var(--warn-ink)]' : 'money zc-row-value'}>
                  {item.value}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="zc-section zc-evidence">
        <h3 className="zc-section-title">Evidence</h3>
        <div className="flex flex-wrap gap-2">
          {model.evidenceRows.map((item) => (
            <span
              key={`${item.source}-${item.ref}`}
              className={item.tone === 'untrusted' ? 'zc-evidence-chip is-warn border-[var(--warn)]' : 'zc-evidence-chip is-ok'}
            >
              {item.source} - {item.trustLabel}
              {/* WS2 provenance chip: LIVE keeps the plain style; anything else
                  is marked with the caution state, never the brand accent. */}
              <span className={item.statusTone === 'live' ? 'zc-status' : 'zc-status is-warn'}>
                {item.statusText}
              </span>
            </span>
          ))}
        </div>
      </section>

      <div className="zc-foot">
        <details className="zc-trace">
          <summary>Reasoning trace</summary>
          {/* A reference, not a blob id: the trace is written into the sealed
              settlement evidence, so there is nothing to open at a blob route. */}
          <span className="zc-trace-ref">{proposal.explain.reasoningTraceRef}</span>
        </details>

        {readOnly ? (
          <span className="zc-note">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            Approve or reject in the queue
          </span>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="zc-btn is-dark focus-ring">
              <PenLine className="h-4 w-4" aria-hidden="true" />
              {model.primaryActionLabel}
            </button>
            <button type="button" className="zc-btn focus-ring">
              <Send className="h-4 w-4" aria-hidden="true" />
              {actionLabels.send}
            </button>
            <button type="button" className="zc-btn is-error border-[var(--error)] focus-ring">
              <XCircle className="h-4 w-4" aria-hidden="true" />
              {actionLabels.reject}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
