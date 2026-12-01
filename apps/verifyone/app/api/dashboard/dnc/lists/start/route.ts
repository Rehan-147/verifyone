export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { startDncUpload } from '@/lib/dnc';
import { dncErrorResponse, requireDashboardOrg } from '@/lib/dnc-routes';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const ctx = await requireDashboardOrg({ admin: true });
  if ('error' in ctx) return ctx.error;
  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  try {
    const list = await startDncUpload({
      ownerKey: ctx.ownerKey,
      areaCode: body.area_code,
      fileDate: body.file_date,
      expectedCount: body.expected_count,
      createdBy: ctx.userId,
    });
    return NextResponse.json({ list_id: list.id, list }, { status: 201 });
  } catch (err) {
    return dncErrorResponse(err);
  }
}
