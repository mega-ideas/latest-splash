/**
 * Every sealed record's key id is on file (migration 0100,
 * lib/server/sealed-records.ts): saved where all records are sealed, before a
 * payment may go on, for its own business, and nothing of what a record says.
 *
 * PGlite with every migration. Nothing reaches a network.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import * as schema from '../lib/db/schema.ts';
import { makePaymentRecorder, makeRecordSealer } from '../lib/server/payment-record.ts';
import { keepSealedRecord, sealPolicyOfRecord } from '../lib/server/sealed-records.ts';

import { world } from './fixtures/wallet-world.mjs';

const hex = (bytes) => Buffer.from(bytes).toString('hex');
const record = { orgId: 'acme', transferId: 'wtr_1', payer: 'Acme Trading Sdn Bhd', payee: 'Dela Cruz Trading', amountMinor: '5000000', maxFeeMinor: '1', reference: 'INV-77' };
function services(mode = 'live') {
  let n = 0;
  return {
    seal: { encrypt: async () => ({ ciphertext: `ct${++n}`, policy: { policyId: `SEAL:${n}`, mode } }) },
    store: async (c) => ({ blobId: `blob-${c}`, mode }),
  };
}

test('a payment’s key id is saved with its hash and file id, for its own business only, and holds nothing the record says', async () => {
  const w = await world();
  const make = makePaymentRecorder({ ...services(), keep: keepSealedRecord(w.db), env: { NODE_ENV: 'production' } });
  const made = await make(record);
  assert.equal(made.ok, true);
  const [row] = await w.db.select().from(schema.sealedRecords);
  assert.deepEqual(
    [row.orgId, row.subjectKind, row.subjectId, row.contentHash, row.walrusBlobId, row.sealPolicyId, row.mode],
    ['acme', 'payment', 'wtr_1', hex(made.contentHash), hex(made.walrusBlobId), 'SEAL:1', 'live'],
  );
  for (const secret of ['Dela Cruz', 'Acme Trading', 'INV-77', '5000000']) assert.ok(!JSON.stringify(row).includes(secret), secret);
  const ask = { orgId: 'acme', contentHash: hex(made.contentHash), walrusBlobId: hex(made.walrusBlobId) };
  assert.equal(await sealPolicyOfRecord(w.db, ask), 'SEAL:1');
  assert.equal(await sealPolicyOfRecord(w.db, { ...ask, orgId: 'northwind' }), null, 'another business gets nothing');
  assert.equal(await sealPolicyOfRecord(w.db, { ...ask, contentHash: 'ff' }), null);
  // The same payment sealed again is another file under another key: both stay findable.
  const again = await make(record);
  assert.equal(await sealPolicyOfRecord(w.db, { ...ask, walrusBlobId: hex(again.walrusBlobId) }), 'SEAL:2');
  assert.equal(await sealPolicyOfRecord(w.db, ask), 'SEAL:1');
  await w.client.close();
});

test('a decision’s key id is saved under the decision', async () => {
  const w = await world();
  const seal = makeRecordSealer({ ...services('demo'), keep: keepSealedRecord(w.db), env: { NODE_ENV: 'test' } });
  assert.equal((await seal('{}', 'acme', { kind: 'decision', id: 'pte_1' })).ok, true);
  const [row] = await w.db.select().from(schema.sealedRecords);
  assert.deepEqual([row.subjectKind, row.subjectId, row.mode], ['decision', 'pte_1', 'sandbox']);
  await w.client.close();
});

test('if the key id cannot be saved there is no record, so the payment does not go out', async () => {
  for (const extra of [{ keep: async () => { throw new Error('database down'); } }, {}]) {
    const made = await makePaymentRecorder({ ...services(), ...extra, env: { NODE_ENV: 'production' } })(record);
    assert.deepEqual([made.ok, made.status, made.code], [false, 503, 'record_unavailable']);
    assert.doesNotMatch(JSON.stringify(made), /database down/);
  }
  const noId = await makePaymentRecorder({ ...services(), seal: { encrypt: async () => ({ ciphertext: 'c', policy: { policyId: '', mode: 'live' } }) }, keep: async () => {}, env: { NODE_ENV: 'production' } })(record);
  assert.equal(noId.ok, false, 'a record with no key id is refused');
});

test('a refused demo record saves nothing in production', async () => {
  const kept = [];
  const made = await makePaymentRecorder({ ...services('demo'), keep: async (r) => void kept.push(r), env: { NODE_ENV: 'production' } })(record);
  assert.equal(made.ok, false);
  assert.equal(kept.length, 0);
});

test('every place that seals a record saves its key id', () => {
  const files = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
  let sites = 0;
  for (const file of [...files('lib'), ...files('app')].filter((f) => /\.tsx?$/.test(f) && !f.endsWith('payment-record.ts'))) {
    for (const [, deps] of readFileSync(file, 'utf8').matchAll(/make(?:PaymentRecorder|RecordSealer)\(\{([^}]*)\}/g)) {
      sites += 1;
      assert.match(deps, /keep: keepSealedRecord\(/, file);
    }
  }
  assert.ok(sites >= 6, `found ${sites}`);
});
