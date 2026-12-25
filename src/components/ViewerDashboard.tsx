import React, { useState } from 'react';
import { AlertTriangle, BookOpen, Calendar, CalendarOff, ChevronLeft, ChevronRight, Clock, LayoutGrid, List, Lock, MapPin } from 'lucide-react';
import { LOCATIONS, LOCATION_BADGE_STYLES, MONTH_NAMES, ROLE_BADGE_STYLES } from '../constants';
import { DECEMBER_2026_FLAGGED_CELLS } from '../data/december2026Seed';
import { DayInfo, HolidayMap, LeaveRequest, MemberStats, RotaGrid, TeamMember } from '../types';
import { formatShortDate } from '../utils/dateUtils';
import { DayCardView } from './DayCardView';
import { RotaGridTable } from './RotaGridTable';
import { RotaRulesPanel } from './RotaRulesPanel';
import { ShiftLegend } from './ShiftLegend';

interface ViewerDashboardProps {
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
  hasGenerated: boolean;
  isPublished: boolean;
}

const YEAR_OPTIONS = [2025, 2026, 2027, 2028, 2029];

export const ViewerDashboard: React.FC<ViewerDashboardProps> = ({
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
  hasGenerated,
  isPublished,
}) => {
  const [showRules, setShowRules] = useState(false);
  const [showFlaggedDetails, setShowFlaggedDetails] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'cards'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'cards' : 'grid'
  );
  const isDec2026 = year === 2026 && monthIndex === 11;
  const unconfirmedDecFlags = isDec2026
    ? DECEMBER_2026_FLAGGED_CELLS.filter((f) => !(grid[f.memberId]?.[f.dateIso] ?? ''))
    : [];
  const pendingCOMembers = stats.filter((s) => s.pendingCO > 0);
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

  const totalHolidays =
    holidays.Chennai.length + holidays.Pune.length + holidays.Bangalore.length;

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
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-1.5 py-1">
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
              className="bg-transparent text-sm font-semibold text-slate-900 focus:outline-none"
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
              className="border-l border-slate-200 bg-transparent pl-2 text-sm font-semibold text-slate-900 focus:outline-none"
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
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
              isPublished
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : hasGenerated
                ? 'border-amber-300 bg-amber-50 text-amber-800'
                : 'border-slate-200 bg-slate-100 text-slate-600'
            }`}
          >
            {isPublished ? (
              <>
                <Lock className="h-3 w-3" /> Published
              </>
            ) : hasGenerated ? (
              'Draft (Not Yet Published)'
            ) : (
              'Not Generated'
            )}
          </span>
          <span className="text-xs text-slate-500">
            Read-only team view · Contact an editor for any changes
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 font-semibold transition ${
                viewMode === 'grid'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-white'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Grid
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 font-semibold transition ${
                viewMode === 'cards'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-white'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              Day Cards
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowRules((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              showRules
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            {showRules ? 'Hide Rota Rules' : 'Rota Rules'}
          </button>
        </div>
      </div>

      {showRules && <RotaRulesPanel />}

      {/* Legend */}
      <ShiftLegend />

      {isDec2026 && unconfirmedDecFlags.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-950">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                <strong>December 2026 seeded from photo sheets.</strong>{' '}
                {unconfirmedDecFlags.length} blurry/unreadable cell(s) marked{' '}
                <span className="inline-flex rounded border border-dashed border-amber-400 bg-white px-1.5 py-0.2 font-bold text-amber-800">
                  ?
                </span>{' '}
                are awaiting Editor confirmation.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowFlaggedDetails((v) => !v)}
              className="rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
            >
              {showFlaggedDetails ? 'Hide List' : 'View Flagged Cells'}
            </button>
          </div>
          {showFlaggedDetails && (
            <div className="mt-2 grid grid-cols-1 gap-1.5 border-t border-amber-200 pt-2 sm:grid-cols-2 lg:grid-cols-3">
              {unconfirmedDecFlags.map((f) => (
                <div
                  key={`${f.memberId}-${f.dateIso}`}
                  className="rounded border border-amber-200 bg-white/80 px-2.5 py-1 text-[11px]"
                >
                  <span className="font-semibold text-slate-900">{f.memberName}</span> ·{' '}
                  <span className="font-medium text-amber-900">{f.dateLabel}</span>{' '}
                  <span className="text-slate-500">({f.note})</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Read-only Rota View (Grid OR Day-by-Day Cards, NO audit columns) */}
      {viewMode === 'cards' ? (
        <DayCardView
          roster={roster}
          days={days}
          grid={grid}
          holidays={holidays}
          holidayRefCells={holidayRefCells}
          coverage={[]}
          onCellChange={() => {}}
          readOnly
          showAuditColumns={false}
          highlightDecFlagged={isDec2026}
        />
      ) : (
        <RotaGridTable
          roster={roster}
          days={days}
          grid={grid}
          holidays={holidays}
          holidayRefCells={holidayRefCells}
          stats={stats}
          coverage={[]}
          onCellChange={() => {}}
          readOnly
          showAuditColumns={false}
          highlightDecFlagged={isDec2026}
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
            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
              {pendingCOMembers.reduce((sum, s) => sum + s.pendingCO, 0)} total
            </span>
          </div>
          <div className="divide-y divide-slate-100 p-3">
            {pendingCOMembers.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-400">
                No pending comp-offs currently.
              </p>
            ) : (
              pendingCOMembers.map((s) => (
                <div
                  key={s.memberId}
                  className="flex items-center justify-between py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-800">{s.name}</span>
                    <span
                      className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${LOCATION_BADGE_STYLES[s.location]}`}
                    >
                      {s.location}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex min-w-[2rem] justify-center rounded-full bg-rose-100 px-2 py-0.5 font-bold text-rose-700">
                      +{s.pendingCO}
                    </span>
                  </div>
                </div>
              ))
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
            {LOCATIONS.map((loc) => (
              <div key={loc} className="flex items-start justify-between gap-2 text-xs">
                <span
                  className={`inline-flex w-20 justify-center rounded-full border px-2 py-0.5 text-[10px] font-semibold shrink-0 ${LOCATION_BADGE_STYLES[loc]}`}
                >
                  {loc}
                </span>
                <div className="flex flex-1 flex-wrap justify-end gap-1">
                  {holidays[loc].length === 0 ? (
                    <span className="text-[11px] text-slate-400 italic">None</span>
                  ) : (
                    holidays[loc].map((iso) => (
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
              <p className="py-4 text-center text-xs text-slate-400">
                No leaves scheduled this month.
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
    </div>
  );
};
