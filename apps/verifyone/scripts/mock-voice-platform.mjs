import http from 'node:http';

let sequence = 0;
const calls = [];
const checkouts = [];
const ghlCalls = [];
const rndCalls = [];
const trustedFormCalls = [];
const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (req.method === 'GET' && req.url === '/__calls') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ calls }));
  }
  // Mock reassigned-number provider (RNDB_API_URL points here in tests, e.g. http://localhost:3999/rnd).
  // Same request/response shape lib/rndb.ts expects from the generic provider:
  //   GET {url}?phone={e164}  Authorization: Bearer {key}
  //   -> { reassigned: boolean, last_reassigned_date?: 'YYYY-MM-DD' }
  if (req.method === 'GET' && req.url.startsWith('/rnd')) {
    const phone = new URL(req.url, 'http://mock.local').searchParams.get('phone') ?? null;
    rndCalls.push({ phone, authorization_last4: (req.headers.authorization || '').slice(-4) });
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ reassigned: false, last_reassigned_date: '2025-01-01' }));
  }
  if (req.method === 'GET' && req.url === '/__rnd_calls') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ calls: rndCalls.length, rndCalls }));
  }
  // Mock TrustedForm certificate verification (TRUSTEDFORM_API_URL points here in tests).
  // lib/trustedform.ts calls GET {base}/certificates/{id} with a Bearer key; cert ids
  // starting with "err" answer 500 so tests can exercise the vendor-error path.
  const tfMatch = req.method === 'GET' ? req.url.match(/^\/certificates\/([^/?]+)/) : null;
  if (tfMatch) {
    const certId = decodeURIComponent(tfMatch[1]);
    trustedFormCalls.push({ cert_id: certId, authorization_last4: (req.headers.authorization || '').slice(-4) });
    if (certId.startsWith('err')) {
      res.writeHead(500, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'mock_trustedform_error' }));
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({
      id: certId,
      fingerprint: { captured_at: '2026-11-01T18:22:00Z' },
      check_url: `https://checks.mock/${certId}`,
    }));
  }
  if (req.method === 'GET' && req.url === '/__tf_calls') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ calls: trustedFormCalls.length, trustedFormCalls }));
  }
  // Mock GoHighLevel API v2 (GHL_API_BASE points here in tests, e.g. http://localhost:3999/ghl).
  // Contact ids starting with "fail" answer 500 so tests can exercise a failed write-back.
  const ghl = req.url.match(/^\/ghl\/contacts\/([^/?]+)\/(tags|notes)$/);
  if (ghl && (req.method === 'POST' || req.method === 'DELETE')) {
    const contactId = decodeURIComponent(ghl[1]);
    ghlCalls.push({
      method: req.method, contactId, kind: ghl[2],
      version: req.headers.version || null,
      authorization_last4: (req.headers.authorization || '').slice(-4),
      body: (() => { try { return JSON.parse(raw); } catch { return null; } })(),
    });
    res.writeHead(contactId.startsWith('fail') ? 500 : 200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(contactId.startsWith('fail') ? { error: 'mock_ghl_error' } : { ok: true }));
  }
  if (req.method === 'GET' && req.url === '/__ghl') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ calls: ghlCalls }));
  }
  // Mock Dodo Payments checkout (DODO_API_BASE points here in tests).
  if (req.method === 'GET' && req.url === '/__checkouts') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ checkouts }));
  }
  if (req.method === 'POST' && req.url === '/checkouts') {
    const body = (() => { try { return JSON.parse(raw); } catch { return null; } })();
    checkouts.push({ authorization_last4: (req.headers.authorization || '').slice(-4), body });
    const id = `cks_mock_${checkouts.length}`;
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ session_id: id, checkout_url: `https://checkout.mock/${id}` }));
  }
  const platform = req.url === '/call' ? 'vapi' : req.url === '/v2/create-phone-call' ? 'retell' : null;
  if (req.method !== 'POST' || !platform) {
    res.writeHead(404, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: 'not_found' }));
  }
  const authorization = req.headers.authorization || '';
  calls.push({
    platform,
    authorization_last4: authorization.slice(-4),
    body: (() => { try { return JSON.parse(raw); } catch { return null; } })(),
  });
  sequence += 1;
  const id = `mock_call_${sequence}`;
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(platform === 'vapi' ? { id } : { call_id: id }));
});

server.listen(Number(process.env.PORT || 3999), '127.0.0.1', () => {
  console.log(`Mock voice platform listening on ${server.address().port}`);
});
