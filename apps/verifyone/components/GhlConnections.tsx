'use client';
import { useState } from 'react';

type Connection = { id: string; name: string; location_id: string; token_last4: string; last_event_at: string | null; created_at: string };

const TAGS = ['verifyone-allow', 'verifyone-review', 'verifyone-deny'];

export default function GhlConnections({ initialConnections, isAdmin }: { initialConnections: Connection[]; isAdmin: boolean }) {
  const [connections, setConnections] = useState(initialConnections);
  const [name, setName] = useState('');
  const [locationId, setLocationId] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);

  async function refresh() {
    const res = await fetch('/api/dashboard/integrations/ghl/connections');
    if (res.ok) setConnections((await res.json()).connections ?? []);
  }

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreated(null);
    setBusy(true);
    try {
      const res = await fetch('/api/dashboard/integrations/ghl/connections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, location_id: locationId, private_token: token }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.message || data.error || `Request failed (${res.status})`); return; }
      setCreated({ name: data.connection.name, url: data.webhook_url });
      setCopied(false);
      setName(''); setLocationId(''); setToken('');
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!confirm('Disconnect this sub-account? Its webhook URL stops working immediately.')) return;
    const res = await fetch(`/api/dashboard/integrations/ghl/connections/${id}`, { method: 'DELETE' });
    if (res.ok) await refresh();
  }

  return (
    <div className="space-y-8">
      <div className="dp-card p-6 space-y-3 text-sm text-ink-secondary leading-relaxed">
        <h2 className="text-base font-bold text-ink font-display">How it works</h2>
        <ol className="list-decimal pl-5 space-y-1">
          <li>Connect each client sub-account below. You get a private webhook URL for it.</li>
          <li>In that sub-account, a workflow sends the contact to the URL with a <b>Webhook</b> action before any AI call.</li>
          <li>VerifyOne checks the call and tags the contact <code className="font-mono text-xs">{TAGS.join(' / ')}</code>, with a note holding the reason and evidence ID.</li>
          <li>A second workflow starts on <b>Contact Tag Added: verifyone-allow</b> and places the call. No allow tag, no call.</li>
        </ol>
        <p className="text-xs">
          Optional Custom Data on the Webhook action: <code className="font-mono">consent_type</code> (express_written, ebr or none),{' '}
          <code className="font-mono">trustedform_cert_url</code>, <code className="font-mono">profile</code> (full_stack). Without consent_type the
          contact is treated as having no consent, so AI calls to mobile numbers are denied.
        </p>
      </div>

      {isAdmin ? (
        <form onSubmit={connect} className="dp-card p-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <h2 className="sm:col-span-2 text-base font-bold text-ink font-display">Connect a sub-account</h2>
          <label className="text-xs text-ink-secondary space-y-1">
            <span>Client name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} className="w-full rounded-lg border border-rule bg-panel px-3 py-2 text-sm text-ink" />
          </label>
          <label className="text-xs text-ink-secondary space-y-1">
            <span>Location ID (Settings → Business Profile)</span>
            <input value={locationId} onChange={(e) => setLocationId(e.target.value)} required className="w-full rounded-lg border border-rule bg-panel px-3 py-2 text-sm font-mono text-ink" />
          </label>
          <label className="sm:col-span-2 text-xs text-ink-secondary space-y-1">
            <span>Private Integration token (Settings → Private Integrations, with contacts write access)</span>
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)} required autoComplete="off" className="w-full rounded-lg border border-rule bg-panel px-3 py-2 text-sm font-mono text-ink" />
          </label>
          <div className="sm:col-span-2 flex items-center gap-3">
            <button type="submit" disabled={busy} className="dp-btn-primary px-4 py-2 rounded-lg text-sm font-semibold">
              {busy ? 'Connecting…' : 'Connect'}
            </button>
            {error && <p className="text-xs text-red-700" role="alert">{error}</p>}
          </div>
        </form>
      ) : (
        <p className="text-xs text-ink-secondary">Only organization admins can connect or disconnect sub-accounts.</p>
      )}

      {created && (
        <div className="dp-card p-6 space-y-2 border-accent/40" role="status">
          <h2 className="text-base font-bold text-ink font-display">Webhook URL for {created.name}</h2>
          <p className="text-xs text-ink-secondary">Shown once. Paste it into the Webhook action of that sub-account&apos;s workflow. Reconnecting creates a new URL and stops the old one.</p>
          <div className="flex gap-2 items-center">
            <code className="flex-1 break-all rounded-lg border border-rule bg-ground-muted px-3 py-2 text-xs font-mono text-ink">{created.url}</code>
            <button type="button" onClick={() => { navigator.clipboard?.writeText(created.url); setCopied(true); }} className="text-xs px-3 py-2 rounded-lg border border-rule bg-panel text-ink">
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}

      <div className="dp-card overflow-hidden">
        <div className="px-6 py-4 border-b border-rule">
          <h2 className="text-base font-bold text-ink font-display">Connected sub-accounts ({connections.length})</h2>
        </div>
        {connections.length === 0 ? (
          <div className="p-6 text-sm text-ink-secondary">No sub-accounts connected yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-ground-muted text-left text-xs text-ink-secondary font-mono uppercase">
                <tr>
                  <th className="px-6 py-3">Client</th>
                  <th className="px-6 py-3">Location ID</th>
                  <th className="px-6 py-3">Token</th>
                  <th className="px-6 py-3">Last check</th>
                  {isAdmin && <th className="px-6 py-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {connections.map((c) => (
                  <tr key={c.id}>
                    <td className="px-6 py-3 text-ink font-medium">{c.name}</td>
                    <td className="px-6 py-3 font-mono text-xs text-ink-secondary">{c.location_id}</td>
                    <td className="px-6 py-3 font-mono text-xs text-ink-secondary">…{c.token_last4}</td>
                    <td className="px-6 py-3 font-mono text-xs text-ink-secondary">{c.last_event_at ? c.last_event_at.slice(0, 16).replace('T', ' ') : 'never'}</td>
                    {isAdmin && (
                      <td className="px-6 py-3 text-right">
                        <button type="button" onClick={() => remove(c.id)} className="text-xs text-red-700 hover:underline font-mono">Disconnect</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
