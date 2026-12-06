export const dynamic = 'force-dynamic';

// POST /api/integrations/ghl/webhook/{connectionId}?secret=...
// Called by a GoHighLevel workflow's Webhook action. Runs the pre-dial gate for the contact
// and writes the decision back to it (tag + note). See lib/integrations/ghl.ts.
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { creditsAvailable, meter, rateLimit } from '@/lib/auth';
import { dbOrgAccount } from '@/lib/auth-db';
import { normalizePhone, sealEvidence } from '@/lib/audit-store';
import { gateBundleCredits, gateChargeCredits, resolveGateProfile } from '@/lib/credits';
import { gateDeadlineMs, runPhoneGateDecision } from '@/lib/gate-service';
import { formatPublicGateResponse } from '@/lib/gate-contract';
import { releaseAttempt } from '@/lib/frequency';
import { claimDialIdempotency, completeDialIdempotency, releaseDialIdempotency } from '@/lib/platform-credentials';
import {
  GhlError, authorizeGhlWebhook, parseGhlPayload, touchGhlConnection, writeGhlDecision, type GhlDecision,
} from '@/lib/integrations/ghl';

export const runtime = 'nodejs';
export const maxDuration = 30;
type Params = { params: { id: string } };
type Outcome = { decision: GhlDecision; reason: string; evidence_id: string | null; note?: string };

const UNAVAILABLE = new Set(['gate_unavailable_fail_closed', 'fail_open_gate_unavailable']);
// A GHL retry of the same contact inside this window reuses the first decision (no second charge).
const DEDUPE_WINDOW_MS = 10 * 60 * 1000;

function err(error: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error, ...(extra ?? {}) }, { status });
}

export async function POST(req: NextRequest, { params }: Params) {
  let connection;
  try { connection = await authorizeGhlWebhook(params.id, req.nextUrl.searchParams.get('secret')); }
  catch { return err('persistence_unavailable', 503); }
  if (!connection) return err('unauthorized', 401);

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return err('invalid_json', 400);
  const event = parseGhlPayload(body);
  if (!event.contactId) return err('contact_id_required', 400);
  if (event.locationId && event.locationId !== connection.locationId) return err('location_mismatch', 400);

  const rl = rateLimit(`ghl:${connection.id}`, 300, 60_000);
  if (!rl.ok) return err('rate_limited', 429, { retry_after: rl.retryAfter });

  const ownerKey = connection.ownerKey;
  const orgId = ownerKey.startsWith('org:') ? ownerKey.slice(4) : null;
  const acc = orgId ? await dbOrgAccount(orgId, `ghl:${connection.id}`).catch(() => null) : null;
  if (!acc) return err('organization_unavailable', 403);

  const phone = normalizePhone(event.phone);
  const bucket = Math.floor(Date.now() / DEDUPE_WINDOW_MS);
  const idemKey = `ghl:${connection.id}:${event.contactId}:${phone}:${bucket}`;
  const idemHash = crypto.createHash('sha256').update(idemKey).digest('hex');

  let outcome: Outcome;
  let claim;
  try { claim = await claimDialIdempotency(ownerKey, idemKey, idemHash); }
  catch { return err('persistence_unavailable', 503); }
  if (claim.kind === 'in_progress') return err('in_progress', 409);
  if (claim.kind === 'replay') {
    outcome = claim.response as Outcome;
  } else if (claim.kind === 'conflict') {
    return err('idempotency_conflict', 409);
  } else {
    const decided = await decide();
    if ('response' in decided) return decided.response;
    outcome = decided.outcome;
  }

  async function decide(): Promise<{ outcome: Outcome } | { response: NextResponse }> {
    const release = () => releaseDialIdempotency(ownerKey, idemKey).catch(() => undefined);
    if (!/^\+[1-9]\d{6,14}$/.test(phone)) {
      // Nothing to check and nothing charged; the contact still gets a definite DENY.
      const o: Outcome = { decision: 'DENY', reason: 'INVALID_NUMBER', evidence_id: null, note: 'The contact has no valid phone number.' };
      await completeDialIdempotency(ownerKey, idemKey, idemHash, 200, o).catch(() => undefined);
      return { outcome: o };
    }
    const profile = resolveGateProfile({ profile: event.profile });
    const cost = gateBundleCredits(profile, { trustedform: !!event.trustedformCertUrl });
    const outOfCredits: Outcome = { decision: 'REVIEW', reason: 'INSUFFICIENT_CREDITS', evidence_id: null, note: 'Not checked: the VerifyOne credit balance is too low. Top up and re-run the workflow.' };
    if (!creditsAvailable(acc, cost)) { await release(); return { outcome: outOfCredits }; }

    const testHooks = process.env.NODE_ENV !== 'production' && process.env.VERIFYONE_TEST_HOOKS === '1';
    const result = await runPhoneGateDecision({
      phone,
      channel: 'voice',
      mode: 'fail_closed',
      consent: {
        declared: event.consentType !== 'none',
        type: event.consentType,
        ...(event.trustedformCertUrl ? { trustedform_cert_url: event.trustedformCertUrl } : {}),
      },
      ownerKey,
      // The workflow dials on the allow tag, so an ALLOW is a call attempt for frequency caps.
      count_attempt: true,
      attempt_source: 'gate',
      ...(testHooks && typeof body!.debug_now === 'string' ? { debug_now: body!.debug_now } : {}),
    }, profile, gateDeadlineMs(profile));
    const attemptId = (result as { _attemptId?: string })._attemptId;
    const failBefore = async (response: NextResponse) => {
      await releaseAttempt(attemptId).catch(() => undefined);
      await release();
      return { response };
    };

    let evidenceId: string;
    try {
      const sealed = await sealEvidence({
        phone, channel: 'voice',
        consent: { declared: event.consentType !== 'none', type: event.consentType },
        decision: result.decision, reason: result.reason, checks: result.checks,
        callerKey: `ghl:${connection!.id}`,
      });
      evidenceId = sealed.evidence.evidence_id;
    } catch {
      return failBefore(err('persistence_unavailable', 503));
    }
    if (!UNAVAILABLE.has(result.reason)) {
      let debit;
      try { debit = await meter(acc, gateChargeCredits(profile, result.checks), `/api/integrations/ghl:${profile}`); }
      catch { return failBefore(err('persistence_unavailable', 503)); }
      if (!debit.metered) {
        await releaseAttempt(attemptId).catch(() => undefined);
        await release();
        return { outcome: outOfCredits };
      }
    }
    const pub = formatPublicGateResponse(result, { evidence_id: evidenceId, profile });
    const o: Outcome = { decision: pub.decision as GhlDecision, reason: String(pub.reason), evidence_id: evidenceId };
    await completeDialIdempotency(ownerKey, idemKey, idemHash, 200, o).catch(() => undefined);
    return { outcome: o };
  }

  // Write-back happens on every delivery (including GHL retries), so a failed write can be retried
  // by GHL without a second gate run or charge. No allow tag is written unless the gate said ALLOW.
  try {
    const { tag } = await writeGhlDecision(connection, event.contactId, outcome);
    await touchGhlConnection(connection.id);
    return NextResponse.json({ ...outcome, tag, written: true });
  } catch (e) {
    const code = e instanceof GhlError ? e.code : 'ghl_api_error';
    return NextResponse.json({ ...outcome, written: false, error: code }, { status: code === 'credentials_key_missing' ? 503 : 502 });
  }
}
