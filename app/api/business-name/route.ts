import { NextResponse } from 'next/server';
import { z } from 'zod';

import { customerRequestOriginAllowed } from '@/lib/auth/customer-request';
import { chooseBusinessName, readBusinessName } from '@/lib/server/business-names';
import { readJsonBody } from '@/lib/server/http';
import { NO_STORE, limitTeamChanges, teamRoute } from '@/lib/server/team-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const reply = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

/** GET: this business's name on Splashz, with a suggestion. PUT {name}: an owner takes one. The business is the session's. */
export async function GET(request: Request) {
  const gate = await teamRoute(request);
  if (gate.response) return gate.response;
  return reply({ ...(await readBusinessName(gate.route.db, gate.route.orgId)), owner: gate.route.authority.role === 'OWNER' });
}

export async function PUT(request: Request) {
  if (!customerRequestOriginAllowed(request)) return reply({ error: 'This request did not come from Splashz.', code: 'bad_origin' }, 403);
  const gate = await teamRoute(request);
  if (gate.response) return gate.response;
  if (gate.route.authority.role !== 'OWNER') return reply({ error: 'Only an owner can choose the name.', code: 'not_owner' }, 403);
  const limited = await limitTeamChanges(gate.route);
  if (limited) return limited;
  const parsed = z.object({ name: z.string().max(60) }).safeParse(await readJsonBody(request).catch(() => null));
  if (!parsed.success) return reply({ error: 'Type the name you want.', code: 'bad_name' }, 400);
  const result = await chooseBusinessName(gate.route.db, { orgId: gate.route.orgId, userId: gate.route.authority.userId, name: parsed.data.name });
  if (!result.ok) return reply({ error: result.error, code: result.code }, result.status);
  return reply({ name: result.name, shown: result.shown });
}
