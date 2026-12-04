// ── FCC Reassigned Numbers Database (RNDB) adapter ──────────────────────────
//
// A reassigned number is the single biggest TCPA trap: the consumer consented,
// then the carrier reassigned the number to someone else who never consented.
// The gate must answer "was this number reassigned SINCE the consent date?"
// from a reassignment provider instead of guessing.
//
// Two swappable live paths (probe order):
//   1. Generic HTTP provider  — RNDB_API_URL + RNDB_API_KEY
//        GET {RNDB_API_URL}?phone={e164}   Authorization: Bearer {RNDB_API_KEY}
//        body: { "reassigned": true/false, "last_reassigned_date"?: "YYYY-MM-DD" }
//        (reassigned.us-style access; point RNDB_API_URL at whatever the
//         vendor documents)
//   2. Twilio Lookup v2 — TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN, with the
//      `reassigned_number` field enabled for that SID:
//        GET https://lookups.twilio.com/v2/PhoneNumbers/{e164}?Fields=reassigned_number
//
// Contract (used by lib/gate.ts):
//   { reassigned: boolean|null,
//     date?: string,                    // last reassignment effective date
//     status: 'live' | 'unavailable' }  // unavailable = no config or call failed
//
// NEVER default to `reassigned:false` when status is 'unavailable' — the gate
// treats unavailable-with-declared-consent as a REVIEW decision, not a pass.
import { prisma, dbEnabled } from './db';

type ReassignedResult = {
  reassigned: boolean | null;
  date?: string;
  status: 'live' | 'unavailable';
  /** True when the answer came from the Postgres LookupCache, not a live vendor call. */
  from_cache?: boolean;
  /** When the vendor originally answered (ISO), for cache hits. */
  cached_at?: string;
  /** Whole-day age of the cached answer, for cache hits. */
  cache_age_days?: number;
};

const TWILIO_LOOKUP_BASE = 'https://lookups.twilio.com/v2/PhoneNumbers';

// ── Result cache (Postgres mode only) ───────────────────────────────────────
// A vendor answer that cost money should answer the same question again for free,
// e.g. a retry or second attempt to the same number on the same day.
// - Scoped per owner: one customer's paid answer is never served to another customer
//   (vendor terms generally license results to the querying caller only).
// - 24 hours max: the FCC safe harbor (47 CFR 64.1200(m)) protects a caller who checked
//   the most recent RND data, so answers are not reused across days.
// Only SUCCESSFUL live answers are cached — never errors or 'unavailable' — so a
// cache hit is always a real vendor answer, at most CACHE_MAX_AGE_MS old.
// File mode (no DATABASE_URL) or no owner: no cache.

const CACHE_KIND = 'rnd';
export const RND_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX_AGE_MS = RND_CACHE_MAX_AGE_MS;

export async function readCachedReassigned(phoneE164: string, ownerKey?: string | null): Promise<ReassignedResult | null> {
  if (!dbEnabled() || !ownerKey) return null;
  try {
    const row = await prisma.lookupCache.findUnique({
      where: { kind_ownerKey_phone: { kind: CACHE_KIND, ownerKey, phone: phoneE164 } },
    });
    if (!row) return null;
    const ageMs = Date.now() - row.fetchedAt.getTime();
    if (ageMs < 0 || ageMs > CACHE_MAX_AGE_MS) return null;
    const result = row.result as { reassigned?: unknown; date?: unknown };
    if (typeof result?.reassigned !== 'boolean') return null;
    return {
      reassigned: result.reassigned,
      date: typeof result.date === 'string' ? result.date : undefined,
      status: 'live',
      from_cache: true,
      cached_at: row.fetchedAt.toISOString(),
      cache_age_days: Math.floor(ageMs / 86_400_000),
    };
  } catch {
    return null;
  }
}

async function cacheReassigned(phoneE164: string, ownerKey: string | null | undefined, live: { reassigned: boolean; date?: string }): Promise<void> {
  if (!dbEnabled() || !ownerKey) return;
  try {
    await prisma.lookupCache.upsert({
      where: { kind_ownerKey_phone: { kind: CACHE_KIND, ownerKey, phone: phoneE164 } },
      create: { kind: CACHE_KIND, ownerKey, phone: phoneE164, result: { reassigned: live.reassigned, ...(live.date ? { date: live.date } : {}) } },
      update: { result: { reassigned: live.reassigned, ...(live.date ? { date: live.date } : {}) }, fetchedAt: new Date() },
    });
  } catch {
    // A cache write failure must never fail the check itself.
  }
}

async function fetchJson(url: string, init: RequestInit, timeoutMs: number): Promise<any | null> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, any>;
  } catch {
    return null;
  }
}

function lastReassignedDate(json: any): string | undefined {
  const raw =
    json?.last_reassigned_date ??
    json?.reassigned_number?.last_verified_date ??
    json?.reassigned_number?.reassigned_date ??
    (typeof json?.date === 'string' ? json.date : undefined);
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  return undefined;
}

async function viaGenericProvider(phoneE164: string): Promise<ReassignedResult | null> {
  const url = process.env.RNDB_API_URL?.trim();
  const key = process.env.RNDB_API_KEY?.trim();
  if (!url || !key) return null;
  const json = await fetchJson(
    `${url}${url.includes('?') ? '&' : '?'}phone=${encodeURIComponent(phoneE164)}`,
    { method: 'GET', headers: { Authorization: `Bearer ${key}`, accept: 'application/json' } },
    2500,
  );
  if (!json) return null;
  const flag = json?.reassigned ?? json?.reassigned_number?.reassigned;
  if (typeof flag !== 'boolean') return null;
  return { reassigned: flag, date: lastReassignedDate(json), status: 'live' };
}

async function viaTwilio(phoneE164: string): Promise<ReassignedResult | null> {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  if (!sid || !token) return null;
  const auth = Buffer.from(`${sid}:${token}`).toString('base64');
  const json = await fetchJson(
    `${TWILIO_LOOKUP_BASE}/${encodeURIComponent(phoneE164)}?Fields=reassigned_number`,
    { method: 'GET', headers: { Authorization: `Basic ${auth}`, accept: 'application/json' } },
    2500,
  );
  if (!json) return null;
  const reassigned = json?.reassigned_number?.reassigned;
  if (typeof reassigned !== 'boolean') return null;
  return { reassigned, date: lastReassignedDate(json), status: 'live' };
}

/** The actual paid vendor call (generic provider, else Twilio). Caches successful answers. */
export async function fetchReassignedLive(phoneE164: string, ownerKey?: string | null): Promise<ReassignedResult> {
  const generic = await viaGenericProvider(phoneE164);
  const live = generic ?? (await viaTwilio(phoneE164));
  if (live) {
    // Only a successful live answer (reassigned is a boolean) is cached.
    await cacheReassigned(phoneE164, ownerKey, { reassigned: live.reassigned === true, date: live.date });
    return live;
  }
  return { reassigned: null, status: 'unavailable' };
}

/**
 * Cache-first reassigned-number check. Postgres mode with an owner: that owner's
 * successful live answer younger than 24 hours is served from the cache (marked
 * from_cache) and no vendor call is made. Otherwise straight to the vendor.
 */
export async function checkReassigned(phoneE164: string, ownerKey?: string | null): Promise<ReassignedResult> {
  const cached = await readCachedReassigned(phoneE164, ownerKey);
  if (cached) return cached;
  return fetchReassignedLive(phoneE164, ownerKey);
}

/** True when at least one reassigned-number source is configured for production use. */
export function reassignedConfigured(): boolean {
  const generic = !!(process.env.RNDB_API_URL?.trim() && process.env.RNDB_API_KEY?.trim());
  const twilio = !!(process.env.TWILIO_ACCOUNT_SID?.trim() && process.env.TWILIO_AUTH_TOKEN?.trim());
  return generic || twilio;
}
