export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/auth';
import { commitDncUpload } from '@/lib/dnc';
import { dncErrorResponse, requireOrgApiAccount } from '@/lib/dnc-routes';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireOrgApiAccount(req);
  if ('error' in ctx) return ctx.error;
  const rl = rateLimit('dnc:commit:' + ctx.orgId, 60);
  if (!rl.ok) return NextResponse.json({ error: 'rate_limited', retry_after: rl.retryAfter }, { status: 429 });

  try {
    const list = await commitDncUpload({ ownerKey: ctx.ownerKey, listId: params.id });
    return NextResponse.json({ list });
  } catch (err) {
    return dncErrorResponse(err);
  }
}
