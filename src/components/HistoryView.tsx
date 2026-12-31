import React, { useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  History,
  Trash2,
  ArrowRight,
  FileText,
  Download,
  Upload,
  Lock,
} from 'lucide-react';
import { MONTH_NAMES, ROLE_BADGE_STYLES, getLocationBadgeStyle } from '../constants';
import { AuditEntry, CarryOverMap, MonthRecord, TeamMember } from '../types';
import { VersionHistory } from './VersionHistory';

interface HistoryViewProps {
  locations?: string[];
  versionTeamId?: string;
  roster: TeamMember[];
  allRecords: Record<string, MonthRecord>;
  currentMonthKey: string;
  carryOver: CarryOverMap;
  auditLog: AuditEntry[];
  onSelectMonth: (year: number, monthIndex: number) => void;
  onDeleteMonth: (monthKey: string) => void;
  onRestoreVersion?: (
    monthKey: string,
    record: MonthRecord,
    revision: string,
    sourceTeamId: string
  ) => Promise<boolean> | boolean | void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  locations,
  versionTeamId,
  roster,
  allRecords,
  currentMonthKey,
  carryOver,
  auditLog,
  onSelectMonth,
  onDeleteMonth,
  onRestoreVersion,
  onExportBackup,
  onImportBackup,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [auditFilter, setAuditFilter] = useState<'publish_edits' | 'month' | 'all'>('all');

  const savedMonths = Object.values(allRecords).sort((a, b) =>
    b.monthKey.localeCompare(a.monthKey)
  );

  const postPublishCountByMonth = useMemo(() => {
    const map: Record<string, number> = {};
    for (const e of auditLog) {
      if (e.isPostPublish && !e.action.startsWith('FIRST PUBLISH')) {
        map[e.monthKey] = (map[e.monthKey] ?? 0) + 1;
      }
    }
    return map;
  }, [auditLog]);

  const filteredAudits = useMemo(() => {
    if (auditFilter === 'month') {
      return auditLog.filter((e) => e.monthKey === currentMonthKey);
    }
    if (auditFilter === 'publish_edits') {
      return auditLog.filter(
        (e) =>
          e.isPostPublish ||
          e.category === 'publish' ||
          e.category === 'unpublish' ||
          e.action.startsWith('PUBLISHED') ||
          e.action.startsWith('FIRST PUBLISH') ||
          e.action.startsWith('RE-PUBLISHED') ||
          e.action.includes('(Published)')
      );
    }
    return auditLog;
  }, [auditLog, auditFilter, currentMonthKey]);

  return (
    <div className="space-y-4">
      {/* Saved Months List */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-emerald-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              Saved Monthly Rotas ({savedMonths.length})
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onExportBackup}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
              title="Download full JSON backup to share between browsers/machines"
            >
              <Download className="h-3.5 w-3.5" />
              Backup JSON
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
              title="Restore/import a JSON backup file"
            >
              <Upload className="h-3.5 w-3.5" />
              Import JSON
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportBackup(file);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="border-b border-slate-200 px-4 py-2 text-left">Month</th>
                <th className="border-b border-slate-200 px-4 py-2 text-center">Status</th>
                <th className="border-b border-slate-200 px-4 py-2 text-left">First Published</th>
                <th className="border-b border-slate-200 px-4 py-2 text-left">Latest Publish</th>
                <th className="border-b border-slate-200 px-4 py-2 text-center">Post-Pub Edits</th>
                <th className="border-b border-slate-200 px-4 py-2 text-left">Last Updated</th>
                <th className="border-b border-slate-200 px-4 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {savedMonths.map((rec) => {
                const isCurrent = rec.monthKey === currentMonthKey;
                const firstPubBy = rec.firstPublishedBy ?? (rec.isPublished ? rec.publishedBy : undefined);
                const firstPubAt = rec.firstPublishedAt ?? (rec.isPublished ? rec.publishedAt : undefined);
                const postPubEdits = postPublishCountByMonth[rec.monthKey] ?? 0;
                return (
                  <tr
                    key={rec.monthKey}
                    className={isCurrent ? 'bg-emerald-50/40' : 'hover:bg-slate-50'}
                  >
                    <td className="px-4 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                      {MONTH_NAMES[rec.monthIndex]} {rec.year}
                      {isCurrent && (
                        <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                          Active
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-center whitespace-nowrap">
                      {rec.isPublished ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-700 px-2 py-0.5 text-[11px] font-semibold text-white">
                          <Lock className="h-2.5 w-2.5" /> Published
                        </span>
                      ) : rec.hasGenerated ? (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                          Generated (Draft)
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                          Draft
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-700 whitespace-nowrap">
                      {firstPubBy ? (
                        <div>
                          <span className="font-semibold text-slate-900">{firstPubBy}</span>
                          {firstPubAt && (
                            <span className="ml-1 text-[11px] text-slate-600">
                              · {new Date(firstPubAt).toLocaleString()}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-700 whitespace-nowrap">
                      {rec.publishedBy ? (
                        <div>
                          <span className="font-semibold text-slate-900">{rec.publishedBy}</span>
                          {rec.publishedAt && (
                            <span className="ml-1 text-[11px] text-slate-600">
                              · {new Date(rec.publishedAt).toLocaleString()}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      {postPubEdits > 0 ? (
                        <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                          {postPubEdits}
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400">0</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-500 whitespace-nowrap">
                      {new Date(rec.updatedAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap align-top">
                      <div className="inline-flex items-start gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectMonth(rec.year, rec.monthIndex)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          Open <ArrowRight className="h-3 w-3" />
                        </button>
                        {versionTeamId && (
                          <VersionHistory
                            key={versionTeamId + rec.monthKey}
                            teamId={versionTeamId}
                            monthKey={rec.monthKey}
                            currentUpdatedAt={rec.updatedAt}
                            onRestoreVersion={onRestoreVersion}
                          />
                        )}
                        {!isCurrent && !rec.isPublished && (
                          <button
                            type="button"
                            onClick={() => onDeleteMonth(rec.monthKey)}
                            className="rounded-md p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            aria-label={`Delete draft for ${rec.monthKey}`} title="Delete saved draft"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {savedMonths.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-xs text-slate-400">
                    No saved months yet. Generate a rota to start tracking history.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Carry-Over Balances into Active Month */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-rose-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              Carry-Over Balances into {currentMonthKey} (from prior months)
            </h3>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="border-b border-slate-200 px-3 py-2 text-left">Member</th>
                <th className="border-b border-slate-200 px-3 py-2 text-left">Location</th>
                <th className="border-b border-slate-200 px-3 py-2 text-left">Role</th>
                <th className="border-b border-slate-200 px-3 py-2 text-center">Pending CO</th>
                <th className="border-b border-slate-200 px-3 py-2 text-center">Prior Wknds</th>
                <th className="border-b border-slate-200 px-3 py-2 text-center">Prior Hols</th>
                <th className="border-b border-slate-200 px-3 py-2 text-center">Prior SLM/SLA</th>
                <th className="border-b border-slate-200 px-3 py-2 text-center">Prior IML/IAL</th>
                <th className="border-b border-slate-200 px-3 py-2 text-center">
                  Week 1 CO Carry
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {roster.map((m) => {
                const c = carryOver[m.id];
                return (
                  <tr key={m.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2 font-medium text-slate-800">{m.name}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${getLocationBadgeStyle(m.location, locations)}`}
                      >
                        {m.location}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ROLE_BADGE_STYLES[m.role]}`}
                      >
                        {m.role}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-center">
                      {(c?.pendingCO ?? 0) > 0 ? (
                        <span className="inline-flex rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-700">
                          +{c?.pendingCO}
                        </span>
                      ) : (
                        <span className="text-slate-400">0</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-center text-slate-700">
                      {c?.weekendBlocks ?? 0}
                    </td>
                    <td className="px-3 py-2 text-center text-slate-700">
                      {c?.holidayShifts ?? 0}
                    </td>
                    <td className="px-3 py-2 text-center text-slate-700">{c?.slmSla ?? 0}</td>
                    <td className="px-3 py-2 text-center text-slate-700">{c?.imlIal ?? 0}</td>
                    <td className="px-3 py-2 text-center">
                      {c?.workedFinalWeekendOfPrevMonth ? (
                        <span className="rounded bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 border border-rose-200">
                          Yes (2d)
                        </span>
                      ) : (
                        <span className="text-slate-400 text-xs">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Publish & Edit Audit Log */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-slate-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Publish &amp; Edit Audit Log ({filteredAudits.length})
              </h3>
              <p className="text-[11px] text-slate-500">
                The latest 300 team events are visible to admins and editors. Open an entry to see what changed.
              </p>
            </div>
          </div>
          <div className="inline-flex max-w-full flex-wrap rounded-lg border border-slate-300 bg-white p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setAuditFilter('all')}
              className={`rounded-md px-2.5 py-1 font-semibold transition ${
                auditFilter === 'all' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              All ({auditLog.length})
            </button>
            <button
              type="button"
              onClick={() => setAuditFilter('publish_edits')}
              className={`rounded-md px-2.5 py-1 font-semibold transition ${
                auditFilter === 'publish_edits'
                  ? 'bg-emerald-700 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Publish &amp; Post-Publish
            </button>
            <button
              type="button"
              onClick={() => setAuditFilter('month')}
              className={`rounded-md px-2.5 py-1 font-semibold transition ${
                auditFilter === 'month' ? 'bg-indigo-700 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {currentMonthKey}
            </button>
          </div>
        </div>
        <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
          {filteredAudits.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-slate-400">
              No audit entries match this filter yet.
            </div>
          ) : (
            filteredAudits.map((entry) => (
              <div key={entry.id} className="space-y-1.5 px-4 py-2.5 text-xs hover:bg-slate-50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-slate-900 px-2 py-0.5 font-semibold text-white">
                      {entry.actor}
                    </span>
                    {entry.actorRole && (
                        <span
                          className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${
                            entry.actorRole === 'super_admin' || entry.actorRole === 'admin'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-sky-100 text-sky-800'
                          }`}
                        >
                          {entry.actorRole === 'super_admin'
                            ? 'Super Admin'
                            : entry.actorRole === 'admin'
                            ? 'Admin'
                            : 'Editor'}
                        </span>
                    )}
                    <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] text-indigo-700">
                      {entry.monthKey}
                    </span>
                    {entry.isPostPublish && (
                      <span className="rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                        SINCE 1ST PUBLISH
                      </span>
                    )}
                    <span className="break-words text-slate-800 font-medium [overflow-wrap:anywhere]">{entry.action}</span>
                  </div>
                  <span className="text-[11px] text-slate-600">
                    {new Date(entry.timestamp).toLocaleString()}
                  </span>
                </div>
                {entry.details && entry.details.length > 0 && (
                  <details className="min-w-0 text-xs text-slate-700">
                    <summary className="cursor-pointer py-1 font-semibold text-emerald-800">View details ({entry.details.length})</summary>
                    <ul className="space-y-1 rounded-md bg-slate-50 p-2">
                      {entry.details.map((d, idx) => (
                        <li key={idx} className="[overflow-wrap:anywhere]">{d}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
