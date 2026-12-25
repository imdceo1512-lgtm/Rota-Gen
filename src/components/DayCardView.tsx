import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Shield,
  Sun,
  Sunset,
  Users,
} from 'lucide-react';
import {
  ALL_SHIFT_CODES,
  LOCATION_BADGE_STYLES,
  ROLE_BADGE_STYLES,
  SHIFT_STYLES,
  getShiftStyle,
} from '../constants';
import { getFlaggedDecCell } from '../data/december2026Seed';
import {
  DayCoverage,
  DayInfo,
  HolidayMap,
  ShiftCode,
  TeamMember,
} from '../types';
import { formatShortDate } from '../utils/dateUtils';

interface DayCardViewProps {
  roster: TeamMember[];
  days: DayInfo[];
  grid: Record<string, Record<string, ShiftCode>>;
  holidays: HolidayMap;
  coverage: DayCoverage[];
  redeemedCOCells?: Record<string, Record<string, boolean>>;
  holidayRefCells?: Record<string, Record<string, string>>;
  readOnly?: boolean;
  showAuditColumns?: boolean;
  highlightDecFlagged?: boolean;
  onCellChange: (
    memberId: string,
    dateIso: string,
    nextCode: ShiftCode,
    redeemPCO?: boolean,
    holidayRefDate?: string
  ) => void;
  onLockedCellClick?: () => void;
}

export const DayCardView: React.FC<DayCardViewProps> = ({
  roster,
  days,
  grid,
  holidays,
  coverage,
  redeemedCOCells,
  holidayRefCells,
  readOnly = false,
  showAuditColumns = true,
  highlightDecFlagged = false,
  onCellChange,
  onLockedCellClick,
}) => {
  const [selectedIso, setSelectedIso] = useState<string>(days[0]?.iso ?? '');
  const [editingMember, setEditingMember] = useState<TeamMember | null>(null);

  const selectedIdx = useMemo(() => {
    const idx = days.findIndex((d) => d.iso === selectedIso);
    return idx >= 0 ? idx : 0;
  }, [days, selectedIso]);

  const activeDay = days[selectedIdx];
  const dayCov = useMemo(
    () => coverage.find((c) => c.iso === activeDay?.iso),
    [coverage, activeDay?.iso]
  );

  if (!activeDay) return null;

  const holidayCities = (['Chennai', 'Pune', 'Bangalore'] as const).filter((city) =>
    holidays[city]?.includes(activeDay.iso)
  );

  const entries = roster.map((member) => {
    const code = grid[member.id]?.[activeDay.iso] ?? '';
    const flaggedDec =
      highlightDecFlagged && code === '' ? getFlaggedDecCell(member.id, activeDay.iso) : undefined;
    const holRef = code === 'H' ? holidayRefCells?.[member.id]?.[activeDay.iso] : undefined;
    const isPCO = code === 'CO' && Boolean(redeemedCOCells?.[member.id]?.[activeDay.iso]);
    return { member, code, flaggedDec, holRef, isPCO };
  });

  const morning = entries.filter((e) => e.code === 'SLM' || e.code === 'IML' || e.code === 'IM');
  const afternoon = entries.filter((e) => e.code === 'SLA' || e.code === 'IAL' || e.code === 'IA');
  const general = entries.filter((e) => e.code === 'Gen');
  const weekendMarkers = entries.filter((e) => e.code === 'Weekend');
  const standby = entries.filter((e) => e.code === 'STANDBY');
  const offLeaves = entries.filter(
    (e) =>
      e.code === '' ||
      e.code === 'CO' ||
      e.code === 'CL' ||
      e.code === 'FL' ||
      e.code === 'SL' ||
      e.code === 'H'
  );

  const handleMemberTap = (member: TeamMember) => {
    if (readOnly) {
      onLockedCellClick?.();
      return;
    }
    setEditingMember(member);
  };

  const renderGroupCard = (
    title: string,
    icon: React.ReactNode,
    items: typeof entries,
    accentClass: string,
    emptyText: string
  ) => (
    <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
      <div className={`flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5 ${accentClass}`}>
        <div className="flex items-center gap-2">
          {icon}
          <h4 className="text-xs font-bold uppercase tracking-wide">{title}</h4>
        </div>
        <span className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-bold text-slate-800">
          {items.length}
        </span>
      </div>
      <div className="divide-y divide-slate-100 p-2.5">
        {items.length === 0 ? (
          <p className="py-2 text-center text-xs text-slate-400">{emptyText}</p>
        ) : (
          items.map(({ member, code, flaggedDec, holRef, isPCO }) => {
            const st = getShiftStyle(code, activeDay.isWeekend);
            return (
              <button
                key={member.id}
                type="button"
                onClick={() => handleMemberTap(member)}
                title={flaggedDec ? `Blurry in Dec 2026 photo: ${flaggedDec.note}` : undefined}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2.5 text-left transition ${
                  readOnly ? 'cursor-default' : 'active:scale-[0.99] hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold text-slate-900">{member.name}</span>
                    <span
                      className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${ROLE_BADGE_STYLES[member.role]}`}
                    >
                      {member.role}
                    </span>
                    <span
                      className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${LOCATION_BADGE_STYLES[member.location]}`}
                    >
                      {member.location}
                    </span>
                  </div>
                </div>
                <span
                  className={`inline-flex min-w-[3.25rem] flex-col items-center justify-center rounded-md px-2.5 py-1 text-xs leading-tight shrink-0 ${
                    flaggedDec
                      ? 'border border-dashed border-amber-400 bg-amber-50 text-amber-800 font-bold'
                      : st.badgeClass
                  }`}
                >
                  <span>
                    {flaggedDec ? '? Blurry' : code || 'Blank'}
                    {isPCO ? '•' : ''}
                  </span>
                  {holRef && holRef !== activeDay.iso && (
                    <span className="text-[9px] font-medium opacity-90">
                      {formatShortDate(holRef)}
                    </span>
                  )}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-3">
      {/* Day Selector Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={selectedIdx <= 0}
            onClick={() => days[selectedIdx - 1] && setSelectedIso(days[selectedIdx - 1].iso)}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" />
            Prev Day
          </button>

          <div className="text-center">
            <div className="flex items-center justify-center gap-1.5 text-sm font-bold text-slate-900">
              <Calendar className="h-4 w-4 text-emerald-700" />
              <span>
                {activeDay.dowLabel}, {activeDay.shortLabel}
              </span>
              {activeDay.isOverflow && (
                <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800">
                  Spillover
                </span>
              )}
            </div>
            {holidayCities.length > 0 && (
              <p className="mt-0.5 text-[11px] font-semibold text-orange-700">
                Holiday: {holidayCities.join(', ')}
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={selectedIdx >= days.length - 1}
            onClick={() => days[selectedIdx + 1] && setSelectedIso(days[selectedIdx + 1].iso)}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            Next Day
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Date Pills */}
        <div className="rota-scroll flex gap-1.5 overflow-x-auto pb-1">
          {days.map((d) => {
            const active = d.iso === activeDay.iso;
            const hasHol =
              holidays.Chennai.includes(d.iso) ||
              holidays.Pune.includes(d.iso) ||
              holidays.Bangalore.includes(d.iso);
            return (
              <button
                key={d.iso}
                type="button"
                onClick={() => setSelectedIso(d.iso)}
                className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-center text-[11px] font-semibold transition min-w-[60px] ${
                  active
                    ? 'border-emerald-700 bg-emerald-700 text-white shadow-xs'
                    : d.isWeekend
                    ? 'border-blue-200 bg-blue-50 text-blue-900 hover:bg-blue-100'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <div>{d.dowLabel}</div>
                <div className="text-[10px] opacity-90">
                  {d.shortLabel}
                  {hasHol ? ' •' : ''}
                </div>
              </button>
            );
          })}
        </div>

        {/* Coverage Status Summary for selected day (Editor view) */}
        {showAuditColumns && dayCov && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
              dayCov.warnings.length > 0
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            <div className="flex items-center gap-1.5 font-semibold">
              {dayCov.warnings.length > 0 ? (
                <AlertTriangle className="h-4 w-4 text-amber-600" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-emerald-700" />
              )}
              <span>
                IM: {dayCov.imCount} ({dayCov.imHasSME ? 'SME OK' : 'NO SME'}) · IA:{' '}
                {dayCov.iaCount} ({dayCov.iaHasSME ? 'SME OK' : 'NO SME'})
                {dayCov.genCount > 0 ? ` · Gen: ${dayCov.genCount}` : ''}
              </span>
            </div>
            {dayCov.warnings.length > 0 && (
              <span className="text-[11px] font-medium text-amber-900">
                {dayCov.warnings.join(' · ')}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Grouped Shift Cards */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {renderGroupCard(
          'Morning Shift (IM / SLM / IML)',
          <Sun className="h-4 w-4 text-sky-700" />,
          morning,
          'bg-sky-50 text-sky-950',
          'No Morning shift assigned'
        )}
        {renderGroupCard(
          'Afternoon Shift (IA / SLA / IAL)',
          <Sunset className="h-4 w-4 text-amber-700" />,
          afternoon,
          'bg-slate-100 text-slate-900',
          'No Afternoon shift assigned'
        )}
        {activeDay.isWeekend &&
          renderGroupCard(
            'General Shift (Gen)',
            <Clock className="h-4 w-4 text-violet-700" />,
            general,
            'bg-violet-50 text-violet-950',
            'No Gen shift on this weekend'
          )}
        {activeDay.isWeekend &&
          renderGroupCard(
            'STANDBY Backup',
            <Shield className="h-4 w-4 text-red-600" />,
            standby,
            'bg-rose-50 text-rose-950',
            'No STANDBY assigned'
          )}
        {!activeDay.isWeekend &&
          renderGroupCard(
            'Weekend Duty Team (Weekday Marker)',
            <Users className="h-4 w-4 text-blue-700" />,
            weekendMarkers,
            'bg-blue-50 text-blue-950',
            'No Weekend-marked DBAs on this day'
          )}
        {renderGroupCard(
          'Off / Leave / Holiday',
          <Calendar className="h-4 w-4 text-rose-700" />,
          offLeaves,
          'bg-slate-50 text-slate-800',
          'Everyone scheduled on shifts'
        )}
      </div>

      {/* Touch-friendly Mobile/Card Override Modal */}
      {editingMember && !readOnly && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-2 sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-4 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{editingMember.name}</h3>
                <p className="text-xs text-slate-500">
                  {activeDay.dowLabel}, {activeDay.shortLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {ALL_SHIFT_CODES.map((code) => {
                const st = SHIFT_STYLES[code];
                const cur = grid[editingMember.id]?.[activeDay.iso] ?? '';
                return (
                  <button
                    key={code || 'blank'}
                    type="button"
                    onClick={() => {
                      onCellChange(editingMember.id, activeDay.iso, code);
                      setEditingMember(null);
                    }}
                    className={`min-h-[40px] rounded-lg px-2 py-2 text-xs font-semibold ${st.badgeClass} ${
                      cur === code ? 'ring-2 ring-slate-900 ring-offset-1' : ''
                    }`}
                  >
                    {code || 'Blank'}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  onCellChange(editingMember.id, activeDay.iso, 'CO', true);
                  setEditingMember(null);
                }}
                className="col-span-3 min-h-[40px] rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800"
              >
                CO (Redeem Pending CO)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
