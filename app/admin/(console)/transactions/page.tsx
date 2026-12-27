import type { ReactNode } from 'react';

import { suiScanTxUrl, suiVisionTxUrl } from '@/lib/explorer';
import { listTransactions } from '@/lib/server/operations';
import { listTransfersForStaff } from '@/lib/server/transfers-store';
import { getPegStatus } from '@/lib/server/peg';
import { readComplianceControls } from '@/lib/server/sui-settlement';
import AdminPageHead from '@/components/admin/AdminPageHead';
import ComplianceControlForm from '@/components/admin/ComplianceControlForm';
import { Activity, CheckCircle2, Circle, ExternalLink, Loader2, ReceiptText, XCircle } from 'lucide-react';
import { listFundingSessions } from '@/lib/server/funding-sessions';
import { describeFundingSelection } from '@/lib/funding/registry';
import { formatUsdc } from '@/lib/fees/copy';

export const dynamic = 'force-dynamic';

export default async function AdminTransactionsPage() {
  const transfers = await listTransfersForStaff();
  const transactions = await listTransactions();
  const fundingSessions = await listFundingSessions();
  const pegStatus = await getPegStatus();
  const complianceControls = await readComplianceControls();
  // DeepBook is the only peg source; no reading is red, never a guess.
  const zone = !pegStatus.pegged || !pegStatus.deepbook ? 'red' : pegStatus.deepbook.deviationBps > 30 ? 'yellow' : 'green';
  const pegDetail = pegStatus.deepbook
    ? `DeepBook ${pegStatus.deepbook.pair} ${pegStatus.deepbook.midPrice.toFixed(4)} (${pegStatus.deepbook.deviationBps.toFixed(1)} bps)`
    : 'DeepBook did not answer: settlement is paused';
  const volume = transfers.reduce((sum, transfer) => sum + Number.parseFloat(transfer.sourceAmountUsd || '0'), 0);
  // Splash's fee as each transfer was charged it, from its own record (A1 §4);
  // a transfer from before A1 carries none and adds nothing. Not an estimate.
  const charged = transfers.filter((transfer) => transfer.fees);
  const splashFeesMinor = charged.reduce((sum, transfer) => sum + BigInt(transfer.fees!.splashFee.minor), 0n);

  return (
    <div className="space-y-6">
      <AdminPageHead title="Transactions">
        How USDC is holding its price, what customers are sending, the fees Splashz charged, and the Sui transaction behind each settlement.
      </AdminPageHead>

      <section className="grid gap-5 md:grid-cols-3">
        <MonitorCard icon={Circle} label="Peg status" value={<PegValue zone={zone} />} detail={pegDetail} />
        <MonitorCard icon={Activity} label="Transfer volume" value={`${volume.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`} detail={`${transfers.length} transfer intents`} />
        <MonitorCard icon={ReceiptText} label="Splashz fees" value={`${formatUsdc(splashFeesMinor)} USDC`} detail={`Charged on ${charged.length} of ${transfers.length} transfer intents, from their records`} />
      </section>

      <ComplianceControlForm initial={complianceControls} />

      <div className="dash-surface">
        <div className="border-b border-[var(--jd-line)] p-5">
          <h2 className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">Funding intake and KYT</h2>
          <p className="mt-1 text-[13px] text-[var(--jd-sub)]">Deposits stay outside the available balance until KYT and normalization complete.</p>
        </div>
        {fundingSessions.length === 0 ? (
          <div className="p-8 text-center text-sm text-[var(--jd-sub)]">No funding sessions yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1050px] text-sm">
              <thead className="bg-[var(--jd-mint-bg)]">
                <tr className="text-left text-[var(--jd-sub)]">
                  <th className="p-3">Session</th>
                  <th>Status</th>
                  <th>Source</th>
                  <th>Detail</th>
                  <th>KYT</th>
                  <th>Normalize</th>
                  <th>Fee tier</th>
                  <th>Operator flag</th>
                </tr>
              </thead>
              <tbody>
                {fundingSessions.map((session) => (
                  <tr key={session.id} className="border-t border-[var(--jd-line)]">
                    <td className="p-3 font-mono text-[13px] text-[var(--jd-sub)]">{session.id}</td>
                    <td><span className={`rounded-full px-2.5 py-1 text-[13px] font-bold ${session.status === 'QUARANTINED' ? 'bg-[var(--warn-bg)] text-[var(--warn-ink)]' : session.status === 'CREDITED' || session.status === 'CLEARED' ? 'bg-[var(--jd-mint-bg)] text-[var(--jd-sub)]' : 'bg-[var(--jd-mint-bg)] text-[var(--jd-sub)]'}`}>{session.status}</span></td>
                    <td className="font-semibold text-[var(--jd-sub)]">{session.selection.source}</td>
                    <td className="text-[var(--jd-sub)]">{describeFundingSelection(session.selection)}</td>
                    <td className="text-[var(--jd-sub)]">{session.kytPolicy ?? '-'}{session.sourceType ? ` / ${session.sourceType}` : ''}</td>
                    <td className="font-mono text-[13px] text-[var(--jd-sub)]">{session.normalizeVenue ?? '-'}{session.effectiveSlippageBps !== undefined ? ` / ${session.effectiveSlippageBps} bps` : ''}</td>
                    <td className="font-bold text-[var(--jd-sub)]">{session.feeTier}</td>
                    <td className="max-w-64 text-[13px] text-[var(--gold-ink)]">{session.adminFlag ?? session.kytReasons?.join('; ') ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="dash-surface">
        <div className="border-b border-[var(--jd-line)] p-5">
          <h2 className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">Latest transfers</h2>
        </div>
        <div className="divide-y divide-[var(--jd-line)]">
          {transfers.slice(0, 8).map((transfer) => (
            <div key={transfer.id} className="grid gap-3 p-4 text-sm md:grid-cols-[120px_1fr_auto] md:items-center">
              <div className="text-[13px] font-semibold text-[var(--jd-sub)]">{new Date(transfer.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
              <div className="font-mono font-semibold text-[var(--jd-ink)]">$ {transfer.sourceAmountUsd} → {transfer.targetAmount} {transfer.targetCurrency}</div>
              <div className="rounded-full bg-[var(--jd-mint-bg)] px-3 py-1 text-[13px] font-bold text-[var(--jd-sub)]">{transfer.state}</div>
            </div>
          ))}
          {transfers.length === 0 && <div className="p-8 text-center text-sm text-[var(--jd-sub)]">No transfers yet.</div>}
        </div>
      </div>

      <div className="dash-surface">
        <div className="border-b border-[var(--jd-line)] p-5">
          <h2 className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">Single transfers</h2>
        </div>
        {transfers.length === 0 ? (
          <div className="p-8 text-center text-sm text-[var(--jd-sub)]">No single transfers yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1050px] text-sm">
              <thead className="bg-[var(--jd-mint-bg)]">
                <tr className="text-left text-[var(--jd-sub)]">
                  <th className="p-3">Transfer ID</th>
                  <th>State</th>
                  <th>Recipient</th>
                  <th>Source</th>
                  <th>Fee tier</th>
                  <th className="text-right">Amount</th>
                  <th>Digest</th>
                  <th>Explorer</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {transfers.map((transfer) => (
                  <tr key={transfer.id} className="border-t border-[var(--jd-line)]">
                    <td className="p-3 font-mono text-[13px] text-[var(--jd-sub)]">{transfer.id}</td>
                    <td>
                      <div className="flex items-center gap-2">
                        {transfer.state === 'SETTLED' && <CheckCircle2 className="text-[var(--jd-teal)]" size={14} />}
                        {transfer.state === 'SETTLING' && <Loader2 className="animate-spin text-[var(--gold-ink)]" size={14} />}
                        {transfer.state === 'QUEUED' && <Loader2 className="animate-spin text-[var(--jd-sub)]" size={14} />}
                        {transfer.state === 'FAILED' && <XCircle className="text-[var(--error)]" size={14} />}
                        <span className="font-semibold text-[var(--jd-sub)]">{transfer.state}</span>
                      </div>
                    </td>
                    <td className="text-[var(--jd-sub)]">{transfer.recipientName}</td>
                    <td className="font-semibold text-[var(--jd-sub)]">{transfer.fundingSource}</td>
                    <td className="font-bold text-[var(--jd-sub)]">{transfer.fundingFeeTier}</td>
                    <td className="text-right font-mono text-[var(--jd-sub)]">{transfer.targetAmount} {transfer.targetCurrency}</td>
                    <td className="font-mono text-[13px] text-[var(--jd-sub)]">{transfer.verificationReference || '-'}</td>
                    <td>
                      {transfer.verificationReference && (
                        <div className="flex gap-1">
                          <a href={suiVisionTxUrl(transfer.verificationReference)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded bg-[var(--jd-mint-bg)] px-2 py-1 text-[13px] font-semibold text-[var(--jd-teal)] hover:bg-[var(--jd-mint-deep)]">
                            <ExternalLink size={10} />
                            SuiVision
                          </a>
                          <a href={suiScanTxUrl(transfer.verificationReference)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded bg-[var(--jd-mint-bg)] px-2 py-1 text-[13px] font-semibold text-[var(--jd-teal)] hover:bg-[var(--jd-mint-deep)]">
                            <ExternalLink size={10} />
                            SuiScan
                          </a>
                        </div>
                      )}
                    </td>
                    <td className="text-[13px] text-[var(--jd-sub)]">{new Date(transfer.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="dash-surface">
        <div className="border-b border-[var(--jd-line)] p-5">
          <h2 className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">All transactions</h2>
        </div>
        {transactions.length === 0 ? (
          <div className="p-8 text-center text-sm text-[var(--jd-sub)]">No transactions yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-sm">
              <thead className="bg-[var(--jd-mint-bg)]">
                <tr className="text-left text-[var(--jd-sub)]">
                  <th className="p-3">ID</th>
                  <th>Kind</th>
                  <th>State</th>
                  <th>Module::function</th>
                  <th className="text-right">Amount</th>
                  <th>Digest</th>
                  <th>Package</th>
                  <th>Explorer</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((tx) => (
                  <tr key={tx.id} className="border-t border-[var(--jd-line)]">
                    <td className="p-3 font-mono text-[13px] text-[var(--jd-sub)]">{tx.id}</td>
                    <td className="font-semibold text-[var(--jd-sub)]">{tx.kind}</td>
                    <td>
                      <div className="flex items-center gap-2">
                        {tx.state === 'SETTLED' && <CheckCircle2 className="text-[var(--jd-teal)]" size={14} />}
                        {tx.state === 'SETTLING' && <Loader2 className="animate-spin text-[var(--gold-ink)]" size={14} />}
                        {tx.state === 'QUEUED' && <Loader2 className="animate-spin text-[var(--jd-sub)]" size={14} />}
                        {tx.state === 'FAILED' && <XCircle className="text-[var(--error)]" size={14} />}
                        <span className="font-semibold text-[var(--jd-sub)]">{tx.state}</span>
                      </div>
                    </td>
                    <td className="font-mono text-[13px] text-[var(--jd-sub)]">
                      {tx.module}::{tx.functionName}
                    </td>
                    <td className="text-right font-mono text-[var(--jd-sub)]">{tx.amount}</td>
                    <td className="font-mono text-[13px] text-[var(--jd-sub)]">{tx.digest || '-'}</td>
                    <td className="font-mono text-[13px] text-[var(--jd-sub)]">{tx.packageId || '-'}</td>
                    <td>
                      <div className="flex gap-1">
                        {tx.explorer.suiVisionTxUrl && (
                          <a href={tx.explorer.suiVisionTxUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded bg-[var(--jd-mint-bg)] px-2 py-1 text-[13px] font-semibold text-[var(--jd-teal)] hover:bg-[var(--jd-mint-deep)]">
                            <ExternalLink size={10} />
                            SuiVision
                          </a>
                        )}
                        {tx.explorer.suiScanTxUrl && (
                          <a href={tx.explorer.suiScanTxUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded bg-[var(--jd-mint-bg)] px-2 py-1 text-[13px] font-semibold text-[var(--jd-teal)] hover:bg-[var(--jd-mint-deep)]">
                            <ExternalLink size={10} />
                            SuiScan
                          </a>
                        )}
                      </div>
                    </td>
                    <td className="text-[13px] text-[var(--jd-sub)]">{new Date(tx.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

const PEG_WORDS = { green: 'Within range', yellow: 'Drifting', red: 'Outside range' } as const;
const PEG_SWATCH = {
  green: 'bg-[var(--jd-teal-deep)]',
  yellow: 'bg-[var(--warn)]',
  red: 'bg-[var(--error)]',
} as const;

/** The peg reading in words first; the swatch only repeats it. */
function PegValue({ zone }: { zone: keyof typeof PEG_WORDS }) {
  return (
    <span className="flex items-center gap-3">
      <span aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 rounded-full ${PEG_SWATCH[zone]}`} />
      {PEG_WORDS[zone]}
    </span>
  );
}

function MonitorCard({ icon: Icon, label, value, detail }: { icon: typeof Circle; label: string; value: ReactNode; detail: string }) {
  return (
    <div className="dash-block p-6">
      <Icon className="h-5 w-5 text-[var(--jd-teal)]" />
      <div className="mt-4 text-[13px] font-bold text-[var(--jd-sub)]">{label}</div>
      <div className="mt-2 text-2xl font-black text-[var(--jd-ink)]">{value}</div>
      <div className="mt-1 text-sm text-[var(--jd-sub)]">{detail}</div>
    </div>
  );
}
