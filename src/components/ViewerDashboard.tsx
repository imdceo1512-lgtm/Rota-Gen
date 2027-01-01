import React, { useState } from 'react';
import { BookOpen, Calendar, CalendarOff, ChevronLeft, ChevronRight, Clock, LayoutGrid, List, Lock, MapPin } from 'lucide-react';
import {
  LOCATIONS,
  MONTH_NAMES,
  ROLE_BADGE_STYLES,
  getLocationBadgeStyle,
} from '../constants';
import { DayInfo, HolidayMap, LeaveRequest, MemberStats, RotaGrid, TeamMember } from '../types';
import { computeDisplayPendingCO, type UnbackedCOCell } from '../engine/stats';
import { formatShortDate } from '../utils/dateUtils';
import { DayCardView } from './DayCardView';
import { RotaGridTable } from './RotaGridTable';
import { RotaRulesPanel } from './RotaRulesPanel';
import { ShiftLegend } from './ShiftLegend';

interface ViewerDashboardProps {
  locations?: string[];
  year: number;
  monthIndex: number;
  onChangeMonthYear: (year: number, monthIndex: number) => void;
  roster: TeamMember[];
  days: DayInfo[];
  grid: RotaGrid;
  holidays: HolidayMap;
  holidayRefCells?: Record<string, Record<string, string>>;
  leaveRequests: LeaveRequest[];
  stats: MemberStats[];
  unbackedCOCells?: UnbackedCOCell[];
  hasGenerated: boolean;
  isPublished: boolean;
  publishedBy?: string;
  publishedMonths?: Array<{ year: number; monthIndex: number; monthKey: string }>;
  onOpenLogin?: () => void;
}

const YEAR_OPTIONS = [2025, 2026, 2027, 2028, 2029];

export const ViewerDashboard: React.FC<ViewerDashboardProps> = ({
  locations,
  year,
  monthIndex,
  onChangeMonthYear,
  roster,
  days,
  grid,
  holidays,
  holidayRefCells,
  leaveRequests,
  stats,
  unbackedCOCells = [],
  hasGenerated,
  isPublished,
  publishedBy,
  publishedMonths = [],
  onOpenLogin,
}) => {
  const [showRules, setShowRules] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'cards'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'cards' : 'grid'
  );
  const unbackedCOByMember = new Map<string, UnbackedCOCell[]>();
  for (const u of unbackedCOCells) {
    const list = unbackedCOByMember.get(u.memberId) ?? [];
    list.push(u);
    unbackedCOByMember.set(u.memberId, list);
  }
  const pendingCOMembers = stats.filter(
    (s) =>
      computeDisplayPendingCO(s, unbackedCOByMember.get(s.memberId)) !== 0 ||
      (unbackedCOByMember.get(s.memberId)?.length ?? 0) > 0
  );
  const memberById = new Map(roster.map((m) => [m.id, m]));

  // Derive CL / FL / SL dates from grid so manual edits also appear
  const leaveEntries = roster
    .map((member) => {
      const items = days
        .filter((d) => {
          const c = grid[member.id]?.[d.iso];
          return c === 'CL' || c === 'FL' || c === 'SL';
        })
        .map((d) => ({
          label: d.shortLabel,
          code: grid[member.id]?.[d.iso] as 'CL' | 'FL' | 'SL',
        }));
      return { member, items };
    })
    .filter((entry) => entry.items.length > 0);

  const activeLocations = locations && locations.length > 0 ? locations : LOCATIONS;
  const totalHolidays = activeLocations.reduce(
    (sum, loc) => sum + (holidays[loc]?.length ?? 0),
    0
  );

  const stepMonth = (delta: number) => {
    const dt = new Date(year, monthIndex + delta, 1);
    onChangeMonthYear(dt.getFullYear(), dt.getMonth());
  };

  const yearOptions = Array.from(
    new Set([...YEAR_OPTIONS, year])
  ).sort((a, b) => a - b);

  return (
    <div className="space-y-4">
      {/* Month selector bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2.5">
          <div className="flex max-w-full min-w-0 flex-wrap items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-1.5 py-1">
            <button
              type="button"
              onClick={() => stepMonth(-1)}
              className="rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
              title="Previous Month"
              aria-label="Previous Month"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <Calendar className="h-4 w-4 text-slate-500 ml-0.5" />
            <select
              aria-label="Month"
              value={monthIndex}
              onChange={(e) => onChangeMonthYear(year, Number(e.target.value))}
              className="min-w-0 max-w-full bg-transparent text-sm font-semibold text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
            >
              {MONTH_NAMES.map((m, idx) => (
                <option key={m} value={idx}>
                  {m}
                </option>
              ))}
            </select>
            <select
              aria-label="Year"
              value={year}
              onChange={(e) => onChangeMonthYear(Number(e.target.value), monthIndex)}
              className="min-w-0 max-w-full border-l border-slate-200 bg-transparent pl-2 text-sm font-semibold text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => stepMonth(1)}
              className="rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
              title="Next Month"
              aria-label="Next Month"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <span
            className={`inline-flex max-w-full min-w-0 items-center gap-1 [overflow-wrap:anywhere] rounded-xl border px-2.5 py-0.5 text-[11px] font-semibold ${
              isPublished
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : hasGenerated
                ? 'border-amber-300 bg-amber-50 text-amber-800'
                : 'border-slate-200 bg-slate-100 text-slate-600'
            }`}
          >
            {isPublished ? (
              <>
                <Lock className="h-3 w-3 shrink-0" /> <span className="min-w-0">Published{publishedBy ? ` · ${publishedBy}` : ''}</span>
              </>
            ) : hasGenerated ? (
              'Draft (Not Published)'
            ) : (
              'Not Published'
            )}
          </span>
          <span className="text-xs text-slate-500 hidden sm:inline">
            Read-only team view
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isPublished && (
            <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`inline-flex min-h-[36px] items-center gap-1 rounded-md px-2.5 py-1.5 font-semibold transition ${
                  viewMode === 'grid'
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-600 hover:bg-white'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Grid
              </button>
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                className={`inline-flex min-h-[36px] items-center gap-1 rounded-md px-2.5 py-1.5 font-semibold transition ${
                  viewMode === 'cards'
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-600 hover:bg-white'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                Day Cards
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setShowRules((v) => !v)}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              showRules
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            {showRules ? 'Hide Rules' : 'Rota Rules'}
          </button>
        </div>
      </div>

      {showRules && <RotaRulesPanel />}

      {!isPublished ? (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-10 text-center shadow-xs space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-700">
            <Lock className="h-6 w-6" />
          </div>
          <div className="mx-auto max-w-md space-y-1.5">
            <h3 className="text-base font-bold text-slate-900">
              {MONTH_NAMES[monthIndex]} {year} Rota Not Published Yet
            </h3>
            <p className="text-xs leading-relaxed text-slate-600">
              {hasGenerated
                ? 'A draft schedule is currently being prepared and reviewed. Team members can view a month only after it is published.'
                : 'No published rota exists for this month yet. Team members can view a month only after it is published.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {publishedMonths.map((pm) => (
              <button
                key={pm.monthKey}
                type="button"
                onClick={() => onChangeMonthYear(pm.year, pm.monthIndex)}
                className="min-h-[40px] rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                View Published {MONTH_NAMES[pm.monthIndex]} {pm.year}
              </button>
            ))}
            {onOpenLogin && (
              <button
                type="button"
                onClick={onOpenLogin}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Editor Login / Request Access
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Legend */}
          <ShiftLegend />

          {/* Read-only Published Rota View (Grid OR Day-by-Day Cards, NO audit columns) */}
          {viewMode === 'cards' ? (
            <DayCardView
              locations={activeLocations}
              roster={roster}
              days={days}
              grid={grid}
              holidays={holidays}
              holidayRefCells={holidayRefCells}
              coverage={[]}
              onCellChange={() => {}}
              readOnly
              showAuditColumns={false}
            />
          ) : (
            <RotaGridTable
              locations={activeLocations}
              roster={roster}
              days={days}
              grid={grid}
              holidays={holidays}
              holidayRefCells={holidayRefCells}
              stats={stats}
              unbackedCOCells={unbackedCOCells}
              coverage={[]}
              onCellChange={() => {}}
              readOnly
              showAuditColumns={false}
            />
          )}

          {/* 3 Simple Read-Only Lists: Pending CO, Holidays, CL */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Pending CO List */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 bg-rose-50/70 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-rose-600" />
              <h3 className="text-xs font-semibold uppercase tracking-wide text-rose-900">
                Pending CO List
              </h3>
            </div>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                unbackedCOCells.length > 0
                  ? 'border border-red-300 bg-red-100 text-red-800'
                  : 'bg-rose-100 text-rose-700'
              }`}
            >
              {stats.reduce((sum, s) => sum + s.pendingCO, 0)} total
              {unbackedCOCells.length > 0 ? ` · ${unbackedCOCells.length} CO flagged` : ''}
            </span>
          </div>
          <div className="divide-y divide-slate-100 p-3">
            {pendingCOMembers.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-600">
                No pending comp-offs currently.
              </p>
            ) : (
              pendingCOMembers.map((s) => {
                const unbacked = unbackedCOByMember.get(s.memberId) ?? [];
                const displayPCO = computeDisplayPendingCO(s, unbacked);
                const pcoText = displayPCO > 0 ? `+${displayPCO}` : String(displayPCO);
                return (
                <div
                  key={s.memberId}
                  className="flex items-center justify-between gap-2 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-800">{s.name}</span>
                    <span
                      className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${getLocationBadgeStyle(s.location, activeLocations)}`}
                    >
                      {s.location}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {unbacked.length > 0 && (
                      <span
                        className="inline-flex rounded-full border border-red-300 bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-800"
                        title={unbacked.map((u) => u.message).join(' · ')}
                      >
                        ! Unbacked CO ({unbacked.map((u) => u.dateLabel).join(', ')})
                      </span>
                    )}
                    <span
                      className={`inline-flex min-w-[2rem] justify-center rounded-full px-2 py-0.5 font-bold ${
                        unbacked.length > 0 || displayPCO < 0
                          ? 'border border-red-300 bg-red-100 text-red-800'
                          : 'bg-rose-100 text-rose-700'
                      }`}
                    >
                      {pcoText}{unbacked.length > 0 ? ' !' : ''}
                    </span>
                  </div>
                </div>
                );
              })
            )}
          </div>
        </div>

        {/* Holidays List */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 bg-orange-50/70 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-orange-600" />
              <h3 className="text-xs font-semibold uppercase tracking-wide text-orange-900">
                Holidays ({MONTH_NAMES[monthIndex]})
              </h3>
            </div>
            <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-semibold text-orange-700">
              {totalHolidays}
            </span>
          </div>
          <div className="space-y-2.5 p-3">
            {activeLocations.map((loc) => (
              <div key={loc} className="flex items-start justify-between gap-2 text-xs">
                <span
                  className={`inline-flex w-20 justify-center rounded-full border px-2 py-0.5 text-[10px] font-semibold shrink-0 ${getLocationBadgeStyle(loc, activeLocations)}`}
                >
                  {loc}
                </span>
                <div className="flex flex-1 flex-wrap justify-end gap-1">
                  {(holidays[loc]?.length ?? 0) === 0 ? (
                    <span className="text-[11px] text-slate-600 italic">None</span>
                  ) : (
                    (holidays[loc] ?? []).map((iso) => (
                      <span
                        key={iso}
                        className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700"
                      >
                        {formatShortDate(iso)}
                      </span>
                    ))
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* CL / FL / SL Leave List */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 bg-red-50/70 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <CalendarOff className="h-4 w-4 text-red-700" />
              <h3 className="text-xs font-semibold uppercase tracking-wide text-red-900">
                CL / FL / SL List
              </h3>
            </div>
            <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-800">
              {leaveEntries.reduce((sum, item) => sum + item.items.length, 0)} day(s)
            </span>
          </div>
          <div className="divide-y divide-slate-100 p-3">
            {leaveEntries.length === 0 &&
            leaveRequests.filter(
              (r) => r.type === 'CL' || r.type === 'FL' || r.type === 'SL'
            ).length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-600">
                No leave scheduled this month.
              </p>
            ) : (
              leaveEntries.map(({ member, items }) => (
                <div key={member.id} className="flex items-start justify-between gap-2 py-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-800">{member.name}</span>
                    <span
                      className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${ROLE_BADGE_STYLES[member.role]}`}
                    >
                      {member.role}
                    </span>
                  </div>
                  <div className="flex flex-wrap justify-end gap-1">
                    {items.map((it) => (
                      <span
                        key={`${it.label}-${it.code}`}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          it.code === 'CL'
                            ? 'bg-red-800 text-white'
                            : it.code === 'FL'
                            ? 'bg-fuchsia-100 text-fuchsia-800 border border-fuchsia-300'
                            : 'bg-orange-200 text-orange-900 border border-orange-300'
                        }`}
                      >
                        {it.label} ({it.code})
                      </span>
                    ))}
                  </div>
                </div>
              ))
            )}
            {leaveEntries.length === 0 &&
              leaveRequests
                .filter((r) => r.type === 'CL' || r.type === 'FL' || r.type === 'SL')
                .map((r) => {
                  const m = memberById.get(r.memberId);
                  return (
                    <div key={r.id} className="flex items-center justify-between py-2 text-xs">
                      <span className="font-semibold text-slate-800">
                        {m?.name ?? 'Unknown'}
                      </span>
                      <span className="text-slate-500">
                        {r.dates.map(formatShortDate).join(', ')} ({r.type})
                      </span>
                    </div>
                  );
                })}
          </div>
        </div>
      </div>
        </>
      )}
    </div>
  );
};
