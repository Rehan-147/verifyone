// Per-owner FTC DNC lists in Postgres + optional litigator check.
const base = (process.env.BASE_URL || 'http://localhost:3200').replace(/\/$/, '');
const dbMode = process.env.DB_MODE === '1';

if (!dbMode) {
  console.log('SKIP test-dnc (requires DB_MODE=1 / Postgres)');
  process.exit(0);
}

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

async function readJson(res) {
  return res.json().catch(() => ({}));
}

async function createOrg(name) {
  const res = await fetch(`${base}/api/test/orgs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  const body = await readJson(res);
  if (res.status !== 201 || !body.api_key) {
    throw new Error(`createOrg failed (${res.status}): ${JSON.stringify(body)}`);
  }
  return body;
}

const daytime = '2026-11-16T17:00:00Z';
const orgA = await createOrg('DNC Org A');
const orgB = await createOrg('DNC Org B');
const keyA = orgA.api_key;
const keyB = orgB.api_key;

// ── 1. Upload 415 list containing +14155550123 and commit ─────────────────────
const start1 = await fetch(`${base}/api/v1/dnc/lists/start`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ area_code: '415', expected_count: 1 }),
});
const start1Body = await readJson(start1);
check('start 415 upload → 201', start1.status === 201 && !!start1Body.list_id, `status=${start1.status}`);
const listId1 = start1Body.list_id;

const chunk1 = await fetch(`${base}/api/v1/dnc/lists/${listId1}/chunk`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ numbers: ['+14155550123'] }),
});
check('chunk 415 upload → 200', chunk1.status === 200, `status=${chunk1.status}`);

const commit1 = await fetch(`${base}/api/v1/dnc/lists/${listId1}/commit`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}` },
});
check('commit 415 upload → 200', commit1.status === 200, `status=${commit1.status}`);

// ── 2. +14155550123 without consent → DENY DNC_NATIONAL_VIOLATION ─────────────
const gHit = await readJson(await fetch(`${base}/api/v1/gate/phone`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ phone: '+14155550123', consent: { declared: false, type: 'none' }, debug_now: daytime }),
}));
check(
  'listed 415 number without consent → DENY DNC_NATIONAL_VIOLATION',
  gHit.decision === 'DENY' && gHit.reason === 'DNC_NATIONAL_VIOLATION' && gHit.checks?.dnc?.listed === true,
  `decision=${gHit.decision} reason=${gHit.reason}`,
);

// ── 3. Litigator off → checks.litigator.status === 'not_checked' ──────────────
check(
  'litigator off → checks.litigator.status is not_checked and hit=false',
  gHit.checks?.litigator?.status === 'not_checked' && gHit.checks?.litigator?.hit === false,
  JSON.stringify(gHit.checks?.litigator),
);

const rh = await readJson(await fetch(`${base}/api/v1/registry-health`));
check('registry-health reports litigator not checked', rh.litigator === 'not checked' && rh.health?.litigator?.status === 'not_checked');

// ── 4. Another 415 number → not a DNC block ───────────────────────────────────
const gClear = await readJson(await fetch(`${base}/api/v1/gate/phone`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ phone: '+14155550199', consent: { declared: true, type: 'express_written' }, debug_now: daytime }),
}));
check(
  'unlisted 415 number → ALLOW (not a DNC block)',
  gClear.decision === 'ALLOW' && gClear.checks?.dnc?.listed === false && gClear.checks?.dnc?.status === 'checked',
  `decision=${gClear.decision} reason=${gClear.reason}`,
);

// ── 5. 212 number (not uploaded) → DENY DNC_AREA_CODE_NOT_LOADED ──────────────
const gMissingAc = await readJson(await fetch(`${base}/api/v1/gate/phone`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ phone: '+12125550100', consent: { declared: true, type: 'express_written' }, debug_now: daytime }),
}));
check(
  'unloaded 212 area code → DENY DNC_AREA_CODE_NOT_LOADED',
  gMissingAc.decision === 'DENY' && gMissingAc.reason === 'DNC_AREA_CODE_NOT_LOADED',
  `decision=${gMissingAc.decision} reason=${gMissingAc.reason}`,
);

// ── 6. Chunk with a 212 number into a 415 list → 400 ──────────────────────────
const startBadChunk = await readJson(await fetch(`${base}/api/v1/dnc/lists/start`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ area_code: '415' }),
}));
const badChunkRes = await fetch(`${base}/api/v1/dnc/lists/${startBadChunk.list_id}/chunk`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ numbers: ['+14155550111', '+12125550111'] }),
});
check('chunk with 212 number into 415 list → 400', badChunkRes.status === 400, `status=${badChunkRes.status}`);

// ── 7. Commit count mismatch → 400 and list not active ────────────────────────
const startMismatch = await readJson(await fetch(`${base}/api/v1/dnc/lists/start`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ area_code: '415', expected_count: 5 }),
}));
await fetch(`${base}/api/v1/dnc/lists/${startMismatch.list_id}/chunk`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ numbers: ['+14155550222'] }),
});
const commitMismatch = await fetch(`${base}/api/v1/dnc/lists/${startMismatch.list_id}/commit`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}` },
});
const listsAfterMismatch = await readJson(await fetch(`${base}/api/v1/dnc/lists`, {
  headers: { Authorization: `Bearer ${keyA}` },
}));
check(
  'commit count mismatch → 400 and failed list not active',
  commitMismatch.status === 400 && !(listsAfterMismatch.lists ?? []).some((l) => l.id === startMismatch.list_id),
  `status=${commitMismatch.status}`,
);

// ── 8. Re-upload 415 replaces old list atomically (old numbers gone) ──────────
const start2 = await readJson(await fetch(`${base}/api/v1/dnc/lists/start`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ area_code: '415', expected_count: 1 }),
}));
await fetch(`${base}/api/v1/dnc/lists/${start2.list_id}/chunk`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ numbers: ['+14155550456'] }),
});
const commit2 = await fetch(`${base}/api/v1/dnc/lists/${start2.list_id}/commit`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}` },
});
check('re-upload commit → 200', commit2.status === 200, `status=${commit2.status}`);

const gOldRemoved = await readJson(await fetch(`${base}/api/v1/gate/phone`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ phone: '+14155550123', consent: { declared: true, type: 'express_written' }, debug_now: daytime }),
}));
const gNewListed = await readJson(await fetch(`${base}/api/v1/gate/phone`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ phone: '+14155550456', consent: { declared: false, type: 'none' }, debug_now: daytime }),
}));
check(
  're-upload replaced old list atomically (old number gone, new number listed)',
  gOldRemoved.decision === 'ALLOW' && gOldRemoved.checks?.dnc?.listed === false && gNewListed.reason === 'DNC_NATIONAL_VIOLATION',
  `old=${gOldRemoved.decision} new=${gNewListed.reason}`,
);

// ── 9. Org B cannot see or use Org A's list ───────────────────────────────────
const startB = await readJson(await fetch(`${base}/api/v1/dnc/lists/start`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyB}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ area_code: '305', expected_count: 1 }),
}));
await fetch(`${base}/api/v1/dnc/lists/${startB.list_id}/chunk`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyB}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ numbers: ['+13055550111'] }),
});
await fetch(`${base}/api/v1/dnc/lists/${startB.list_id}/commit`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyB}` },
});
const listsB = await readJson(await fetch(`${base}/api/v1/dnc/lists`, {
  headers: { Authorization: `Bearer ${keyB}` },
}));
const gOrgB415 = await readJson(await fetch(`${base}/api/v1/gate/phone`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyB}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ phone: '+14155550456', consent: { declared: true, type: 'express_written' }, debug_now: daytime }),
}));
check(
  'Org B cannot see or use Org A 415 list',
  !(listsB.lists ?? []).some((l) => l.area_code === '415') && gOrgB415.reason === 'DNC_AREA_CODE_NOT_LOADED',
  `orgB_415_reason=${gOrgB415.reason}`,
);

// ── 10. Backdate fileDate to 32 days → DENY DNC_DATA_STALE ────────────────────
const bdRes = await fetch(`${base}/api/test/dnc`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'backdate', area_code: '415', days: 32 }),
});
if (bdRes.status !== 200) {
  throw new Error(`Test hook POST /api/test/dnc failed (${bdRes.status})`);
}
const gStale = await readJson(await fetch(`${base}/api/v1/gate/phone`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ phone: '+14155550199', consent: { declared: true, type: 'express_written' }, debug_now: daytime }),
}));
check(
  '32-day-old 415 list → DENY DNC_DATA_STALE',
  gStale.decision === 'DENY' && gStale.reason === 'DNC_DATA_STALE',
  `decision=${gStale.decision} reason=${gStale.reason}`,
);

// ── 11. Delete 415 area code → removed ────────────────────────────────────────
const delRes = await fetch(`${base}/api/v1/dnc/lists/415`, {
  method: 'DELETE',
  headers: { Authorization: `Bearer ${keyA}` },
});
const listsAfterDel = await readJson(await fetch(`${base}/api/v1/dnc/lists`, {
  headers: { Authorization: `Bearer ${keyA}` },
}));
check(
  'DELETE /api/v1/dnc/lists/415 removes active list',
  delRes.status === 200 && (listsAfterDel.lists ?? []).length === 0,
  `status=${delRes.status} remaining=${(listsAfterDel.lists ?? []).length}`,
);

// ── 12. Full-size chunk: 50,000 numbers in one request (Postgres bind-parameter limits) ──
const authA = { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' };
const bigStart = await readJson(await fetch(`${base}/api/v1/dnc/lists/start`, {
  method: 'POST', headers: authA, body: JSON.stringify({ area_code: '628', expected_count: 50000 }),
}));
const bigNumbers = Array.from({ length: 50000 }, (_, i) => String(6282000000 + i));
const t0 = Date.now();
const bigChunk = await fetch(`${base}/api/v1/dnc/lists/${bigStart.list_id}/chunk`, {
  method: 'POST', headers: authA, body: JSON.stringify({ numbers: bigNumbers }),
});
const bigChunkBody = await readJson(bigChunk);
const bigMs = Date.now() - t0;
check('50,000-number chunk → 200, all inserted', bigChunk.status === 200 && bigChunkBody.record_count === 50000, `status=${bigChunk.status} records=${bigChunkBody.record_count} ms=${bigMs}`);
const bigCommit = await fetch(`${base}/api/v1/dnc/lists/${bigStart.list_id}/commit`, { method: 'POST', headers: { Authorization: `Bearer ${keyA}` } });
check('50,000-number list commits', bigCommit.status === 200, `status=${bigCommit.status}`);
const gBig = await readJson(await fetch(`${base}/api/v1/gate/phone`, {
  method: 'POST', headers: authA,
  body: JSON.stringify({ phone: '+16282049999', debug_now: daytime }),
}));
check('number deep in the 50k list → DENY DNC_NATIONAL_VIOLATION', gBig.decision === 'DENY' && gBig.reason === 'DNC_NATIONAL_VIOLATION', `decision=${gBig.decision} reason=${gBig.reason}`);

// ── 13. Two uploads of the same area code committed at the same moment → one active list ──
async function stagedList(num) {
  const s = await readJson(await fetch(`${base}/api/v1/dnc/lists/start`, { method: 'POST', headers: authA, body: JSON.stringify({ area_code: '510' }) }));
  await fetch(`${base}/api/v1/dnc/lists/${s.list_id}/chunk`, { method: 'POST', headers: authA, body: JSON.stringify({ numbers: [num] }) });
  return s.list_id;
}
const race1 = await stagedList('5102000001');
const race2 = await stagedList('5102000002');
const raceCommits = await Promise.all([race1, race2].map((id) => fetch(`${base}/api/v1/dnc/lists/${id}/commit`, { method: 'POST', headers: { Authorization: `Bearer ${keyA}` } })));
const listsAfterRace = await readJson(await fetch(`${base}/api/v1/dnc/lists`, { headers: { Authorization: `Bearer ${keyA}` } }));
const active510 = (listsAfterRace.lists ?? []).filter((l) => l.area_code === '510');
check('concurrent commits of 510 → exactly one active list', raceCommits.every((r) => r.status === 200) && active510.length === 1, `statuses=${raceCommits.map((r) => r.status)} active=${active510.length}`);

// ── 14. Canadian area code: the guidance points at the CRTC DNCL, not the FTC ──
const gCanada = await readJson(await fetch(`${base}/api/v1/gate/phone`, {
  method: 'POST', headers: authA,
  body: JSON.stringify({ phone: '+14165550123', consent: { declared: true, type: 'express_written' }, debug_now: daytime }),
}));
check('unloaded Canadian 416 → DENY DNC_AREA_CODE_NOT_LOADED with registry crtc_dncl',
  gCanada.decision === 'DENY' && gCanada.reason === 'DNC_AREA_CODE_NOT_LOADED' && gCanada.checks?.dnc?.registry === 'crtc_dncl'
    && /lnnte-dncl\.gc\.ca/.test(gCanada.checks?.dnc?.upload_from || ''),
  `decision=${gCanada.decision} reason=${gCanada.reason} dnc=${JSON.stringify(gCanada.checks?.dnc)}`);
check('unloaded US 212 points at the FTC', gMissingAc.checks?.dnc?.registry === 'ftc' && /donotcall\.gov/.test(gMissingAc.checks?.dnc?.upload_from || ''),
  JSON.stringify(gMissingAc.checks?.dnc));
const ca = await readJson(await fetch(`${base}/api/v1/dnc/lists/start`, { method: 'POST', headers: authA, body: JSON.stringify({ area_code: '416' }) }));
await fetch(`${base}/api/v1/dnc/lists/${ca.list_id}/chunk`, { method: 'POST', headers: authA, body: JSON.stringify({ numbers: ['4165550123'] }) });
await fetch(`${base}/api/v1/dnc/lists/${ca.list_id}/commit`, { method: 'POST', headers: { Authorization: `Bearer ${keyA}` } });
const gCanadaListed = await readJson(await fetch(`${base}/api/v1/gate/phone`, {
  method: 'POST', headers: authA, body: JSON.stringify({ phone: '+14165550123', debug_now: daytime }),
}));
check('uploaded 416 DNCL list is checked (source owner_crtc_dncl)',
  gCanadaListed.checks?.dnc?.status === 'checked' && gCanadaListed.checks?.dnc?.listed === true && gCanadaListed.checks?.dnc?.source === 'owner_crtc_dncl',
  JSON.stringify(gCanadaListed.checks?.dnc));
const listsWithCa = await readJson(await fetch(`${base}/api/v1/dnc/lists`, { headers: { Authorization: `Bearer ${keyA}` } }));
check('list API reports registry per area code',
  (listsWithCa.lists ?? []).some((l) => l.area_code === '416' && l.registry === 'crtc_dncl') && (listsWithCa.lists ?? []).some((l) => l.area_code === '415' && l.registry === 'ftc'),
  JSON.stringify((listsWithCa.lists ?? []).map((l) => [l.area_code, l.registry])));

// ── 15. Storage cleanup: abandoned uploads fail, dead lists lose their number rows ──
const cronSecret = process.env.CRON_SECRET;
const testHook = (body) => fetch(`${base}/api/test/dnc`, { method: 'POST', headers: authA, body: JSON.stringify(body) }).then(readJson);
const orgC = await createOrg('DNC Org C');
const authC = { Authorization: `Bearer ${orgC.api_key}`, 'Content-Type': 'application/json' };
const testHookC = (body) => fetch(`${base}/api/test/dnc`, { method: 'POST', headers: authC, body: JSON.stringify(body) }).then(readJson);
async function upload(auth, areaCode, numbers, commit = true) {
  const st = await readJson(await fetch(`${base}/api/v1/dnc/lists/start`, { method: 'POST', headers: auth, body: JSON.stringify({ area_code: areaCode }) }));
  await fetch(`${base}/api/v1/dnc/lists/${st.list_id}/chunk`, { method: 'POST', headers: auth, body: JSON.stringify({ numbers }) });
  if (commit) await fetch(`${base}/api/v1/dnc/lists/${st.list_id}/commit`, { method: 'POST', headers: { Authorization: auth.Authorization } });
  return st.list_id;
}
const oldList = await upload(authC, '718', ['7185550001', '7185550002']);
const newList = await upload(authC, '718', ['7185550003']);
const abandonedList = await upload(authC, '646', ['6465550001'], false);
const freshLoading = await upload(authA, '917', ['9175550001'], false);
check('setup: replaced list still holds its numbers', (await testHookC({ action: 'count_numbers', list_id: oldList })).count === 2);
await testHookC({ action: 'age_loading', hours: 25 });

check('CRON_SECRET is set for the test server', !!cronSecret);
const noAuth = await fetch(`${base}/api/cron/dnc-cleanup`);
check('cleanup cron without the secret → 401', noAuth.status === 401, `status=${noAuth.status}`);
const wrongAuth = await fetch(`${base}/api/cron/dnc-cleanup`, { headers: { Authorization: 'Bearer wrong' } });
check('cleanup cron with a wrong secret → 401', wrongAuth.status === 401, `status=${wrongAuth.status}`);
const cleanup = await fetch(`${base}/api/cron/dnc-cleanup`, { headers: { Authorization: `Bearer ${cronSecret}` } });
const cleanupBody = await readJson(cleanup);
check('cleanup cron (Vercel GET + Bearer) → 200', cleanup.status === 200 && cleanupBody.ok === true, `status=${cleanup.status} body=${JSON.stringify(cleanupBody)}`);
check('cleanup marked the abandoned upload failed', cleanupBody.abandoned_marked_failed >= 1, JSON.stringify(cleanupBody));
check('replaced list number rows deleted', (await testHookC({ action: 'count_numbers', list_id: oldList })).count === 0);
check('abandoned list number rows deleted', (await testHookC({ action: 'count_numbers', list_id: abandonedList })).count === 0);
check('active list number rows kept', (await testHookC({ action: 'count_numbers', list_id: newList })).count === 1);
check('a loading upload under 24 h old is untouched', (await testHook({ action: 'count_numbers', list_id: freshLoading })).count === 1);
const lateCommit = await fetch(`${base}/api/v1/dnc/lists/${abandonedList}/commit`, { method: 'POST', headers: { Authorization: authC.Authorization } });
check('committing an abandoned upload after cleanup → 409', lateCommit.status === 409, `status=${lateCommit.status}`);
const gAfterCleanup = await readJson(await fetch(`${base}/api/v1/gate/phone`, {
  method: 'POST', headers: authC, body: JSON.stringify({ phone: '+17185550003', debug_now: daytime }),
}));
check('gate still uses the active 718 list after cleanup', gAfterCleanup.checks?.dnc?.status === 'checked' && gAfterCleanup.checks?.dnc?.listed === true,
  JSON.stringify(gAfterCleanup.checks?.dnc));
const commitFresh = await fetch(`${base}/api/v1/dnc/lists/${freshLoading}/commit`, { method: 'POST', headers: { Authorization: `Bearer ${keyA}` } });
check('the fresh loading upload can still commit', commitFresh.status === 200, `status=${commitFresh.status}`);

const failed = checks.filter((c) => !c.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} DNC checks passed`);
process.exitCode = failed.length ? 1 : 0;
