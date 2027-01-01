import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  LOCATIONS,
  ROLE_BADGE_STYLES,
  SHIFT_STYLES,
  getLocationBadgeStyle,
  getShiftStyle,
} from '../constants';
import {
  CarryOverMap,
  DayCoverage,
  DayInfo,
  HolidayMap,
  RotaMetadata,
  ShiftCode,
  TeamMember,
} from '../types';
import { getMemberCOStatusForDate } from '../engine/stats';
import { formatShortDate, getTodayLocalIso } from '../utils/dateUtils';
import { rotaCellKey, type RotaCellAddress } from '../utils/rotaCellSelection';

interface DayCardViewProps {
  locations?: string[];
  roster: TeamMember[];
  days: DayInfo[];
  grid: Record<string, Record<string, ShiftCode>>;
  holidays: HolidayMap;
  coverage: DayCoverage[];
  redeemedCOCells?: Record<string, Record<string, boolean>>;
  holidayRefCells?: Record<string, Record<string, string>>;
  metadata?: RotaMetadata | null;
  carryOver?: CarryOverMap | null;
  previousMonthGrid?: Record<string, Record<string, ShiftCode>> | null;
  previousMonthRedeemed?: Record<string, Record<string, boolean>> | null;
  readOnly?: boolean;
  selectionMode?: boolean;
  selectedCells?: ReadonlyMap<string, RotaCellAddress>;
  onSelectCell?: (memberId: string, dateIso: string) => void;
  showAuditColumns?: boolean;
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
  locations,
  roster,
  days,
  grid,
  holidays,
  coverage,
  redeemedCOCells,
  holidayRefCells,
  metadata,
  carryOver,
  previousMonthGrid,
  previousMonthRedeemed,
  readOnly = false,
  selectionMode = false,
  selectedCells,
  onSelectCell,
  showAuditColumns = true,
  onCellChange,
  onLockedCellClick,
}) => {
  const todayIso = getTodayLocalIso();
  const resolveDefaultIso = (list: DayInfo[]) => {
    if (list.some((d) => d.iso === todayIso)) return todayIso;
    return list.find((d) => !d.isOverflow)?.iso ?? list[0]?.iso ?? '';
  };

  const [selectedIso, setSelectedIso] = useState<string>(() => resolveDefaultIso(days));
  const [editingMember, setEditingMember] = useState<TeamMember | null>(null);
  useEffect(() => { if (selectionMode) setEditingMember(null); }, [selectionMode]);
  const pillRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Sync selected day whenever the viewed month changes (pick today if in month, else 1st day)
  const monthSignature = `${days[0]?.iso ?? ''}-${days.length}`;
  useEffect(() => {
    setSelectedIso(resolveDefaultIso(days));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthSignature]);

  const selectedIdx = useMemo(() => {
    const idx = days.findIndex((d) => d.iso === selectedIso);
    return idx >= 0 ? idx : 0;
  }, [days, selectedIso]);

  const activeDay = days[selectedIdx];
  const hasTodayInMonth = days.some((d) => d.iso === todayIso);

  const didMountScrollRef = useRef(false);
  useEffect(() => {
    if (!activeDay) return;
    const btn = pillRefs.current[activeDay.iso];
    if (!btn) return;
    const raf = window.requestAnimationFrame(() => {
      btn.scrollIntoView({
        inline: 'center',
        block: 'nearest',
        behavior: didMountScrollRef.current ? 'smooth' : 'auto',
      });
      didMountScrollRef.current = true;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeDay?.iso]);

  if (!activeDay) return null;

  const activeLocations = locations && locations.length > 0 ? locations : LOCATIONS;
  const holidayCities = activeLocations.filter((city) =>
    holidays[city]?.includes(activeDay.iso)
  );

  const entries = roster.map((member) => {
    const code = grid[member.id]?.[activeDay.iso] ?? '';
    const holRef = code === 'H' ? holidayRefCells?.[member.id]?.[activeDay.iso] : undefined;
    const isPCO = code === 'CO' && Boolean(redeemedCOCells?.[member.id]?.[activeDay.iso]);
    return { member, code, holRef, isPCO };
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
    if (selectionMode) { onSelectCell?.(member.id, activeDay.iso); return; }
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
          items.map(({ member, code, holRef, isPCO }) => {
            const st = getShiftStyle(code, activeDay.isWeekend);
            const cellSelected = Boolean(selectedCells?.has(rotaCellKey(member.id, activeDay.iso)));
            return (
              <button
                key={member.id}
                type="button"
                onClick={() => handleMemberTap(member)}
                data-rota-member={selectionMode && !readOnly ? member.id : undefined}
                data-rota-date={selectionMode && !readOnly ? activeDay.iso : undefined}
                aria-pressed={selectionMode && !readOnly ? cellSelected : undefined}
                className={`flex min-h-[48px] w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2.5 text-left transition ${
                  readOnly ? 'cursor-default' : 'active:scale-[0.99] hover:bg-slate-50'
                } ${cellSelected && selectionMode ? 'ring-2 ring-inset ring-emerald-500 bg-emerald-50' : ''}`}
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
                      className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${getLocationBadgeStyle(member.location, activeLocations)}`}
                    >
                      {member.location}
                    </span>
                  </div>
                </div>
                {cellSelected && selectionMode && <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-emerald-700" />}
                <span
                  className={`inline-flex min-w-[3.4rem] flex-col items-center justify-center rounded-md px-2.5 py-1.5 text-xs leading-tight shrink-0 ${st.badgeClass}`}
                >
                  <span>
                    {code || 'Blank'}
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
        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
          <button
            type="button"
            disabled={selectedIdx <= 0}
            onClick={() => days[selectedIdx - 1] && setSelectedIso(days[selectedIdx - 1].iso)}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" />
            Prev
          </button>

          <div className="min-w-0 text-center [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-center justify-center gap-1.5 text-sm font-bold text-slate-900">
              <Calendar className="h-4 w-4 text-emerald-700" />
              <span>
                {activeDay.dowLabel}, {activeDay.shortLabel}
              </span>
              {activeDay.iso === todayIso && (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                  Today
                </span>
              )}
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
            {hasTodayInMonth && activeDay.iso !== todayIso && (
              <button
                type="button"
                onClick={() => setSelectedIso(todayIso)}
                className="mt-1 inline-flex max-w-full items-center rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                Jump to Today
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={selectedIdx >= days.length - 1}
            onClick={() => days[selectedIdx + 1] && setSelectedIso(days[selectedIdx + 1].iso)}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            Next
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Date Pills */}
        <div className="rota-scroll flex gap-1.5 overflow-x-auto pb-1">
          {days.map((d) => {
            const active = d.iso === activeDay.iso;
            const isToday = d.iso === todayIso;
            const hasHol = activeLocations.some((city) =>
              holidays[city]?.includes(d.iso)
            );
            return (
              <button
                key={d.iso}
                ref={(el) => {
                  pillRefs.current[d.iso] = el;
                }}
                type="button"
                onClick={() => setSelectedIso(d.iso)}
                className={`shrink-0 rounded-lg border px-2.5 py-2 text-center text-[11px] font-semibold transition min-w-[62px] ${
                  active
                    ? 'border-emerald-700 bg-emerald-700 text-white shadow-xs'
                    : isToday
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-400'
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

        {/* Quick Mobile Shift Headcount Strip */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="rounded-md bg-sky-50 border border-sky-200 px-2 py-1 font-semibold text-sky-900">
            Morning: {morning.length}
          </span>
          <span className="rounded-md bg-slate-100 border border-slate-200 px-2 py-1 font-semibold text-slate-800">
            Afternoon: {afternoon.length}
          </span>
          {weekendMarkers.length > 0 && (
            <span className="rounded-md bg-blue-50 border border-blue-200 px-2 py-1 font-semibold text-blue-900">
              Weekend Team: {weekendMarkers.length}
            </span>
          )}
          {general.length > 0 && (
            <span className="rounded-md bg-violet-50 border border-violet-200 px-2 py-1 font-semibold text-violet-900">
              Gen: {general.length}
            </span>
          )}
          {standby.length > 0 && (
            <span className="rounded-md bg-rose-50 border border-rose-200 px-2 py-1 font-semibold text-rose-800">
              Standby: {standby.length}
            </span>
          )}
          <span className="rounded-md bg-slate-50 border border-slate-200 px-2 py-1 font-medium text-slate-600">
            Off / Leave: {offLeaves.length}
          </span>
        </div>

        {/* Coverage Status Summary for selected day (Editor view) */}
        {showAuditColumns && (() => {
          const dayCov = coverage.find((c) => c.iso === activeDay.iso);
          if (!dayCov) return null;
          return (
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
          );
        })()}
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
        {(activeDay.isWeekend || general.length > 0) &&
          renderGroupCard(
            'General Shift (Gen)',
            <Clock className="h-4 w-4 text-violet-700" />,
            general,
            'bg-violet-50 text-violet-950',
            'No Gen shift on this weekend'
          )}
        {(activeDay.isWeekend || standby.length > 0) &&
          renderGroupCard(
            'STANDBY Backup',
            <Shield className="h-4 w-4 text-red-600" />,
            standby,
            'bg-rose-50 text-rose-950',
            'No STANDBY assigned'
          )}
        {(!activeDay.isWeekend || weekendMarkers.length > 0) &&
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
            {(() => {
              const coInfo = getMemberCOStatusForDate({
                member: editingMember,
                dateIso: activeDay.iso,
                days,
                grid,
                holidays,
                metadata: metadata ?? { holidayWorkedCells: {}, redeemedCOCells: redeemedCOCells ?? {}, holidayRefCells: holidayRefCells ?? {}, warnings: [], generatedAt: '' },
                carryOver,
                previousMonthGrid,
                previousMonthRedeemed,
              });
              const hasNoCO = coInfo.remainingRecoveryCO === 0 && coInfo.pendingCO === 0;
              return (
                <div
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                    hasNoCO
                      ? 'border-rose-200 bg-rose-50 text-rose-900'
                      : coInfo.workedPriorWeekend && coInfo.remainingRecoveryCO > 0
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  {hasNoCO
                    ? `No weekend comp-off or Pending CO available — assigning CO here will warn in Flag Summary and block Publish.`
                    : coInfo.workedPriorWeekend && coInfo.remainingRecoveryCO > 0
                    ? `Weekend comp-off available: ${coInfo.remainingRecoveryCO} day(s) left · Pending CO: +${coInfo.pendingCO}`
                    : `No prior weekend comp-off · Pending CO: +${coInfo.pendingCO} (use CO (Redeem Pending CO))`}
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
};
