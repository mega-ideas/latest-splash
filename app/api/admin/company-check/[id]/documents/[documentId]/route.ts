import { openCompanyDocument } from '@/lib/server/company-check';
import { checkFailure, guarded } from '@/lib/server/company-check-route';
import { companyStaffRoute } from '@/lib/server/company-check-staff-route';

export const dynamic = 'force-dynamic';

/**
 * One document, for staff. Recorded before it is sent. Always a download, never
 * shown by the browser as a page: nosniff, a sandbox policy and no caching.
 */
export async function GET(_: Request, { params }: { params: Promise<{ id: string; documentId: string }> }) {
  const { route, response } = await companyStaffRoute();
  if (response) return response;
  const { id, documentId } = await params;
  return guarded(async () => {
    const result = await openCompanyDocument(route.deps, route.staff, { checkId: id, documentId });
    if (!result.ok) return checkFailure(result);
    const name = result.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    return new Response(new Uint8Array(result.bytes), {
      headers: {
        'Content-Type': result.mediaType,
        'Content-Length': String(result.bytes.length),
        'Content-Disposition': `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(result.fileName)}`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Cache-Control': 'private, no-store',
      },
    });
  });
}
