// Cron auth: every /api/cron/* route accepts Vercel Cron (GET + Authorization: Bearer
// $CRON_SECRET) and other schedulers (POST + x-cron-secret), and refuses everything else.
const BASE = process.env.BASE_URL || 'http://localhost:3200';
const SECRET = process.env.CRON_SECRET;
let failures = 0;
let checks = 0;
function ok(cond, label, extra) {
  checks += 1;
  if (cond) console.log(`  ok   ${label}`);
  else { failures += 1; console.log(`  FAIL ${label}${extra !== undefined ? ' → ' + JSON.stringify(extra) : ''}`); }
}
async function hit(path, method, headers = {}) {
  const r = await fetch(BASE + path, { method, headers, signal: AbortSignal.timeout(120000) });
  return r.status;
}

if (!SECRET) { console.log('FAIL CRON_SECRET not set for the test server'); process.exit(1); }
console.log('== cron auth');
for (const route of ['/api/cron/digest', '/api/cron/sync-registries', '/api/cron/bulk-worker', '/api/cron/dnc-cleanup']) {
  ok(await hit(route, 'GET') === 401, `${route}: GET without a secret → 401`);
  ok(await hit(route, 'POST') === 401, `${route}: POST without a secret → 401`);
  ok(await hit(route, 'GET', { Authorization: 'Bearer wrong' }) === 401, `${route}: wrong Bearer → 401`);
  ok(await hit(route, 'POST', { 'x-cron-secret': 'wrong' }) === 401, `${route}: wrong x-cron-secret → 401`);
  // Authorized calls may legitimately answer 503 (e.g. no database in file mode); they must not be refused.
  const viaVercel = await hit(route, 'GET', { Authorization: `Bearer ${SECRET}` });
  ok(viaVercel !== 401 && viaVercel !== 405, `${route}: Vercel Cron GET + Bearer is accepted`, viaVercel);
  const viaHeader = await hit(route, 'POST', { 'x-cron-secret': SECRET });
  ok(viaHeader !== 401 && viaHeader !== 405, `${route}: POST + x-cron-secret is accepted`, viaHeader);
}
console.log(`\ncron auth: ${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
