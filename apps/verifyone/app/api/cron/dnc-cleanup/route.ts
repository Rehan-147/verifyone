export const dynamic = 'force-dynamic';

// CRON: daily DNC storage cleanup (see cleanupDncStorage in lib/dnc.ts).
// Vercel Cron calls GET with `Authorization: Bearer $CRON_SECRET`; other schedulers
// may POST with `x-cron-secret: $CRON_SECRET`. Without CRON_SECRET set, always 401.
import { NextRequest, NextResponse } from 'next/server';
import { cleanupDncStorage, DncError } from '@/lib/dnc';

export const runtime = 'nodejs';
export const maxDuration = 30;

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get('authorization') === `Bearer ${secret}` || req.headers.get('x-cron-secret') === secret;
}

async function run(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await cleanupDncStorage()) });
  } catch (e) {
    if (e instanceof DncError) return NextResponse.json({ error: e.code }, { status: e.status });
    throw e;
  }
}

export const GET = run;
export const POST = run;
