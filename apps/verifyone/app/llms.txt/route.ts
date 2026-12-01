// /llms.txt — the file AI agents and crawlers read to understand this site.
import { NextResponse } from 'next/server';

export async function GET() {
  const txt = `# VerifyOne

> Pre-action compliance gate for AI calling and messaging agents.
> Before an agent dials or sends, it calls VerifyOne. One POST runs the enabled
> checks — optional litigator scrub (when enabled on your account), per-owner FTC DNC,
> reassigned-number risk, consent, calling hours — and returns an auditable decision
> plus a tamper-evident evidence_id. The agent must respect the decision.

## Product contract
ALLOW | DENY, with a machine-readable reason code and an evidence_id.
A native "review" state is on the roadmap; until it ships the gate is binary
and fails closed. The legacy decision_legacy field maps to allow | review | block.

## Primary contract (live v1)
POST /api/v1/gate/phone
Body: {"phone":"+14155550123","channel":"voice","consent":{"declared":false,"type":"none"},"profile":"ai_outbound_shield"}
Response: {"decision":"ALLOW|DENY","reason":"PASS|LITIGATOR_TRAP|DNC_NATIONAL_VIOLATION|REASSIGNED_NUMBER|QUIET_HOURS|...","evidence_id":"ev_...","risk_score":0-100}

Dial ONLY on decision:"ALLOW". Timeout = DENY (fail closed).
Decision mapping and full reference: /docs#decision-values

## Bundled metering (launch)
profile ai_outbound_shield (default): 1 bundled credit = validity + your uploaded FTC DNC + consent + calling hours (+ litigator scrub when enabled on your account; sub-100ms target).
profile full_stack: 5 credits, adds live carrier/line-type status (Telnyx) and the reassigned-number check.

## Voice platform workflows
Vapi outbound: POST /api/v1/gate/phone first; call POST https://api.vapi.ai/call only on ALLOW.
Retell outbound: POST /api/v1/gate/phone first; call POST https://api.retellai.com/v2/create-phone-call only on ALLOW.
Dial-through (VerifyOne places outbound calls) is coming soon.
Inbound screening webhooks (beta): POST /api/webhooks/vapi?assistant_id=... for Vapi assistant-request;
POST /api/webhooks/retell for Retell call_inbound. They reject invalid numbers and flag matches in the loaded litigator list;
Inbound screening (beta) rejects invalid numbers, blocks numbers on the authenticated caller's internal suppression list, and flags matches in the loaded litigator list; outbound DNC/consent rules are not applied. These do not gate outbound dials.
Other platforms: integrate via REST, MCP where supported, or a custom function.

## MCP
POST /api/mcp — tools: verifyone_pre_dial_gate (alias of check_call_allowed),
check_email_safety, validate_phone, verify_email, ip_lookup, bulk_verify, get_account.
Agent prompt rule: before any outbound call or message, call verifyone_pre_dial_gate.
block → do not proceed. review → pause or transfer to a human. allow → proceed and
store the evidence_id. (Live responses use ALLOW | DENY today.)

## Data sources (credibility)
- FTC National DNC: customer-uploaded area-code lists in Postgres (downloaded under your own FTC SAN, refreshed at least every 31 days)
- Litigator list: optional (.data/litigators.txt vendor export when enabled; otherwise reported as not_checked)
- Reassigned numbers: FCC RNDB pattern (requires loaded data file; otherwise reported unavailable)
- Live carrier/HLR: Telnyx Number Lookup (optional, full_stack profile only)
- Live receipts: GET /api/v1/registry-health or /status

## Docs
/docs          — full API documentation (quickstart, decisions, fail-safe policy, MCP, credits)
/for-agents    — agency guide (workspaces, suppression, evidence exports)
/for-platforms — explore platform integration and partnership pilots; none are currently signed
/pricing       — plans and credits
/security      — data handling and subprocessors
/status        — endpoint status and data-source receipts
/llms.txt      — this file
`;
  return new NextResponse(txt, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
