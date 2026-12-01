export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { appendDncChunk } from '@/lib/dnc';
import { dncErrorResponse, requireDashboardOrg } from '@/lib/dnc-routes';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireDashboardOrg({ admin: true });
  if ('error' in ctx) return ctx.error;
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
