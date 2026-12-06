# GoHighLevel: gate every AI call from a GHL workflow

> **Status:** built and tested against a mock GHL API (`scripts/test-ghl.mjs`).
> **Not yet run against a live GHL sub-account.** Do that (see "Live check" below)
> before advertising it.

## Why it works this way

A GHL workflow can't branch on a webhook's HTTP response. The free **Webhook**
action only sends data out. The premium Custom Webhook can save the response for
logs, but HighLevel's docs don't say later steps can use it. So VerifyOne answers
**on the contact itself**:

```
Workflow 1  "VerifyOne check"
  trigger: (your choice: new lead, tag "ai-call-queued", form submitted, ...)
  action:  Webhook → POST https://app.verifyone.io/api/integrations/ghl/webhook/<id>?secret=<secret>

VerifyOne: runs the pre-dial gate, charges credits, then on the contact
  removes  verifyone-allow / verifyone-review / verifyone-deny
  adds     exactly one of them
  adds a note: decision, reason, evidence ID, time

Workflow 2  "AI call"
  trigger: Contact Tag Added = verifyone-allow
  action:  your AI call step (Vapi / Retell / Bland / GHL Voice AI)
```

**Fail-closed:** if VerifyOne can't check the call or can't write to GHL, no
`verifyone-allow` tag appears, so Workflow 2 never dials.

## Setup per client sub-account (about 5 minutes)

1. **In GHL (the client's sub-account):** Settings → Private Integrations → create
   one with **contacts write** access. Copy the token. Copy the **Location ID**
   from Settings → Business Profile.
2. **In VerifyOne:** Dashboard → GoHighLevel → *Connect a sub-account* (name,
   Location ID, token). Copy the webhook URL. It's shown **once**; reconnecting
   creates a new URL and disables the old one.
   API alternative: `POST /api/v1/integrations/ghl/connections`
   `{ "name", "location_id", "private_token" }` with an organization API key.
3. **In GHL:** paste the URL into Workflow 1's Webhook action. Optional
   **Custom Data** keys:

   | Key | Value | Effect |
   |---|---|---|
   | `consent_type` | `express_written`, `ebr` or `none` (map from a contact field) | Without it the contact is treated as **no consent**, so AI calls to mobile or VoIP numbers are denied (FCC AI-voice rule). |
   | `trustedform_cert_url` | TrustedForm certificate URL | Verified on `full_stack` (extra credits). |
   | `profile` | `full_stack` | Live line-type and reassigned-number checks (5 credits instead of 1). |

4. Publish both workflows.

Credits: same as the API (1 per shield check, 5 per full_stack check). A GHL retry
of the same contact within 10 minutes reuses the first decision and isn't charged
again. A contact with no valid phone gets `verifyone-deny` and isn't charged. If
the balance is too low, the contact gets `verifyone-review` and a note saying so.

## Building the shareable snapshot (agency, once)

Build it in a template sub-account, then share it from Agency → Account Snapshots.

1. **Tags:** create `verifyone-allow`, `verifyone-review`, `verifyone-deny`.
2. **Custom field:** `Voice consent type` (dropdown: express_written / ebr / none).
   Fill it from your lead forms.
3. **Workflow 1 "VerifyOne check":** trigger of your choice → Webhook action. URL:
   leave a placeholder such as `PASTE-VERIFYONE-URL-HERE`, because each sub-account
   gets its own URL. Custom Data: `consent_type` = the custom field above.
4. **Workflow 2 "AI call":** trigger *Contact Tag Added* = `verifyone-allow` → AI call.
5. **Workflow 3 "Needs review" (optional):** trigger *Contact Tag Added* =
   `verifyone-review` → internal notification or task.
6. Create the snapshot and its share link.

After importing, the agency does the 5-minute setup above per sub-account and
replaces the URL placeholder. (Not verified: whether the Webhook URL field accepts
a Custom Value, which would let the URL live in one place per sub-account.)

## Live check before launch

On a real sub-account with a test contact whose phone you own:
- Run Workflow 1 and confirm the tag and note appear, and that Workflow 2 fires
  only on `verifyone-allow`.
- Check the payload field names GHL actually sends. The parser accepts
  `contact_id`/`contactId`/`id`, `phone`, `location.id`, and Custom Data at the
  top level or under `customData`; adjust `parseGhlPayload` if GHL differs.
- Confirm the Private Integration scope name for writing tags and notes.
