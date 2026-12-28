/**
 * Splashz's own company check (migration 0105): the business fills it in and
 * sends it, staff open it and decide, and staff can pause a business.
 *
 * Rules held here, not in a screen:
 *   - a business is named by the SESSION's org id, and only its owners reach
 *     it (the routes check the role);
 *   - names, birth dates, ID numbers and documents are stored sealed
 *     (lib/server/kyb-crypto.ts) and never logged;
 *   - nobody who sent a case, or belongs to that business, can decide it;
 *   - every opening of a document is written down before the file is returned;
 *   - the lifecycle moves only as lib/compliance/kyb-state.ts allows, and only
 *     ACTIVE moves money.
 */
import { createHash, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';

import {
  checkForm,
  blockedErrors,
  emptyForm,
  readForm,
  sniffMediaType,
  DOCUMENT_KINDS,
  MAX_DOCUMENTS,
  MAX_DOCUMENT_BYTES,
  MAX_TOTAL_BYTES,
  type CheckPerson,
  type CompanyForm,
  type DocumentKind,
  type FieldErrors,
} from '../compliance/company-check.ts';
import { assertTransition, coarseKybStatus, toKybLifecycleState, type KybActor, type KybLifecycleState } from '../compliance/kyb-state.ts';
import { companyCheckDocuments, companyCheckEvents, companyChecks, memberships, organizations, staffEvents, users } from '../db/schema.ts';
import { open, seal } from './kyb-crypto.ts';
import { staffSetUp } from './staff-accounts.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

export type CheckStatus = 'draft' | 'submitted' | 'more_needed' | 'approved' | 'rejected';

export type CheckNotice =
  | { kind: 'received' | 'approved'; orgId: string; companyName: string }
  | { kind: 'more_needed' | 'rejected' | 'paused'; orgId: string; companyName: string; reason: string }
  | { kind: 'staff_new_case'; orgId: string; companyName: string };

export type CheckDeps = {
  db: DrizzleDb;
  /** KYB_DOCUMENT_KEY, asked for only when something is sealed or opened. */
  key: () => Buffer;
  notify: (notice: CheckNotice) => Promise<void>;
  now?: () => Date;
};

export type Staff = { id: string | null; email: string; name: string; shared: boolean };

export type CheckFailure = { ok: false; status: number; code: string; error: string; fields?: FieldErrors };
const fail = (status: number, code: string, error: string, fields?: FieldErrors): CheckFailure => ({ ok: false, status, code, error, ...(fields ? { fields } : {}) });

export type DocumentWire = { id: string; kind: DocumentKind; personId: string | null; fileName: string; mediaType: string; sizeBytes: number; uploadedAt: string };

export type CheckView = {
  /** The case's id; null until something is written. */
  id: string | null;
  status: CheckStatus | 'none';
  lifecycle: KybLifecycleState;
  /** May the form be changed and sent. */
  editable: boolean;
  /** What staff asked for, or why it was not approved. */
  note: string | null;
  submittedAt: string | null;
  form: CompanyForm;
  documents: DocumentWire[];
};

type Row = typeof companyChecks.$inferSelect;

const EDITABLE: readonly string[] = ['draft', 'more_needed', 'rejected'];
const DECIDED: readonly KybLifecycleState[] = ['KYB_ADMIN_APPROVED', 'ACTIVE', 'SUSPENDED'];
const SHARED_ACTOR = 'operator:shared-login';
const actorOf = (staff: Staff) => (staff.id === null ? SHARED_ACTOR : `staff:${staff.id}`);
const clock = (deps: CheckDeps) => (deps.now ?? (() => new Date()))();
const peopleLabel = (checkId: string) => `check:${checkId}:people`;
const documentLabelFor = (checkId: string, documentId: string) => `check:${checkId}:document:${documentId}`;

const rowOfOrg = async (db: DrizzleDb, orgId: string): Promise<Row | null> =>
  (await db.select().from(companyChecks).where(eq(companyChecks.orgId, orgId)).limit(1))[0] ?? null;
const rowOfId = async (db: DrizzleDb, id: string): Promise<Row | null> =>
  (await db.select().from(companyChecks).where(eq(companyChecks.id, id)).limit(1))[0] ?? null;

async function orgRow(db: DrizzleDb, orgId: string) {
  const [org] = await db
    .select({ name: organizations.name, legalName: organizations.legalName, lifecycle: organizations.kybLifecycle, accountId: organizations.suiBusinessAccountId })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  return org ?? null;
}

async function event(db: DrizzleDb, input: { orgId: string; checkId: string | null; actor: string; action: string; detail?: Record<string, unknown>; at: Date }): Promise<void> {
  await db.insert(companyCheckEvents).values({
    id: `cce_${randomUUID()}`,
    orgId: input.orgId,
    checkId: input.checkId,
    actor: input.actor,
    action: input.action,
    detail: input.detail ?? {},
    createdAt: input.at,
  });
}

/** The staff log (Staff page): the decisions and pauses, with the business's name. */
async function staffLog(db: DrizzleDb, staff: Staff, action: string, business: string, at: Date): Promise<void> {
  await db.insert(staffEvents).values({ id: `sev_${randomUUID()}`, actor: actorOf(staff), action, staffId: null, detail: { business }, createdAt: at });
}

async function moveOrg(db: DrizzleDb, orgId: string, to: KybLifecycleState, actor: KybActor, at: Date): Promise<void> {
  const org = await orgRow(db, orgId);
  const from = toKybLifecycleState(org?.lifecycle);
  if (from === to) return;
  assertTransition(from, to, actor);
  const moved = await db
    .update(organizations)
    .set({ kybLifecycle: to, kybStatus: coarseKybStatus(to), updatedAt: at })
    .where(and(eq(organizations.id, orgId), eq(organizations.kybLifecycle, from)))
    .returning({ id: organizations.id });
  if (moved.length === 0) throw new Error('the business changed state while this was decided');
}

/** Everything that changes one business's case happens one at a time. */
const forOrg = <T>(db: DrizzleDb, orgId: string, fn: (tx: DrizzleDb) => Promise<T>): Promise<T> =>
  db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`company-check:${orgId}`}))`);
    return fn(tx as unknown as DrizzleDb);
  });

function peopleOf(deps: CheckDeps, row: Row): CheckPerson[] {
  if (!row.peopleSealed) return [];
  return JSON.parse(open(Buffer.from(row.peopleSealed, 'base64'), peopleLabel(row.id), deps.key()).toString('utf8')) as CheckPerson[];
}

function formOf(deps: CheckDeps, row: Row): CompanyForm {
  const declared = (row.declarations ?? {}) as Partial<CompanyForm['declarations']>;
  return {
    legalName: row.legalName,
    registrationNumber: row.registrationNumber,
    country: row.country,
    runFrom: row.runFrom,
    addressLine: row.addressLine,
    city: row.city,
    postcode: row.postcode,
    businessActivity: row.businessActivity,
    website: row.website,
    volumeBand: row.volumeBand,
    sourceOfFunds: row.sourceOfFunds,
    people: peopleOf(deps, row),
    declarations: { truthful: declared.truthful === true, notUsPerson: declared.notUsPerson === true, consent: declared.consent === true },
  };
}

/** Document rows without their contents: the sealed bytes are read only to open one. */
async function documentsOf(db: DrizzleDb, checkId: string): Promise<DocumentWire[]> {
  const rows = await db
    .select({
      id: companyCheckDocuments.id, kind: companyCheckDocuments.kind, personId: companyCheckDocuments.personId,
      fileName: companyCheckDocuments.fileName, mediaType: companyCheckDocuments.mediaType,
      sizeBytes: companyCheckDocuments.sizeBytes, uploadedAt: companyCheckDocuments.uploadedAt,
    })
    .from(companyCheckDocuments)
    .where(eq(companyCheckDocuments.checkId, checkId))
    .orderBy(asc(companyCheckDocuments.uploadedAt), asc(companyCheckDocuments.id));
  return rows.map((r) => ({ ...r, kind: r.kind as DocumentKind, uploadedAt: r.uploadedAt.toISOString() }));
}

/** The business's own case. */
export async function companyCheckView(deps: CheckDeps, orgId: string): Promise<CheckView> {
  const org = await orgRow(deps.db, orgId);
  const lifecycle = toKybLifecycleState(org?.lifecycle);
  const row = await rowOfOrg(deps.db, orgId);
  const decided = DECIDED.includes(lifecycle);
  if (!row) {
    return { id: null, status: 'none', lifecycle, editable: !decided, note: null, submittedAt: null, form: { ...emptyForm(), legalName: org?.legalName ?? '' }, documents: [] };
  }
  const status = row.status as CheckStatus;
  return {
    id: row.id,
    status,
    lifecycle,
    editable: !decided && EDITABLE.includes(status),
    note: status === 'more_needed' || status === 'rejected' ? row.decisionNote : null,
    submittedAt: row.submittedAt?.toISOString() ?? null,
    form: formOf(deps, row),
    documents: await documentsOf(deps.db, row.id),
  };
}

const LOCKED = () => fail(409, 'not_editable', 'Your company check has been sent, so it cannot be changed now.');

/** The case to write on, made if there is none. Refused once it is sent or decided. */
async function editable(tx: DrizzleDb, orgId: string, at: Date): Promise<Row | CheckFailure> {
  const org = await orgRow(tx, orgId);
  if (!org) return fail(404, 'not_found', 'This business could not be found.');
  if (DECIDED.includes(toKybLifecycleState(org.lifecycle))) return fail(409, 'already_checked', 'Your company has already been checked.');
  const existing = await rowOfOrg(tx, orgId);
  if (existing) return EDITABLE.includes(existing.status) ? existing : LOCKED();
  const [made] = await tx
    .insert(companyChecks)
    .values({ id: `cc_${randomUUID()}`, orgId, legalName: org.legalName ?? '', createdAt: at, updatedAt: at })
    .returning();
  return made;
}

const isFailure = (x: unknown): x is CheckFailure => typeof x === 'object' && x !== null && (x as { ok?: unknown }).ok === false;

function columnsOf(deps: CheckDeps, checkId: string, form: CompanyForm) {
  const { people, declarations, ...plain } = form;
  return {
    ...plain,
    peopleSealed: people.length ? seal(Buffer.from(JSON.stringify(people), 'utf8'), peopleLabel(checkId), deps.key()).toString('base64') : null,
    declarations,
  };
}

/** Save what is there. Only a blocked country stops a draft. */
export async function saveCompanyDraft(deps: CheckDeps, input: { orgId: string; form: unknown }): Promise<{ ok: true } | CheckFailure> {
  const form = readForm(input.form);
  const blocked = blockedErrors(form);
  if (Object.keys(blocked).length) return fail(422, 'blocked_country', Object.values(blocked)[0], blocked);
  return forOrg(deps.db, input.orgId, async (tx) => {
    const at = clock(deps);
    const row = await editable(tx, input.orgId, at);
    if (isFailure(row)) return row;
    await tx.update(companyChecks).set({ ...columnsOf(deps, row.id, form), updatedAt: at }).where(eq(companyChecks.id, row.id));
    return { ok: true as const };
  });
}

const safeFileName = (name: string): string =>
  // Path parts, control characters and the characters a header or a shell reads are dropped.
  (name.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f"<>:|?*;%]/g, '').trim().slice(-120) || 'document';

export async function addCompanyDocument(
  deps: CheckDeps,
  input: { orgId: string; userId: string; kind: string; personId: string | null; fileName: string; bytes: Buffer },
): Promise<{ ok: true; id: string } | CheckFailure> {
  if (!(DOCUMENT_KINDS as readonly string[]).includes(input.kind)) return fail(400, 'bad_kind', 'Choose what this document is.');
  const personId = input.kind === 'id' ? (input.personId ?? '').trim() : null;
  if (input.kind === 'id' && !/^[A-Za-z0-9_-]{1,40}$/.test(personId ?? '')) return fail(400, 'no_person', 'Say whose ID this is.');
  if (input.bytes.length === 0) return fail(400, 'empty_file', 'That file is empty.');
  if (input.bytes.length > MAX_DOCUMENT_BYTES) return fail(413, 'too_large', 'Each file can be 5 MB at most.');
  const mediaType = sniffMediaType(input.bytes);
  if (!mediaType) return fail(415, 'wrong_type', 'Send a PDF, JPG or PNG file.');
  return forOrg(deps.db, input.orgId, async (tx) => {
    const at = clock(deps);
    const row = await editable(tx, input.orgId, at);
    if (isFailure(row)) return row;
    const held = await documentsOf(tx, row.id);
    if (held.length >= MAX_DOCUMENTS) return fail(409, 'too_many', 'You have added as many files as the check takes. Remove one first.');
    if (held.reduce((sum, d) => sum + d.sizeBytes, 0) + input.bytes.length > MAX_TOTAL_BYTES) return fail(413, 'total_too_large', 'All your files together can be 25 MB at most.');
    const id = `ccd_${randomUUID()}`;
    await tx.insert(companyCheckDocuments).values({
      id,
      checkId: row.id,
      orgId: input.orgId,
      kind: input.kind,
      personId,
      fileName: safeFileName(input.fileName),
      mediaType,
      sizeBytes: input.bytes.length,
      sha256: createHash('sha256').update(input.bytes).digest('hex'),
      sealed: seal(input.bytes, documentLabelFor(row.id, id), deps.key()),
      uploadedBy: input.userId,
      uploadedAt: at,
    });
    return { ok: true as const, id };
  });
}

export async function removeCompanyDocument(deps: CheckDeps, input: { orgId: string; documentId: string }): Promise<{ ok: true } | CheckFailure> {
  return forOrg(deps.db, input.orgId, async (tx) => {
    const row = await editable(tx, input.orgId, clock(deps));
    if (isFailure(row)) return row;
    const gone = await tx
      .delete(companyCheckDocuments)
      .where(and(eq(companyCheckDocuments.id, input.documentId), eq(companyCheckDocuments.checkId, row.id)))
      .returning({ id: companyCheckDocuments.id });
    return gone.length ? { ok: true as const } : fail(404, 'not_found', 'That file is not there.');
  });
}

export async function submitCompanyCheck(deps: CheckDeps, input: { orgId: string; userId: string; email: string; form: unknown }): Promise<{ ok: true } | CheckFailure> {
  const form = readForm(input.form);
  const result = await forOrg(deps.db, input.orgId, async (tx) => {
    const at = clock(deps);
    const row = await editable(tx, input.orgId, at);
    if (isFailure(row)) return row;
    const documents = await documentsOf(tx, row.id);
    const errors = checkForm(form, documents, at);
    if (Object.keys(errors).length) return fail(422, 'incomplete', 'Some details are missing. Check the marked fields.', errors);
    await tx
      .update(companyChecks)
      .set({
        ...columnsOf(deps, row.id, form),
        status: 'submitted',
        submittedByUserId: input.userId,
        submittedByEmail: input.email.trim().toLowerCase(),
        submittedAt: at,
        decidedAt: null,
        decidedBy: null,
        decisionNote: null,
        updatedAt: at,
      })
      .where(eq(companyChecks.id, row.id));
    const lifecycle = toKybLifecycleState((await orgRow(tx, input.orgId))?.lifecycle);
    if (lifecycle === 'REGISTERED' || lifecycle === 'REJECTED') await moveOrg(tx, input.orgId, 'KYB_SUBMITTED', 'SYSTEM', at);
    await event(tx, { orgId: input.orgId, checkId: row.id, actor: `user:${input.userId}`, action: 'submitted', at });
    return { ok: true as const };
  });
  if (!result.ok) return result;
  await deps.notify({ kind: 'received', orgId: input.orgId, companyName: form.legalName });
  await deps.notify({ kind: 'staff_new_case', orgId: input.orgId, companyName: form.legalName });
  return result;
}

// ─── Staff ──────────────────────────────────────────────────────────────────

export type StaffCaseSummary = { id: string; orgId: string; companyName: string; country: string; status: CheckStatus; submittedAt: string | null; lifecycle: KybLifecycleState };

/** Cases that have been sent at least once, newest first. Drafts are the business's own. */
export async function listCompanyChecks(db: DrizzleDb): Promise<StaffCaseSummary[]> {
  const rows = await db
    .select({
      id: companyChecks.id, orgId: companyChecks.orgId, legalName: companyChecks.legalName, country: companyChecks.country,
      status: companyChecks.status, submittedAt: companyChecks.submittedAt, lifecycle: organizations.kybLifecycle,
    })
    .from(companyChecks)
    .innerJoin(organizations, eq(organizations.id, companyChecks.orgId))
    .where(inArray(companyChecks.status, ['submitted', 'more_needed', 'approved', 'rejected']))
    .orderBy(desc(companyChecks.submittedAt))
    .limit(200);
  return rows.map((r) => ({
    id: r.id, orgId: r.orgId, companyName: r.legalName, country: r.country, status: r.status as CheckStatus,
    submittedAt: r.submittedAt?.toISOString() ?? null, lifecycle: toKybLifecycleState(r.lifecycle),
  }));
}

export type PausableBusiness = { orgId: string; name: string; lifecycle: KybLifecycleState };

/** Businesses that can move money now, or could, and the paused ones: what staff can pause or unpause. */
export async function listPausable(db: DrizzleDb): Promise<PausableBusiness[]> {
  const rows = await db
    .select({ orgId: organizations.id, name: organizations.name, legalName: organizations.legalName, lifecycle: organizations.kybLifecycle })
    .from(organizations)
    .where(inArray(organizations.kybLifecycle, ['ACTIVE', 'KYB_ADMIN_APPROVED', 'SUSPENDED']))
    .orderBy(asc(organizations.name))
    .limit(500);
  return rows.map((r) => ({ orgId: r.orgId, name: r.legalName || r.name, lifecycle: toKybLifecycleState(r.lifecycle) }));
}

export type StaffCase = {
  id: string;
  orgId: string;
  status: CheckStatus;
  lifecycle: KybLifecycleState;
  note: string | null;
  submittedAt: string | null;
  submittedBy: string | null;
  form: CompanyForm;
  documents: DocumentWire[];
  history: { action: string; by: string; at: string; note: string | null }[];
};

export async function readCompanyCheck(deps: CheckDeps, checkId: string): Promise<StaffCase | null> {
  const row = await rowOfId(deps.db, checkId);
  if (!row || row.status === 'draft') return null;
  const org = await orgRow(deps.db, row.orgId);
  const events = await deps.db.select().from(companyCheckEvents).where(eq(companyCheckEvents.orgId, row.orgId)).orderBy(desc(companyCheckEvents.seq)).limit(100);
  return {
    id: row.id,
    orgId: row.orgId,
    status: row.status as CheckStatus,
    lifecycle: toKybLifecycleState(org?.lifecycle),
    note: row.decisionNote,
    submittedAt: row.submittedAt?.toISOString() ?? null,
    submittedBy: row.submittedByEmail,
    form: formOf(deps, row),
    documents: await documentsOf(deps.db, row.id),
    history: events.map((e) => {
      const detail = (e.detail ?? {}) as { by?: string; note?: string; file?: string };
      return { action: e.action, by: detail.by ?? 'The business', at: e.createdAt.toISOString(), note: detail.note ?? detail.file ?? null };
    }),
  };
}

/** Once the staff have their own logins, a record must name a person, so the shared login no longer works here. */
async function namedStaff(db: DrizzleDb, staff: Staff): Promise<CheckFailure | null> {
  if (!staff.shared) return null;
  return (await staffSetUp(db)) ? fail(403, 'own_login_needed', 'Sign in with your own staff login to do this.') : null;
}

export async function openCompanyDocument(
  deps: CheckDeps,
  staff: Staff,
  input: { checkId: string; documentId: string },
): Promise<{ ok: true; bytes: Buffer; mediaType: string; fileName: string } | CheckFailure> {
  const refused = await namedStaff(deps.db, staff);
  if (refused) return refused;
  const [doc] = await deps.db
    .select()
    .from(companyCheckDocuments)
    .where(and(eq(companyCheckDocuments.id, input.documentId), eq(companyCheckDocuments.checkId, input.checkId)))
    .limit(1);
  const row = await rowOfId(deps.db, input.checkId);
  if (!doc || !row || row.status === 'draft') return fail(404, 'not_found', 'That document is not there.');
  const bytes = open(Buffer.from(doc.sealed), documentLabelFor(doc.checkId, doc.id), deps.key());
  // Written down first: a file that was handed over is always on record.
  await event(deps.db, { orgId: doc.orgId, checkId: doc.checkId, actor: actorOf(staff), action: 'document_opened', detail: { by: staff.email, file: doc.fileName, documentId: doc.id }, at: clock(deps) });
  return { ok: true, bytes, mediaType: doc.mediaType, fileName: doc.fileName };
}

export type Decision = 'approve' | 'reject' | 'more';

export async function decideCompanyCheck(
  deps: CheckDeps,
  staff: Staff,
  input: { checkId: string; decision: Decision; reason?: string },
): Promise<{ ok: true; orgId: string; accountId: string | null } | CheckFailure> {
  const refused = await namedStaff(deps.db, staff);
  if (refused) return refused;
  const reason = (input.reason ?? '').trim().slice(0, 1000);
  if (input.decision !== 'approve' && reason.length < 5) return fail(422, 'reason_needed', 'Write the reason. The business reads it.');
  const found = await rowOfId(deps.db, input.checkId);
  if (!found) return fail(404, 'not_found', 'That case is not there.');
  const result = await forOrg(deps.db, found.orgId, async (tx) => {
    const at = clock(deps);
    const row = await rowOfId(tx, input.checkId);
    if (!row || row.status !== 'submitted') return fail(409, 'not_waiting', 'This case is not waiting for a decision.');
    const email = staff.email.trim().toLowerCase();
    const members = await tx
      .select({ email: users.email })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.orgId, row.orgId));
    if (row.submittedByEmail === email || members.some((m) => m.email.toLowerCase() === email)) {
      return fail(403, 'own_case', 'You cannot decide the case of your own business.');
    }
    const status: CheckStatus = input.decision === 'approve' ? 'approved' : input.decision === 'reject' ? 'rejected' : 'more_needed';
    await tx
      .update(companyChecks)
      .set({ status, decidedBy: actorOf(staff), decidedAt: at, decisionNote: input.decision === 'approve' ? null : reason, updatedAt: at })
      .where(eq(companyChecks.id, row.id));
    if (input.decision === 'approve') {
      await moveOrg(tx, row.orgId, 'KYB_ADMIN_APPROVED', 'ADMIN', at);
      await tx
        .update(organizations)
        .set({
          name: row.legalName,
          legalName: row.legalName,
          registrationNumber: row.registrationNumber,
          addressLine1: row.addressLine,
          addressCity: row.city,
          addressPostalCode: row.postcode,
          addressCountry: row.country,
          updatedAt: at,
        })
        .where(eq(organizations.id, row.orgId));
    } else if (input.decision === 'reject') {
      await moveOrg(tx, row.orgId, 'REJECTED', 'ADMIN', at);
    }
    const action = input.decision === 'approve' ? 'approved' : input.decision === 'reject' ? 'rejected' : 'more_needed';
    await event(tx, { orgId: row.orgId, checkId: row.id, actor: actorOf(staff), action, detail: { by: staff.email, ...(reason && input.decision !== 'approve' ? { note: reason } : {}) }, at });
    await staffLog(tx, staff, `company_${action}`, row.legalName, at);
    return { ok: true as const, orgId: row.orgId, companyName: row.legalName, accountId: (await orgRow(tx, row.orgId))?.accountId ?? null };
  });
  if (!result.ok) return result;
  const { orgId, companyName, accountId } = result;
  if (input.decision === 'approve') await deps.notify({ kind: 'approved', orgId, companyName });
  else await deps.notify({ kind: input.decision === 'reject' ? 'rejected' : 'more_needed', orgId, companyName, reason });
  return { ok: true, orgId, accountId };
}

/** Pause a business, or let it move money again. A reason is kept either way. */
export async function setBusinessPaused(deps: CheckDeps, staff: Staff, input: { orgId: string; paused: boolean; reason: string }): Promise<{ ok: true } | CheckFailure> {
  const refused = await namedStaff(deps.db, staff);
  if (refused) return refused;
  const reason = input.reason.trim().slice(0, 1000);
  if (reason.length < 5) return fail(422, 'reason_needed', 'Write the reason.');
  const result = await forOrg(deps.db, input.orgId, async (tx) => {
    const at = clock(deps);
    const org = await orgRow(tx, input.orgId);
    if (!org) return fail(404, 'not_found', 'That business is not there.');
    const lifecycle = toKybLifecycleState(org.lifecycle);
    const name = org.legalName || org.name;
    const members = await tx
      .select({ email: users.email })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.orgId, input.orgId));
    if (members.some((m) => m.email.toLowerCase() === staff.email.trim().toLowerCase())) return fail(403, 'own_case', 'You cannot pause or unpause your own business.');
    if (input.paused) {
      if (lifecycle === 'SUSPENDED') return fail(409, 'already_paused', 'This business is already paused.');
      if (lifecycle !== 'ACTIVE' && lifecycle !== 'KYB_ADMIN_APPROVED') return fail(409, 'nothing_to_pause', 'This business cannot move money yet, so there is nothing to pause.');
      await moveOrg(tx, input.orgId, 'SUSPENDED', 'ADMIN', at);
      await event(tx, { orgId: input.orgId, checkId: null, actor: actorOf(staff), action: 'paused', detail: { by: staff.email, note: reason, from: lifecycle }, at });
    } else {
      if (lifecycle !== 'SUSPENDED') return fail(409, 'not_paused', 'This business is not paused.');
      // Back to where it was: a business paused before its account was verified is not made ACTIVE by unpausing.
      const [last] = await tx
        .select({ detail: companyCheckEvents.detail })
        .from(companyCheckEvents)
        .where(and(eq(companyCheckEvents.orgId, input.orgId), eq(companyCheckEvents.action, 'paused')))
        .orderBy(desc(companyCheckEvents.seq))
        .limit(1);
      const before = (last?.detail as { from?: string } | undefined)?.from;
      await moveOrg(tx, input.orgId, before === 'KYB_ADMIN_APPROVED' ? 'KYB_ADMIN_APPROVED' : 'ACTIVE', 'ADMIN', at);
      await event(tx, { orgId: input.orgId, checkId: null, actor: actorOf(staff), action: 'unpaused', detail: { by: staff.email, note: reason }, at });
    }
    await staffLog(tx, staff, input.paused ? 'business_paused' : 'business_unpaused', name, at);
    return { ok: true as const, name };
  });
  if (!result.ok) return result;
  if (input.paused) await deps.notify({ kind: 'paused', orgId: input.orgId, companyName: result.name, reason });
  return { ok: true };
}

/** A sent case's name and number, for the optional Sumsub check. Scoped to the business asking. */
export async function companyCaseForProvider(db: DrizzleDb, orgId: string, checkId: string): Promise<{ id: string; businessName: string; registrationNumber: string } | null> {
  const row = await rowOfOrg(db, orgId);
  if (!row || row.id !== checkId || row.status === 'draft') return null;
  return { id: row.id, businessName: row.legalName, registrationNumber: row.registrationNumber };
}
