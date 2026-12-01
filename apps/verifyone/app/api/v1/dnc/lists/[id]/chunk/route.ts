export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/auth';
import { appendDncChunk } from '@/lib/dnc';
import { dncErrorResponse, requireOrgApiAccount } from '@/lib/dnc-routes';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireOrgApiAccount(req);
  if ('error' in ctx) return ctx.error;
  const rl = rateLimit('dnc:chunk:' + ctx.orgId, 120);
  if (!rl.ok) return NextResponse.json({ error: 'rate_limited', retry_after: rl.retryAfter }, { status: 429 });

  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  try {
    const result = await appendDncChunk({
      ownerKey: ctx.ownerKey,
      listId: params.id,
      numbers: body.numbers,
    });
    return NextResponse.json(result);
  } catch (err) {
    return dncErrorResponse(err);
  }
}
