// ── GoHighLevel write-back integration ──────────────────────────────────────
//
// GHL workflow actions cannot branch on a webhook's HTTP response, so VerifyOne answers
// by writing to the contact instead:
//   1. A GHL workflow's (free) Webhook action POSTs the contact to
//      /api/integrations/ghl/webhook/{connectionId}?secret=...
//   2. VerifyOne runs the phone gate for that contact and charges credits as usual.
//   3. VerifyOne removes any earlier verifyone-* tag, adds exactly one of
//      verifyone-allow / verifyone-review / verifyone-deny, and adds a note with the
//      decision, reason and evidence id.
//   4. A second GHL workflow triggers on "Contact Tag Added: verifyone-allow" and dials.
// Fail-closed: if the write-back fails, no allow tag exists, so nothing dials.
//
// GHL API v2: https://services.leadconnectorhq.com, Authorization: Bearer <Private
// Integration token>, Version: 2021-07-28. Needs the contacts.write scope.
// Tested against a mock GHL API only; confirm on a live sub-account before advertising.
import crypto from 'crypto';
import { prisma, dbEnabled } from '../db';
import { decryptSecret, encryptSecret } from '../platform-credentials';

export const GHL_TAGS = {
  allow: 'verifyone-allow',
  review: 'verifyone-review',
  deny: 'verifyone-deny',
} as const;
export const GHL_API_VERSION = '2021-07-28';

export class GhlError extends Error {
  constructor(public code: string, public status: number, public detail?: Record<string, unknown>) {
    super(code);
  }
}

export function ghlApiBase(): string {
  if (process.env.NODE_ENV !== 'production' && process.env.GHL_API_BASE) return process.env.GHL_API_BASE.replace(/\/$/, '');
  return 'https://services.leadconnectorhq.com';
}

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export type GhlConnectionView = {
  id: string;
  name: string;
  location_id: string;
  token_last4: string;
  last_event_at: string | null;
  created_at: string;
};

function view(row: { id: string; name: string; locationId: string; tokenLast4: string; lastEventAt: Date | null; createdAt: Date }): GhlConnectionView {
  return {
    id: row.id,
    name: row.name,
    location_id: row.locationId,
    token_last4: row.tokenLast4,
    last_event_at: row.lastEventAt ? row.lastEventAt.toISOString() : null,
    created_at: row.createdAt.toISOString(),
  };
}

export function ghlWebhookUrl(appUrl: string, id: string, secret: string): string {
  return `${appUrl.replace(/\/$/, '')}/api/integrations/ghl/webhook/${id}?secret=${secret}`;
}

/** Create (or replace, for the same location) a connection. Returns the secret once. */
export async function createGhlConnection(input: { ownerKey: string; name: unknown; locationId: unknown; token: unknown }) {
  if (!dbEnabled()) throw new GhlError('persistence_unavailable', 503);
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 120) : '';
  const locationId = typeof input.locationId === 'string' ? input.locationId.trim() : '';
  const token = typeof input.token === 'string' ? input.token.trim() : '';
  if (!name) throw new GhlError('name_required', 400);
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(locationId)) throw new GhlError('invalid_location_id', 400, { message: 'location_id is the GHL sub-account (location) id.' });
  if (token.length < 20 || token.length > 4096 || /\s/.test(token)) throw new GhlError('invalid_token', 400, { message: 'Paste the sub-account Private Integration token.' });
  const secret = crypto.randomBytes(24).toString('hex');
  let encryptedToken: string;
  try { encryptedToken = encryptSecret(token); }
  catch { throw new GhlError('credentials_key_missing', 503); }
  const data = { name, encryptedToken, tokenLast4: token.slice(-4), webhookSecretHash: sha256(secret), lastEventAt: null };
  const row = await prisma.ghlConnection.upsert({
    where: { ownerKey_locationId: { ownerKey: input.ownerKey, locationId } },
    create: { ownerKey: input.ownerKey, locationId, ...data },
    update: data,
  });
  return { connection: view(row), secret };
}

export async function listGhlConnections(ownerKey: string): Promise<GhlConnectionView[]> {
  if (!dbEnabled()) throw new GhlError('persistence_unavailable', 503);
  const rows = await prisma.ghlConnection.findMany({ where: { ownerKey }, orderBy: { createdAt: 'asc' } });
  return rows.map(view);
}

export async function deleteGhlConnection(ownerKey: string, id: string): Promise<boolean> {
  if (!dbEnabled()) throw new GhlError('persistence_unavailable', 503);
  const res = await prisma.ghlConnection.deleteMany({ where: { id, ownerKey } });
  return res.count > 0;
}

/** Webhook auth: the connection must exist and the secret must match (constant time). */
export async function authorizeGhlWebhook(id: string, secret: string | null) {
  if (!dbEnabled()) throw new GhlError('persistence_unavailable', 503);
  if (!secret || !/^[a-f0-9]{48}$/.test(secret)) return null;
  const row = await prisma.ghlConnection.findUnique({ where: { id } });
  if (!row) return null;
  const a = Buffer.from(sha256(secret), 'hex');
  const b = Buffer.from(row.webhookSecretHash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return row;
}

export async function touchGhlConnection(id: string) {
  await prisma.ghlConnection.update({ where: { id }, data: { lastEventAt: new Date() } }).catch(() => undefined);
}

/** Fields read from a GHL outbound-webhook payload (standard contact data + Custom Data). */
export type GhlContactEvent = {
  contactId: string | null;
  phone: string;
  locationId: string | null;
  consentType: 'express_written' | 'ebr' | 'none';
  trustedformCertUrl?: string;
  profile?: string;
};

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

export function parseGhlPayload(body: Record<string, unknown>): GhlContactEvent {
  const contact = (body.contact && typeof body.contact === 'object' ? body.contact : {}) as Record<string, unknown>;
  const custom = (body.customData && typeof body.customData === 'object' ? body.customData : {}) as Record<string, unknown>;
  const location = (body.location && typeof body.location === 'object' ? body.location : {}) as Record<string, unknown>;
  const pick = (k: string) => str(custom[k]) ?? str(body[k]);
  const rawConsent = (pick('consent_type') || 'none').toLowerCase();
  const consentType = rawConsent === 'express_written' || rawConsent === 'ebr' ? rawConsent : 'none';
  return {
    contactId: str(body.contact_id) ?? str(body.contactId) ?? str(contact.id) ?? str(body.id) ?? null,
    phone: str(body.phone) ?? str(contact.phone) ?? '',
    locationId: str(location.id) ?? str(body.locationId) ?? str(body.location_id) ?? null,
    consentType,
    trustedformCertUrl: pick('trustedform_cert_url'),
    profile: pick('profile'),
  };
}

async function ghlFetch(token: string, method: string, path: string, body: unknown) {
  const res = await fetch(`${ghlApiBase()}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Version: GHL_API_VERSION,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new GhlError('ghl_api_error', 502, { status: res.status, path });
}

export type GhlDecision = 'ALLOW' | 'REVIEW' | 'DENY';

/**
 * Write the decision to the contact: clear every verifyone-* tag, add the one for this
 * decision (removing first makes GHL's "Contact Tag Added" trigger fire again on a re-check),
 * then add a note. Throws GhlError('ghl_api_error') on any GHL failure.
 */
export async function writeGhlDecision(
  connection: { encryptedToken: string },
  contactId: string,
  result: { decision: GhlDecision; reason: string; evidence_id: string | null; note?: string },
) {
  let token: string;
  try { token = decryptSecret(connection.encryptedToken); }
  catch { throw new GhlError('credentials_key_missing', 503); }
  const id = encodeURIComponent(contactId);
  const tag = result.decision === 'ALLOW' ? GHL_TAGS.allow : result.decision === 'REVIEW' ? GHL_TAGS.review : GHL_TAGS.deny;
  await ghlFetch(token, 'DELETE', `/contacts/${id}/tags`, { tags: Object.values(GHL_TAGS) });
  await ghlFetch(token, 'POST', `/contacts/${id}/tags`, { tags: [tag] });
  const lines = [
    `VerifyOne pre-dial check: ${result.decision}`,
    `Reason: ${result.reason}`,
    result.evidence_id ? `Evidence ID: ${result.evidence_id}` : null,
    result.note ?? null,
    `Checked at: ${new Date().toISOString()}`,
  ].filter(Boolean);
  await ghlFetch(token, 'POST', `/contacts/${id}/notes`, { body: lines.join('\n') });
  return { tag };
}

export function ghlErrorBody(e: unknown): { body: Record<string, unknown>; status: number } {
  if (e instanceof GhlError) return { body: { error: e.code, ...(e.detail ?? {}) }, status: e.status };
  console.error('[ghl] unexpected error', e instanceof Error ? e.message : e);
  return { body: { error: 'persistence_unavailable' }, status: 503 };
}
