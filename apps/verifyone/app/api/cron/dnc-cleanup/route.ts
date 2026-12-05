export const dynamic = 'force-dynamic';

// CRON: daily DNC storage cleanup (see cleanupDncStorage in lib/dnc.ts).
// Vercel Cron calls GET with `Authorization: Bearer $CRON_SECRET`; other schedulers
// may POST with `x-cron-secret: $CRON_SECRET`. Without CRON_SECRET set, always 401.
import { NextRequest, NextResponse } from 'next/server';
import { cleanupDncStorage, DncError } from '@/lib/dnc';
import { cronAuthorized } from '@/lib/cron-auth';

export const runtime = 'nodejs';
export const maxDuration = 30;

async function run(req: NextRequest) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await cleanupDncStorage()) });
  } catch (e) {
    if (e instanceof DncError) return NextResponse.json({ error: e.code }, { status: e.status });
    throw e;
  }
}

export const GET = run;
export const POST = run;
