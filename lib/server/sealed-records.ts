/**
 * Which key opens which sealed record (migration 0100).
 *
 * A payment's record is encrypted under a key id of its own and stored on
 * Walrus. The payment keeps the record's hash and file id; this table keeps
 * the key id beside them, for every kind of payment and every decision, in the
 * one place all of them are sealed (payment-record.ts). Before it, the key id
 * was only in a file on one server's disk (seal.ts), so after a redeploy
 * nobody could say which key a payment's record needs.
 *
 * Internal ids, hashes and references only. Knowing a key id opens nothing:
 * the key servers decide that. Rows are only ever added.
 */
import { randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';

import { sealedRecords } from '../db/schema.ts';
import type { KeepSealedRecord } from './payment-record.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

export function keepSealedRecord(db: DrizzleDb): KeepSealedRecord {
  return async (row) => {
    await db.insert(sealedRecords).values({
      id: `srec_${randomUUID()}`,
      orgId: row.orgId,
      subjectKind: row.about.kind,
      subjectId: row.about.id,
      contentHash: row.contentHash,
      walrusBlobId: row.walrusBlobId,
      sealPolicyId: row.sealPolicyId,
      mode: row.mode,
    });
  };
}

/**
 * The key id of one record of this business, by the hash and the file id the
 * payment (or decision) holds, both hex. Null for another business's record,
 * and for one sealed before this table.
 */
export async function sealPolicyOfRecord(db: DrizzleDb, input: { orgId: string; contentHash: string; walrusBlobId: string }): Promise<string | null> {
  const [row] = await db
    .select({ sealPolicyId: sealedRecords.sealPolicyId })
    .from(sealedRecords)
    .where(and(eq(sealedRecords.orgId, input.orgId), eq(sealedRecords.walrusBlobId, input.walrusBlobId), eq(sealedRecords.contentHash, input.contentHash)))
    .limit(1);
  return row?.sealPolicyId ?? null;
}
