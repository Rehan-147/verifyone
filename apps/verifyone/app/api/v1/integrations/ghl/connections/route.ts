export const dynamic = 'force-dynamic';

// GET  /api/v1/integrations/ghl/connections            -> list (no tokens, no secrets)
// POST /api/v1/integrations/ghl/connections            -> { name, location_id, private_token }
//      returns the webhook URL with its secret ONCE. Re-posting a location replaces it.
import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/auth';
import { requireOrgApiAccount } from '@/lib/dnc-routes';
import { createGhlConnection, ghlErrorBody, ghlWebhookUrl, listGhlConnections } from '@/lib/integrations/ghl';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const ctx = await requireOrgApiAccount(req);
  if ('error' in ctx) return ctx.error;
  try { return NextResponse.json({ connections: await listGhlConnections(ctx.ownerKey) }); }
  catch (e) { const { body, status } = ghlErrorBody(e); return NextResponse.json(body, { status }); }
}

export async function POST(req: NextRequest) {
  const ctx = await requireOrgApiAccount(req);
  if ('error' in ctx) return ctx.error;
  const rl = rateLimit('ghl:connect:' + ctx.orgId, 30);
  if (!rl.ok) return NextResponse.json({ error: 'rate_limited', retry_after: rl.retryAfter }, { status: 429 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  try {
    const { connection, secret } = await createGhlConnection({ ownerKey: ctx.ownerKey, name: body.name, locationId: body.location_id, token: body.private_token });
    return NextResponse.json({ connection, webhook_url: ghlWebhookUrl(process.env.APP_URL || req.nextUrl.origin, connection.id, secret) }, { status: 201 });
  } catch (e) { const { body: b, status } = ghlErrorBody(e); return NextResponse.json(b, { status }); }
}
