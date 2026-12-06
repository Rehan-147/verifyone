export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { requireOrgApiAccount } from '@/lib/dnc-routes';
import { deleteGhlConnection, ghlErrorBody } from '@/lib/integrations/ghl';

export const runtime = 'nodejs';

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireOrgApiAccount(req);
  if ('error' in ctx) return ctx.error;
  try {
    return (await deleteGhlConnection(ctx.ownerKey, params.id))
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: 'not_found' }, { status: 404 });
  } catch (e) { const { body, status } = ghlErrorBody(e); return NextResponse.json(body, { status }); }
}
