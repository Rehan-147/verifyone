export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { commitDncUpload } from '@/lib/dnc';
import { dncErrorResponse, requireDashboardOrg } from '@/lib/dnc-routes';

export const runtime = 'nodejs';

export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireDashboardOrg({ admin: true });
  if ('error' in ctx) return ctx.error;
  try {
    const list = await commitDncUpload({ ownerKey: ctx.ownerKey, listId: params.id });
    return NextResponse.json({ list });
  } catch (err) {
    return dncErrorResponse(err);
  }
}
