/**
 * Operator custody alerts (WS4).
 *
 * Three things page someone: the hot balance is above its ceiling (sweep the
 * excess to cold), the hot balance cannot cover a payout (top it up), and a
 * value-moving transaction left the operator address that was not the v2
 * approved path (treat as a compromise until shown otherwise). That path is
 * `splash_spend::pay_intent` in our splash_spend package, paid from the
 * business wallet's allowance with the owners' approval naming the operator,
 * its receipt consumed by `audit_anchor::anchor` in our core package, to an
 * allowlisted beneficiary, a registered partner deposit address or business
 * wallet, or FeeConfig's fee recipient (lib/server/operator-outflows.ts). The
 * legacy `confirm_with_approval` was removed from v2 core and approves
 * nothing.
 *
 * Delivery is the server log, always, plus OPERATOR_ALERT_WEBHOOK_URL when it
 * is set — the same shape as the Seal health alert. A failed delivery is
 * logged and swallowed: an alert must never be the reason a check fails open
 * or a payout that should have been refused goes through.
 *
 * Amounts travel as decimal strings of minor units (bigint does not survive
 * JSON). No alert carries a key, a credential, or a beneficiary's name.
 */

export type OperatorAlert =
  | {
      kind: 'operator_above_ceiling';
      severity: 'warning';
      operator: string;
      coinType: string;
      balanceMinor: string;
      ceilingMinor: string;
      excessMinor: string;
    }
  | {
      kind: 'operator_top_up_needed';
      severity: 'critical';
      operator: string;
      coinType: string;
      balanceMinor: string;
      requiredMinor: string;
      shortfallMinor: string;
    }
  | {
      kind: 'operator_unapproved_outflow';
      severity: 'critical';
      operator: string;
      digest: string;
      reason: string;
      detail: unknown;
    }
  | {
      /** A business wallet signed a transaction Splashz has no record of (lib/server/wallet-watch.ts). */
      kind: 'wallet_unknown_send';
      severity: 'critical';
      orgId: string;
      wallet: string;
      digest: string;
    }
  | {
      /** A configured governance id (SPLASH_UPGRADE_WRAPPER_ID or
       *  SPLASH_COMPLIANCE_CONFIG_ID) does not resolve on chain to the
       *  canonical object of the canonical type, or the object could not be
       *  read in full (lib/server/governance-alert-monitor.ts). Owners are NOT
       *  being told about governance changes until a person fixes it. */
      kind: 'governance_config_mismatch';
      severity: 'critical';
      objectId: string;
      reason: string;
    }
  | {
      /** A top-up's deposit is held for a person to review (lib/server/wallet-funding.ts):
       *  the route delivered less than its quote promised (`delivery_short`), or the
       *  top-up is above FUNDING_SOF_REVIEW_THRESHOLD_USDC (`funds_review`), or
       *  screening asked for a closer look (`screening_review`). Someone decides it on
       *  the staff console, Held money (lib/server/deposit-review.ts). The
       *  business's declaration of where the money is from travels with it. Nothing
       *  is credited until a person decides. */
      kind: 'funding_deposit_review';
      severity: 'warning';
      orgId: string;
      depositId: string;
      intentId: string | null;
      reasons: string[];
      amountMinor: string;
      promisedMinMinor: string | null;
      thresholdMinor: string | null;
      originChain: string | null;
      declaration: { sourceOfFunds: string | null; note: string | null; declaredAt: string | null } | null;
    }
  | {
      /** A payout to a supplier on BNB Chain needs a person (lib/server/bsc-payouts.ts): the delivery
       *  read on BNB Chain is not the payout (`delivery_mismatch`), the route has not delivered by
       *  Splash's deadline (`delayed`), it refunded and the refund is not yet seen in the business's
       *  Sui wallet (`refund_unseen`), or a screening before sending was not a clear answer
       *  (`screening_hold`). Nothing is marked paid until Splash reads the delivery itself. */
      kind: 'bsc_payout_review';
      severity: 'warning' | 'critical';
      orgId: string;
      payoutId: string;
      intentId: string;
      reason: 'delivery_mismatch' | 'delayed' | 'refund_unseen' | 'screening_hold';
      detail: string;
      suiDigest: string | null;
      deliveryTxHash: string | null;
    }
  | {
      /** Held money was sent back by the owners, and screening blocked its sender while the last signature
       *  was on its way (lib/server/deposit-returns.ts). It cannot be called back: staff report it. */
      kind: 'blocked_deposit_returned';
      severity: 'critical';
      orgId: string;
      depositId: string;
      amountMinor: string;
      digest: string | null;
    }
  | {
      /** Who can use the staff console changed, or someone used the shared login (lib/server/staff-accounts.ts).
       *  Sent so the others see it. Ids only: names and addresses are on the Staff page. */
      kind: 'staff_access_changed';
      severity: 'warning';
      what: 'asked' | 'added' | 'approved' | 'declined' | 'link_sent' | 'removed' | 'shared_login_used';
      staffId: string | null;
      by: string | null;
    }
  | {
      /** A staff member changed something and its line in the staff log could not be written (lib/server/staff-note.ts). Ids only. */
      kind: 'staff_log_missing';
      severity: 'warning';
      action: string;
      by: string | null;
      ref: string | null;
    };

export type OperatorAlertSink = (alert: OperatorAlert) => Promise<void>;

export const sendOperatorAlert: OperatorAlertSink = async (alert) => {
  const line = `[operator-custody] ${alert.severity.toUpperCase()} ${alert.kind}`;
  if (alert.severity === 'critical') console.error(line, alert);
  else console.warn(line, alert);

  const webhook = process.env.OPERATOR_ALERT_WEBHOOK_URL?.trim();
  if (!webhook) return;
  try {
    await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'splash-operator-custody', ...alert }),
      signal: AbortSignal.timeout(5_000),
    });
  } catch (error) {
    console.error('[operator-custody] alert delivery failed:', error instanceof Error ? error.message : error);
  }
};
