// ── Paid-lookup caps — the guard rail on billable upstream vendors ──────────
//
// Every paid upstream call (live reassigned-number check, TrustedForm verify)
// costs real money per call. The credit meter bounds spend *in aggregate*, but
// a mispriced plan, a comped balance, or a bug could let ONE customer run up an
// unbounded upstream bill. This module enforces a hard monthly cap per customer,
// checked BEFORE the vendor is called, with an atomic increment so concurrent
// requests cannot race past the cap.
//
// Fail-closed: if the cap cannot be determined or the counter cannot be
// incremented (database error), the caller must treat the paid check as
// unavailable — never silently proceed to the vendor.
//
// Identity: the same ownerKey the rest of the gate uses — `org:<id>` for
// organization accounts, `email:<address>` for legacy email accounts. Anonymous
// free-tier callers are bounded separately by the per-IP monthly quota.
//
// File mode (no DATABASE_URL): no counter, no cap — current behavior.

import crypto from 'crypto';
import { prisma, dbEnabled } from './db';
import { PLANS, FREE_PAID_LOOKUP_CAP_MONTHLY, normalizePlanKey, type PlanName } from './plans';

export type PaidLookupKind = 'rnd' | 'trustedform';

export type PaidLookupReserve = {
  /** True = the caller may hit the vendor (counter incremented, or no cap applies). */
  allowed: boolean;
  /** True when the reservation was refused because the monthly cap is reached. */
  capped?: boolean;
  /** The binding cap, when known. */
  cap?: number;
  /** Counter value after the increment (or at refusal). */
  used?: number;
  /** Set when the cap could not be resolved or incremented (fail-closed refusal). */
  error?: 'cap_unavailable' | 'reserve_unavailable';
};

export type PaidLookupUsageSummary = {
  month: string;
  /** The binding cap for this month (plan default or org override); null when uncapped. */
  cap: number | null;
  used: { rnd: number; trustedform: number; total: number };
};

/** "YYYY-MM" for a date, in UTC. */
export function paidLookupMonth(d = new Date()): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function planCapFor(plan: string): number {
  const key = normalizePlanKey(plan);
  if (key) return PLANS[key as PlanName].paidLookupCapMonthly;
  return FREE_PAID_LOOKUP_CAP_MONTHLY;
}

/** The binding monthly cap for an ownerKey: org override, else plan default. Null = uncapped. */
export async function resolvePaidLookupCap(ownerKey: string): Promise<number | null> {
  if (ownerKey.startsWith('org:')) {
    const org = await prisma.organization.findUnique({
      where: { id: ownerKey.slice(4) },
      select: { plan: true, paidLookupCap: true },
    });
    if (!org) return FREE_PAID_LOOKUP_CAP_MONTHLY;
    return org.paidLookupCap ?? planCapFor(org.plan);
  }
  if (ownerKey.startsWith('email:')) {
    const user = await prisma.user.findUnique({
      where: { email: ownerKey.slice(6) },
      select: { plan: true },
    });
    return planCapFor(user?.plan ?? 'FREE');
  }
  return FREE_PAID_LOOKUP_CAP_MONTHLY;
}

/**
 * Atomically reserve one paid upstream lookup for this ownerKey + kind + month.
 * Single INSERT ... ON CONFLICT DO UPDATE ... WHERE count < cap RETURNING, so two
 * concurrent requests can never both take the last slot under the cap.
 */
export async function reservePaidLookup(
  ownerKey: string | null | undefined,
  kind: PaidLookupKind,
): Promise<PaidLookupReserve> {
  if (!dbEnabled() || !ownerKey) return { allowed: true };
  let cap: number | null;
  try {
    cap = await resolvePaidLookupCap(ownerKey);
  } catch {
    // Cannot answer "is this under the cap?" → never turn that into an unbounded vendor call.
    return { allowed: false, error: 'cap_unavailable' };
  }
  if (cap == null) return { allowed: true };
  const month = paidLookupMonth();
  const id = 'plu_' + crypto.randomBytes(10).toString('hex');
  try {
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO "PaidLookupUsage" ("id", "ownerKey", "month", "kind", "count", "updatedAt")
      VALUES (${id}, ${ownerKey}, ${month}, ${kind}, 1, now())
      ON CONFLICT ("ownerKey", "month", "kind")
      DO UPDATE SET "count" = "PaidLookupUsage"."count" + 1, "updatedAt" = now()
      WHERE "PaidLookupUsage"."count" < ${cap}
      RETURNING "count"`;
    if (rows.length > 0) return { allowed: true, cap, used: Number(rows[0].count) };
    // Cap reached: report the current count for the response/audit trail.
    const current = await prisma.paidLookupUsage.findUnique({
      where: { ownerKey_month_kind: { ownerKey, month, kind } },
      select: { count: true },
    });
    return { allowed: false, capped: true, cap, used: Number(current?.count ?? cap) };
  } catch {
    // Counter unavailable → fail closed: treat the paid check as unavailable.
    return { allowed: false, error: 'reserve_unavailable' };
  }
}

/** This month's paid-lookup usage + cap for the dashboard/usage surfaces. Null in file mode. */
export async function paidLookupUsageSummary(ownerKey: string): Promise<PaidLookupUsageSummary | null> {
  if (!dbEnabled()) return null;
  let cap: number | null;
  try {
    cap = await resolvePaidLookupCap(ownerKey);
  } catch {
    return null;
  }
  const month = paidLookupMonth();
  let rows: { kind: string; count: number }[] = [];
  try {
    rows = await prisma.paidLookupUsage.findMany({
      where: { ownerKey, month },
      select: { kind: true, count: true },
    });
  } catch {
    return null;
  }
  const byKind: Record<string, number> = {};
  for (const r of rows) byKind[r.kind] = (byKind[r.kind] || 0) + Number(r.count);
  const rnd = byKind.rnd ?? 0;
  const trustedform = byKind.trustedform ?? 0;
  return { month, cap, used: { rnd, trustedform, total: rnd + trustedform } };
}
