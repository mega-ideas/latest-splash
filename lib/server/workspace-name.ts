import 'server-only';

import { eq } from 'drizzle-orm';

import { resolveAuthorityForSession } from '@/lib/auth/authority';
import type { CustomerSession, CustomerWorkspaceRole } from '@/lib/auth/customer-session';
import { organizations } from '@/lib/db/schema';

const ROLE: Record<string, CustomerWorkspaceRole> = { MAKER: 'maker', APPROVER: 'checker', OWNER: 'admin', VIEWER: 'viewer' };

/**
 * The business and the role the dashboard frame shows. A sign-in proves who a
 * person is and names no business, so both are read from the membership here.
 * For showing only: every route reads its own authority. When they cannot be
 * read the session is returned as it is, and the page still opens.
 */
export async function withWorkspaceName(session: CustomerSession): Promise<CustomerSession> {
  try {
    const { orgId, role } = await resolveAuthorityForSession(session);
    const { getDb } = await import('@/lib/db/client');
    const [org] = await getDb().select({ name: organizations.name, legalName: organizations.legalName }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    const name = org?.name?.trim() || org?.legalName?.trim();
    return { ...session, ...(name ? { organization: name } : {}), ...(ROLE[role] ? { userRole: ROLE[role] } : {}) };
  } catch {
    return session;
  }
}
