import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';

import type { ProposalExplain, SimulationResult, UnsignedProposal } from '@/lib/agent/types';
import { publishedFeeSchedule } from '@/lib/fees/fee-config';
import { buildFeeQuote } from '@/lib/fees/quote';
import { BANK_DESTINATION, destinationKind } from '@/lib/fees/destination';
import type { FeeState } from '@/lib/fees/schedule';

/**
 * The preview's Splash fee: the published schedule's bank-payout fee on the
 * amount (A1 §2.2), never a typed rate, and 0 while FeeConfig's fees are off.
 */
const previewFee = (fees: FeeState, principalMicro: bigint) =>
  buildFeeQuote({ kind: destinationKind(BANK_DESTINATION), principalMinor: principalMicro, state: fees }).splashFee.minor;
import { getOxwalProposalStore } from '@/lib/agent/oxwal';
import { resolveAuthorityForSession, UnauthorizedError } from '@/lib/auth/authority';
import { ensureProposalStoreHydrated } from '@/lib/queue/proposal-persistence';
import { buildApprovalQueue, queueLanes, type QueueLane } from '@/lib/queue/approval-queue';
import { readyToSend, type QueueViewer } from '@/lib/queue/ready-to-send';
import { getCustomerSession } from '@/lib/server/customer-auth';
import ApprovalCodeCard from '@/components/queue/ApprovalCodeCard';
import ApprovalQueueBoard, { type QueueItem, type QueueLaneData } from '@/components/queue/ApprovalQueueBoard';
import QueueExamples from '@/components/queue/QueueExamples';
import ReadyToSendLane, { type ReadyToSendItem } from '@/components/queue/ReadyToSendLane';
import StuckPaymentsSection from '@/components/queue/StuckPaymentsSection';

export const dynamic = 'force-dynamic';

const generatedAt = new Date();

type ProposalOverride = Partial<Omit<UnsignedProposal, 'explain' | 'simulation' | 'approvals'>> & {
  approvals?: UnsignedProposal['approvals'];
  explain?: Partial<ProposalExplain>;
  simulation?: Partial<SimulationResult>;
};

const baseExplain: ProposalExplain = {
  recommendation: 'Release verified supplier payout',
  financialImpact: {
    amountOut: BigInt(420_000_000_000),
    currencyOut: 'USD',
  },
  evidence: [
    { source: 'COUNTERPARTY', ref: 'cp_acme_ph', observedAt: generatedAt.toISOString(), trusted: true },
    { source: 'CORRIDOR_RATE', ref: 'USD/PHP', observedAt: generatedAt.toISOString(), trusted: true, status: 'MODELED' },
  ],
  confidence: 0.91,
  risk: 'LOW',
  requiredApprovers: 1,
  reasoningTraceRef: 'walrus_reasoning_pending',
};

const baseSimulation: SimulationResult = {
  ok: true,
  balanceChanges: [
    { owner: 'org_treasury', coinType: 'USD', amount: '-420000' },
    { owner: 'cp_acme_ph', coinType: 'USD', amount: '420000' },
  ],
  gasSponsored: true,
  simulatedAt: generatedAt.toISOString(),
};

function minutesFromNow(minutes: number) {
  return new Date(generatedAt.getTime() + minutes * 60 * 1000).toISOString();
}

function proposal(fees: FeeState, id: string, overrides: ProposalOverride = {}): UnsignedProposal {
  const base = { ...baseExplain, financialImpact: { ...baseExplain.financialImpact, splashFeeMinor: previewFee(fees, BigInt(420_000_000_000)) } };
  const explain = { ...base, ...overrides.explain };
  const simulation = { ...baseSimulation, ...overrides.simulation };
  return {
    id,
    idempotencyKey: `idem_${id}`,
    kind: 'PAYMENT',
    status: 'PENDING_APPROVAL',
    tier: 'TIER_0_PROPOSE',
    orgId: 'org_splash_demo',
    corridor: 'MY_PH',
    unsignedTxBytes: 'dW5zaWduZWQ=',
    createdBy: 'maker_ops_1',
    createdAt: new Date(generatedAt.getTime() - 18 * 60 * 1000).toISOString(),
    expiresAt: minutesFromNow(72),
    approvals: [],
    ...overrides,
    explain,
    simulation,
  };
}

/** The example rows, their Splash fee under `fees`, the schedule in force. */
const exampleProposals = (fees: FeeState): UnsignedProposal[] => [
  proposal(fees, 'prop_dual_threshold', {
    explain: {
      recommendation: 'Approve dual-control supplier payout',
      // Micro units, like a real proposal. These were display-scale, which is
      // what hid the formatting bug above.
      financialImpact: { amountOut: BigInt(1_250_000_000_000), currencyOut: 'USD', splashFeeMinor: previewFee(fees, BigInt(1_250_000_000_000)) },
      requiredApprovers: 2,
      risk: 'MEDIUM',
      confidence: 0.86,
    },
    approvals: [{ userId: 'approver_ops_1', role: 'APPROVER', signedAt: generatedAt.toISOString() }],
  }),
  proposal(fees, 'prop_expiring_quote', {
    kind: 'FX_CONVERT',
    expiresAt: minutesFromNow(11),
    explain: {
      recommendation: 'Convert corridor float before quote expiry',
      financialImpact: { amountIn: BigInt(300_000_000_000), amountOut: BigInt(299_240_000_000), currencyIn: 'USD', currencyOut: 'USD', splashFeeMinor: previewFee(fees, BigInt(300_000_000_000)) },
      requiredApprovers: 1,
      risk: 'LOW',
    },
  }),
  proposal(fees, 'prop_compliance_hold', {
    explain: {
      recommendation: 'Hold payout pending compliance review',
      evidence: [
        { source: 'COMPLIANCE', ref: 'elliptic_review_case_48', observedAt: generatedAt.toISOString(), trusted: false },
      ],
      requiredApprovers: 1,
      risk: 'HIGH',
      confidence: 0.58,
    },
  }),
  proposal(fees, 'prop_failed_relay', {
    status: 'FAILED',
    simulation: { ok: false, balanceChanges: [], error: 'settlement relay failed' },
    explain: {
      recommendation: 'Review failed settlement relay',
      risk: 'MEDIUM',
      confidence: 0.7,
    },
  }),
  proposal(fees, 'prop_anomaly_halt', {
    status: 'FAILED',
    simulation: { ok: false, balanceChanges: [], error: 'anomaly velocity halt' },
    explain: {
      recommendation: 'Investigate outbound velocity halt',
      risk: 'HIGH',
      confidence: 0.49,
    },
  }),
];


/**
 * `financialImpact` amounts are MICRO units — `lib/agent/oxwal.ts` builds
 * every one of them through `usdMicro`/`toMicro`.
 *
 * This rendered the raw bigint, so a real proposal showed a figure a million
 * times too large: a 15,000 USD payment read as 15,000,000,000 on the one
 * screen whose entire job is to be read before money is released.
 *
 * It went unnoticed because the seeded rows below were hand-written at
 * display scale rather than micro, so the only proposals this page had ever
 * shown were the ones that happened to look right.
 */
const MICRO = BigInt(1_000_000);

function formatAmount(proposal: UnsignedProposal) {
  const impact = proposal.explain.financialImpact;
  // Pair the amount with ITS OWN currency. `amountOut` with `currencyIn` (or
  // the reverse) is how a PHP figure gets labelled USD.
  const [amountMicro, currency] = impact.amountOut !== undefined
    ? [impact.amountOut, impact.currencyOut ?? impact.currencyIn ?? 'USD']
    : [impact.amountIn ?? BigInt(0), impact.currencyIn ?? 'USD'];

  // Integer arithmetic to the last two places, then format. Dividing a
  // bigint through Number() would round a large payment silently.
  const negative = amountMicro < BigInt(0);
  const abs = negative ? -amountMicro : amountMicro;
  const whole = abs / MICRO;
  const cents = (abs % MICRO) / BigInt(10_000);
  const formatted = `${whole.toLocaleString('en-US')}.${cents.toString().padStart(2, '0')}`;
  return `${currency} ${negative ? '-' : ''}${formatted}`;
}

function formatExpiry(expiresInMs: number | null) {
  if (expiresInMs === null) return 'No expiry';
  if (expiresInMs < 0) return 'Expired';
  const minutes = Math.ceil(expiresInMs / 60000);
  return `${minutes}m`;
}

/** How long a proposal can still be approved, or an approved payment sent.
 *  The window is a day, so hours, not a four-digit count of minutes. */
function windowLabel(msLeft: number) {
  if (!Number.isFinite(msLeft)) return 'No expiry';
  if (msLeft <= 0) return 'Window closed';
  const minutes = Math.ceil(msLeft / 60000);
  if (minutes < 60) return `${minutes}m left`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m left`;
}

/**
 * Who the money goes to, as the proposal's own payment names them: a saved
 * recipient's name, or a wallet address shortened. Null when the payment
 * names no one (a treasury move, say); the review panel says where to look.
 */
function payeeOf(proposal: UnsignedProposal): string | null {
  const payload = proposal.executionPayload;
  if (!payload) return null;
  const recipient = payload.recipient;
  if (recipient && typeof recipient === 'object' && typeof (recipient as { name?: unknown }).name === 'string') {
    return (recipient as { name: string }).name;
  }
  for (const key of ['recipientName', 'beneficiaryName', 'payeeName']) {
    const value = payload[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  if (typeof recipient === 'string' && recipient.trim()) {
    const address = recipient.trim();
    return address.length > 16 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
  }
  return null;
}

function approvalsLabel(proposal: UnsignedProposal) {
  const required = proposal.explain.requiredApprovers;
  if (required === 0) return 'approved by policy';
  const collected = new Set(proposal.approvals.map((approval) => approval.userId)).size;
  return `${collected} of ${required} approved`;
}

const laneLabels: Record<QueueLane, string> = {
  PENDING_APPROVALS: 'Pending approvals',
  COMPLIANCE_HOLDS: 'Compliance holds',
  EXPIRING_QUOTES: 'Expiring quotes',
  FAILED_SETTLEMENTS: 'Failed settlements',
  ANOMALY_HALTS: 'Anomaly halts',
};

export default async function QueuePage() {
  const session = await getCustomerSession();

  if (!session) {
    redirect('/login');
  }

  // This workspace's proposals and no one else's. The store holds every
  // tenant's, and after a cold start it hydrates every tenant's open proposals
  // from Postgres, so an unfiltered list showed each signed-in user everyone's
  // payments. No membership means no workspace, and nothing to show.
  let orgId: string | null = null;
  let viewer: QueueViewer | null = null;
  try {
    const ctx = await resolveAuthorityForSession(session);
    orgId = ctx.orgId;
    viewer = { orgId: ctx.orgId, userId: ctx.userId, role: ctx.role };
  } catch (error) {
    if (!(error instanceof UnauthorizedError)) throw error;
  }

  // Proposals waiting for a decision: over-threshold payments from the money
  // routes, and what Zeke drafted and nobody approved in the chat. With
  // DATABASE_URL set (W1), the store writes through to Postgres and rehydrates
  // here after a cold start, so a pending approval survives a restart; reading
  // it lapses whatever has passed its expiry.
  const now = new Date();
  const proposalStore = getOxwalProposalStore();
  await ensureProposalStoreHydrated(proposalStore);
  const liveProposals: QueueItem[] = proposalStore
    .list()
    .filter((item) => item.orgId === orgId)
    .filter((item) => item.status === 'SIMULATED' || item.status === 'POLICY_EVALUATED' || item.status === 'PENDING_APPROVAL')
    .map((item) => ({
      id: item.id,
      recommendation: item.explain.recommendation,
      kind: item.kind,
      maker: item.createdBy,
      amountLabel: formatAmount(item),
      approvalsCollected: new Set(item.approvals.map((approval) => approval.userId)).size,
      requiredApprovers: item.explain.requiredApprovers,
      risk: item.explain.risk,
      expiryLabel: windowLabel(Date.parse(item.expiresAt) - now.getTime()),
      // What the approver is looking at. Sent back with the decision, and the
      // submit route refuses it if the proposal has changed since.
      approvalHash: item.approvalHash,
      // Who it pays and when it was asked for: the row says both.
      payee: payeeOf(item),
      askedAt: item.createdAt,
    }));

  // Approved, and waiting for a signed-in approver to send it: where a vote
  // that finished on WhatsApp lands, because a reply cannot send money. The
  // viewer's own workspace only, like the list above.
  const readyItems: ReadyToSendItem[] = readyToSend(proposalStore.list(), viewer, now).map(
    ({ proposal, blockedReason }) => ({
      id: proposal.id,
      recommendation: proposal.explain.recommendation,
      kind: proposal.kind,
      amountLabel: formatAmount(proposal),
      approvalsLabel: approvalsLabel(proposal),
      expiryLabel: windowLabel(Date.parse(proposal.expiresAt) - now.getTime()),
      approvalHash: proposal.approvalHash ?? null,
      blockedReason,
    }),
  );

  // The seeded rows are fixtures, not anyone's payments, priced under the
  // schedule in force and whether its fees are on.
  const queueView = buildApprovalQueue(exampleProposals(await publishedFeeSchedule()), { now: generatedAt, expiringWithinMs: 20 * 60 * 1000 });

  // The seeded rows are fixtures, not anyone's payments. They go to the board
  // as examples, which it shows apart and never offers to approve. Mixed into
  // the pending list, their Approve changed only the screen: an approval that
  // released nothing, read as one that had.
  const examplePending: QueueItem[] = queueView.lanes.PENDING_APPROVALS.map((item) => ({
    id: item.proposal.id,
    recommendation: item.proposal.explain.recommendation,
    kind: item.proposal.kind,
    maker: item.proposal.createdBy,
    amountLabel: formatAmount(item.proposal),
    approvalsCollected: item.approvalsCollected,
    requiredApprovers: item.requiredApprovers,
    risk: item.proposal.explain.risk,
    expiryLabel: formatExpiry(item.expiresInMs),
  }));

  const exampleLanes: QueueLaneData[] = queueLanes
    .filter((lane) => lane !== 'PENDING_APPROVALS')
    .map((lane) => ({
      key: lane,
      label: laneLabels[lane],
      items: queueView.lanes[lane].map((item) => ({
        id: item.proposal.id,
        recommendation: item.proposal.explain.recommendation,
        kind: item.proposal.kind,
        maker: item.proposal.createdBy,
        amountLabel: formatAmount(item.proposal),
        approvalsCollected: item.approvalsCollected,
        requiredApprovers: item.requiredApprovers,
        risk: item.proposal.explain.risk,
        expiryLabel: formatExpiry(item.expiresInMs),
        reason: item.reasons[0],
      })),
    }));

  return (
    <div className="jd-aq text-[#326273]">
      <div className="mx-auto flex max-w-7xl flex-col gap-6">
        <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <span className="dash-kicker">Payments</span>
            <h1 className="dash-title mt-2">Approvals</h1>
            <p className="dash-page-desc mt-2 max-w-2xl text-[15px] text-[#326273]">Read a payment, then approve or reject it. Nothing leaves your wallet until enough of you approve.</p>
          </div>
        </header>

        {/* v2 brief 5.3: the code entry, then what waits for this viewer's
            decision, then the exceptions (payments that may be stuck), then
            what is approved and waiting to be sent. The examples come last,
            collapsed. */}
        <ApprovalCodeCard />
        <ApprovalQueueBoard live={liveProposals} />
        <StuckPaymentsSection viewer={viewer} />
        <ReadyToSendLane items={readyItems} />

        {/* Only beside an empty queue: next to a real payment a sample is noise. */}
        {liveProposals.length === 0 && readyItems.length === 0 ? <QueueExamples pending={examplePending} lanes={exampleLanes} /> : null}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Link href="/dashboard" className="jd-aq-back">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Home
          </Link>
        </div>
      </div>
    </div>
  );
}
