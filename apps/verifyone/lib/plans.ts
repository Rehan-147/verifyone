// Plan tiers — single source for UI + Dodo checkout + webhooks.
// Internal keys (LITE|STARTER|GROWTH|PRO) map to DODO_PRODUCT_* env vars.
//
// ⚠ PRE-LAUNCH (see DEPLOY.md checklist): the Dodo dashboard products must be
// updated to match these prices/credits BEFORE live checkout is enabled.
// The charge amount is set by the Dodo product, not by this file — updating
// this file changes display + metadata + granted credits only.
// normalizePlanKey keeps legacy aliases (AGENT/AGENCY/COMPLIANCE_PRO) working.
//
// paidLookupCapMonthly — per-organization monthly cap on PAID upstream lookups
// (live reassigned-number checks + TrustedForm verifications; kinds counted
// separately, cache hits never count). Sized from vendor COGS, not credits:
//   - TrustedForm ≈ $0.02/verify (the expensive kind; RNDB ≈ $0.008/live check)
//   - COGS budget at the ≈60% gross-margin target = price × 40%
//   - cap = floor(price × 0.4 / $0.02), rounded to a clean number
//     LITE $99×0.4/$0.02 = 1,980 → 2,000 · STARTER $299 → 6,000
//     GROWTH $899 → 18,000 · PRO $2,399 → 48,000
// Even a customer who maxes BOTH kinds stays profitable (e.g. STARTER:
// 6,000×$0.02 + 6,000×$0.008 = $168 < $299), and the credit meter binds before
// the cap for RND-only usage (full_stack = 5 credits/check).

export const PLANS = {
  LITE: {
    key: 'LITE' as const,
    name: 'Lite',
    tagline: 'Solo builders',
    priceUsd: 99,
    credits: 5_000,
    shieldChecksMonthly: 5_000,
    paidLookupCapMonthly: 2_000,
    blurb: 'For solo AI voice builders trying VerifyOne on a first campaign.',
    features: [
      'Phone gate with core checks',
      'Full API access',
      'Internal opt-out list',
      'Evidence records (audit trail)',
    ],
  },
  STARTER: {
    key: 'STARTER' as const,
    name: 'Starter',
    tagline: 'Pre-Dial Gate',
    priceUsd: 299,
    credits: 30_000,
    shieldChecksMonthly: 30_000,
    paidLookupCapMonthly: 6_000,
    blurb: 'For teams validating AI outbound campaigns.',
    features: [
      'Phone gate with core checks',
      'Full API access',
      'Bulk CSV screening',
      'Evidence records (audit trail)',
    ],
  },
  GROWTH: {
    key: 'GROWTH' as const,
    name: 'Growth',
    tagline: 'Pre-Dial Gate',
    priceUsd: 899,
    credits: 120_000,
    shieldChecksMonthly: 120_000,
    paidLookupCapMonthly: 18_000,
    blurb: 'For agencies and teams running recurring outbound campaigns.',
    features: [
      'Higher volume',
      'DNC scrubbing',
      'HLR lookups',
      'Priority support',
      'Call the REST API from n8n, Make, or Zapier HTTP steps',
    ],
  },
  PRO: {
    key: 'PRO' as const,
    name: 'Pro',
    tagline: 'Pre-Dial Gate + Platform',
    priceUsd: 2399,
    credits: 400_000,
    shieldChecksMonthly: 400_000,
    paidLookupCapMonthly: 48_000,
    blurb: 'For AI platforms, BPOs, and compliance-sensitive teams.',
    features: [
      'MCP AI-agent endpoint',
      'HubSpot webhook adapter (beta; not verified against a live account)',
      'Priority support',
      'Custom credits',
    ],
  },
} as const;

export type PlanName = keyof typeof PLANS;

export const PLAN_ORDER: PlanName[] = ['LITE', 'STARTER', 'GROWTH', 'PRO'];

/** Cap for FREE/trial accounts (no paid plan). 1,000 trial credits would allow
 *  ~333 TrustedForm verifies; 200 caps that comped exposure at ≈$4 of COGS. */
export const FREE_PAID_LOOKUP_CAP_MONTHLY = 200;

export function normalizePlanKey(input: string): PlanName | null {
  const u = String(input || '').toUpperCase().replace(/-/g, '_');
  const aliases: Record<string, PlanName> = {
    LITE: 'LITE',
    SOLO: 'LITE',
    STARTER: 'STARTER',
    AGENT: 'STARTER',
    GROWTH: 'GROWTH',
    AGENCY: 'GROWTH',
    PRO: 'PRO',
    COMPLIANCE_PRO: 'PRO',
    COMPLIANCE: 'PRO',
  };
  const key = aliases[u];
  return key && key in PLANS ? key : null;
}
