/**
 * Client calls and shapes for batch payouts (v2 brief 5.6). The shapes are the
 * server's own (type imports only, erased at build); a network failure is
 * `status: 0`, which the page words as "could not reach Splash", never as a
 * refusal of the batch.
 */
import type { BatchReview, BatchView, RowReview } from '@/lib/server/wallet-batches';
import type { BatchReceipt } from '@/lib/server/batch-receipts';
import type { SigningView } from '../transfer/api';

export { call, errorText } from '../transfer/api';
export type { Answer, Context } from '../transfer/api';
export type { BatchReview, BatchView, RowReview, BatchReceipt, SigningView };

export { newBatchKey } from '@/lib/batch/key';

export type StepNumber = 1 | 2 | 3 | 4 | 5;

/** What the person approved on the Review step, held on their own device: the signing screen checks the transaction's own bytes against it. */
export type ApprovedRow = { recipient: string; amountMinor: string; maxFeeMinor: string; payeeName: string };

/**
 * What the person confirmed on the Review step for THESE rows: repeated payments, payees found by name, and, for a batch
 * with a bank row, its declaration (an ISO 20022 purpose code and the source of funds, from Transfer's own lists).
 */
export type Confirmed = { duplicates: boolean; newPayees: boolean; purposeCode: string; sourceOfFunds: string };
export const NOTHING_CONFIRMED: Confirmed = { duplicates: false, newPayees: false, purposeCode: '', sourceOfFunds: '' };
