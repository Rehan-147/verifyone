// Paid-lookup guards regression:
//   a) the first full_stack check on a number makes exactly one mock RNDB vendor call;
//   b) a second check on the same number by the same customer within 24 hours is served
//      from the LookupCache (no vendor call; the receipt + checks show the cache source and
//      age), but another customer checking that number pays for its own live lookup;
//   c) with an org cap of 2, the 3rd paid lookup does NOT call the vendor and returns
//      REVIEW reassigned_check_unavailable with the cap flag set (fail-closed path);
//   d) 10 concurrent paid lookups with a cap of 5 produce exactly 5 vendor calls;
//   e) the TrustedForm add-on charges ADDON_CREDITS.trustedform_verify only when the
//      check actually ran (verified/invalid) — never for error/skipped.
//
// Postgres mode only (cache + caps need the DB). In file mode every check skips cleanly.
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
  // Generous timeout: the first request to a route includes its dev-server compile.
  const r = await fetch(BASE + path, { ...opts, signal: AbortSignal.timeout(120000) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

async function mockJson(path) {
  const r = await fetch(MOCK + path, { signal: AbortSignal.timeout(120000) });
  return r.json();
}

async function rndCalls() {
  return (await mockJson('/__rnd_calls')).calls ?? 0;
}

let seq = 0;
function uid(p) { seq += 1; return `${p}_${Date.now().toString(36)}_${seq}_${crypto.randomBytes(3).toString('hex')}`; }

// Fresh random +1212 numbers per run so the LookupCache from earlier runs/suites never interferes.
function freshPhone() {
  const subscriber = String(1_000_000 + Math.floor(Math.random() * 9_000_000));
  return `+1212${subscriber}`;
}

async function mkOrg(name, paidLookupCap) {
  const body = { name };
  if (paidLookupCap !== undefined) body.paidLookupCap = paidLookupCap;
  const r = await req('/api/test/orgs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.body;
}

async function gate(key, phone, extra = {}) {
  return req('/api/v1/gate/phone', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      phone,
      consent: { declared: true, type: 'express_written' },
      // Fixed daytime (13:00 ET) so quiet hours never mask the reassigned-number path
      // (debug_now is a dev/test-only override; ignored in production).
      debug_now: '2026-12-01T18:00:00Z',
      ...extra,
    }),
  });
}

async function credits(key) {
  const r = await req('/api/billing/me', { headers: { Authorization: `Bearer ${key}` } });
  return r.body?.credits;
}

console.log(`== paid-lookups (${DB ? 'postgres' : 'file'} mode)`);

if (!DB) {
  for (const label of [
    'first full_stack check calls the mock RNDB once',
    'second check within 24 hours is served from the same customer\'s cache',
    'cap 2: 3rd paid lookup → REVIEW reassigned_check_unavailable with cap flag',
    'cap 5: 10 concurrent paid lookups → exactly 5 vendor calls',
    'TrustedForm add-on charged only when the check ran',
  ]) {
    console.log(`  skip ${label} (file mode has no Postgres lookup cache or org caps)`);
  }
  console.log(`\npaid-lookups: 0/0 checks passed (skipped in file mode)`);
  process.exit(0);
}

// Pre-screen a number with a shield-profile check (no paid vendor call): reject numbers the
// dev mocks would block for unrelated reasons (litigator/disconnected) so the paid-lookup
// assertions below observe the reassigned-number path, not an earlier ladder rung.
async function usablePhone() {
  const org = await mkOrg('PaidLookup Screen Org');
  try {
    for (let i = 0; i < 20; i += 1) {
      const phone = freshPhone();
      const r = await gate(org.api_key, phone, { profile: 'ai_outbound_shield' });
      if (r.status === 200 && r.body.decision !== 'DENY') return phone;
    }
  } finally { /* org is disposable */ }
  throw new Error('could not find a usable test phone number');
}

// ── a) first full_stack check on a number calls the mock once ──
{
  const phone = await usablePhone();
  const before = await rndCalls();
  const org = await mkOrg('PaidLookup Org A');
  const r = await gate(org.api_key, phone, { profile: 'full_stack' });
  const after = await rndCalls();
  ok(r.status === 200, 'a: full_stack check returned 200', r.body);
  ok(after - before === 1, 'a: first full_stack check called the mock RNDB exactly once', { before, after });
}

// ── b) second check within 24 hours comes from the same customer's cache ──
{
  const phone = await usablePhone();
  const org = await mkOrg('PaidLookup Org B');
  const before = await rndCalls();
  const first = await gate(org.api_key, phone, { profile: 'full_stack' });
  const mid = await rndCalls();
  ok(mid - before === 1, 'b: first check called the vendor once', { before, mid });
  const second = await gate(org.api_key, phone, { profile: 'full_stack' });
  const after = await rndCalls();
  ok(after === mid, 'b: second check within 24 hours did NOT call the vendor again', { mid, after });
  ok(second.body?.checks?.reassigned?.from_cache === true, 'b: checks.reassigned shows from_cache', second.body?.checks?.reassigned);
  ok(Array.isArray(second.body?.data_sources) && second.body.data_sources.some((s) => s.id === 'fcc_rndb_cache'),
    'b: data_sources receipt shows the cached source', second.body?.data_sources);
  ok(typeof second.body?.checks?.reassigned?.cached_at === 'string' && second.body?.checks?.reassigned?.cache_age_days !== undefined,
    'b: receipt carries the cache age', second.body?.checks?.reassigned);
  ok(first.body?.data_sources?.some((s) => s.id === 'fcc_rndb') && !first.body?.data_sources?.some((s) => s.id === 'fcc_rndb_cache'),
    'b: the live check did not claim a cache source', first.body?.data_sources);
  const other = await mkOrg('PaidLookup Org B2');
  const third = await gate(other.api_key, phone, { profile: 'full_stack' });
  const afterOther = await rndCalls();
  ok(afterOther - after === 1 && third.body?.checks?.reassigned?.from_cache !== true,
    'b: another customer checking the same number gets its own live lookup, not the cache', { after, afterOther, reassigned: third.body?.checks?.reassigned });
}

// ── c) cap 2 → the 3rd paid lookup fails closed with the cap flag ──
{
  const org = await mkOrg('PaidLookup Org C', 2);
  ok(org?.org?.id && org?.org?.paidLookupCap === 2, 'c: test org created with cap 2', org?.org);
  const before = await rndCalls();
  const r1 = await gate(org.api_key, await usablePhone(), { profile: 'full_stack' });
  const r2 = await gate(org.api_key, await usablePhone(), { profile: 'full_stack' });
  const mid = await rndCalls();
  ok(mid - before === 2, 'c: first two paid lookups called the vendor twice', { before, mid });
  const r3 = await gate(org.api_key, await usablePhone(), { profile: 'full_stack' });
  const after = await rndCalls();
  ok(after === mid, 'c: 3rd paid lookup did NOT call the vendor', { mid, after });
  ok(r3.body?.decision === 'REVIEW' && r3.body?.reason === 'RNDB_UNAVAILABLE',
    'c: 3rd lookup → REVIEW reassigned_check_unavailable (fail-closed)', { decision: r3.body?.decision, reason: r3.body?.reason });
  ok(r3.body?.checks?.reassigned?.cap_hit === true, 'c: checks.reassigned.cap_hit is set', r3.body?.checks?.reassigned);
  ok(r3.body?.checks?.reassigned?.cap === 2, 'c: checks.reassigned shows the cap', r3.body?.checks?.reassigned);
  const me = await req('/api/billing/me', { headers: { Authorization: `Bearer ${org.api_key}` } });
  ok(me.body?.paid_lookups?.cap === 2 && me.body?.paid_lookups?.used?.rnd === 2,
    'c: billing/me shows this month usage 2 of cap 2', me.body?.paid_lookups);
}

// ── d) 10 concurrent paid lookups with cap 5 → exactly 5 vendor calls ──
{
  const org = await mkOrg('PaidLookup Org D', 5);
  const phones = [];
  for (let i = 0; i < 10; i += 1) phones.push(await usablePhone());
  const before = await rndCalls();
  const responses = await Promise.all(phones.map((p) => gate(org.api_key, p, { profile: 'full_stack' })));
  const after = await rndCalls();
  ok(responses.every((r) => r.status === 200), 'd: all 10 concurrent checks answered 200', responses.map((r) => r.status));
  ok(after - before === 5, 'd: exactly 5 vendor calls for 10 concurrent lookups with cap 5', { before, after });
  const capped = responses.filter((r) => r.body?.checks?.reassigned?.cap_hit === true);
  ok(capped.length === 5, 'd: exactly 5 responses carry the cap flag', capped.length);
  ok(capped.every((r) => r.body.decision === 'REVIEW' && r.body.reason === 'RNDB_UNAVAILABLE'),
    'd: every capped response is REVIEW reassigned_check_unavailable', capped.map((r) => r.body?.reason));
}

// ── e) TrustedForm add-on charged only when the check ran ──
{
  const org = await mkOrg('PaidLookup Org E');
  const key = org.api_key;
  // Read the add-on price from the product (single source: lib/credits.ts via the usage endpoint).
  const usage = await req('/api/v1/account/usage', { headers: { Authorization: `Bearer ${key}` } });
  const TF = usage.body?.meters?.metered_addons?.trustedform_verify;
  ok(typeof TF === 'number' && TF > 0, 'e: usage endpoint exposes ADDON_CREDITS.trustedform_verify', usage.body?.meters);

  const c0 = await credits(key);
  const verified = await gate(key, await usablePhone(), { profile: 'full_stack', consent: { declared: true, type: 'express_written', trustedform_cert_url: `https://cert.trustedform.com/${uid('cert')}` } });
  const c1 = await credits(key);
  ok(verified.body?.checks?.consent?.trustedform?.status === 'verified', 'e: cert verified against the mock', verified.body?.checks?.consent?.trustedform);
  ok(c0 - c1 === 5 + TF, 'e: verified cert → full_stack 5 + TrustedForm add-on', { c0, c1, tf: TF });
  const errored = await gate(key, await usablePhone(), { profile: 'full_stack', consent: { declared: true, type: 'express_written', trustedform_cert_url: `https://cert.trustedform.com/${uid('err')}` } });
  const c2 = await credits(key);
  ok(errored.body?.checks?.consent?.trustedform?.status === 'error', 'e: vendor error → status error', errored.body?.checks?.consent?.trustedform);
  ok(c1 - c2 === 5, 'e: error cert → base full_stack only, no add-on', { c1, c2 });

  const skipped = await gate(key, await usablePhone(), { profile: 'ai_outbound_shield', consent: { declared: true, type: 'express_written', trustedform_cert_url: `https://cert.trustedform.com/${uid('cert')}` } });
  const c3 = await credits(key);
  ok(skipped.body?.checks?.consent?.trustedform?.status === 'skipped', 'e: shield profile → cert check skipped', skipped.body?.checks?.consent?.trustedform);
  ok(c2 - c3 === 1, 'e: skipped cert check → shield 1 credit, no add-on', { c2, c3 });
}

console.log(`\npaid-lookups: ${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
