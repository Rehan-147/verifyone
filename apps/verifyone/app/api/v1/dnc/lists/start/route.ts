export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/auth';
import { startDncUpload } from '@/lib/dnc';
import { dncErrorResponse, requireOrgApiAccount } from '@/lib/dnc-routes';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const ctx = await requireOrgApiAccount(req);
  if ('error' in ctx) return ctx.error;
  const rl = rateLimit('dnc:start:' + ctx.orgId, 60);
  if (!rl.ok) return NextResponse.json({ error: 'rate_limited', retry_after: rl.retryAfter }, { status: 429 });

  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  try {
    const list = await startDncUpload({
      ownerKey: ctx.ownerKey,
      areaCode: body.area_code,
      fileDate: body.file_date,
      expectedCount: body.expected_count,
      createdBy: ctx.acc.email,
    });
    return NextResponse.json({ list_id: list.id, list }, { status: 201 });
  } catch (err) {
    return dncErrorResponse(err);
  }
}
