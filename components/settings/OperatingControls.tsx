'use client';

import { useEffect, useState } from 'react';
import { BadgeCheck, Loader2, LockKeyhole, Save } from 'lucide-react';
import Link from 'next/link';

import ApprovalFlow from '@/components/approvals/ApprovalFlow';
import LocalTime from '@/components/LocalTime';
import { Card, Note } from '@/components/wallet/parts';
import { CONTROLS_SCOPE_NOTE } from '@/lib/settings-page/controls';

type Settings = {
  perTransferLimitUsd: number;
  dailyLimitUsd: number;
  approvalThresholdUsd: number;
  /** Kept in the type so a save sends it back unchanged; nothing reads it, so the page offers no control for it. */
  autoAllocateTreasuryPct: number;
  requireTotp: boolean;
  requireDualApproval: boolean;
  /** Kept in the type so a save sends it back unchanged; no route reads it, so the page offers no switch for it. */
  blockHighRiskCorridors: boolean;
  /** Kept in the type so a save sends it back unchanged; nothing sends on it, so the page offers no switch for it. */
  notifyOnSettlement: boolean;
  /** How an approver is asked to approve. Persisted server-side already; the page simply never carried it, so saving used to blank it back to default. */
  approvalChannel: 'code' | 'reply';
  whatsappEnabled: boolean;
  updatedAt: string;
};

/** The settings the business's operating policy persists, and what the owners' approvals channel is. The settings object is shared with the approvals card, which changes its own two fields. */
export function useOperatingSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void fetch('/api/settings')
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as (Settings & { error?: string }) | null;
        if (!live) return;
        // What happened and what to do, in words a person reads; the server's own error text is for the logs.
        if (!response.ok || !body) setProblem('Your controls could not be loaded, so nothing is shown here. Nothing was changed. Reload the page, or sign in again if it keeps happening.');
        else setSettings(body);
      })
      .catch(() => {
        if (live) setProblem('Could not reach Splashz. Your operating controls were not loaded.');
      });
    return () => {
      live = false;
    };
  }, []);
  return { settings, setSettings, problem };
}

export type OperatingSettings = Settings;

type Part = 'limits' | 'security';

const TITLE: Record<Part, string> = { limits: 'Your payment limits', security: 'Security' };
const CARD_ID: Record<Part, string> = { limits: 'controls', security: 'security-controls' };

/**
 * Operating controls (PUT /api/settings): the business's own payment limits on
 * the Limits tab, and the two security switches the payment routes read on the
 * Security tab. Both parts save the one settings object. When WhatsApp
 * approvals are on, saving needs a code and a passkey confirmation for exactly
 * the change shown; edit anything and it needs a new approval.
 *
 * Three stored values have no control here because nothing acts on them: the
 * treasury auto-allocation (every Treasury swap is the owners' own), the
 * high-risk-corridor switch and the settlement-notification switch. They stay
 * in the saved object, unchanged.
 */
export default function OperatingControls({ part, settings, setSettings, editable }: { part: Part; settings: Settings; setSettings: (next: Settings | ((current: Settings | null) => Settings | null)) => void; /** Only an owner or a finance admin can move the limits; for anyone else the values are read-only and there is no Save. */ editable: boolean }) {
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  // The exact body awaiting approval: the approval covers these bytes, and the retry sends them unchanged.
  const [approvalFor, setApprovalFor] = useState<Settings | null>(null);

  function update<K extends keyof Settings>(key: K, value: Settings[K]) {
    setSettings((current) => (current ? { ...current, [key]: value } : current));
  }

  async function save(exact?: Settings) {
    const payload = exact ?? settings;
    setSaving(true);
    setNotice('');
    const response = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = (await response.json().catch(() => ({}))) as Settings & { error?: string; code?: string };
    if (response.ok) {
      setSettings(body);
      setApprovalFor(null);
      setNotice(part === 'limits' ? 'Payment limits saved.' : 'Security settings saved.');
    } else if (body.code === 'approval_required') {
      // WhatsApp approvals are on: this exact change needs a code + passkey.
      setApprovalFor(payload);
    } else {
      setNotice(body.error ?? 'Unable to save operating controls.');
    }
    setSaving(false);
  }

  return (
    <Card
      id={CARD_ID[part]}
      title={TITLE[part]}
      aside={
        !editable ? null : <button type="button" onClick={() => void save()} disabled={saving} className="dash-btn dash-btn-gold jd-st-save">
          {saving ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
          Save
        </button>
      }
    >
      <div className="space-y-4">
        {part === 'limits' ? (
          <>
            <p className="jd-st-sub">
              These limits apply to payments your team sends. The limits for payments Splashz makes for you automatically are separate: see <a href="#limits">Limits on automatic payments</a>. {editable ? '' : 'An owner or a finance admin changes them; you can read them here.'}
            </p>
            <details className="jd-st-more">
              <summary>More about this</summary>
              <p className="jd-st-sub">{CONTROLS_SCOPE_NOTE}</p>
            </details>
          </>
        ) : (
          <p className="jd-st-sub">What the payment routes ask for before money moves. {editable ? '' : 'An owner or a finance admin changes them; you can read them here.'}</p>
        )}
        {notice ? <p role="status" className="jd-st-notice">{notice}</p> : null}

        {approvalFor ? (
          <section className="jd-st-approval" aria-labelledby={`settings-approval-title-${part}`}>
            <h3 id={`settings-approval-title-${part}`}>Approve this change</h3>
            <p className="jd-st-sub">
              WhatsApp approvals are on, so saving needs a WhatsApp code and a passkey confirmation for exactly the change below. Edit anything and it needs a new approval.
            </p>
            <div className="mt-4">
              <ApprovalFlow purpose="SETTINGS_CHANGE" payload={approvalFor} onApproved={() => void save(approvalFor)} />
            </div>
            <button type="button" onClick={() => setApprovalFor(null)} className="dash-btn dash-btn-ghost mt-4">Cancel</button>
          </section>
        ) : null}

        {part === 'limits' ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <NumberControl readOnly={!editable} label="Per transfer" value={settings.perTransferLimitUsd} suffix="USD" onChange={(value) => update('perTransferLimitUsd', value)} />
            <NumberControl readOnly={!editable} label="Per day" value={settings.dailyLimitUsd} suffix="USD" onChange={(value) => update('dailyLimitUsd', value)} />
            <NumberControl readOnly={!editable} label="Second approval from" value={settings.approvalThresholdUsd} suffix="USD" onChange={(value) => update('approvalThresholdUsd', value)} />
          </div>
        ) : (
          <div className="jd-st-table-wrap">
            <table className="jd-st-table">
              <caption className="sr-only">Security settings</caption>
              <thead>
                <tr>
                  <th scope="col">Setting</th>
                  <th scope="col">Status</th>
                  <th scope="col"><span className="sr-only">Change</span></th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Authenticator code to authorize a payout</th>
                  <td><OnOff on={settings.requireTotp} /></td>
                  <td className="is-end"><Toggle disabled={!editable} label="Authenticator code to authorize a payout" active={settings.requireTotp} onClick={() => update('requireTotp', !settings.requireTotp)} /></td>
                </tr>
                <tr>
                  <th scope="row">Second approval from {settings.approvalThresholdUsd.toLocaleString('en-US')} USD</th>
                  <td><OnOff on={settings.requireDualApproval} /></td>
                  <td className="is-end"><Toggle disabled={!editable} label="Second approval above the threshold" active={settings.requireDualApproval} onClick={() => update('requireDualApproval', !settings.requireDualApproval)} /></td>
                </tr>
                <tr>
                  <th scope="row">Passkey for approvals</th>
                  <td className="jd-st-muted">Kept on your own device</td>
                  <td className="is-end"><Link href="/dashboard/settings/security" className="jd-st-link">Manage</Link></td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        <p className="jd-st-foot">
          <BadgeCheck size={15} aria-hidden="true" />
          Last saved {new Date(settings.updatedAt).getTime() === 0 ? 'using the defaults' : <LocalTime value={settings.updatedAt} />}
        </p>
      </div>
    </Card>
  );
}

/** The settings could not load: a sentence and nothing to edit. */
export function OperatingControlsUnavailable({ part, problem }: { part: Part; problem: string }) {
  return <Card id={CARD_ID[part]} title={TITLE[part]}><Note tone="error">{problem}</Note></Card>;
}

function OnOff({ on }: { on: boolean }) {
  return <span className={`jd-pill ${on ? 'jd-pill-ok' : 'jd-pill-off'}`}>{on ? 'On' : 'Off'}</span>;
}

function NumberControl({ label, value, suffix, onChange, disabled = false, readOnly = false, note }: { label: string; value: number; suffix: string; onChange: (value: number) => void; disabled?: boolean; readOnly?: boolean; note?: string }) {
  return (
    <label className={`jd-st-num ${disabled ? 'is-disabled' : ''}`}>
      <span className="jd-st-num-label">{label}</span>
      {/* Only the value dims; the reason below keeps full contrast. */}
      <span className="mt-2 flex items-center gap-2">
        <input type="number" min={0} value={value} disabled={disabled} readOnly={readOnly} onChange={(event) => onChange(Number(event.target.value))} className="w-full min-w-0 flex-1 bg-transparent text-xl font-bold tabular-nums outline-none disabled:cursor-not-allowed disabled:opacity-50" />
        {/* The unit is a word, not the value: it keeps full contrast when the control is read-only. */}
        <span className="jd-st-num-unit">{suffix}</span>
      </span>
      {note && (
        <span className="jd-st-num-note">
          <LockKeyhole size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
          {note}
        </span>
      )}
    </label>
  );
}

function Toggle({ label, active, onClick, disabled = false }: { label: string; active: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={active} aria-label={label} aria-disabled={disabled} onClick={disabled ? undefined : onClick} className="jd-st-switch">
      <span aria-hidden="true" className="jd-st-switch-track"><span className="jd-st-switch-knob" /></span>
    </button>
  );
}
