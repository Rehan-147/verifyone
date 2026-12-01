export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { listOwnerDncLists } from '@/lib/dnc';
import { dncErrorResponse, requireDashboardOrg } from '@/lib/dnc-routes';

export const runtime = 'nodejs';

export async function GET() {
  const ctx = await requireDashboardOrg({ admin: false });
  if ('error' in ctx) return ctx.error;
  try {
    const lists = await listOwnerDncLists(ctx.ownerKey);
    return NextResponse.json({ lists });
  } catch (err) {
    return dncErrorResponse(err);
  }
}
