/**
 * Taking a person off a team never locks the business wallet (Sky, 29 Dec 2026).
 *
 * Two owners sign for the wallet. Removing one of them left it needing two
 * signatures with one person able to give one, and Splashz has no key to it.
 * Every way off a team is refused while the wallet needs the person: an owner
 * removing them, an owner approving their request to leave, and Splashz staff.
 *
 * PGlite with every migration, keys stored as they really are (a passkey is 33
 * bytes; the wallet puts a scheme byte in front). The same functions the routes call.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { and, eq } from 'drizzle-orm';

import * as schema from '../lib/db/schema.ts';
import { revokeRole } from '../lib/server/memberships.ts';
import { changeTeamMemberRole, removeTeamMember } from '../lib/server/team-admin.ts';
import { approveLeaveRequest, requestToLeave } from '../lib/server/team-leave.ts';
import { listAuthorityEvents } from '../lib/server/wallet-authority.ts';
import { OLD_WALLET_LOCK_SENTENCE, OLD_WALLET_UNREAD_SENTENCE, WALLET_LOCK_SENTENCE } from '../lib/server/wallet-lock.ts';
import { migratedDb } from './helpers/store-db.mjs';

const T0 = new Date('2026-12-29T09:00:00Z');
const HOUR = 3_600_000;
const later = (h) => new Date(T0.getTime() + h * HOUR);
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const saved = (name) => Buffer.from(name.padEnd(33, '.')).toString('base64');
const inWallet = (name) => Buffer.concat([Buffer.from([6]), Buffer.from(name.padEnd(33, '.'))]).toString('base64');
const WALLET = { first: `0x${'a1'.repeat(32)}`, second: `0x${'b2'.repeat(32)}`, third: `0x${'c3'.repeat(32)}` };
const USDC = (n) => BigInt(Math.round(n * 1_000_000));

async function seeded(people = [['ana', 'admin'], ['ben', 'admin']]) {
  const { client, db } = await migratedDb();
  await db.insert(schema.organizations).values({ id: 'acme', name: 'Acme', region: 'MY' }).onConflictDoNothing();
  for (const [id, role] of people) {
    await db.insert(schema.users).values({ id, email: `${id}@acme.test`, name: id, emailVerifiedAt: T0 });
    await db.insert(schema.memberships).values({ id: `m-${id}`, userId: id, orgId: 'acme', role });
    await db.insert(schema.passkeyCredentials).values({ id: `pk-${id}`, userId: id, credentialId: `cred-${id}`, publicKey: saved(id), suiAddress: `0x${Buffer.from(id).toString('hex').padStart(64, '0')}`, rpId: 'splash.test' });
  }
  return { client, db };
}

/** A wallet the business registered (or confirmed, after a change of signers), as the signing layer stores it. */
async function wallet(db, address, signers, { threshold = 2, at = T0, purpose = 'register_wallet', status = 'executed', weight = 1, backups = [] } = {}) {
  const id = `wsr_${randomUUID()}`;
  await db.insert(schema.walletSigningRequests).values({
    id, orgId: 'acme', purpose, dedupeKey: id, senderAddress: address, signerKind: 'multisig', multisigPublicKey: 'msig', threshold, gasMode: 'sponsored',
    txBytes: 'AAAA', txDigest: `digest-${id}`, bytesHash: 'h'.repeat(64), summary: {}, status, requestedBy: signers[0], expiresAt: later(24), createdAt: at,
  });
  await db.insert(schema.walletSigningSigners).values([...signers.map((u) => [u, weight]), ...backups.map((b) => [b, 1])].map(([userId, w], i) => ({
    requestId: id, orgId: 'acme', userId, address: `0x${(i + 1).toString(16).padStart(64, '0')}`, publicKey: inWallet(userId), weight: w,
  })));
}

const base = { orgId: 'acme', actorUserId: 'ana', now: () => T0 };
const remove = (db, userId, over = {}) => removeTeamMember(db, { ...base, userId, ...over });
const onTeam = async (db, userId) => (await db.select().from(schema.memberships).where(and(eq(schema.memberships.orgId, 'acme'), eq(schema.memberships.userId, userId)))).length === 1;
const never = () => assert.fail('the chain is not asked when no old wallet needs this person');

test('with two owners neither can be removed, and nothing at all is changed', async () => {
  const { client, db } = await seeded();
  await wallet(db, WALLET.first, ['ana', 'ben']);
  const r = await remove(db, 'ben', { readUsdc: never });
  assert.deepEqual([r.ok, r.status, r.code, r.error], [false, 409, 'locks_wallet', WALLET_LOCK_SENTENCE]);
  assert.equal(await onTeam(db, 'ben'), true);
  assert.deepEqual(await listAuthorityEvents(db, 'acme'), [], 'no line on the trail, because nothing happened');
  await client.close();
});

test('an owner can limit the person at once by changing their role, and they still cannot be removed', async () => {
  const { client, db } = await seeded();
  await wallet(db, WALLET.first, ['ana', 'ben']);
  assert.equal((await changeTeamMemberRole(db, { ...base, userId: 'ben', role: 'viewer' })).ok, true, 'a change of role is never refused for the wallet');
  assert.equal((await remove(db, 'ben')).code, 'locks_wallet', 'a Viewer who holds a key of the wallet is still needed');
  await client.close();
});

test('the way out: add an owner, change who signs, then remove', async () => {
  const { client, db } = await seeded([['ana', 'admin'], ['ben', 'admin'], ['cho', 'admin']]);
  await wallet(db, WALLET.first, ['ana', 'ben']);
  assert.equal((await remove(db, 'ben')).code, 'locks_wallet', 'a third owner who is not in the wallet yet signs nothing');
  assert.equal((await remove(db, 'cho')).ok, true, 'and is not needed by it');
  await db.insert(schema.memberships).values({ id: 'm-cho-2', userId: 'cho', orgId: 'acme', role: 'admin' });

  await wallet(db, WALLET.second, ['ana', 'ben', 'cho'], { purpose: 'confirm_wallet_rotation', at: later(1), status: 'collecting' });
  assert.equal((await remove(db, 'ben')).code, 'locks_wallet', 'a change that is not confirmed yet does not count');
  await db.update(schema.walletSigningRequests).set({ status: 'executed' }).where(eq(schema.walletSigningRequests.senderAddress, WALLET.second));

  const asked = [];
  const balance = (minor) => async (address) => { asked.push(address); return minor; };
  const money = await remove(db, 'ben', { readUsdc: balance(USDC(250)) });
  assert.deepEqual([money.ok, money.status, money.code, money.error], [false, 409, 'locks_old_wallet', OLD_WALLET_LOCK_SENTENCE], 'the old signers still have to move the money');
  assert.deepEqual(asked, [WALLET.first]);
  assert.equal((await remove(db, 'ben', { readUsdc: async () => { throw new Error('node down'); } })).error, OLD_WALLET_UNREAD_SENTENCE);
  assert.equal((await remove(db, 'ben')).code, 'old_wallet_unread', 'a caller that cannot read the chain is refused, not let through');
  assert.equal(await onTeam(db, 'ben'), true);

  assert.equal((await remove(db, 'ben', { readUsdc: balance(USDC(0.99)) })).ok, true, 'a few cents sent to an old address keep nobody on the team');
  assert.equal(await onTeam(db, 'ben'), false);
  assert.equal((await remove(db, 'cho', { readUsdc: balance(0n) })).code, 'locks_wallet', 'and now the two who are left are both needed');
  await client.close();
});

test('three owners, two must sign: one can go, then the other two are both needed', async () => {
  const { client, db } = await seeded([['ana', 'admin'], ['ben', 'admin'], ['cho', 'admin']]);
  await wallet(db, WALLET.first, ['ana', 'ben', 'cho']);
  assert.equal((await remove(db, 'cho', { readUsdc: never })).ok, true);
  assert.equal((await remove(db, 'ben')).code, 'locks_wallet');
  await client.close();
});

test('an owner whose passkey is not the wallet’s key any more does not count as somebody who can sign', async () => {
  const { client, db } = await seeded([['ana', 'admin'], ['ben', 'admin'], ['cho', 'admin']]);
  await wallet(db, WALLET.first, ['ana', 'ben', 'cho']);
  await db.update(schema.passkeyCredentials).set({ revokedAt: T0 }).where(eq(schema.passkeyCredentials.userId, 'cho'));
  assert.equal((await remove(db, 'ben')).code, 'locks_wallet', 'Ana and Ben are the only two who can sign');
  assert.equal((await remove(db, 'cho')).ok, true, 'Cho signs nothing, so Cho can go');
  await client.close();
});

test('an owner who reported their key lost does not count either, until they take that back', async () => {
  const { client, db } = await seeded([['ana', 'admin'], ['ben', 'admin'], ['cho', 'admin']]);
  await wallet(db, WALLET.first, ['ana', 'ben', 'cho']);
  await db.insert(schema.lostKeyRequests).values({ id: 'lost-1', orgId: 'acme', userId: 'cho', reason: 'phone_lost', status: 'checking', oldPublicKey: inWallet('cho'), createdAt: T0, updatedAt: T0 });
  assert.equal((await remove(db, 'ben')).code, 'locks_wallet');
  await db.update(schema.lostKeyRequests).set({ status: 'cancelled' });
  assert.equal((await remove(db, 'ben')).ok, true);
  await client.close();
});

test('a backup key is not counted as a person who can pay', async () => {
  const { client, db } = await seeded();
  await wallet(db, WALLET.first, ['ana', 'ben'], { backups: ['bk_1'] });
  assert.equal((await remove(db, 'ben')).code, 'locks_wallet');
  await client.close();
});

test('nothing is refused where nothing would be locked', async () => {
  const none = await seeded();
  assert.equal((await remove(none.db, 'ben', { readUsdc: never })).ok, true, 'no wallet yet');
  await none.client.close();

  const alone = await seeded();
  await wallet(alone.db, WALLET.first, ['ana', 'ben'], { threshold: 2, weight: 2 });
  assert.equal((await remove(alone.db, 'ben', { readUsdc: never })).ok, true, 'a wallet any owner signs alone');
  await alone.client.close();

  const already = await seeded();
  await wallet(already.db, WALLET.first, ['ana', 'ben']);
  await already.db.update(schema.passkeyCredentials).set({ revokedAt: T0 }).where(eq(schema.passkeyCredentials.userId, 'ana'));
  assert.equal((await remove(already.db, 'ben', { readUsdc: never })).ok, true, 'one that is locked already is not made worse');
  await already.client.close();
});

test('another business’s wallet, and somebody who may not remove people, change nothing here', async () => {
  const { client, db } = await seeded([['ana', 'admin'], ['ben', 'admin'], ['mia', 'maker']]);
  await wallet(db, WALLET.first, ['ana', 'ben']);
  assert.equal((await remove(db, 'ben', { actorUserId: 'mia' })).code, 'not_allowed', 'the wallet is not described to a person who may not remove anyone');
  assert.equal((await remove(db, 'mia', { readUsdc: never })).ok, true, 'staff who hold no key are not needed by the wallet');
  await client.close();
});

test('approving a request to leave is refused the same way, and the request stays open', async () => {
  const { client, db } = await seeded();
  await wallet(db, WALLET.first, ['ana', 'ben']);
  const asked = await requestToLeave(db, { orgId: 'acme', userId: 'ben', actorUserId: 'ben', now: () => T0 });
  assert.equal(asked.ok, true);
  const [row] = await db.select().from(schema.teamLeaveRequests);
  const r = await approveLeaveRequest(db, { ...base, requestId: row.id });
  assert.deepEqual([r.ok, r.status, r.code], [false, 409, 'locks_wallet']);
  assert.equal((await db.select().from(schema.teamLeaveRequests))[0].status, 'pending');
  assert.equal(await onTeam(db, 'ben'), true);

  await wallet(db, WALLET.second, ['ana'], { threshold: 1, purpose: 'confirm_wallet_rotation', at: later(1) });
  assert.equal((await approveLeaveRequest(db, { ...base, requestId: row.id, readUsdc: async () => USDC(5) })).code, 'locks_old_wallet');
  assert.equal((await approveLeaveRequest(db, { ...base, requestId: row.id, readUsdc: async () => 0n })).ok, true);
  assert.equal(await onTeam(db, 'ben'), false);
  await client.close();
});

test('Splashz staff cannot lock a customer’s wallet either', async () => {
  const { client, db } = await seeded();
  await wallet(db, WALLET.first, ['ana', 'ben']);
  await assert.rejects(() => revokeRole(db, { email: 'ben@acme.test', by: 'operator:ops@splash.test' }), (e) => e.code === 'locks_wallet' && /was not removed/.test(e.message));
  assert.equal(await onTeam(db, 'ben'), true);
  await client.close();
});

test('every route that takes a person off a team can read the old wallet, and the words are plain', () => {
  for (const p of ['app/api/team/members/[userId]/route.ts', 'app/api/team/leave-requests/[requestId]/approve/route.ts', 'app/api/admin/memberships/route.ts']) assert.match(read(p), /readUsdc: liveWalletUsdc/, p);
  for (const s of [WALLET_LOCK_SENTENCE, OLD_WALLET_LOCK_SENTENCE, OLD_WALLET_UNREAD_SENTENCE]) assert.doesNotMatch(s, /[\u2013\u2014]|multisig|threshold|quorum|on-chain/i);
});

test('the reason is brought into view in the person’s window, which is longer than the screen', () => {
  const dialog = read('components/team/MemberDialog.tsx');
  assert.match(dialog, /error \? <div ref=\{intoView\}/);
  assert.match(dialog, /scrollIntoView\(\{ block: 'nearest' \}\)/);
});

test('an invitation that was answered leaves the page at once, accepted or declined', () => {
  const banner = read('components/team/InvitationBanner.tsx').replace(/\r\n/g, '\n');
  const gone = banner.indexOf('setInvitations((current) => current.filter((x) => x.id !== i.id));');
  assert.ok(gone > banner.indexOf('if (!result.ok)') && gone < banner.indexOf("if (decision === 'accept')"), 'before the page moves on, and only when the answer was saved');
});
