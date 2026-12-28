/**
 * The wallet test world (wallet-world.mjs) with backup keys: the owners' passkeys
 * are enrolled on this site, a wallet can be created with any of them, and the
 * pieces the backup key and lost key services run on are here, with the messages
 * they would send kept in lists.
 *
 * Every key is a software passkey made for the test. Nothing reaches a network.
 */
import assert from 'node:assert/strict';

import { fromBase64 } from '@mysten/sui/utils';
import { and, eq, isNull } from 'drizzle-orm';

import * as schema from '../../lib/db/schema.ts';
import { makeBackupKey, backupMembers } from '../../lib/server/backup-keys.ts';
import { currentWalletMembers, planBusinessWallet, startBusinessWallet } from '../../lib/server/business-wallet.ts';
import { lostKeysReplaced } from '../../lib/server/lost-key.ts';
import { enrolledPasskeyVerifier } from '../../lib/server/step-up.ts';
import { KEY_REPORTED_LOST, keyReportedLost } from '../../lib/server/key-reported-lost.ts';
import { signingInbox, submitPartialSignature, readRequestForSigner } from '../../lib/server/wallet-signing.ts';
import { softPasskey } from './soft-passkey.mjs';
import { world } from './wallet-world.mjs';

export const RP = 'localhost';
const USER = { founder: 'u-founder', two: 'u-two', three: 'u-three' };

export async function keysWorld({ owners = ['founder'], backups = true } = {}) {
  const w = await world({ backups });
  const { db } = w;
  // Only these are owners of the business; the rest of the world's people leave it.
  for (const [name, id] of Object.entries(USER)) if (!owners.includes(name)) await db.delete(schema.memberships).where(eq(schema.memberships.userId, id));
  for (const name of owners) {
    const k = w.keys[name];
    await db.insert(schema.passkeyCredentials).values({ id: `pk_${name}`, userId: USER[name], credentialId: k.address, publicKey: k.publicKey, suiAddress: k.address, rpId: RP });
  }
  let now = new Date('2026-12-28T08:00:00Z');
  w.setNow(now);
  const sent = { owners: [], staff: [] };
  const clock = () => now;
  const tellOwners = async (m) => void sent.owners.push(m);
  const deps = {
    db,
    ctx: w.ctx,
    rpId: RP,
    now: clock,
    verifyPasskey: enrolledPasskeyVerifier(db),
    verifyFoundPasskey: enrolledPasskeyVerifier(db, { evenIfReportedLost: true }),
    tellOwners,
    tellStaff: async (m) => void sent.staff.push(m),
  };
  // As lib/server/wallet-deps.ts wires them.
  w.signing.beforeSign = async (request, signer) => ((await keyReportedLost(db, signer, request.signers.find((s) => s.userId === signer)?.publicKey)) ? { code: 'key_reported_lost', error: KEY_REPORTED_LOST } : null);
  const next = w.signing.onExecuted;
  w.signing.onExecuted = async (request) => {
    await lostKeysReplaced({ db, now: clock, tellOwners }, request);
    await next(request);
  };
  const at = (ms) => {
    now = new Date(now.getTime() + ms);
    w.setNow(now);
  };

  /** Ask, sign what was asked with this key, and send the same thing again. */
  const signed = async (key, run) => {
    const asked = await run(null);
    assert.equal(asked.status, 428, JSON.stringify(asked));
    const { signature } = await key.keypair.signPersonalMessage(new TextEncoder().encode(asked.approval.message));
    return run({ id: asked.approval.id, signature });
  };

  const makeKey = async (kind, userId = 'u-founder') => {
    const key = softPasskey(RP);
    const made = await signed(key, (answer) =>
      makeBackupKey(deps, { orgId: 'acme', userId, userName: 'Sam', key: { kind, holderName: 'Nurul Hakim', holderRole: 'lawyer', publicKey: key.publicKey, credentialId: Buffer.from(key.address.slice(2, 34)).toString('base64url') }, answer }),
    );
    assert.equal(made.ok, true, JSON.stringify(made));
    return { ...key, id: made.id };
  };

  const signAs = async (id, key, request, viewer = 'u-founder') =>
    submitPartialSignature(w.signing, { orgId: 'acme', userId: id, viewer, id: request.id, signature: (await key.keypair.signTransaction(fromBase64(request.transactionBytes))).signature, digest: request.digest });

  /** The open request, as this person sees it: in their inbox, or theirs by asking for it. */
  const waitingFor = async (userId) => (await signingInbox(w.signing, { orgId: 'acme', userId }))[0] ?? null;
  const openRequest = async (userId, purpose) => {
    const [row] = await db.select({ id: schema.walletSigningRequests.id }).from(schema.walletSigningRequests).where(and(eq(schema.walletSigningRequests.orgId, 'acme'), eq(schema.walletSigningRequests.purpose, purpose), eq(schema.walletSigningRequests.status, 'collecting'))).limit(1);
    if (!row) return null;
    const read = await readRequestForSigner(w.signing, { orgId: 'acme', userId, id: row.id });
    return read.ok ? read.request : null;
  };

  /** Create the wallet the way the route does, with the backup keys that are there. */
  const createWallet = async ({ threshold, singleSignerChosen = owners.length === 1, consents } = {}) => {
    const account = await w.ctx.readAccount();
    const candidates = owners.map((name) => ({ userId: USER[name], publicKey: w.keys[name].publicKey, address: w.keys[name].address, founder: w.keys[name].address === account.owner }));
    const plan = planBusinessWallet({ requestedBy: 'u-founder', candidates, missing: [], threshold, singleSignerChosen, consents, backups: account.backupSigners ? await backupMembers(db, 'acme', RP) : [] });
    if (!plan.ok) return plan;
    const started = await startBusinessWallet(w.ctx, { orgId: 'acme', requestedBy: 'u-founder', founder: { userId: 'u-founder', passkeyPublicKey: w.keys.founder.publicKey }, owners: plan.owners, threshold: plan.threshold, singleSignerChosen });
    if (!started.ok) return started;
    const nominated = await signAs('u-founder', w.keys.founder, started.request);
    assert.equal(nominated.ok && nominated.request.status, 'executed', JSON.stringify(nominated));
    for (const name of owners) {
      const register = await waitingFor(USER[name]);
      if (!register) break;
      const answer = await signAs(USER[name], w.keys[name], register, USER[name]);
      assert.equal(answer.ok, true, JSON.stringify(answer));
    }
    return { ok: true, plan, nominate: started.request };
  };

  const current = async () => {
    const c = await currentWalletMembers(w.ctx, db, 'acme');
    assert.equal(c.ok, true, JSON.stringify(c));
    return c;
  };
  const enrolled = async (userId) => (await db.select().from(schema.passkeyCredentials).where(and(eq(schema.passkeyCredentials.userId, userId), isNull(schema.passkeyCredentials.revokedAt))))[0] ?? null;

  return { ...w, deps, sent, at, signed, makeKey, signAs, waitingFor, openRequest, createWallet, current, enrolled, softPasskey: () => softPasskey(RP) };
}
