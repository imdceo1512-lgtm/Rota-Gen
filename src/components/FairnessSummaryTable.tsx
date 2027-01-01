import React, { useMemo, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, BarChart3, CheckCircle2 } from 'lucide-react';
import { ROLE_BADGE_STYLES, getLocationBadgeStyle } from '../constants';
import { computeDisplayPendingCO, computeFairnessAlerts, type UnbackedCOCell } from '../engine/stats';
import { CarryOverMap, MemberStats } from '../types';

type SortKey =
  | 'name'
  | 'location'
  | 'role'
  | 'totalShifts'
  | 'imCount'
  | 'iaCount'
  | 'genCount'
  | 'weekendShifts'
  | 'holidayShifts'
  | 'pendingCO'
  | 'slmSlaCount'
  | 'imlIalCount'
  | 'standbyCount'
  | 'coTaken'
  | 'clTaken'
  | 'flTaken'
  | 'slTaken'
  | 'holidaysMarked';

interface FairnessSummaryTableProps {
  stats: MemberStats[];
  carryOver?: CarryOverMap;
  locations?: string[];
  morningHeadcount?: number;
  unbackedCOCells?: UnbackedCOCell[];
}

export const FairnessSummaryTable: React.FC<FairnessSummaryTableProps> = ({
  stats,
  carryOver,
  locations,
  morningHeadcount = 2,
  unbackedCOCells = [],
}) => {
  const [sortKey, setSortKey] = useState<SortKey>('totalShifts');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [scope, setScope] = useState<'month' | 'cumulative'>('month');

  const displayStats = useMemo(() => {
    if (scope === 'month' || !carryOver) return stats;
    return stats.map((s) => {
      const c = carryOver[s.memberId];
      if (!c) return s;
      return {
        ...s,
        totalShifts: s.totalShifts + c.totalShifts,
        weekendShifts: s.weekendShifts + (c.weekendShifts ?? c.weekendBlocks * 2),
        holidayShifts: s.holidayShifts + c.holidayShifts,
        slmSlaCount: s.slmSlaCount + c.slmSla,
        imlIalCount: s.imlIalCount + c.imlIal,
        standbyCount: s.standbyCount + c.standbyDays,
        imCount: s.imCount + c.imShifts,
        iaCount: s.iaCount + c.iaShifts,
        genCount: s.genCount + (c.genShifts ?? 0),
        coTaken: s.coTaken + (c.coTaken ?? 0),
        clTaken: s.clTaken + (c.clTaken ?? 0),
        flTaken: s.flTaken + (c.flTaken ?? 0),
        slTaken: s.slTaken + (c.slTaken ?? 0),
        holidaysMarked: s.holidaysMarked + (c.holidaysMarked ?? 0),
      };
    });
  }, [stats, carryOver, scope]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' || key === 'location' || key === 'role' ? 'asc' : 'desc');
    }
  };

  const unbackedCOByMember = useMemo(() => {
    const map = new Map<string, UnbackedCOCell[]>();
    for (const u of unbackedCOCells) {
      const list = map.get(u.memberId) ?? [];
      list.push(u);
      map.set(u.memberId, list);
    }
    return map;
  }, [unbackedCOCells]);

  const sorted = useMemo(() => {
    return [...displayStats].sort((a, b) => {
      const av =
        sortKey === 'pendingCO'
          ? computeDisplayPendingCO(a, unbackedCOByMember.get(a.memberId))
          : a[sortKey];
      const bv =
        sortKey === 'pendingCO'
          ? computeDisplayPendingCO(b, unbackedCOByMember.get(b.memberId))
          : b[sortKey];
      let cmp = 0;
      if (typeof av === 'string' && typeof bv === 'string') {
        cmp = av.localeCompare(bv);
      } else {
        cmp = Number(av) - Number(bv);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [displayStats, sortKey, sortDir, unbackedCOByMember]);

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="h-3 w-3 text-slate-300" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3 w-3 text-slate-700" />
    ) : (
      <ArrowDown className="h-3 w-3 text-slate-700" />
    );
  };

  const thBtn = (label: string, key: SortKey, align: 'left' | 'center' = 'center') => (
    <th
      className={`border-b border-slate-200 px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600 ${
        align === 'left' ? 'text-left' : 'text-center'
      }`}
    >
      <button
        type="button"
        onClick={() => handleSort(key)}
        className={`inline-flex items-center gap-1 hover:text-slate-900 ${
          align === 'center' ? 'justify-center' : ''
        }`}
      >
        <span>{label}</span>
        {renderSortIcon(key)}
      </button>
    </th>
  );

  // Quick fairness spread metrics for workable DBAs (excluding Lead / New Joinee; Weekends also excludes Sub Junior)
  const workable = displayStats.filter((s) => s.role !== 'Lead' && s.role !== 'New Joinee');
  const weekendEligible = workable.filter((s) => s.role !== 'Sub Junior');
  const spread = (
    key: 'totalShifts' | 'imCount' | 'iaCount' | 'weekendShifts' | 'slmSlaCount' | 'imlIalCount' | 'standbyCount'
  ) => {
    const pool =
      key === 'weekendShifts' || key === 'standbyCount'
        ? weekendEligible
        : workable;
    if (pool.length === 0) return '—';
    const vals = pool.map((s) => s[key]);
    return `${Math.min(...vals)}–${Math.max(...vals)}`;
  };
  const fairnessAlerts = useMemo(
    () => computeFairnessAlerts(displayStats, { morningHeadcount, unbackedCOCells }),
    [displayStats, morningHeadcount, unbackedCOCells]
  );

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <BarChart3 className="h-4 w-4 text-emerald-700" />
          <h3 className="text-sm font-semibold text-slate-900">Fairness Summary</h3>
          {carryOver && (
            <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setScope('month')}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  scope === 'month'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                This Month
              </button>
              <button
                type="button"
                onClick={() => setScope('cumulative')}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  scope === 'cumulative'
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
                title="Combine This Month + Previous Saved Months"
              >
                All earlier months + this month
              </button>
            </div>
          )}
          <span className="text-xs text-slate-500 hidden sm:inline">Click column header to sort</span>
          {(workable.some((s) => s.totalShifts > 0) || fairnessAlerts.length > 0) &&
            (fairnessAlerts.length === 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                <CheckCircle2 className="h-3 w-3" /> Fairness OK
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                <AlertTriangle className="h-3 w-3" /> {fairnessAlerts.length} fairness flag
                {fairnessAlerts.length === 1 ? '' : 's'}
              </span>
            ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-slate-600">
            Total: <strong className="text-slate-900">{spread('totalShifts')}</strong>
          </span>
          <span className="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-slate-600">
            Mrng (IM): <strong className="text-slate-900">{spread('imCount')}</strong>
          </span>
          <span className="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-slate-600">
            Aftn (IA): <strong className="text-slate-900">{spread('iaCount')}</strong>
          </span>
          <span className="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-slate-600">
            Weekends: <strong className="text-slate-900">{spread('weekendShifts')}</strong>
          </span>
          <span className="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-slate-600">
            SLM/SLA: <strong className="text-slate-900">{spread('slmSlaCount')}</strong>
          </span>
          <span className="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-slate-600">
            IML/IAL: <strong className="text-slate-900">{spread('imlIalCount')}</strong>
          </span>
          <span className="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-slate-600">
            Standby: <strong className="text-slate-900">{spread('standbyCount')}</strong>
          </span>
        </div>
      </div>

      {fairnessAlerts.length > 0 && (
        <div className="border-b border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-950">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 font-semibold text-amber-900 mr-1">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              Fairness Flags:
            </span>
            {fairnessAlerts.map((al) => (
              <span
                key={al.id}
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium ${
                  al.severity === 'warning'
                    ? 'border-red-200 bg-red-100/90 text-red-800'
                    : 'border-amber-200 bg-white text-amber-900'
                }`}
              >
                <strong>{al.category}:</strong> {al.message}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50/60">
            <tr>
              {thBtn('Member', 'name', 'left')}
              {thBtn('Location', 'location', 'left')}
              {thBtn('Role', 'role', 'left')}
              {thBtn('Total Shifts', 'totalShifts')}
              {thBtn('Mrng (IM)', 'imCount')}
              {thBtn('Aftn (IA)', 'iaCount')}
              {thBtn('Gen', 'genCount')}
              {thBtn('Weekends', 'weekendShifts')}
              {thBtn('Holidays', 'holidayShifts')}
              {thBtn('Pending CO', 'pendingCO')}
              {thBtn('SLM / SLA', 'slmSlaCount')}
              {thBtn('IML / IAL', 'imlIalCount')}
              {thBtn('Standby', 'standbyCount')}
              {thBtn('CO Taken', 'coTaken')}
              {thBtn('CL Taken', 'clTaken')}
              {thBtn('FL Taken', 'flTaken')}
              {thBtn('SL Taken', 'slTaken')}
              {thBtn('Holidays (H)', 'holidaysMarked')}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sorted.map((s) => (
              <tr key={s.memberId} className="hover:bg-slate-50/70">
                <td className="px-3 py-2 font-medium text-slate-800 whitespace-nowrap">
                  {s.name}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  <span
                    className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${getLocationBadgeStyle(s.location, locations)}`}
                  >
                    {s.location}
                  </span>
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  <span
                    className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ROLE_BADGE_STYLES[s.role]}`}
                  >
                    {s.role}
                  </span>
                </td>
                <td className="px-3 py-2 text-center font-semibold text-slate-900">
                  {s.totalShifts}
                </td>
                <td className="px-3 py-2 text-center font-medium text-sky-800">{s.imCount}</td>
                <td className="px-3 py-2 text-center font-medium text-slate-700">{s.iaCount}</td>
                <td className="px-3 py-2 text-center text-indigo-700">{s.genCount}</td>
                <td className="px-3 py-2 text-center text-slate-700">{s.weekendShifts}</td>
                <td className="px-3 py-2 text-center text-slate-700">{s.holidayShifts}</td>
                <td className="px-3 py-2 text-center">
                  {(() => {
                    const unbacked = unbackedCOByMember.get(s.memberId) ?? [];
                    const displayPCO = computeDisplayPendingCO(s, unbacked);
                    const pcoText = displayPCO > 0 ? `+${displayPCO}` : String(displayPCO);
                    if (unbacked.length > 0 || displayPCO < 0) {
                      return (
                        <span
                          className="inline-flex items-center justify-center gap-1 rounded-full border border-red-300 bg-red-100 px-2 py-0.5 text-xs font-bold text-red-800"
                          title={
                            unbacked.length > 0
                              ? unbacked.map((u) => u.message).join(' · ')
                              : `Pending CO deficit: ${displayPCO}`
                          }
                        >
                          {pcoText} · ! {unbacked.length > 0 ? `${unbacked.length} unbacked` : 'deficit'}
                        </span>
                      );
                    }
                    return displayPCO > 0 ? (
                      <span
                        className="inline-flex min-w-[1.75rem] justify-center rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-700"
                        title={
                          s.carryOverPendingCO > 0
                            ? `Carry-over: ${s.carryOverPendingCO}, This month net: ${s.monthNetPendingCO}`
                            : 'Earned this month'
                        }
                      >
                        +{displayPCO}
                        {s.carryOverPendingCO > 0 && (
                          <span className="ml-1 text-[10px] font-normal text-rose-600">
                            (prev {s.carryOverPendingCO})
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="text-slate-400">0</span>
                    );
                  })()}
                </td>
                <td className="px-3 py-2 text-center">
                  {s.slmSlaCount > 0 ? (
                    <span className="inline-flex min-w-[1.75rem] justify-center rounded bg-emerald-50 px-1.5 py-0.5 text-xs font-semibold text-emerald-800">
                      {s.slmSlaCount}
                    </span>
                  ) : (
                    <span className="text-slate-400">0</span>
                  )}
                </td>
                <td className="px-3 py-2 text-center">
                  {s.imlIalCount > 0 ? (
                    <span className="inline-flex min-w-[1.75rem] justify-center rounded bg-teal-50 px-1.5 py-0.5 text-xs font-semibold text-teal-800">
                      {s.imlIalCount}
                    </span>
                  ) : (
                    <span className="text-slate-400">0</span>
                  )}
                </td>
                <td className="px-3 py-2 text-center text-slate-600">{s.standbyCount}</td>
                <td className="px-3 py-2 text-center text-slate-600">
                  {(() => {
                    const unbacked = unbackedCOByMember.get(s.memberId) ?? [];
                    if (unbacked.length > 0) {
                      return (
                        <span
                          className="inline-flex min-w-[1.75rem] justify-center rounded border border-red-300 bg-red-100 px-1.5 py-0.5 text-xs font-bold text-red-800"
                          title={unbacked.map((u) => u.message).join(' · ')}
                        >
                          {s.coTaken} !
                        </span>
                      );
                    }
                    return s.coTaken;
                  })()}
                </td>
                <td className="px-3 py-2 text-center text-slate-600">{s.clTaken}</td>
                <td className="px-3 py-2 text-center text-fuchsia-700 font-medium">{s.flTaken}</td>
                <td className="px-3 py-2 text-center text-orange-800 font-medium">{s.slTaken}</td>
                <td className="px-3 py-2 text-center text-purple-700 font-medium">{s.holidaysMarked}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
