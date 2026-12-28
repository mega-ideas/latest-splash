import { NextResponse } from 'next/server';

import { MAX_DOCUMENT_BYTES } from '@/lib/compliance/company-check';
import { addCompanyDocument } from '@/lib/server/company-check';
import { checkFailure, companyOwnerRoute, guarded } from '@/lib/server/company-check-route';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { NO_STORE } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/** Room for the other form fields and the multipart boundaries around one file. */
const BODY_CAP = MAX_DOCUMENT_BYTES + 64 * 1024;

/** Add one document: multipart file, kind, personId. */
export async function POST(request: Request) {
  const { route, response } = await companyOwnerRoute(request, RATE_LIMITS.companyCheckUploadUser);
  if (response) return response;
  const tooLarge = () => NextResponse.json({ error: 'Each file can be 5 MB at most.', code: 'too_large' }, { status: 413, headers: NO_STORE });
  const declared = Number(request.headers.get('content-length'));
  if (!Number.isFinite(declared) || declared <= 0 || declared > BODY_CAP) return tooLarge();
  return guarded(async () => {
    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!form || !(file instanceof File)) return NextResponse.json({ error: 'Choose a file.' }, { status: 400, headers: NO_STORE });
    if (file.size > MAX_DOCUMENT_BYTES) return tooLarge();
    const result = await addCompanyDocument(route.deps, {
      orgId: route.orgId,
      userId: route.userId,
      kind: String(form.get('kind') ?? ''),
      personId: String(form.get('personId') ?? '') || null,
      fileName: file.name,
      bytes: Buffer.from(await file.arrayBuffer()),
    });
    return result.ok ? NextResponse.json({ id: result.id }, { status: 201, headers: NO_STORE }) : checkFailure(result);
  });
}
