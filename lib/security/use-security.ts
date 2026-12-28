/**
 * The security radar's one copy of what the server said, shared by everything that shows it: the button in the top bar,
 * its panel, Zeke's reminder, Account setup and the Security page. It is asked for once when the first of them appears,
 * again when the panel opens, and again when something that changes it says so (`securityChanged`).
 *
 * A read that fails keeps the last answer. Nothing here is stored in the browser.
 */
'use client';

import { useEffect, useSyncExternalStore } from 'react';

import type { SecurityStatus } from '@/lib/security/status';

type Snapshot = { status: SecurityStatus | null; readAt: number; failed: boolean; open: boolean };

const EMPTY: Snapshot = { status: null, readAt: 0, failed: false, open: false };
let snapshot = EMPTY;
let reading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
}

export function readSecurity(): Promise<void> {
  reading ??= (async () => {
    try {
      const response = await fetch('/api/security/status', { cache: 'no-store' });
      if (!response.ok) throw new Error(String(response.status));
      set({ status: (await response.json()) as SecurityStatus, readAt: Date.now(), failed: false });
    } catch {
      set({ failed: true });
    } finally {
      reading = null;
    }
  })();
  return reading;
}

/** A passkey was set up, a sign-in was added: read it again. */
export function securityChanged() {
  void readSecurity();
}

export function openSecurity() {
  set({ open: true });
  void readSecurity();
}

export function closeSecurity() {
  set({ open: false });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useSecurity(): Snapshot {
  const now = useSyncExternalStore(subscribe, () => snapshot, () => EMPTY);
  useEffect(() => {
    if (snapshot.readAt === 0 && !snapshot.failed) void readSecurity();
  }, []);
  return now;
}
