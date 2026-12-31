import { useEffect, useState } from 'react';
import type { MonthRecord } from '../types';
import { cloudDownloadVersion, cloudListVersions, type CloudVersion } from '../utils/cloudApi';

export interface VersionHistoryProps {
  teamId: string;
  monthKey: string;
  currentUpdatedAt?: string;
  onRestoreVersion?: (
    monthKey: string,
    record: MonthRecord,
    revision: string,
    sourceTeamId: string
  ) => Promise<boolean> | boolean | void;
}

export function VersionHistory({
  teamId,
  monthKey,
  currentUpdatedAt,
  onRestoreVersion,
}: VersionHistoryProps) {
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<CloudVersion[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function loadVersions() {
    setBusy(true);
    setError('');
    try {
      setVersions(await cloudListVersions(monthKey, teamId));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load versions.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!open) {
      setVersions(null);
      return;
    }
    void loadVersions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUpdatedAt, teamId, monthKey]);

  async function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    await loadVersions();
  }

  async function download(revision: string) {
    setBusy(true);
    setError('');
    try {
      const record = await cloudDownloadVersion(monthKey, teamId, revision);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' })
      );
      const link = document.createElement('a');
      link.href = url;
      link.download =
        'rota-' + monthKey + '-' + revision.replace(/[^0-9A-Za-z-]/g, '-') + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Download failed.');
    } finally {
      setBusy(false);
    }
  }

  async function restore(revision: string) {
    if (!onRestoreVersion) return;
    setBusy(true);
    setError('');
    try {
      const record = await cloudDownloadVersion(monthKey, teamId, revision);
      const ok = await onRestoreVersion(monthKey, record, revision, teamId);
      if (ok !== false) {
        await loadVersions();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Restore failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="text-left">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
      >
        Versions
      </button>
      {open && (
        <div className="mt-2 w-72 max-w-[82vw] space-y-1.5 whitespace-normal rounded-md border border-slate-200 bg-slate-50 p-2.5 text-left text-xs shadow-xs">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-1">
            <span className="font-semibold text-slate-700">Saved versions ({monthKey})</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void loadVersions()}
              className="text-[11px] font-medium text-slate-600 hover:text-slate-900 underline disabled:opacity-50"
            >
              Refresh
            </button>
          </div>
          {busy && <p role="status" className="text-slate-600">Loading…</p>}
          {error && (
            <p role="alert" className="text-red-700 break-words">
              {error}
            </p>
          )}
          {versions?.length === 0 && <p className="text-slate-500">No saved versions.</p>}
          {versions?.map((v, idx) => {
            const isCurrent =
              idx === 0 || (currentUpdatedAt ? v.updated_at === currentUpdatedAt : false);
            return (
              <div
                key={v.updated_at}
                className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1 last:border-b-0 last:pb-0"
              >
                <span className="min-w-0 break-words text-slate-700">
                  {new Date(v.updated_at).toLocaleString()}
                  {v.saved_by ? ' · ' + v.saved_by : ''}
                  {isCurrent && (
                    <span className="ml-1 rounded bg-emerald-100 px-1 py-0.5 text-[10px] font-semibold text-emerald-800">
                      Current
                    </span>
                  )}
                </span>
                <div className="flex shrink-0 items-center gap-2">
                  {onRestoreVersion && !isCurrent && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void restore(v.updated_at)}
                      className="font-semibold text-indigo-700 hover:text-indigo-900 underline disabled:opacity-50"
                    >
                      Restore
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void download(v.updated_at)}
                    className="font-semibold text-emerald-800 hover:text-emerald-950 underline disabled:opacity-50"
                  >
                    Download
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
