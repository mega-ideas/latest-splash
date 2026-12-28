import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import test, { after } from 'node:test';

import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';

import * as schema from '../lib/db/schema.ts';
import { checkForm, companyRefusal, countryRefusal, emptyForm, readForm, sniffMediaType, MAX_DOCUMENT_BYTES } from '../lib/compliance/company-check.ts';
import { ownKybOn, parseKybDocumentKey } from '../lib/compliance/own-kyb.ts';
import {
  addCompanyDocument,
  companyCaseForProvider,
  companyCheckView,
  decideCompanyCheck,
  listCompanyChecks,
  openCompanyDocument,
  readCompanyCheck,
  saveCompanyDraft,
  setBusinessPaused,
  submitCompanyCheck,
} from '../lib/server/company-check.ts';
import { companyCheckMessage } from '../lib/server/company-check-email.ts';
import { MONEY_PURPOSES } from '../lib/server/company-gate.ts';
import { kybDocumentKey, open, seal } from '../lib/server/kyb-crypto.ts';
import { ensureOwnWorkspace, releaseUnusedOwnWorkspace } from '../lib/server/own-workspace.ts';
import { EnvValidationError, parseEnv } from '../lib/env.ts';

const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from('secret-registration-bytes')]);
const KEY = randomBytes(32);
const NOW = new Date('2026-12-27T00:00:00Z');
const OPS = { id: null, email: 'ops@splash.example', name: 'Ops', shared: true };

/** Migrations run once; each test starts from a copy of that database. */
let template;
const clients = [];
after(async () => { for (const client of clients) await client.close(); });
function schemaOnly() {
  template ??= (async () => {
    const client = new PGlite();
    const files = (await readdir(new URL('../drizzle', import.meta.url))).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      const sqlText = await readFile(new URL(`../drizzle/${file}`, import.meta.url), 'utf8');
      for (const statement of sqlText.split('--> statement-breakpoint')) {
        if (statement.trim()) await client.exec(statement.trim());
      }
    }
    const dump = await client.dumpDataDir('none');
    await client.close();
    return dump;
  })();
  return template;
}

async function migratedDb() {
  const client = new PGlite({ loadDataDir: await schemaOnly() });
  clients.push(client);
  const db = drizzle(client, { schema });
  await client.exec(`INSERT INTO organizations (id, name) VALUES ('acme', 'Acme'), ('other', 'Other')`);
  await client.exec(`INSERT INTO users (id, email, name, email_verified_at) VALUES ('u1', 'owner@acme.example', 'Owner', now()), ('u2', 'new@acme.example', 'New', now())`);
  await client.exec(`INSERT INTO memberships (id, user_id, org_id, role) VALUES ('m1', 'u1', 'acme', 'admin')`);
  const sent = [];
  const deps = { db, key: () => KEY, notify: async (n) => void sent.push(n), now: () => NOW };
  return { client, db, deps, sent };
}

const lifecycleOf = async (db, id) =>
  (await db.select({ s: schema.organizations.kybLifecycle }).from(schema.organizations).where(eq(schema.organizations.id, id)))[0].s;

function filled() {
  return {
    ...emptyForm(),
    legalName: 'Acme Trading Sdn Bhd',
    registrationNumber: '202601000001',
    country: 'MY',
    addressLine: '1 Jalan Satu',
    city: 'Kuala Lumpur',
    postcode: '50000',
    businessActivity: 'Wholesale of furniture',
    volumeBand: '10k_50k',
    sourceOfFunds: 'Sales to customers',
    people: [{ id: 'p1', role: 'both', fullName: 'Aina Rahman', dateOfBirth: '1988-03-04', nationality: 'MY', idNumber: '880304-14-5566', sharePercent: '100' }],
    declarations: { truthful: true, notUsPerson: true, consent: true },
  };
}

const add = (deps, kind, personId = null, bytes = PDF, orgId = 'acme') =>
  addCompanyDocument(deps, { orgId, userId: 'u1', kind, personId, fileName: `${kind}.pdf`, bytes });

async function sentCase(ctx) {
  await saveCompanyDraft(ctx.deps, { orgId: 'acme', form: filled() });
  for (const [kind, person] of [['registration'], ['address'], ['id', 'p1']]) assert.equal((await add(ctx.deps, kind, person)).ok, true);
  const result = await submitCompanyCheck(ctx.deps, { orgId: 'acme', userId: 'u1', email: 'owner@acme.example', form: filled() });
  assert.deepEqual(result, { ok: true });
  return (await companyCheckView(ctx.deps, 'acme')).id;
}

test('a draft is saved unfinished, and is not shown to staff', async () => {
  const { deps, db } = await migratedDb();
  assert.equal((await saveCompanyDraft(deps, { orgId: 'acme', form: { ...emptyForm(), legalName: 'Half' } })).ok, true);
  const view = await companyCheckView(deps, 'acme');
  assert.equal(view.status, 'draft');
  assert.equal(await readCompanyCheck(deps, view.id), null);
  assert.deepEqual(await listCompanyChecks(db), []);
});

test('sending needs every part, and says which field is missing', async () => {
  const { deps, db } = await migratedDb();
  const result = await submitCompanyCheck(deps, { orgId: 'acme', userId: 'u1', email: 'owner@acme.example', form: { ...filled(), legalName: '' } });
  assert.equal(result.status, 422);
  for (const field of ['legalName', 'documents.registration', 'documents.address', 'people.p1.document']) assert.ok(result.fields[field], field);
  assert.equal(await lifecycleOf(db, 'acme'), 'REGISTERED');
});

test('the United States and sanctioned countries are refused, company and people', async () => {
  const { deps } = await migratedDb();
  for (const code of ['US', 'PR', 'KP', 'IR', 'CU', 'SY', 'RU']) assert.ok(countryRefusal(code), code);
  assert.equal(countryRefusal('MY'), null);
  assert.equal((await saveCompanyDraft(deps, { orgId: 'acme', form: { ...filled(), country: 'US' } })).code, 'blocked_country');
  const person = { ...filled().people[0], nationality: 'KP' };
  assert.ok(checkForm({ ...filled(), people: [person] }, [], NOW)['people.p1.nationality']);
});

test('Israel and Cambodia are closed to companies, not to people; Ukraine only when run from the UK', async () => {
  const { deps } = await migratedDb();
  for (const code of ['IL', 'KH']) {
    assert.equal(companyRefusal(code, '').field, 'country', code);
    assert.equal(countryRefusal(code), null, `${code} alone does not refuse a person`);
    assert.equal((await saveCompanyDraft(deps, { orgId: 'acme', form: { ...filled(), country: code } })).code, 'blocked_country');
  }
  assert.equal(companyRefusal('UA', '').field, 'runFrom');
  assert.equal(companyRefusal('UA', 'PL').field, 'runFrom');
  assert.equal(companyRefusal('UA', 'GB'), null);
  assert.equal(companyRefusal('RU', 'GB').field, 'country', 'a sanctioned country has no way round');
  assert.equal(readForm({ country: 'MY', runFrom: 'GB' }).runFrom, '', 'asked only where it matters');
  assert.equal((await saveCompanyDraft(deps, { orgId: 'acme', form: { ...filled(), country: 'UA' } })).code, 'blocked_country');
  assert.equal((await saveCompanyDraft(deps, { orgId: 'acme', form: { ...filled(), country: 'UA', runFrom: 'GB' } })).ok, true);
  assert.equal((await companyCheckView(deps, 'acme')).form.runFrom, 'GB');
});

test('only PDF, JPG and PNG by their first bytes, within the size limit', async () => {
  const { deps } = await migratedDb();
  assert.equal(sniffMediaType(PDF), 'application/pdf');
  assert.equal((await add(deps, 'registration', null, Buffer.from('MZ not a pdf'))).code, 'wrong_type');
  assert.equal((await add(deps, 'registration', null, Buffer.from('<svg></svg>'))).code, 'wrong_type');
  assert.equal((await add(deps, 'registration', null, Buffer.alloc(0))).code, 'empty_file');
  assert.equal((await add(deps, 'registration', null, Buffer.alloc(MAX_DOCUMENT_BYTES + 1))).code, 'too_large');
});

test('documents, ID numbers and birth dates are sealed in the database', async () => {
  const ctx = await migratedDb();
  await sentCase(ctx);
  const [check] = await ctx.db.select().from(schema.companyChecks);
  const stored = JSON.stringify(check);
  for (const secret of ['880304-14-5566', '1988-03-04', 'Aina Rahman']) assert.ok(!stored.includes(secret), secret);
  for (const doc of await ctx.db.select().from(schema.companyCheckDocuments)) {
    assert.ok(!Buffer.from(doc.sealed).includes('secret-registration-bytes'));
  }
});

test('a sealed value opens only with its key and its own label', () => {
  const sealed = seal(PDF, 'a', KEY);
  assert.deepEqual(open(sealed, 'a', KEY), PDF);
  assert.throws(() => open(sealed, 'b', KEY));
  assert.throws(() => open(sealed, 'a', randomBytes(32)));
  assert.throws(() => kybDocumentKey({ NODE_ENV: 'production' }));
  assert.throws(() => kybDocumentKey({ KYB_DOCUMENT_KEY: 'short' }));
  assert.equal(parseKybDocumentKey('a'.repeat(64)).length, 32);
  assert.equal(parseKybDocumentKey(KEY.toString('base64')).length, 32);
});

test('staff open a document and the opening is recorded with who and when', async () => {
  const ctx = await migratedDb();
  const id = await sentCase(ctx);
  const found = await readCompanyCheck(ctx.deps, id);
  assert.equal(found.form.people[0].idNumber, '880304-14-5566');
  const opened = await openCompanyDocument(ctx.deps, OPS, { checkId: id, documentId: found.documents[0].id });
  assert.deepEqual(opened.bytes, PDF);
  const log = (await readCompanyCheck(ctx.deps, id)).history.find((h) => h.action === 'document_opened');
  assert.equal(log.by, OPS.email);
  assert.equal(log.at, NOW.toISOString());
  assert.equal((await openCompanyDocument(ctx.deps, OPS, { checkId: 'cc_other', documentId: found.documents[0].id })).status, 404);
});

test('a sent case cannot be changed, and emails go out', async () => {
  const ctx = await migratedDb();
  await sentCase(ctx);
  assert.equal(await lifecycleOf(ctx.db, 'acme'), 'KYB_SUBMITTED');
  assert.equal((await saveCompanyDraft(ctx.deps, { orgId: 'acme', form: filled() })).code, 'not_editable');
  assert.equal((await add(ctx.deps, 'address')).code, 'not_editable');
  assert.deepEqual(ctx.sent.map((n) => n.kind), ['received', 'staff_new_case']);
});

test('nobody decides the case of their own business', async () => {
  const ctx = await migratedDb();
  const id = await sentCase(ctx);
  const own = { ...OPS, email: 'owner@acme.example' };
  assert.equal((await decideCompanyCheck(ctx.deps, own, { checkId: id, decision: 'approve' })).code, 'own_case');
  assert.equal((await setBusinessPaused(ctx.deps, own, { orgId: 'acme', paused: true, reason: 'because' })).code, 'own_case');
  assert.equal(await lifecycleOf(ctx.db, 'acme'), 'KYB_SUBMITTED');
});

test('staff ask for more, then approve, without Sumsub', async () => {
  const ctx = await migratedDb();
  const id = await sentCase(ctx);
  assert.equal((await decideCompanyCheck(ctx.deps, OPS, { checkId: id, decision: 'more' })).code, 'reason_needed');
  assert.equal((await decideCompanyCheck(ctx.deps, OPS, { checkId: id, decision: 'more', reason: 'A newer bill please' })).ok, true);
  assert.equal((await companyCheckView(ctx.deps, 'acme')).note, 'A newer bill please');
  assert.equal((await submitCompanyCheck(ctx.deps, { orgId: 'acme', userId: 'u1', email: 'owner@acme.example', form: filled() })).ok, true);
  assert.equal((await decideCompanyCheck(ctx.deps, OPS, { checkId: id, decision: 'approve' })).ok, true);
  assert.equal(await lifecycleOf(ctx.db, 'acme'), 'KYB_ADMIN_APPROVED');
  assert.equal((await decideCompanyCheck(ctx.deps, OPS, { checkId: id, decision: 'reject', reason: 'Too late now' })).code, 'not_waiting');
  assert.equal((await saveCompanyDraft(ctx.deps, { orgId: 'acme', form: filled() })).code, 'already_checked');
  assert.ok(ctx.sent.some((n) => n.kind === 'more_needed') && ctx.sent.some((n) => n.kind === 'approved'));
});

test('a rejection is told with its reason and may be sent again', async () => {
  const ctx = await migratedDb();
  const id = await sentCase(ctx);
  assert.equal((await decideCompanyCheck(ctx.deps, OPS, { checkId: id, decision: 'reject', reason: 'The number does not match' })).ok, true);
  assert.equal(await lifecycleOf(ctx.db, 'acme'), 'REJECTED');
  assert.equal(ctx.sent.at(-1).reason, 'The number does not match');
  assert.equal((await companyCheckView(ctx.deps, 'acme')).editable, true);
});

test('pause and unpause put the business back where it was, and are in the staff log', async () => {
  const ctx = await migratedDb();
  assert.equal((await setBusinessPaused(ctx.deps, OPS, { orgId: 'acme', paused: true, reason: 'not yet checked' })).code, 'nothing_to_pause');
  const id = await sentCase(ctx);
  await decideCompanyCheck(ctx.deps, OPS, { checkId: id, decision: 'approve' });
  assert.equal((await setBusinessPaused(ctx.deps, OPS, { orgId: 'acme', paused: true, reason: 'Odd payments' })).ok, true);
  assert.equal(await lifecycleOf(ctx.db, 'acme'), 'SUSPENDED');
  assert.equal((await setBusinessPaused(ctx.deps, OPS, { orgId: 'acme', paused: false, reason: 'Explained' })).ok, true);
  assert.equal(await lifecycleOf(ctx.db, 'acme'), 'KYB_ADMIN_APPROVED');
  const actions = (await ctx.db.select().from(schema.staffEvents)).map((e) => e.action);
  for (const action of ['company_approved', 'business_paused', 'business_unpaused']) assert.ok(actions.includes(action), action);
});

test('the Sumsub lookup reads only this business and only a sent case', async () => {
  const ctx = await migratedDb();
  const id = await sentCase(ctx);
  assert.equal((await companyCaseForProvider(ctx.db, 'acme', id)).businessName, 'Acme Trading Sdn Bhd');
  assert.equal(await companyCaseForProvider(ctx.db, 'other', id), null);
});

test('emails are plain, carry the reason and use no dashes', () => {
  for (const kind of ['received', 'approved', 'more_needed', 'rejected', 'paused', 'staff_new_case']) {
    const message = companyCheckMessage({ kind, orgId: 'acme', companyName: 'Acme', reason: 'A clear reason' }, 'https://splash.example');
    const words = JSON.stringify(message);
    assert.ok(!/[\u2013\u2014]/.test(words), kind);
    if (['more_needed', 'rejected', 'paused'].includes(kind)) assert.ok(words.includes('A clear reason'), kind);
  }
});

test('a new customer gets a business of their own, never somebody else’s', async () => {
  const { db } = await migratedDb();
  // u1 already belongs to a business.
  assert.equal(await ensureOwnWorkspace(db, 'owner@acme.example', { env: {} }), null);
  const made = await ensureOwnWorkspace(db, 'new@acme.example', { env: {} });
  assert.ok(made.orgId.startsWith('org-own-'));
  assert.equal(await lifecycleOf(db, made.orgId), 'REGISTERED');
  const members = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, 'u2'));
  assert.deepEqual(members.map((m) => m.orgId), [made.orgId]);
  assert.equal(await ensureOwnWorkspace(db, 'new@acme.example', { env: {} }), null);
  // Unused, so it is set aside when they join a team.
  assert.equal(await releaseUnusedOwnWorkspace(db, 'u2'), true);
  assert.equal(await releaseUnusedOwnWorkspace(db, 'u1'), false);
});

test('an invited or unproven address gets no workspace of its own', async () => {
  const { db, client } = await migratedDb();
  await client.exec(`INSERT INTO users (id, email, name) VALUES ('u3', 'unproven@acme.example', 'Unproven')`);
  assert.equal(await ensureOwnWorkspace(db, 'unproven@acme.example', { env: {} }), null);
});

test('the check is on in USDC-only production and off locally unless asked', () => {
  assert.equal(ownKybOn({ NODE_ENV: 'production', LAUNCH_SCOPE: 'stablecoin', FEATURE_OWN_KYB: 'false' }), true);
  assert.equal(ownKybOn({ NODE_ENV: 'development' }), false);
  assert.equal(ownKybOn({ NODE_ENV: 'development', FEATURE_OWN_KYB: 'true' }), true);
});

test('production refuses to start without the document key, or with the check switched off', () => {
  const issues = (extra) => {
    try {
      parseEnv({ NODE_ENV: 'production', LAUNCH_SCOPE: 'stablecoin', ...extra });
      return [];
    } catch (error) {
      assert.ok(error instanceof EnvValidationError);
      return error.issues.map((i) => i.key);
    }
  };
  assert.ok(issues({}).includes('KYB_DOCUMENT_KEY'));
  assert.ok(!issues({ KYB_DOCUMENT_KEY: 'a'.repeat(64) }).includes('KYB_DOCUMENT_KEY'));
  assert.ok(issues({ FEATURE_OWN_KYB: 'false' }).includes('FEATURE_OWN_KYB'));
  assert.ok(!issues({ FEATURE_KYB_GATE: 'true', KYB_DOCUMENT_KEY: 'a'.repeat(64) }).includes('SUMSUB_APP_TOKEN'));
});

/** Every door money goes through asks the server before it opens. */
test('every money route asks whether the company is approved', async () => {
  const read = async (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
  const routes = [
    'app/api/wallet/transfers/route.ts', 'app/api/wallet/transfers/quote/route.ts', 'app/api/wallet/batches/route.ts',
    'app/api/wallet/batches/review/route.ts', 'app/api/wallet/batches/[id]/start/route.ts', 'app/api/wallet/schedules/route.ts',
    'app/api/wallet/schedules/[id]/route.ts', 'app/api/wallet/schedules/[id]/[action]/route.ts', 'app/api/wallet/schedules/automatic/route.ts',
    'app/api/wallet/schedules/automatic/allowance/route.ts', 'app/api/x402/pay/route.ts', 'app/api/x402/quote/route.ts',
    'app/api/stablecoin/quote/route.ts', 'app/api/stablecoin/submit/route.ts', 'app/api/invoices/route.ts',
    'app/api/bills/[id]/approve/route.ts', 'app/api/wallet/payouts/route.ts', 'app/api/wallet/payouts/quotes/route.ts',
  ];
  for (const path of routes) assert.match(await read(path), /await refuseUnlessCompanyApproved\(/, path);
  assert.match(await read('app/api/wallet/signing-requests/[id]/signatures/route.ts'), /await refuseMoneySignature\(/);
  assert.match(await read('lib/server/scheduled-payments-deps.ts'), /companyMayMoveMoney\(orgId\)\)\.ok\) return null/);
  assert.match(await read('lib/server/usdc-invoice-payments.ts'), /companyMayMoveMoney\(row\.orgId\)\)\.ok\) return null/);
  for (const purpose of ['wallet_payment', 'wallet_batch', 'withdrawal']) assert.ok(MONEY_PURPOSES.has(purpose), purpose);
  assert.ok(!MONEY_PURPOSES.has('open_business_account'));
});
