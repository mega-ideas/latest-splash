import { randomBytes } from 'node:crypto';

import { NextResponse, type NextRequest } from 'next/server';

import { isAdminHostname } from '@/lib/admin-routing';
import { withReturnHeader } from '@/lib/approve/link';
import { customerRequestOriginAllowed } from '@/lib/auth/customer-request';
import { buildContentSecurityPolicy } from '@/lib/security/csp';
import { isHiddenDevPage } from '@/lib/security/dev-pages';

/**
 * Two jobs. The admin-host rewrite it always did, and the Content-Security-
 * Policy every page now carries.
 *
 * The policy is built around a nonce minted here, once per page request,
 * from the CSPRNG. It goes out twice: on the request, as `x-nonce` and as
 * the policy header, which is what Next.js reads during server rendering to
 * attach the nonce to every script it emits; and on the response, which is
 * what the browser enforces. Prefetches, assets and API routes carry no
 * policy — there is nothing to render, and the static headers from
 * next.config.ts cover them. The admin rewrite carries it too: it serves
 * the approval screens, which are the pages that must never be framed.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const hostname = request.headers.get('host')?.split(':')[0] ?? '';

  // Developer pages do not exist in production. The pages refuse too, but only
  // after app/loading.tsx has started the answer with a 200.
  if (isHiddenDevPage(process.env, pathname)) {
    return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  // A staff action is taken only from our own pages, on top of the staff cookie
  // not travelling with another site's form. Customer routes ask the same
  // question themselves (lib/server/customer-auth.ts).
  if (pathname.startsWith('/api/admin/') && !customerRequestOriginAllowed(request)) {
    return NextResponse.json({ error: 'Request origin is not allowed', code: 'invalid_request_origin' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }

  const isPrefetch = request.headers.has('next-router-prefetch') || request.headers.get('purpose') === 'prefetch';
  const rendersPage = !pathname.startsWith('/api') && !pathname.startsWith('/_next') && !isPrefetch;
  const nonce = rendersPage ? randomBytes(16).toString('base64') : null;
  const policy = nonce
    ? buildContentSecurityPolicy({ nonce, isDev: process.env.NODE_ENV === 'development' })
    : null;

  const requestHeaders = new Headers(request.headers);
  if (nonce && policy) {
    requestHeaders.set('x-nonce', nonce);
    requestHeaders.set('Content-Security-Policy', policy);
  }
  // The dashboard layout sends a signed-out visitor to sign in and back to the
  // Approve screen they were linked to (lib/approve/link.ts). The header is
  // set here, from the path, for that one shape only; whatever the browser
  // sent under that name is dropped first, so it cannot name another place.
  withReturnHeader(requestHeaders, pathname, rendersPage);
  const withPolicy = (response: NextResponse) => {
    if (policy) response.headers.set('Content-Security-Policy', policy);
    return response;
  };

  if (!isAdminHostname(hostname)) {
    return withPolicy(NextResponse.next({ request: { headers: requestHeaders } }));
  }

  if (pathname.startsWith('/admin') || pathname.startsWith('/api') || pathname.startsWith('/_next')) {
    return withPolicy(NextResponse.next({ request: { headers: requestHeaders } }));
  }

  const url = request.nextUrl.clone();
  url.pathname = pathname === '/' ? '/admin' : `/admin${pathname}`;

  return withPolicy(NextResponse.rewrite(url, { request: { headers: requestHeaders } }));
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.png|splash-logo.png).*)'],
};
