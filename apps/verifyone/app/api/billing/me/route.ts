export const dynamic = 'force-dynamic';

// GET /api/billing/me (Authorization: Bearer vk_live_...) -> account status
import { NextRequest, NextResponse } from 'next/server';
import { authenticate, hasKeyHeader } from '../../../../lib/auth';
import { paidLookupUsageSummary } from '../../../../lib/paid-lookups';
import { ADDON_CREDITS } from '../../../../lib/credits';

export async function GET(req: NextRequest) {
  const acc = await authenticate(req);
  if (hasKeyHeader(req) && !acc) {
    return NextResponse.json({ error: 'invalid_api_key', message: 'API key not recognized. Get one: POST /api/auth/signup' }, { status: 401 });
  }

  if (!acc) return NextResponse.json({ error: 'api_key_required', signup: '/api/auth/signup' }, { status: 401 });
  // This month's paid upstream lookups (live reassigned-number + TrustedForm) and the
  // binding monthly cap — the guard rail that keeps vendor spend inside the plan.
  // Null in file mode (no Postgres counter).
  const paidLookups = acc.orgId
    ? await paidLookupUsageSummary(`org:${acc.orgId}`)
    : await paidLookupUsageSummary(`email:${acc.email.trim().toLowerCase()}`);
  return NextResponse.json({
    email: acc.email,
    plan: acc.plan,
    credits: acc.credits,
    created_at: acc.createdAt,
    last_used_at: acc.lastUsedAt,
    paid_lookups: paidLookups,
    paid_lookup_addon_credits: ADDON_CREDITS,
    manage: 'Payments are processed by Dodo Payments (merchant of record).',
  });
}
