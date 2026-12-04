export const dynamic = 'force-dynamic';

// DEV/TEST ONLY — 404 in production or unless VERIFYONE_TEST_HOOKS=1.
// POST { action: 'backdate', area_code, days } -> shift active DncList fileDate into the past.
// POST { action: 'age_loading', hours } -> shift this owner's 'loading' lists' createdAt into the past.
// POST { action: 'count_numbers', list_id } -> number rows a list still holds.
import { NextRequest, NextResponse } from 'next/server';
import { authenticate } from '@/lib/auth';
import { ownerKeyFor } from '@/lib/platform-credentials';
import { backdateDncListForTest, ageLoadingDncListsForTest, countDncNumbersForTest } from '@/lib/dnc';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV === 'production' || process.env.VERIFYONE_TEST_HOOKS !== '1') {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  const acc = await authenticate(req);
  if (!acc) return NextResponse.json({ error: 'api_key_required' }, { status: 401 });

  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  if (body.action === 'age_loading') {
    const hours = typeof body.hours === 'number' && body.hours > 0 && body.hours <= 24 * 365 ? body.hours : 0;
    if (!hours) return NextResponse.json({ error: 'hours_required' }, { status: 400 });
    return NextResponse.json({ ok: true, changed: await ageLoadingDncListsForTest(ownerKeyFor(acc), hours) });
  }
  if (body.action === 'count_numbers') {
    const listId = typeof body.list_id === 'string' ? body.list_id : '';
    if (!listId) return NextResponse.json({ error: 'list_id_required' }, { status: 400 });
    return NextResponse.json({ ok: true, count: await countDncNumbersForTest(listId) });
  }
  if (body.action !== 'backdate') return NextResponse.json({ error: 'unknown_action' }, { status: 400 });
  const areaCode = typeof body.area_code === 'string' ? body.area_code : '';
  const days = typeof body.days === 'number' && body.days > 0 && body.days <= 365 ? body.days : 0;
  if (!areaCode || !days) return NextResponse.json({ error: 'area_code_and_days_required' }, { status: 400 });

  const changed = await backdateDncListForTest(ownerKeyFor(acc), areaCode, days);
  return NextResponse.json({ ok: true, changed });
}
