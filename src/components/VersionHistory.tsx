import { useState } from 'react';
import { cloudDownloadVersion, cloudListVersions, type CloudVersion } from '../utils/cloudApi';

export function VersionHistory({ teamId, monthKey }: { teamId: string; monthKey: string }) {
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<CloudVersion[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function toggle() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    setBusy(true);
    setError('');
    try { setVersions(await cloudListVersions(monthKey, teamId)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load versions.'); }
    finally { setBusy(false); }
  }
  async function download(revision: string) {
    setBusy(true);
    setError('');
    try {
      const record = await cloudDownloadVersion(monthKey, teamId, revision);
      const url = URL.createObjectURL(new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'rota-' + monthKey + '-' + revision.replace(/[^0-9A-Za-z-]/g, '-') + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setError(e instanceof Error ? e.message : 'Download failed.'); }
    finally { setBusy(false); }
  }
  return <div className="text-left">
    <button type="button" onClick={toggle} aria-expanded={open} className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100">Versions</button>
    {open && <div className="mt-2 min-w-48 space-y-1 rounded-md border border-slate-200 bg-slate-50 p-2 text-xs">
      {busy && <p role="status">Loading…</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {versions?.length === 0 && <p>No saved versions.</p>}
      {versions?.map(v => <div key={v.updated_at} className="flex items-center justify-between gap-2">
        <span>{new Date(v.updated_at).toLocaleString()}{v.saved_by ? ' · ' + v.saved_by : ''}</span>
        <button type="button" disabled={busy} onClick={() => download(v.updated_at)} className="font-semibold text-emerald-800 underline">Download</button>
      </div>)}
    </div>}
  </div>;
}
