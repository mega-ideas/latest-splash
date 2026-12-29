import { CircleCheck, CircleDashed, CircleX } from 'lucide-react';

import AdminPageHead from '@/components/admin/AdminPageHead';
import GoLiveList from '@/components/admin/GoLiveList';
import { goLiveText, type GoLiveList as GoLiveState } from '@/lib/server/go-live-list';
import type { Check, HealthReport } from '@/lib/server/health-checks';

/**
 * The Go-live page's body: a health report, rendered. Pure (no data
 * fetching), so the page supplies a live report and a render check can supply
 * a fixed one. app/admin/(console)/go-live/page.tsx runs the checks.
 */

type Key = keyof HealthReport['checks'];
type Row = { key: Key; name: string; role: string };

// In the order docs/STABLECOIN-LANE.md and the setup guide walk them.
const MONEY: Row[] = [
  { key: 'laneNode', name: 'Sui mainnet node', role: 'Builds, dry-runs and sends USDC transfers' },
  { key: 'peg', name: 'Stablecoin peg (DeepBook)', role: 'Gates every payout' },
  { key: 'usdyPrice', name: 'USDY price (Ondo)', role: 'Values the treasury preview' },
  { key: 'feeAddress', name: 'Fee recipient', role: "The FeeConfig's fee recipient: receives Splashz's wallet fee on USDC sent out of Splashz, when it is on" },
  { key: 'twilio', name: 'WhatsApp codes (Twilio)', role: 'Delivers approval codes to the main admin' },
  { key: 'passkeyDomain', name: 'Passkey domain', role: "Ties each admin's Splashz wallet to this site" },
  { key: 'screening', name: 'Wallet screening (Chainalysis)', role: 'Checks new wallet recipients against sanctions lists' },
];

const INFRASTRUCTURE: Row[] = [
  { key: 'rpc', name: 'Sui RPC', role: 'The app network the contracts live on' },
  { key: 'package', name: 'Splashz package', role: 'The published Move package' },
  { key: 'db', name: 'Postgres', role: 'Ledger, approvals and the 30-day allowance' },
  { key: 'signIn', name: 'Google and Microsoft sign-in', role: 'The two buttons on the sign-in and sign-up pages' },
  { key: 'seal', name: 'Seal', role: 'Encrypted records' },
  { key: 'enoki', name: 'Enoki', role: 'Optional gas sponsor, not needed' },
  { key: 'launchScope', name: 'Launch scope', role: 'Which lanes this server opens (LAUNCH_SCOPE)' },
];

const STATUS = {
  ok: { word: 'Working', Icon: CircleCheck, icon: 'text-[var(--ok)]', chip: 'bg-[var(--ok-bg)]' },
  skipped: { word: 'Not set up', Icon: CircleDashed, icon: 'text-[var(--pending)]', chip: 'bg-[var(--pending-bg)]' },
  fail: { word: 'Failing', Icon: CircleX, icon: 'text-[var(--error)]', chip: 'bg-[var(--error-bg)]' },
} as const;

function StatusChip({ status }: { status: Check['status'] }) {
  const { word, Icon, icon, chip } = STATUS[status];
  return (
    <span className={`inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] font-bold text-[var(--ink)] ${chip}`}>
      <Icon className={`h-4 w-4 ${icon}`} aria-hidden="true" />
      {word}
    </span>
  );
}

function CheckList({ id, title, lead, rows, report }: { id: string; title: string; lead: string; rows: Row[]; report: HealthReport }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">{title}</h2>
      <p className="mt-1 max-w-3xl text-sm leading-6 text-[var(--jd-sub)]">{lead}</p>
      <ul className="mt-4 divide-y divide-[var(--jd-line)]">
        {rows.map(({ key, name, role }) => {
          const check = report.checks[key];
          return (
            <li key={key} className="grid gap-2 py-4 md:grid-cols-[8.5rem_minmax(12rem,16rem)_1fr_auto] md:items-baseline md:gap-4">
              <StatusChip status={check.status} />
              <div>
                <div className="font-bold text-[var(--jd-ink)]">{name}</div>
                <div className="text-[13px] leading-5 text-[var(--jd-sub)]">{role}</div>
              </div>
              <p className="text-sm leading-6 text-[var(--jd-sub)] [overflow-wrap:anywhere]">{check.detail}</p>
              <span className="text-[13px] tabular-nums text-[var(--jd-sub)] md:text-right">
                {check.latencyMs === undefined ? '' : `${check.latencyMs} ms`}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function GoLiveView({ report, list, rerunHref }: { report: HealthReport; list: GoLiveState; rerunHref: string }) {
  const failing = Object.values(report.checks).filter((check) => check.status === 'fail').length;
  const rows = list.must.flatMap((group) => group.items);
  const count = (state: 'done' | 'todo' | 'ask') => rows.filter((row) => row.state === state).length;
  const left = count('todo') + count('ask');

  return (
    <div className="space-y-6">
      <AdminPageHead title="Is this server ready to move real money?">
        Every line says who does it, what stays closed without it, and what to do.
        &ldquo;Done&rdquo; and &ldquo;Not yet&rdquo; are what this server sees by itself. &ldquo;Ask&rdquo; means only a person knows.
        Nothing here sends a message or moves money.
      </AdminPageHead>

      <div className="ja-live-top">
        <p role="status" data-guide="golive-count" className="text-[17px] leading-7 text-[var(--jd-text)]">
          <strong className="block text-[24px] font-black leading-tight tracking-tight text-[var(--jd-ink)]">
            {left === 0 ? 'Yes. Everything is done.' : `Not yet. ${count('done')} of ${rows.length} done.`}
          </strong>
          {left === 0 ? '' : `${count('todo')} are missing, and for ${count('ask')} only a person knows. `}
          This is {list.server}.{list.realNetwork ? '' : ' On a test server most lines say “Not yet”. That is normal.'}
        </p>
        <a href={rerunHref} className="dash-btn dash-btn-ghost ja-btn-sm">Run the checks again</a>
      </div>

      <GoLiveList list={list} text={goLiveText(list, report.checkedAt)} />

      <details className="dash-surface ja-live-fold" open={failing > 0 && list.realNetwork}>
        <summary>
          The server&rsquo;s own checks
          <small>
            {failing === 0 ? 'Nothing is failing.' : `${failing} failing.`} Checked {report.checkedAt.slice(11, 19)} UTC. For Sebastian: the same list as <code>npm run doctor</code>.
          </small>
        </summary>
        <div className="space-y-6">
          <CheckList
            id="go-live-money"
            title="Moving real money"
            lead="The setup a person does by hand: the price sources payouts and the treasury preview read, the fee wallet, WhatsApp delivery, the passkey domain and wallet screening."
            rows={MONEY}
            report={report}
          />
          <CheckList
            id="go-live-infrastructure"
            title="Infrastructure"
            lead="What the app needs to run at all."
            rows={INFRASTRUCTURE}
            report={report}
          />
        </div>
      </details>
    </div>
  );
}
