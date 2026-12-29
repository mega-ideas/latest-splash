/** What the staff console's Staff page shows, shared by the server and the page. No I/O. */

import type { StaffLogLine } from './log.ts';

/**
 * The two kinds of staff. A very large limit needs one of each
 * (lib/limits/rules.ts), so the first two people should not both be the same.
 */
export const STAFF_ROLES = ['compliance', 'operations'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export const isStaffRole = (value: unknown): value is StaffRole => (STAFF_ROLES as readonly unknown[]).includes(value);
export const STAFF_ROLE_WORDS: Record<StaffRole, string> = { compliance: 'Compliance', operations: 'Operations' };

/** How long the link that sets a password works. */
export const STAFF_LINK_HOURS = 48;

export type StaffPersonWire = {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  status: 'requested' | 'invited' | 'active';
  me: boolean;
  askedBy: string;
  askedByMe: boolean;
  /** Their link ran out before they used it. */
  linkEnded: boolean;
};
export type StaffPageWire = { shared: boolean; setUp: boolean; people: StaffPersonWire[]; events: StaffLogLine[] };
