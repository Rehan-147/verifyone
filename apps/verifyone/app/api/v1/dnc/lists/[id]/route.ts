export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/auth';
import { deleteOwnerDncAreaCode } from '@/lib/dnc';
import { dncErrorResponse, requireOrgApiAccount } from '@/lib/dnc-routes';

export const runtime = 'nodejs';

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireOrgApiAccount(req);
  if ('error' in ctx) return ctx.error;
  const rl = rateLimit('dnc:delete:' + ctx.orgId, 30);
  if (!rl.ok) return NextResponse.json({ error: 'rate_limited', retry_after: rl.retryAfter }, { status: 429 });

  try {
    const result = await deleteOwnerDncAreaCode({ ownerKey: ctx.ownerKey, areaCode: params.id });
    return NextResponse.json(result);
  } catch (err) {
    return dncErrorResponse(err);
  }
}
