'use client';

import { createContext, useContext } from 'react';

import type { LaunchScope } from '@/lib/launch-scope-rules';

/**
 * Whether the custody phase is on, as app/dashboard/layout.tsx resolved it on
 * the server (`custodyPhaseEnabled()`, handed to DashboardShell in `locks`).
 * Pages under /dashboard are client components and cannot import
 * lib/server/custody-phase.ts (it reads the contract config through node:fs),
 * so the shell passes the answer down here.
 *
 * Defaults to false, the gate's own default: outside the shell, or when the
 * layout could not resolve its locks, a fund-holding option reads as locked.
 * Presentation only; the routes enforce the gate themselves.
 */
export const CustodyPhaseContext = createContext(false);

export function useCustodyPhaseOn(): boolean {
  return useContext(CustodyPhaseContext);
}

/**
 * Whether the operator's sweep switch is on (`sweepAccountEnabled()`, resolved
 * by the same layout). It matters only once the custody phase is on: with it
 * off, the routes refuse SWEEP_ACCOUNT, so the transfer form must not offer
 * it. Defaults to false for the same reason the phase does: without the
 * layout's answer, the fund-holding option reads as locked.
 */
export const SweepSwitchContext = createContext(false);

export function useSweepSwitchOn(): boolean {
  return useContext(SweepSwitchContext);
}

/**
 * The launch scope (`launchScope()`, resolved by the same layout). In a
 * USDC-only launch the pages hide what the routes would refuse: bank
 * recipients, invoice documents, treasury previews. Defaults to 'full':
 * outside the shell nothing is hidden, and the routes still refuse.
 */
export const LaunchScopeContext = createContext<LaunchScope>('full');

export function useLaunchScope(): LaunchScope {
  return useContext(LaunchScopeContext);
}

/**
 * Whether an exchange account may be saved and paid (`exchangePaymentsOpen()`,
 * resolved by the same layout). False only in a USDC-only launch without the
 * Travel Rule provider. Defaults to true, like the scope: the routes refuse.
 */
export const ExchangeOpenContext = createContext(true);

export function useExchangeOpen(): boolean {
  return useContext(ExchangeOpenContext);
}
