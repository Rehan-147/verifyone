// GoHighLevel write-back: a GHL workflow's Webhook action POSTs a contact, VerifyOne gates it,
// charges credits once, and writes exactly one verifyone-* tag plus a note through the GHL API
// (mocked at GHL_API_BASE). Postgres mode only: connections belong to organizations.
import crypto from 'node:crypto';

const BASE = process.env.BASE_URL || 'http://localhost:3200';
const MOCK = process.env.MOCK_URL || 'http://localhost:3999';
const DB = process.env.DB_MODE === '1';
let failures = 0;
let checks = 0;
function ok(cond, label, extra) {
  checks += 1;
  if (cond) console.log(`  ok   ${label}`);
  else { failures += 1; console.log(`  FAIL ${label}${extra !== undefined ? ' → ' + JSON.stringify(extra) : ''}`); }
}
async function req(path, opts = {}) {
  const r = await fetch(BASE + path, { ...opts, signal: AbortSignal.timeout(120000) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const ghlCalls = async () => (await fetch(MOCK + '/__ghl').then((r) => r.json())).calls;
const callsFor = async (contactId) => (await ghlCalls()).filter((c) => c.contactId === contactId);
const uid = (p) => `${p}_${crypto.randomBytes(5).toString('hex')}`;
const daytime = '2026-11-16T17:00:00Z'; // Monday 12:00 ET

console.log(`== ghl (${DB ? 'postgres' : 'file'} mode)`);
if (!DB) {
  console.log('  skip GHL write-back checks (connections need organizations / Postgres)');
  console.log('\nghl: 0/0 checks passed (skipped in file mode)');
  process.exit(0);
}

const mkOrg = async (name) => (await req('/api/test/orgs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) })).body;
const a = await mkOrg('GHL Agency A');
const b = await mkOrg('GHL Agency B');
const authA = { Authorization: `Bearer ${a.api_key}`, 'Content-Type': 'application/json' };
const authB = { Authorization: `Bearer ${b.api_key}`, 'Content-Type': 'application/json' };
const credits = async () => (await req('/api/v1/account/usage', { headers: authA })).body?.credits?.remaining;

// ── Connect ──
const location = uid('loc');
const token = 'pit-' + crypto.randomBytes(24).toString('hex');
const bad = await req('/api/v1/integrations/ghl/connections', { method: 'POST', headers: authA, body: JSON.stringify({ name: 'x', location_id: location, private_token: 'short' }) });
ok(bad.status === 400 && bad.body.error === 'invalid_token', 'short token → 400 invalid_token', bad.body);
const conn = await req('/api/v1/integrations/ghl/connections', { method: 'POST', headers: authA, body: JSON.stringify({ name: 'Client One', location_id: location, private_token: token }) });
ok(conn.status === 201 && typeof conn.body.webhook_url === 'string' && /\?secret=[a-f0-9]{48}$/.test(conn.body.webhook_url), 'connect → 201 with a secret webhook URL', conn.body);
const url = new URL(conn.body.webhook_url);
const hookPath = url.pathname + url.search;
const list = await req('/api/v1/integrations/ghl/connections', { headers: authA });
const listed = JSON.stringify(list.body);
ok(list.body.connections?.length === 1 && list.body.connections[0].token_last4 === token.slice(-4), 'list shows the connection and token last 4', list.body);
ok(!listed.includes(token) && !listed.includes(url.searchParams.get('secret')), 'list never returns the token or the webhook secret');
ok((await req('/api/v1/integrations/ghl/connections', { headers: authB })).body.connections?.length === 0, 'another organization sees no connections');

const hook = (body, path = hookPath) => req(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// ── Auth ──
ok((await hook({ contact_id: 'c1', phone: '+14155550123' }, url.pathname)).status === 401, 'webhook without secret → 401');
ok((await hook({ contact_id: 'c1', phone: '+14155550123' }, url.pathname + '?secret=' + 'a'.repeat(48))).status === 401, 'webhook with wrong secret → 401');
ok((await hook({ phone: '+14155550123' })).status === 400, 'webhook without a contact id → 400');
ok((await hook({ contact_id: 'c1', phone: '+14155550123', location: { id: 'someone_else' } })).body.error === 'location_mismatch', 'payload from another location → 400 location_mismatch');

// ── An ALLOW: one tag, old tags cleared first, note with evidence, 1 credit ──
let allow = null;
for (let i = 0; i < 25 && !allow; i += 1) {
  const contactId = uid('contact');
  const phone = `+1415555${String(1000 + i).padStart(4, '0')}`;
  const before = await credits();
  const r = await hook({ contact_id: contactId, phone, location: { id: location }, customData: { consent_type: 'express_written' }, debug_now: daytime });
  if (r.status === 200 && r.body.decision === 'ALLOW') allow = { contactId, phone, before, r };
}
ok(!!allow, 'found a contact the gate allows (express_written, daytime)');
if (allow) {
  const { contactId, phone, before, r } = allow;
  ok(r.body.written === true && r.body.tag === 'verifyone-allow' && typeof r.body.evidence_id === 'string', 'ALLOW → verifyone-allow written, evidence id returned', r.body);
  ok(before - (await credits()) === 1, 'ALLOW charged exactly 1 credit (shield)');
  const calls = await callsFor(contactId);
  const del = calls.find((c) => c.method === 'DELETE' && c.kind === 'tags');
  const add = calls.find((c) => c.method === 'POST' && c.kind === 'tags');
  const note = calls.find((c) => c.kind === 'notes');
  ok(del && JSON.stringify(del.body.tags.sort()) === JSON.stringify(['verifyone-allow', 'verifyone-deny', 'verifyone-review']), 'old verifyone-* tags removed first', del?.body);
  ok(add && JSON.stringify(add.body.tags) === JSON.stringify(['verifyone-allow']), 'exactly one tag added', add?.body);
  ok(calls.indexOf(del) < calls.indexOf(add), 'tags removed before the new tag is added');
  ok(note && note.body.body.includes(r.body.evidence_id) && note.body.body.includes('ALLOW'), 'note holds the decision and evidence id', note?.body);
  ok(add.version === '2021-07-28' && add.authorization_last4 === token.slice(-4), 'GHL API called with Version header and the stored token');

  // GHL retry of the same contact: same decision, no second charge, write-back done again.
  const mid = await credits();
  const retry = await hook({ contact_id: contactId, phone, location: { id: location }, customData: { consent_type: 'express_written' }, debug_now: daytime });
  ok(retry.body.evidence_id === r.body.evidence_id && retry.body.written === true, 'retry of the same contact reuses the decision', retry.body);
  ok((await credits()) === mid, 'retry is not charged again');
  ok((await callsFor(contactId)).filter((c) => c.method === 'POST' && c.kind === 'tags').length === 2, 'retry writes the tag again');
}

// ── No consent to a mobile number → DENY tag ──
{
  const contactId = uid('contact');
  const r = await hook({ contact_id: contactId, phone: '+14155559999', location: { id: location }, debug_now: daytime });
  ok(r.status === 200 && r.body.decision !== 'ALLOW' && r.body.tag !== 'verifyone-allow', 'no consent_type, VoIP number → not allowed (AI voice needs written consent)', r.body);
  ok(!(await callsFor(contactId)).some((c) => c.kind === 'tags' && c.method === 'POST' && c.body.tags.includes('verifyone-allow')), 'no allow tag was written for it');
}

// ── Invalid phone → DENY, not charged ──
{
  const contactId = uid('contact');
  const before = await credits();
  const r = await hook({ contact_id: contactId, phone: '12', location: { id: location } });
  ok(r.status === 200 && r.body.decision === 'DENY' && r.body.reason === 'INVALID_NUMBER' && r.body.tag === 'verifyone-deny', 'invalid phone → DENY INVALID_NUMBER tag', r.body);
  ok((await credits()) === before, 'invalid phone is not charged');
}

// ── GHL API failure → 502, no allow tag, fail closed ──
{
  const r = await hook({ contact_id: uid('fail'), phone: '+14155550178', location: { id: location }, customData: { consent_type: 'express_written' }, debug_now: daytime });
  ok(r.status === 502 && r.body.written === false, 'GHL API error → 502 written:false (GHL retries)', r.body);
}

// ── Tenancy and disconnect ──
const id = conn.body.connection.id;
ok((await req(`/api/v1/integrations/ghl/connections/${id}`, { method: 'DELETE', headers: authB })).status === 404, 'another organization cannot delete the connection');
ok((await req(`/api/v1/integrations/ghl/connections/${id}`, { method: 'DELETE', headers: authA })).status === 200, 'owner disconnects → 200');
ok((await hook({ contact_id: 'c2', phone: '+14155550123' })).status === 401, 'webhook after disconnect → 401');

console.log(`\nghl: ${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
