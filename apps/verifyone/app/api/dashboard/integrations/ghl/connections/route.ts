export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { requireDashboardOrg } from '@/lib/dnc-routes';
import { createGhlConnection, ghlErrorBody, ghlWebhookUrl, listGhlConnections } from '@/lib/integrations/ghl';

export const runtime = 'nodejs';

export async function GET() {
  const ctx = await requireDashboardOrg({ admin: false });
  if ('error' in ctx) return ctx.error;
  try { return NextResponse.json({ connections: await listGhlConnections(ctx.ownerKey) }); }
  catch (e) { const { body, status } = ghlErrorBody(e); return NextResponse.json(body, { status }); }
}

export async function POST(req: NextRequest) {
  const ctx = await requireDashboardOrg({ admin: true });
  if ('error' in ctx) return ctx.error;
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  try {
    const { connection, secret } = await createGhlConnection({ ownerKey: ctx.ownerKey, name: body.name, locationId: body.location_id, token: body.private_token });
    return NextResponse.json({ connection, webhook_url: ghlWebhookUrl(process.env.APP_URL || req.nextUrl.origin, connection.id, secret) }, { status: 201 });
  } catch (e) { const { body: b, status } = ghlErrorBody(e); return NextResponse.json(b, { status }); }
}
