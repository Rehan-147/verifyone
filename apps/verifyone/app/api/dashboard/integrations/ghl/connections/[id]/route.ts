export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { requireDashboardOrg } from '@/lib/dnc-routes';
import { deleteGhlConnection, ghlErrorBody } from '@/lib/integrations/ghl';

export const runtime = 'nodejs';

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireDashboardOrg({ admin: true });
  if ('error' in ctx) return ctx.error;
  try {
    return (await deleteGhlConnection(ctx.ownerKey, params.id))
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: 'not_found' }, { status: 404 });
  } catch (e) { const { body, status } = ghlErrorBody(e); return NextResponse.json(body, { status }); }
}
