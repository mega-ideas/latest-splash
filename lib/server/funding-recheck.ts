/**
 * Held money looked at again by itself (/api/cron/held-deposits), so nobody
 * has to keep a page open or press "Check again".
 *
 * Two things are followed, each inside its own business:
 *
 *   1. a NEAR Intents top-up whose address is open. The route has no webhook,
 *      so until now only an open page asked it. Once it says it delivered,
 *      both chains are read and the deposit is recorded, as the page does;
 *   2. a held deposit whose hold can end without a person: the payer is not
 *      final on its chain yet (Ethereum takes about 15 minutes, Base about 20), screening
 *      gave no answer, or the wallet it came from was proven later.
 *
 * It decides nothing itself. The same code as the page and the button decides,
 * and every hold for a person stays (lib/server/deposit-review.ts). Nothing
 * here signs or sends.
 *
 * Each row is claimed before it is worked on, so two runs at once never work
 * on the same one, and one that always fails goes to the back of the queue.
 */
import { settleHeldNearDeposit, settleNearDelivery } from './funding-near-origin.ts';
import { NEAR_ROUTE_ID, nearTopUpStatus } from './funding-near.ts';
import * as store from './wallet-funding-store.ts';
import { recheckDeposit, recordDeposit, type FundingDeps, type Refusal } from './wallet-funding.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

export type RecheckInput = {
  db: DrizzleDb;
  /** The deps of one business, or why there are none. */
  depsFor: (orgId: string) => Promise<FundingDeps | Refusal>;
  now: () => Date;
  /** No new row is started after this long: the next run goes on from there. */
  budgetMs?: number;
  /** A clock for the budget (tests set one). */
  tick?: () => number;
};

export type RecheckResult = {
  topUps: { looked: number; recorded: number };
  deposits: { looked: number; cleared: number; blocked: number; stillHeld: number };
  /** Rows that could not be worked on. They are tried again later; nothing was credited for them. */
  errors: number;
  /** False when the time ran out with rows still due. */
  complete: boolean;
};

const BUDGET_MS = 45_000;

export async function recheckHeldMoneyForStaff(input: RecheckInput): Promise<RecheckResult> {
  const tick = input.tick ?? Date.now;
  const stopAt = tick() + (input.budgetMs ?? BUDGET_MS);
  const result: RecheckResult = { topUps: { looked: 0, recorded: 0 }, deposits: { looked: 0, cleared: 0, blocked: 0, stillHeld: 0 }, errors: 0, complete: true };
  const known = new Map<string, Promise<FundingDeps | null>>();
  const depsOf = (orgId: string) => {
    let deps = known.get(orgId);
    if (!deps) {
      deps = input.depsFor(orgId).then((d) => ('ok' in d ? null : d), () => null);
      known.set(orgId, deps);
    }
    return deps;
  };
  /** False once the time is up. A row that fails counts as an error and never stops the others. */
  const each = async <T extends { orgId: string }>(rows: T[], claim: (row: T) => Promise<boolean>, work: (deps: FundingDeps, row: T) => Promise<void>) => {
    for (const row of rows) {
      if (tick() >= stopAt) {
        result.complete = false;
        return;
      }
      try {
        if (!(await claim(row))) continue;
        const deps = await depsOf(row.orgId);
        if (deps) await work(deps, row);
        else result.errors += 1;
      } catch {
        result.errors += 1;
      }
    }
  };

  // Top-ups first: one that has just delivered then has its deposit recorded with the payer already read.
  await each(
    await store.routeIntentsDueForStaff(input.db, { provider: NEAR_ROUTE_ID, now: input.now() }),
    (row) => store.claimIntentCheck(input.db, row, input.now()),
    async (deps, row) => {
      if (!deps.nearRoute) return; // switched off: nothing to ask
      result.topUps.looked += 1;
      const status = await nearTopUpStatus({ db: deps.db, orgId: deps.orgId, network: deps.network, now: deps.now, route: deps.nearRoute }, row.id);
      if (!status.ok) {
        result.errors += 1;
        return;
      }
      if (status.stage !== 'delivered' && status.stage !== 'checking') return;
      const settled = await settleNearDelivery(deps, row.id, recordDeposit);
      result.topUps.recorded += settled.recorded;
    },
  );

  await each(
    await store.heldDepositsDueForStaff(input.db, { now: input.now() }),
    (row) => store.claimDepositCheck(input.db, row, input.now()),
    async (deps, row) => {
      result.deposits.looked += 1;
      await settleHeldNearDeposit(deps, row.id, recordDeposit);
      let after = await store.getDeposit(deps.db, deps.orgId, row.id);
      // Its payer is still not known: what it carries is the route's own address, so there is nobody to look up or screen yet.
      if (after?.status === 'held' && !(after.holdReasons as string[]).includes('origin_unconfirmed')) {
        await recheckDeposit(deps, row.id);
        after = await store.getDeposit(deps.db, deps.orgId, row.id);
      }
      if (after?.status === 'cleared') result.deposits.cleared += 1;
      else if (after?.status === 'blocked') result.deposits.blocked += 1;
      else result.deposits.stillHeld += 1;
    },
  );
  return result;
}
