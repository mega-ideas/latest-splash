/**
 * Names on Splashz (lib/business-name.ts has the rules for the letters).
 *
 * Who may take one: an owner of a business Splashz has checked, so nobody can sit on another company's name before we
 * know who they are. A name goes to the first business that takes it and is never given to another, not even after it is
 * changed: money sent to an old name still finds the same business. The name decides nothing by itself. Whoever pays is
 * shown the registered name and the country before they choose, and the wallet is read from the chain, never from here.
 */
import { and, count, eq, ilike, inArray, isNotNull, like, ne, or } from 'drizzle-orm';

import { NAMES_PER_BUSINESS, nameProblem, plainName, shownName, suggestedName, typedAsName } from '../business-name.ts';
import { businessNames, organizations } from '../db/schema.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

export type BusinessNameView = { name: string | null; shown: string | null; suggestion: string; approved: boolean; changesLeft: number };
export type ChooseResult = { ok: true; name: string; shown: string } | { ok: false; status: number; code: string; error: string };

export async function readBusinessName(db: DrizzleDb, orgId: string): Promise<BusinessNameView> {
  const rows = await db.select({ name: businessNames.name, current: businessNames.current }).from(businessNames).where(eq(businessNames.orgId, orgId));
  const [org] = await db.select({ name: organizations.name, legalName: organizations.legalName, lifecycle: organizations.kybLifecycle }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
  const current = rows.find((r) => r.current)?.name ?? null;
  return {
    name: current,
    shown: current ? shownName(current) : null,
    suggestion: suggestedName(org?.legalName || org?.name || ''),
    approved: org?.lifecycle === 'ACTIVE',
    changesLeft: Math.max(0, NAMES_PER_BUSINESS - rows.length),
  };
}

export async function chooseBusinessName(db: DrizzleDb, input: { orgId: string; userId: string; name: string; now?: Date }): Promise<ChooseResult> {
  const name = plainName(input.name);
  const problem = nameProblem(name);
  if (problem) return { ok: false, status: 400, code: 'bad_name', error: problem };
  const taken = { ok: false, status: 409, code: 'taken', error: `${shownName(name)} belongs to another business. Choose another.` } as const;

  return db.transaction(async (tx): Promise<ChooseResult> => {
    // The business's own row is held, so two owners choosing at once go one after the other.
    const [org] = await tx.select({ lifecycle: organizations.kybLifecycle }).from(organizations).where(eq(organizations.id, input.orgId)).for('update').limit(1);
    if (org?.lifecycle !== 'ACTIVE') return { ok: false, status: 409, code: 'not_approved', error: 'You can choose a name once your business is approved.' };
    const [holder] = await tx.select({ orgId: businessNames.orgId, current: businessNames.current }).from(businessNames).where(eq(businessNames.name, name)).limit(1);
    if (holder && holder.orgId !== input.orgId) return taken;
    if (holder?.current) return { ok: true, name, shown: shownName(name) };
    if (!holder) {
      const [had] = await tx.select({ n: count() }).from(businessNames).where(eq(businessNames.orgId, input.orgId));
      if ((had?.n ?? 0) >= NAMES_PER_BUSINESS) {
        return { ok: false, status: 409, code: 'no_changes_left', error: `A business can have ${NAMES_PER_BUSINESS} names. Go back to one you had, or ask Support.` };
      }
    }
    await tx.update(businessNames).set({ current: false }).where(and(eq(businessNames.orgId, input.orgId), eq(businessNames.current, true)));
    if (holder) {
      await tx.update(businessNames).set({ current: true }).where(and(eq(businessNames.name, name), eq(businessNames.orgId, input.orgId)));
      return { ok: true, name, shown: shownName(name) };
    }
    const [made] = await tx
      .insert(businessNames)
      .values({ name, orgId: input.orgId, current: true, chosenBy: input.userId, createdAt: input.now ?? new Date() })
      .onConflictDoNothing()
      .returning({ name: businessNames.name });
    // Another business took it between the look and the write: nothing of ours changes.
    if (!made) throw new NameTaken();
    return { ok: true, name, shown: shownName(name) };
  }).catch((error: unknown) => {
    if (error instanceof NameTaken) return taken;
    throw error;
  });
}

class NameTaken extends Error {}

export type FoundBusiness = { id: string; name: string; country: string | null; splashName: string | null };

/** A pattern that starts with what was typed; its own % and _ are letters. */
const startsWith = (typed: string) => `${typed.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * Businesses to pay, by registered name or by their name on Splashz: a start, five at most, never the asker's own, only
 * ones that finished the check and have an account on the chain. Typed as "acme@splashz" it is that one name exactly.
 */
export async function findBusinessesByName(db: DrizzleDb, orgId: string, typed: string): Promise<FoundBusiness[]> {
  const label = plainName(typed);
  const exact = typedAsName(typed);
  const named = label
    ? await db.select({ orgId: businessNames.orgId }).from(businessNames).where(exact ? eq(businessNames.name, label) : like(businessNames.name, startsWith(label))).limit(20)
    : [];
  const ids = [...new Set(named.map((n) => n.orgId))];
  const byName = ids.length > 0 ? inArray(organizations.id, ids) : undefined;
  if (exact && !byName) return [];
  const rows = await db
    .select({ id: organizations.id, name: organizations.name, legalName: organizations.legalName, country: organizations.addressCountry })
    .from(organizations)
    .where(
      and(
        isNotNull(organizations.suiBusinessAccountId),
        eq(organizations.kybLifecycle, 'ACTIVE'),
        ne(organizations.id, orgId),
        exact ? byName : or(ilike(organizations.legalName, startsWith(typed.trim())), ilike(organizations.name, startsWith(typed.trim())), byName),
      ),
    )
    .limit(5);
  if (rows.length === 0) return [];
  const current = await db.select({ orgId: businessNames.orgId, name: businessNames.name }).from(businessNames).where(and(inArray(businessNames.orgId, rows.map((r) => r.id)), eq(businessNames.current, true)));
  const nameOf = new Map(current.map((c) => [c.orgId, c.name]));
  return rows.map((r) => ({ id: r.id, name: r.legalName || r.name, country: r.country, splashName: nameOf.get(r.id) ?? null }));
}
