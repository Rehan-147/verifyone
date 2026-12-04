'use client';

import { useState } from 'react';

export type DncListSummary = {
  id: string;
  area_code: string;
  status: string;
  file_date: string;
  expected_count: number | null;
  record_count: number;
  age_days: number;
  stale: boolean;
  created_at: string;
  activated_at: string | null;
};

const CHUNK_SIZE = 50_000;

function extractPhoneToken(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  const phoneShaped = trimmed.match(/(?:\+?1[\s.)-]*)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/);
  if (phoneShaped) return phoneShaped[0].replace(/[^0-9]/g, '').slice(-10);
  const digits = trimmed.replace(/[^0-9]/g, '');
  if (/^1?\d{10}$/.test(digits)) return digits.slice(-10);
  return null;
}

export default function DncManager({
  initialLists,
  isAdmin,
}: {
  initialLists: DncListSummary[];
  isAdmin: boolean;
}) {
  const [lists, setLists] = useState<DncListSummary[]>(initialLists);
  const [areaCode, setAreaCode] = useState('');
  const today = new Date().toISOString().slice(0, 10);
  const [fileDate, setFileDate] = useState(today);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ sent: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function refresh() {
    const res = await fetch('/api/dashboard/dnc/lists');
    if (res.ok) {
      const data = await res.json();
      setLists(data.lists ?? []);
    }
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const ac = areaCode.trim();
    if (!/^\d{3}$/.test(ac)) {
      setError('Enter a valid 3-digit area code.');
      return;
    }
    if (!file) {
      setError('Select a DNC file (.txt or .csv).');
      return;
    }
    setBusy(true);
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/);
      const unique = new Set<string>();
      for (const line of lines) {
        const tok = extractPhoneToken(line);
        if (!tok || tok.length !== 10) continue;
        if (tok.slice(0, 3) !== ac) {
          setError(`File contains a number from area code ${tok.slice(0, 3)}, expected ${ac}.`);
          setBusy(false);
          return;
        }
        unique.add(tok);
      }
      const numbers = Array.from(unique);
      if (numbers.length === 0) {
        setError('No valid 10-digit numbers found in the file.');
        setBusy(false);
        return;
      }

      setProgress({ sent: 0, total: numbers.length });
      const startRes = await fetch('/api/dashboard/dnc/lists/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          area_code: ac,
          file_date: new Date(`${fileDate}T00:00:00Z`).toISOString(),
          expected_count: numbers.length,
        }),
      });
      const startData = await startRes.json().catch(() => ({}));
      if (!startRes.ok) {
        setError(startData.message || startData.error || 'Failed to start upload.');
        setBusy(false);
        return;
      }
      const listId = startData.list_id as string;

      for (let i = 0; i < numbers.length; i += CHUNK_SIZE) {
        const chunk = numbers.slice(i, i + CHUNK_SIZE);
        const chunkRes = await fetch(`/api/dashboard/dnc/lists/${listId}/chunk`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ numbers: chunk }),
        });
        const chunkData = await chunkRes.json().catch(() => ({}));
        if (!chunkRes.ok) {
          setError(chunkData.message || chunkData.error || 'Chunk upload failed.');
          setBusy(false);
          return;
        }
        setProgress({ sent: Math.min(i + chunk.length, numbers.length), total: numbers.length });
      }

      const commitRes = await fetch(`/api/dashboard/dnc/lists/${listId}/commit`, { method: 'POST' });
      const commitData = await commitRes.json().catch(() => ({}));
      if (!commitRes.ok) {
        setError(commitData.message || commitData.error || 'Commit failed.');
        setBusy(false);
        return;
      }

      setNotice(`Uploaded ${numbers.length.toLocaleString()} numbers for area code ${ac}.`);
      setAreaCode('');
      setFile(null);
      await refresh();
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  async function handleDelete(ac: string) {
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/dashboard/dnc/lists/${ac}`, { method: 'DELETE' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.message || data.error || 'Delete failed.');
      return;
    }
    setNotice(`Removed area code ${ac}.`);
    await refresh();
  }

  function ageBadge(ageDays: number, stale: boolean) {
    if (stale || ageDays > 31) {
      return <span className="text-[11px] font-mono px-2 py-0.5 rounded-full border bg-red-500/10 text-red-700 border-red-500/30">Stale</span>;
    }
    if (ageDays > 25) {
      return <span className="text-[11px] font-mono px-2 py-0.5 rounded-full border bg-amber-500/10 text-amber-800 border-amber-500/30">Refresh soon</span>;
    }
    return <span className="text-[11px] font-mono px-2 py-0.5 rounded-full border bg-emerald-500/10 text-emerald-700 border-emerald-500/30">Active</span>;
  }

  return (
    <div className="space-y-8">
      <div className="dp-card p-6 space-y-4">
        <div>
          <h2 className="text-base font-bold text-ink font-display">Upload a DNC area-code file</h2>
          <p className="text-xs text-ink-secondary mt-1">
            US area codes: download from <code className="font-mono">telemarketing.donotcall.gov</code> with your own
            subscription (SAN). Canadian area codes: download from your CRTC National DNCL subscription
            (<code className="font-mono">lnnte-dncl.gc.ca</code>). One area code per file; lists must be refreshed at
            least every 31 days.
          </p>
        </div>

        {!isAdmin ? (
          <p className="text-xs text-ink-secondary">Only organization admins can upload or remove FTC DNC lists.</p>
        ) : (
          <form onSubmit={handleUpload} className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
            <div>
              <label className="block text-xs font-semibold text-ink mb-1" htmlFor="dnc-area-code">
                Area code (3 digits)
              </label>
              <input
                id="dnc-area-code"
                type="text"
                maxLength={3}
                pattern="\d{3}"
                placeholder="415"
                value={areaCode}
                onChange={(e) => setAreaCode(e.target.value)}
                disabled={busy}
                required
                className="w-full rounded-lg border border-rule bg-ground px-3 py-2 text-sm text-ink font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink mb-1" htmlFor="dnc-file-date">
                FTC file date
              </label>
              <input
                id="dnc-file-date"
                type="date"
                max={today}
                value={fileDate}
                onChange={(e) => setFileDate(e.target.value)}
                disabled={busy}
                required
                className="w-full rounded-lg border border-rule bg-ground px-3 py-2 text-sm text-ink"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink mb-1" htmlFor="dnc-file">
                FTC export (.txt / .csv)
              </label>
              <input
                id="dnc-file"
                type="file"
                accept=".txt,.csv,text/plain,text/csv"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                disabled={busy}
                required
                className="block w-full text-xs text-ink-secondary"
              />
            </div>
            <div>
              <button type="submit" disabled={busy} className="dp-btn-primary text-sm w-full">
                {busy ? 'Uploading…' : 'Upload FTC file'}
              </button>
            </div>
          </form>
        )}

        {progress && (
          <div className="space-y-1">
            <div className="flex justify-between text-xs font-mono text-ink-secondary">
              <span>Uploading chunks…</span>
              <span>{progress.sent.toLocaleString()} / {progress.total.toLocaleString()}</span>
            </div>
            <div className="w-full h-2 bg-ground-muted rounded-full overflow-hidden">
              <div
                className="h-full bg-accent transition-all"
                style={{ width: `${Math.round((progress.sent / progress.total) * 100)}%` }}
              />
            </div>
          </div>
        )}

        {error && <p className="text-xs text-red-700" role="alert">{error}</p>}
        {notice && <p className="text-xs text-emerald-700" role="status">{notice}</p>}
      </div>

      <div className="dp-card overflow-hidden">
        <div className="px-6 py-4 border-b border-rule">
          <h2 className="text-base font-bold text-ink font-display">Active area codes ({lists.length})</h2>
        </div>
        {lists.length === 0 ? (
          <div className="p-6 text-sm text-ink-secondary">
            No DNC lists uploaded yet. Outbound gate calls will return <code className="font-mono text-xs">DNC_AREA_CODE_NOT_LOADED</code> until you upload the area codes you call.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-ground-muted text-left text-xs text-ink-secondary font-mono uppercase">
                <tr>
                  <th className="px-6 py-3">Area code</th>
                  <th className="px-6 py-3">Records</th>
                  <th className="px-6 py-3">File date</th>
                  <th className="px-6 py-3">Age</th>
                  <th className="px-6 py-3">Status</th>
                  {isAdmin && <th className="px-6 py-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {lists.map((l) => (
                  <tr key={l.id}>
                    <td className="px-6 py-3 font-mono font-bold text-ink">{l.area_code}</td>
                    <td className="px-6 py-3 font-mono text-ink">{l.record_count.toLocaleString()}</td>
                    <td className="px-6 py-3 font-mono text-xs text-ink-secondary">{l.file_date.slice(0, 10)}</td>
                    <td className="px-6 py-3 font-mono text-xs text-ink-secondary">{l.age_days}d</td>
                    <td className="px-6 py-3">{ageBadge(l.age_days, l.stale)}</td>
                    {isAdmin && (
                      <td className="px-6 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleDelete(l.area_code)}
                          className="text-xs text-red-700 hover:underline font-mono"
                        >
                          Delete
                        </button>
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
