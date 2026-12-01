export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/auth';
import { listOwnerDncLists } from '@/lib/dnc';
import { dncErrorResponse, requireOrgApiAccount } from '@/lib/dnc-routes';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const ctx = await requireOrgApiAccount(req);
  if ('error' in ctx) return ctx.error;
  const rl = rateLimit('dnc:list:' + ctx.orgId, 120);
  if (!rl.ok) return NextResponse.json({ error: 'rate_limited', retry_after: rl.retryAfter }, { status: 429 });
  try {
    const lists = await listOwnerDncLists(ctx.ownerKey);
    return NextResponse.json({ lists });
  } catch (err) {
    return dncErrorResponse(err);
  }
}
