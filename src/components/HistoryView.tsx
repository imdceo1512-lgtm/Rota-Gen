import React, { useRef } from 'react';
import {
  CalendarClock,
  History,
  Trash2,
  ArrowRight,
  FileText,
  Download,
  Upload,
  Lock,
  FileCode2,
} from 'lucide-react';
import { LOCATION_BADGE_STYLES, MONTH_NAMES, ROLE_BADGE_STYLES } from '../constants';
import { AuditEntry, CarryOverMap, MonthRecord, TeamMember } from '../types';

interface HistoryViewProps {
  roster: TeamMember[];
  allRecords: Record<string, MonthRecord>;
  currentMonthKey: string;
  carryOver: CarryOverMap;
  auditLog: AuditEntry[];
  onSelectMonth: (year: number, monthIndex: number) => void;
  onDeleteMonth: (monthKey: string) => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
  onOpenDecSeedModal: () => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  roster,
  allRecords,
  currentMonthKey,
  carryOver,
  auditLog,
  onSelectMonth,
  onDeleteMonth,
  onExportBackup,
  onImportBackup,
  onOpenDecSeedModal,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const savedMonths = Object.values(allRecords).sort((a, b) =>
    b.monthKey.localeCompare(a.monthKey)
  );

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
              onClick={onOpenDecSeedModal}
              className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              title="Edit flagged December 2026 cells or import JSON seed"
            >
              <FileCode2 className="h-3.5 w-3.5" />
              Edit Dec Seed / JSON
            </button>
            <button
              type="button"
              onClick={onExportBackup}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
              title="Download full JSON backup to share between browsers/machines"
            >
              <Download className="h-3.5 w-3.5" />
              Backup JSON
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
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
                <th className="border-b border-slate-200 px-4 py-2 text-center">Holidays</th>
                <th className="border-b border-slate-200 px-4 py-2 text-center">Leave Requests</th>
                <th className="border-b border-slate-200 px-4 py-2 text-left">Last Updated</th>
                <th className="border-b border-slate-200 px-4 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {savedMonths.map((rec) => {
                const isCurrent = rec.monthKey === currentMonthKey;
                const holCount =
                  rec.holidays.Chennai.length +
                  rec.holidays.Pune.length +
                  rec.holidays.Bangalore.length;
                return (
                  <tr
                    key={rec.monthKey}
                    className={isCurrent ? 'bg-emerald-50/40' : 'hover:bg-slate-50'}
                  >
                    <td className="px-4 py-2.5 font-semibold text-slate-900">
                      {MONTH_NAMES[rec.monthIndex]} {rec.year}
                      {isCurrent && (
                        <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                          Active
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-center">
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
                    <td className="px-4 py-2.5 text-center text-slate-700">{holCount}</td>
                    <td className="px-4 py-2.5 text-center text-slate-700">
                      {rec.leaveRequests.length}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-500">
                      {new Date(rec.updatedAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectMonth(rec.year, rec.monthIndex)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          Open <ArrowRight className="h-3 w-3" />
                        </button>
                        {!isCurrent && (
                          <button
                            type="button"
                            onClick={() => onDeleteMonth(rec.monthKey)}
                            className="rounded-md p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            title="Delete saved month"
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
                  <td colSpan={6} className="px-4 py-6 text-center text-xs text-slate-400">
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
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${LOCATION_BADGE_STYLES[m.location]}`}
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

      {/* Admin Audit Log */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-slate-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              Audit Log ({auditLog.length})
            </h3>
          </div>
          <span className="text-xs text-slate-500">Visible to authorized editors only</span>
        </div>
        <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
          {auditLog.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-slate-400">
              No edits logged yet.
            </div>
          ) : (
            auditLog.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs hover:bg-slate-50"
              >
                <div className="flex items-center gap-2">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                    {entry.actor}
                  </span>
                  <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] text-indigo-700">
                    {entry.monthKey}
                  </span>
                  <span className="text-slate-700">{entry.action}</span>
                </div>
                <span className="text-[11px] text-slate-400">
                  {new Date(entry.timestamp).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
