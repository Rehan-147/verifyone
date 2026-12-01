export const dynamic = 'force-dynamic';

// DEV/TEST ONLY — 404 in production or unless VERIFYONE_TEST_HOOKS=1.
// POST { action: 'backdate', area_code, days } -> shift active DncList fileDate into the past.
import { NextRequest, NextResponse } from 'next/server';
import { authenticate } from '@/lib/auth';
import { ownerKeyFor } from '@/lib/platform-credentials';
import { backdateDncListForTest } from '@/lib/dnc';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV === 'production' || process.env.VERIFYONE_TEST_HOOKS !== '1') {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  const acc = await authenticate(req);
  if (!acc) return NextResponse.json({ error: 'api_key_required' }, { status: 401 });

  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  if (body.action !== 'backdate') return NextResponse.json({ error: 'unknown_action' }, { status: 400 });
  const areaCode = typeof body.area_code === 'string' ? body.area_code : '';
  const days = typeof body.days === 'number' && body.days > 0 && body.days <= 365 ? body.days : 0;
  if (!areaCode || !days) return NextResponse.json({ error: 'area_code_and_days_required' }, { status: 400 });

  const changed = await backdateDncListForTest(ownerKeyFor(acc), areaCode, days);
  return NextResponse.json({ ok: true, changed });
}
