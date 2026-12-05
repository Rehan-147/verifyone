import type { NextRequest } from 'next/server';

/**
 * Cron routes accept either:
 * - Vercel Cron: GET with `Authorization: Bearer $CRON_SECRET` (what vercel.json crons send), or
 * - any other scheduler: POST with `x-cron-secret: $CRON_SECRET`.
 * Without CRON_SECRET set, nothing is authorized.
 */
export function cronAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get('authorization') === `Bearer ${secret}` || req.headers.get('x-cron-secret') === secret;
}
