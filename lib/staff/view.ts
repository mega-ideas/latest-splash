/** What the staff console's Staff page shows, shared by the server and the page. No I/O. */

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
export type StaffEventWire = { id: string; action: string; by: string; about: string | null; at: string };
export type StaffPageWire = { shared: boolean; setUp: boolean; people: StaffPersonWire[]; events: StaffEventWire[] };

/** One line of the record, as a sentence. */
export function staffEventWords(e: Pick<StaffEventWire, 'action' | 'by' | 'about'>): string {
  const about = e.about ?? 'someone';
  switch (e.action) {
    case 'asked': return `${e.by} asked to add ${about}`;
    case 'added': return `${e.by} added ${about}`;
    case 'approved': return `${e.by} approved ${about}`;
    case 'declined': return `${e.by} said no to ${about}`;
    case 'link_sent': return `${e.by} sent ${about} a new link`;
    case 'password_set': return `${about} set a password`;
    case 'removed': return `${e.by} removed ${about}`;
    case 'shared_login_used': return 'Someone signed in with the shared login';
    case 'company_approved': return `${e.by} approved the company check of ${about}`;
    case 'company_rejected': return `${e.by} rejected the company check of ${about}`;
    case 'company_more_needed': return `${e.by} asked ${about} for more`;
    case 'business_paused': return `${e.by} paused ${about}`;
    case 'business_unpaused': return `${e.by} unpaused ${about}`;
    default: return 'The staff list changed';
  }
}
