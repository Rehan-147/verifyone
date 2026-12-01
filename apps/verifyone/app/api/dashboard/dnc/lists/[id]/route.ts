export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { deleteOwnerDncAreaCode } from '@/lib/dnc';
import { dncErrorResponse, requireDashboardOrg } from '@/lib/dnc-routes';

export const runtime = 'nodejs';

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireDashboardOrg({ admin: true });
  if ('error' in ctx) return ctx.error;
  try {
    const result = await deleteOwnerDncAreaCode({ ownerKey: ctx.ownerKey, areaCode: params.id });
    return NextResponse.json(result);
  } catch (err) {
    return dncErrorResponse(err);
  }
}
