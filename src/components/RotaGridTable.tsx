import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import {
  ALL_SHIFT_CODES,
  LOCATIONS,
  ROLE_BADGE_STYLES,
  SHIFT_STYLES,
  getLocationBadgeStyle,
  getLocationDotClass,
  getShiftStyle,
} from '../constants';
import {
  CarryOverMap,
  DayCoverage,
  DayInfo,
  HolidayMap,
  MemberStats,
  RotaGrid,
  RotaMetadata,
  ShiftCode,
  TeamMember,
} from '../types';
import { computeDisplayPendingCO, getMemberCOStatusForDate, type UnbackedCOCell } from '../engine/stats';
import { formatShortDate, getTodayLocalIso } from '../utils/dateUtils';
import type { RotaCellAddress } from '../utils/rotaCellSelection';

interface RotaGridTableProps {
  locations?: string[];
  roster: TeamMember[];
  days: DayInfo[];
  grid: RotaGrid;
  holidays: HolidayMap;
  stats: MemberStats[];
  coverage: DayCoverage[];
  redeemedCOCells?: Record<string, Record<string, boolean>>;
  holidayRefCells?: Record<string, Record<string, string>>;
  metadata?: RotaMetadata | null;
  carryOver?: CarryOverMap | null;
  previousMonthGrid?: RotaGrid | null;
  previousMonthRedeemed?: Record<string, Record<string, boolean>> | null;
  unbackedCOCells?: UnbackedCOCell[];
  onCellChange: (
    memberId: string,
    dateIso: string,
    nextCode: ShiftCode,
    redeemPCO?: boolean,
    holidayRefDate?: string
  ) => void;
  readOnly?: boolean;
  selectionMode?: boolean;
  selectedCells?: ReadonlyMap<string, RotaCellAddress>;
  onSelectCell?: (memberId: string, dateIso: string) => void;
  showAuditColumns?: boolean;
  onLockedCellClick?: () => void;
}

interface ActiveEditor {
  memberId: string;
  dateIso: string;
  memberName: string;
  dateLabel: string;
}

// Pass only this member's values so toggling a cell does not rebuild the entire month.
const MemberDates = React.memo(function MemberDates({
  member, days, row, holidays, holidayRefs, redeemed, selectedDates, editingDate, activeLocations,
  readOnly, selectionMode, onSelectCell, onLockedCellClick, setCustomHolRef, setRedeemHolPCO, setActiveEditor,
}: Pick<RotaGridTableProps, 'days' | 'holidays' | 'readOnly' | 'selectionMode' | 'onSelectCell' | 'onLockedCellClick'> & {
  member: TeamMember;
  row?: RotaGrid[string];
  holidayRefs?: Record<string, string>;
  redeemed?: Record<string, boolean>;
  selectedDates?: string;
  editingDate?: string;
  activeLocations: string[];
  setCustomHolRef: (value: string) => void;
  setRedeemHolPCO: (value: boolean) => void;
  setActiveEditor: (editor: ActiveEditor) => void;
}) {
  return <>
    {days.map((day) => {
      const code = row?.[day.iso] ?? '';
      const st = getShiftStyle(code, day.isWeekend);
      const isMemberHoliday = holidays[member.location]?.includes(day.iso);
      const holRefIso =
        code === 'H' ? holidayRefs?.[day.iso] : undefined;
      const hasAltHolidayRef = Boolean(holRefIso && holRefIso !== day.iso);
      const isRedeemedPCO =
        code === 'CO' && Boolean(redeemed?.[day.iso]);
      const cellSelected = selectedDates?.includes(day.iso) ?? false;
      const isEditing = editingDate === day.iso;

      return (
        <td
          key={day.iso}
          data-rota-member={!readOnly ? member.id : undefined}
          data-rota-date={!readOnly ? day.iso : undefined}
          role={selectionMode && !readOnly ? 'button' : undefined}
          tabIndex={selectionMode && !readOnly ? 0 : undefined}
          aria-pressed={selectionMode && !readOnly ? cellSelected : undefined}
          aria-label={selectionMode && !readOnly ? `${member.name}, ${day.iso}, ${code || 'Blank'}` : undefined}
          onKeyDown={event => {
            if (selectionMode && !readOnly && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault(); onSelectCell?.(member.id, day.iso);
            }
          }}
          onClick={() => {
            if (readOnly) {
              onLockedCellClick?.();
              return;
            }
            if (selectionMode) { onSelectCell?.(member.id, day.iso); return; }
            setCustomHolRef(
              holidayRefs?.[day.iso] ?? ''
            );
            setRedeemHolPCO(
              code === 'H' && holidayRefs?.[day.iso]
                ? Boolean(redeemed?.[day.iso])
                : true
            );
            setActiveEditor({
              memberId: member.id,
              dateIso: day.iso,
              memberName: member.name,
              dateLabel: `${day.dowLabel} ${day.shortLabel}`,
            });
          }}
          title={`${member.name} (${member.location}, ${member.role}) · ${day.dowLabel} ${day.shortLabel}${
            isMemberHoliday ? ' · City Holiday' : ''
          }${
            hasAltHolidayRef && holRefIso
              ? ` · Holiday off in lieu of ${formatShortDate(holRefIso)}`
              : isRedeemedPCO
              ? ' · Comp Off (Redeeming Pending CO)'
              : code
              ? ` · ${st.description}`
              : ' · Blank / Off'
          }${readOnly ? '' : ' — click to edit'}`}
          className={`relative border-r border-slate-200 px-0.5 py-1 text-center text-[11px] transition select-none ${
            readOnly ? '' : 'cursor-pointer hover:brightness-95'
          } ${
            code
              ? st.cellClass
              : day.isWeekend
              ? 'bg-blue-50/90 text-slate-300'
              : 'bg-white text-slate-300'
          } ${cellSelected && selectionMode ? 'ring-2 ring-inset ring-emerald-500 z-10' : ''} ${isEditing ? 'ring-2 ring-inset ring-slate-900 z-10' : ''}`}
        >
          <div className="flex min-h-[38px] sm:min-h-[26px] items-center justify-center relative">
            {hasAltHolidayRef && holRefIso ? (
              <div className="flex flex-col items-center justify-center leading-none">
                <span>H</span>
                <span className="text-[8px] font-medium text-purple-100">
                  {formatShortDate(holRefIso)}
                </span>
              </div>
            ) : (
              <span>{code || ''}</span>
            )}
            {cellSelected && selectionMode && <CheckCircle2 aria-hidden="true" className="absolute right-0 top-0 h-3 w-3 text-emerald-600 bg-white rounded-full" />}
            {isRedeemedPCO && (
              <span
                className="ml-0.5 text-[9px] font-bold text-rose-900"
                title="Redeeming Pending CO"
              >
                •
              </span>
            )}
            {isMemberHoliday && (
              <span
                className={`absolute -top-0.5 right-0 h-1.5 w-1.5 rounded-full ${getLocationDotClass(member.location, activeLocations)}`}
                title={`${member.location} holiday`}
              />
            )}
          </div>
        </td>
      );
    })}
  </>;
});

export const RotaGridTable: React.FC<RotaGridTableProps> = ({
  locations,
  roster,
  days,
  grid,
  holidays,
  stats,
  coverage,
  redeemedCOCells,
  holidayRefCells,
  metadata,
  carryOver,
  previousMonthGrid,
  previousMonthRedeemed,
  unbackedCOCells,
  onCellChange,
  readOnly = false,
  selectionMode = false,
  selectedCells,
  onSelectCell,
  showAuditColumns = true,
  onLockedCellClick,
}) => {
  const todayIso = getTodayLocalIso();
  const [activeEditor, setActiveEditor] = useState<ActiveEditor | null>(null);
  useEffect(() => { if (selectionMode) setActiveEditor(null); }, [selectionMode]);
  const [customHolRef, setCustomHolRef] = useState<string>('');
  const [redeemHolPCO, setRedeemHolPCO] = useState<boolean>(true);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const todayHeaderRef = useRef<HTMLTableCellElement | null>(null);

  React.useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const headers = Array.from(container.querySelectorAll<HTMLElement>('thead tr:first-child th')).slice(0, 3);
    const measure = () => {
      const width = headers.reduce((sum, header) => sum +
        (getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().width : 0), 0);
      container.style.scrollPaddingLeft = width + 'px';
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    headers.forEach(header => observer.observe(header));
    return () => observer.disconnect();
  }, []);

  const monthSig = `${days[0]?.iso ?? ''}-${days.length}`;
  useEffect(() => {
    const container = scrollContainerRef.current;
    const th = todayHeaderRef.current;
    if (!container || !th) return;
    // Scroll today's column into horizontal center view smoothly on load / month change
    const timer = window.setTimeout(() => {
      const targetLeft = Math.max(0, th.offsetLeft - container.clientWidth / 2 + th.offsetWidth / 2);
      container.scrollTo({ left: targetLeft, behavior: 'smooth' });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [monthSig]);

  const selectionByMember = React.useMemo(() => {
    // ISO dates have a fixed width. Identical date strings compare equal across selections.
    const selected = new Map<string, string>();
    for (const { memberId, dateIso } of selectedCells?.values() ?? []) {
      selected.set(memberId, (selected.get(memberId) ?? '') + '|' + dateIso);
    }
    return selected;
  }, [selectedCells]);
  const statsById = React.useMemo(() => new Map(stats.map(s => [s.memberId, s])), [stats]);
  const coverageByIso = React.useMemo(() => new Map(coverage.map(c => [c.iso, c])), [coverage]);
  const unbackedCOByMember = React.useMemo(() => {
    const map = new Map<string, UnbackedCOCell[]>();
    for (const u of unbackedCOCells ?? []) {
      const list = map.get(u.memberId) ?? [];
      list.push(u);
      map.set(u.memberId, list);
    }
    return map;
  }, [unbackedCOCells]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveEditor(null);
    };
    const handleClickOutside = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        setActiveEditor(null);
      }
    };
    if (activeEditor) {
      document.addEventListener('keydown', handleKey);
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [activeEditor]);

  const activeLocations = locations && locations.length > 0 ? locations : LOCATIONS;
  const getHolidayCities = (iso: string): string[] => {
    return activeLocations.filter((city) => holidays[city]?.includes(iso));
  };

  return (
    <div className="relative rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600 sm:hidden">
        <span>Swipe grid horizontally to view all dates</span>
        {days.some((d) => d.iso === todayIso) && (
          <button
            type="button"
            onClick={() => {
              const container = scrollContainerRef.current;
              const th = todayHeaderRef.current;
              if (container && th) {
                container.scrollTo({
                  left: Math.max(0, th.offsetLeft - container.clientWidth / 2 + th.offsetWidth / 2),
                  behavior: 'smooth',
                });
              }
            }}
            className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800"
          >
            Today
          </button>
        )}
      </div>
      <div ref={scrollContainerRef} role="region" aria-label="Rota dates" tabIndex={0} className="rota-scroll overflow-x-auto snap-x snap-proximity focus-visible:outline-2 focus-visible:outline-emerald-700">
        <table className="w-max min-w-full border-collapse text-xs">
          <thead>
            {/* Row 1: Day of Week */}
            <tr className="bg-slate-800 text-slate-100">
              <th
                rowSpan={2}
                className="sticky left-0 z-30 w-[92px] min-w-[92px] sm:w-[136px] sm:min-w-[136px] border-b border-r border-slate-700 bg-slate-800 px-2 sm:px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide sticky-left-shadow md:shadow-none"
              >
                Member
              </th>
              <th
                rowSpan={2}
                className="md:sticky md:left-[136px] md:z-30 w-[84px] min-w-[84px] sm:w-[92px] sm:min-w-[92px] border-b border-r border-slate-700 bg-slate-800 px-2 py-2 text-left text-[11px] font-semibold uppercase tracking-wide"
              >
                Location
              </th>
              <th
                rowSpan={2}
                className="md:sticky md:left-[228px] md:z-30 w-[72px] min-w-[72px] border-b border-r border-slate-600 bg-slate-800 px-2 py-2 text-left text-[11px] font-semibold uppercase tracking-wide md:sticky-left-shadow"
              >
                Role
              </th>
              {days.map((d) => {
                const holCities = getHolidayCities(d.iso);
                const isToday = d.iso === todayIso;
                return (
                  <th
                    key={d.iso}
                    ref={isToday ? todayHeaderRef : undefined}
                    title={
                      holCities.length > 0
                        ? `Holiday: ${holCities.join(', ')}`
                        : `${d.dowLabel}, ${d.shortLabel}`
                    }
                    className={`snap-start w-[58px] min-w-[58px] border-b border-r border-slate-700 px-1 py-1 text-center text-[10px] font-semibold uppercase tracking-wide ${
                      isToday
                        ? 'bg-emerald-900 text-emerald-200 ring-2 ring-inset ring-emerald-400'
                        : d.isWeekend
                        ? 'bg-slate-900 text-amber-300'
                        : 'bg-slate-800 text-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-center gap-0.5">
                      <span>{d.dowLabel}</span>
                      {holCities.map((c) => (
                        <span
                          key={c}
                          className={`inline-block h-1.5 w-1.5 rounded-full ${getLocationDotClass(c, activeLocations)}`}
                          title={`${c} Holiday`}
                        />
                      ))}
                    </div>
                  </th>
                );
              })}

              {/* Summary Header Group */}
              {showAuditColumns ? (
                <>
                  <th
                    rowSpan={2}
                    className="lg:sticky lg:right-[290px] lg:z-30 w-[56px] min-w-[56px] border-b border-l border-r border-slate-600 bg-slate-900 px-1 py-1 text-center text-[10px] font-semibold leading-tight lg:sticky-right-shadow"
                    title="Total assigned shifts"
                  >
                    Total
                    <br />
                    Shifts
                  </th>
                  <th
                    rowSpan={2}
                    className="lg:sticky lg:right-[232px] lg:z-30 w-[58px] min-w-[58px] border-b border-r border-slate-700 bg-slate-900 px-1 py-1 text-center text-[10px] font-semibold leading-tight"
                    title="Weekend Shifts Worked"
                  >
                    Wknd
                    <br />
                    Shifts
                  </th>
                  <th
                    rowSpan={2}
                    className="lg:sticky lg:right-[174px] lg:z-30 w-[58px] min-w-[58px] border-b border-r border-slate-700 bg-slate-900 px-1 py-1 text-center text-[10px] font-semibold leading-tight"
                    title="Holiday Shifts Worked"
                  >
                    Hol
                    <br />
                    Shifts
                  </th>
                  <th
                    rowSpan={2}
                    className="lg:sticky lg:right-[116px] lg:z-30 w-[58px] min-w-[58px] border-b border-r border-slate-700 bg-slate-900 px-1 py-1 text-center text-[10px] font-semibold leading-tight"
                    title="Cumulative Pending Comp Offs (incl. carry-over)"
                  >
                    Pending
                    <br />
                    CO
                  </th>
                  <th
                    rowSpan={2}
                    className="lg:sticky lg:right-[58px] lg:z-30 w-[58px] min-w-[58px] border-b border-r border-slate-700 bg-slate-900 px-1 py-1 text-center text-[10px] font-semibold leading-tight"
                    title="Shift Lead Count (SLM + SLA)"
                  >
                    SLM/
                    <br />
                    SLA
                  </th>
                  <th
                    rowSpan={2}
                    className="lg:sticky lg:right-0 lg:z-30 w-[58px] min-w-[58px] border-b border-slate-700 bg-slate-900 px-1 py-1 text-center text-[10px] font-semibold leading-tight"
                    title="Alerts Count (IML + IAL)"
                  >
                    IML/
                    <br />
                    IAL
                  </th>
                </>
              ) : (
                <th
                  rowSpan={2}
                  className="lg:sticky lg:right-0 lg:z-30 w-[68px] min-w-[68px] border-b border-l border-slate-600 bg-slate-900 px-1 py-1 text-center text-[10px] font-semibold leading-tight lg:sticky-right-shadow"
                  title="Pending Comp Offs (incl. carry-over)"
                >
                  Pending
                  <br />
                  CO
                </th>
              )}
            </tr>

            {/* Row 2: Date (e.g. 1-Dec) */}
            <tr className="bg-slate-700 text-white">
              {days.map((d) => {
                const isToday = d.iso === todayIso;
                return (
                  <th
                    key={d.iso}
                    title={d.isOverflow ? `${d.shortLabel} (extended from month end to Sunday)` : d.shortLabel}
                    className={`border-b border-r border-slate-600 px-1 py-1 text-center text-[11px] font-medium ${
                      isToday
                        ? 'bg-emerald-700 text-white font-bold'
                        : d.isOverflow
                        ? 'bg-slate-600/80 text-sky-200 italic'
                        : d.isWeekend
                        ? 'bg-slate-800 text-amber-200'
                        : 'bg-slate-700 text-slate-100'
                    }`}
                  >
                    {d.shortLabel}
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-200">
            {roster.map((member) => {
              const s = statsById.get(member.id);
              const isLead = member.role === 'Lead';
              return (
                <tr key={member.id} className="group hover:bg-slate-50/70">
                  {/* Sticky Left: Member */}
                  <td
                    className={`sticky left-0 z-20 border-r border-slate-200 px-2.5 sm:px-3 py-1.5 font-semibold text-slate-800 max-w-[112px] sm:max-w-[136px] whitespace-normal [overflow-wrap:anywhere] sticky-left-shadow md:shadow-none ${
                      isLead ? 'bg-purple-50' : 'bg-white group-hover:bg-slate-50'
                    }`}
                  >
                    {member.name}
                  </td>
                  {/* Sticky Left: Location */}
                  <td
                    className={`md:sticky md:left-[136px] md:z-20 border-r border-slate-200 px-2 py-1.5 whitespace-nowrap ${
                      isLead ? 'bg-purple-50' : 'bg-white group-hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none ${getLocationBadgeStyle(member.location, activeLocations)}`}
                    >
                      {member.location}
                    </span>
                  </td>
                  {/* Sticky Left: Role */}
                  <td
                    className={`md:sticky md:left-[228px] md:z-20 border-r border-slate-300 px-2 py-1.5 whitespace-nowrap md:sticky-left-shadow ${
                      isLead ? 'bg-purple-50' : 'bg-white group-hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${ROLE_BADGE_STYLES[member.role]}`}
                    >
                      {member.role}
                    </span>
                  </td>

                  {/* Date Cells */}
                  <MemberDates
                    member={member} days={days} row={grid[member.id]} holidays={holidays}
                    holidayRefs={holidayRefCells?.[member.id]} redeemed={redeemedCOCells?.[member.id]}
                    selectedDates={selectionByMember.get(member.id)}
                    editingDate={activeEditor?.memberId === member.id ? activeEditor.dateIso : undefined}
                    activeLocations={activeLocations} readOnly={readOnly} selectionMode={selectionMode}
                    onSelectCell={onSelectCell} onLockedCellClick={onLockedCellClick}
                    setCustomHolRef={setCustomHolRef} setRedeemHolPCO={setRedeemHolPCO} setActiveEditor={setActiveEditor}
                  />

                  {/* Sticky Right Summary Columns */}
                  {showAuditColumns ? (
                    <>
                      <td className="lg:sticky lg:right-[290px] lg:z-20 border-l border-r border-slate-300 bg-white px-1 py-1 text-center font-bold text-slate-900 lg:sticky-right-shadow group-hover:bg-slate-50">
                        {s?.totalShifts ?? 0}
                      </td>
                      <td className="lg:sticky lg:right-[232px] lg:z-20 border-r border-slate-200 bg-white px-1 py-1 text-center font-medium text-slate-700 group-hover:bg-slate-50">
                        {s?.weekendShifts ?? 0}
                      </td>
                      <td className="lg:sticky lg:right-[174px] lg:z-20 border-r border-slate-200 bg-white px-1 py-1 text-center font-medium text-slate-700 group-hover:bg-slate-50">
                        {s?.holidayShifts ?? 0}
                      </td>
                      <td className="lg:sticky lg:right-[116px] lg:z-20 border-r border-slate-200 bg-white px-1 py-1 text-center group-hover:bg-slate-50">
                        {(() => {
                          const unbacked = unbackedCOByMember.get(member.id) ?? [];
                          const displayPCO = computeDisplayPendingCO(s, unbacked);
                          const pcoText = displayPCO > 0 ? `+${displayPCO}` : String(displayPCO);
                          if (unbacked.length > 0 || displayPCO < 0) {
                            return (
                              <span
                                className="inline-flex min-w-[1.75rem] justify-center rounded-full border border-red-300 bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-800"
                                title={
                                  unbacked.length > 0
                                    ? unbacked.map((u) => u.message).join(' · ')
                                    : `Pending CO deficit: ${displayPCO}`
                                }
                              >
                                {pcoText} !
                              </span>
                            );
                          }
                          return displayPCO > 0 ? (
                            <span
                              className="inline-flex min-w-[1.5rem] justify-center rounded-full bg-rose-100 px-1 py-0.5 text-[10px] font-bold text-rose-700"
                              title={
                                s?.carryOverPendingCO
                                  ? `Carry-over: ${s.carryOverPendingCO}, This month net: ${s.monthNetPendingCO}`
                                  : 'Earned this month'
                              }
                            >
                              +{displayPCO}
                            </span>
                          ) : (
                            <span className="text-slate-600">0</span>
                          );
                        })()}
                      </td>
                      <td className="lg:sticky lg:right-[58px] lg:z-20 border-r border-slate-200 bg-white px-1 py-1 text-center font-semibold text-emerald-800 group-hover:bg-slate-50">
                        {s?.slmSlaCount ?? 0}
                      </td>
                      <td className="lg:sticky lg:right-0 lg:z-20 bg-white px-1 py-1 text-center font-semibold text-teal-800 group-hover:bg-slate-50">
                        {s?.imlIalCount ?? 0}
                      </td>
                    </>
                  ) : (
                    <td className="lg:sticky lg:right-0 lg:z-20 border-l border-slate-300 bg-white px-1 py-1 text-center lg:sticky-right-shadow group-hover:bg-slate-50">
                      {(() => {
                        const unbacked = unbackedCOByMember.get(member.id) ?? [];
                        const displayPCO = computeDisplayPendingCO(s, unbacked);
                        const pcoText = displayPCO > 0 ? `+${displayPCO}` : String(displayPCO);
                        if (unbacked.length > 0 || displayPCO < 0) {
                          return (
                            <span
                              className="inline-flex min-w-[1.75rem] justify-center rounded-full border border-red-300 bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-800"
                              title={
                                unbacked.length > 0
                                  ? unbacked.map((u) => u.message).join(' · ')
                                  : `Pending CO deficit: ${displayPCO}`
                              }
                            >
                              {pcoText} !
                            </span>
                          );
                        }
                        return displayPCO > 0 ? (
                          <span className="inline-flex min-w-[1.5rem] justify-center rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                            +{displayPCO}
                          </span>
                        ) : (
                          <span className="text-slate-600">0</span>
                        );
                      })()}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>

          {/* Bottom Coverage Check Rows (Admin/Editor only) */}
          {showAuditColumns && (
            <tfoot className="border-t-2 border-slate-300 bg-slate-50 text-[11px]">
            {/* IM Coverage */}
            <tr>
              <td
                className="sticky left-0 z-20 border-b border-r border-slate-200 bg-sky-50 px-2 sm:px-3 py-1.5 font-semibold text-sky-900 whitespace-nowrap sticky-left-shadow md:shadow-none"
              >
                IM Count
              </td>
              <td
                colSpan={2}
                className="md:sticky md:left-[136px] md:z-20 border-b border-r border-slate-300 bg-sky-50 px-2 py-1.5 font-normal text-sky-700 whitespace-nowrap md:sticky-left-shadow"
              >
                (excl. Lead/NJ)
              </td>
              {days.map((d) => {
                const c = coverageByIso.get(d.iso);
                const bad = !c || c.imCount === 0 || !c.imHasSME;
                return (
                  <td
                    key={d.iso}
                    title={
                      c
                        ? `IM: ${c.imCount} · SME: ${c.imHasSME ? 'Yes' : 'NO'}${
                            c.warnings.length ? ` · ${c.warnings.join('; ')}` : ''
                          }`
                        : ''
                    }
                    className={`border-b border-r border-slate-200 px-1 py-1 text-center font-bold ${
                      bad
                        ? 'bg-red-100 text-red-700'
                        : 'bg-sky-50/70 text-sky-900'
                    }`}
                  >
                    {c?.imCount ?? 0}
                    {bad && <span className="ml-0.5 text-[9px]">!</span>}
                  </td>
                );
              })}
              <td colSpan={6} className="lg:sticky lg:right-0 lg:z-20 border-b border-l border-slate-300 bg-slate-100 px-2 py-1 text-center text-[10px] text-slate-600 lg:sticky-right-shadow">
                Daily Coverage Check
              </td>
            </tr>

            {/* IA Coverage */}
            <tr>
              <td
                className="sticky left-0 z-20 border-b border-r border-slate-200 bg-slate-100 px-2 sm:px-3 py-1.5 font-semibold text-slate-800 whitespace-nowrap sticky-left-shadow md:shadow-none"
              >
                IA Count
              </td>
              <td
                colSpan={2}
                className="md:sticky md:left-[136px] md:z-20 border-b border-r border-slate-300 bg-slate-100 px-2 py-1.5 font-normal text-slate-600 whitespace-nowrap md:sticky-left-shadow"
              >
                (excl. Lead/NJ)
              </td>
              {days.map((d) => {
                const c = coverageByIso.get(d.iso);
                const bad = !c || c.iaCount === 0 || !c.iaHasSME;
                return (
                  <td
                    key={d.iso}
                    title={
                      c
                        ? `IA: ${c.iaCount} · SME: ${c.iaHasSME ? 'Yes' : 'NO'}${
                            c.warnings.length ? ` · ${c.warnings.join('; ')}` : ''
                          }`
                        : ''
                    }
                    className={`border-b border-r border-slate-200 px-1 py-1 text-center font-bold ${
                      bad
                        ? 'bg-red-100 text-red-700'
                        : 'bg-slate-100/80 text-slate-800'
                    }`}
                  >
                    {c?.iaCount ?? 0}
                    {bad && <span className="ml-0.5 text-[9px]">!</span>}
                  </td>
                );
              })}
              <td colSpan={6} className="lg:sticky lg:right-0 lg:z-20 border-b border-l border-slate-300 bg-slate-100 px-2 py-1 text-center text-[10px] text-slate-600 lg:sticky-right-shadow">
                SME Required / Shift
              </td>
            </tr>

            {/* Gen + Status Row */}
            <tr>
              <td
                className="sticky left-0 z-20 border-r border-slate-200 bg-indigo-50 px-2 sm:px-3 py-1.5 font-semibold text-indigo-900 whitespace-nowrap sticky-left-shadow md:shadow-none"
              >
                Gen / Status
              </td>
              <td
                colSpan={2}
                className="md:sticky md:left-[136px] md:z-20 border-r border-slate-300 bg-indigo-50 px-2 py-1.5 text-[10px] text-indigo-700 whitespace-nowrap md:sticky-left-shadow"
              >
                Shift Health
              </td>
              {days.map((d) => {
                const c = coverageByIso.get(d.iso);
                const hasWarn = (c?.warnings.length ?? 0) > 0;
                return (
                  <td
                    key={d.iso}
                    title={
                      hasWarn
                        ? c?.warnings.join(' | ')
                        : `OK · Gen: ${c?.genCount ?? 0}${
                            c?.standbyCount ? ` · Standby: ${c.standbyCount}` : ''
                          }`
                    }
                    className={`border-r border-slate-200 px-1 py-1 text-center ${
                      hasWarn ? 'bg-red-50' : 'bg-indigo-50/30'
                    }`}
                  >
                    <div className="flex items-center justify-center gap-0.5">
                      {(c?.genCount ?? 0) > 0 && (
                        <span className="font-semibold text-indigo-700">{c?.genCount}</span>
                      )}
                      {hasWarn ? (
                        <AlertTriangle className="h-3.5 w-3.5 text-red-600" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      )}
                    </div>
                  </td>
                );
              })}
              <td colSpan={6} className="lg:sticky lg:right-0 lg:z-20 border-l border-slate-300 bg-slate-100 px-2 py-1 text-center text-[10px] font-medium text-slate-600 lg:sticky-right-shadow">
                {coverage.filter((c) => c.warnings.length > 0).length === 0 ? (
                  <span className="text-emerald-700 font-semibold">All Days OK</span>
                ) : (
                  <span className="text-red-700 font-semibold">
                    {coverage.filter((c) => c.warnings.length > 0).length} day(s) flagged
                  </span>
                )}
              </td>
            </tr>
            </tfoot>
          )}
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500">
        <span>
          Totals reflect in-month calendar days only (italic blue dates are month-end spillover through Sunday).
        </span>
        {showAuditColumns && (
          <span>
            <strong className="text-rose-700">CO•</strong> redeems Pending CO ·{' '}
            <strong className="text-purple-700">H + date</strong> marks holiday off for that date
          </span>
        )}
      </div>

      {/* Click-to-Edit Shift Selector Modal / Floating Bar */}
      {activeEditor && (
        <div
          ref={popoverRef}
          className="fixed inset-x-2 bottom-2 sm:inset-x-auto sm:bottom-5 sm:left-1/2 z-50 sm:-translate-x-1/2 rounded-xl border border-slate-300 bg-white px-4 py-3 shadow-2xl max-h-[75vh] overflow-y-auto"
        >
          <div className="mb-2 flex items-center justify-between gap-6">
            <div>
              <span className="text-xs font-semibold text-slate-900">
                {activeEditor.memberName}
              </span>
              <span className="mx-1.5 text-slate-300">•</span>
              <span className="text-xs font-medium text-slate-600">
                {activeEditor.dateLabel}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveEditor(null)}
              className="text-xs font-medium text-slate-600 hover:text-slate-800"
            >
              Close (Esc)
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 max-w-[580px]">
            {ALL_SHIFT_CODES.map((code) => {
              const st = SHIFT_STYLES[code];
              const current =
                grid[activeEditor.memberId]?.[activeEditor.dateIso] ?? '';
              const currentRedeemed = Boolean(
                redeemedCOCells?.[activeEditor.memberId]?.[activeEditor.dateIso]
              );
              const isSelected =
                code === 'CO' ? current === 'CO' && !currentRedeemed : current === code;
              return (
                <button
                  key={code || 'blank'}
                  type="button"
                  onClick={() => {
                    onCellChange(
                      activeEditor.memberId,
                      activeEditor.dateIso,
                      code
                    );
                    setActiveEditor(null);
                  }}
                  title={st.description}
                  className={`rounded-md px-2.5 py-1.5 text-xs transition ${
                    st.badgeClass
                  } ${
                    isSelected
                      ? 'ring-2 ring-slate-900 ring-offset-1 scale-105'
                      : 'hover:brightness-95'
                  }`}
                >
                  {code || 'Blank'}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                onCellChange(
                  activeEditor.memberId,
                  activeEditor.dateIso,
                  'CO',
                  true
                );
                setActiveEditor(null);
              }}
              title="Set CO and deduct 1 from Pending CO balance"
              className={`rounded-md border border-rose-400 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 ${
                (grid[activeEditor.memberId]?.[activeEditor.dateIso] ?? '') === 'CO' &&
                Boolean(redeemedCOCells?.[activeEditor.memberId]?.[activeEditor.dateIso])
                  ? 'ring-2 ring-slate-900 ring-offset-1 scale-105'
                  : ''
              }`}
            >
              CO (Redeem PCO)
            </button>
          </div>
          {/* Give H on this day referencing another holiday date (e.g. 20-Jan marked H for 15-Jan/12-Jan) */}
          {(() => {
            const editorMember = roster.find((m) => m.id === activeEditor.memberId);
            if (!editorMember) return null;
            const coInfo = getMemberCOStatusForDate({
              member: editorMember,
              dateIso: activeEditor.dateIso,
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
                className={`mt-2 rounded-md border px-2.5 py-1.5 text-[11px] ${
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
                  ? `Weekend comp-off available: ${coInfo.remainingRecoveryCO} day(s) left (${coInfo.usedRecoveryCO}/${coInfo.weekendQuota} used) · Pending CO: +${coInfo.pendingCO}`
                  : `No prior weekend comp-off (${coInfo.usedRecoveryCO}/${coInfo.weekendQuota} used) · Pending CO: +${coInfo.pendingCO} (use CO (Redeem PCO))`}
              </div>
            );
          })()}
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-200 pt-2 text-[11px]">
            <span className="font-semibold text-purple-800">Give H for holiday:</span>
            {Array.from(
              new Set(Object.values(holidays).flat())
            )
              .filter((d) => d !== activeEditor.dateIso)
              .sort()
              .map((holIso) => (
                <button
                  key={holIso}
                  type="button"
                  onClick={() => {
                    onCellChange(
                      activeEditor.memberId,
                      activeEditor.dateIso,
                      'H',
                      redeemHolPCO,
                      holIso
                    );
                    setActiveEditor(null);
                  }}
                  title={`Mark ${activeEditor.dateLabel} as H in lieu of ${formatShortDate(holIso)}`}
                  className="rounded bg-purple-100 border border-purple-300 px-2 py-0.5 font-semibold text-purple-900 hover:bg-purple-200"
                >
                  H ({formatShortDate(holIso)})
                </button>
              ))}
            <input
              type="date"
              value={customHolRef}
              onChange={(e) => setCustomHolRef(e.target.value)}
              className="rounded border border-slate-300 px-1.5 py-0.5 text-[11px]"
              title="Pick any holiday date"
            />
            <button
              type="button"
              disabled={!customHolRef}
              onClick={() => {
                if (!customHolRef) return;
                onCellChange(
                  activeEditor.memberId,
                  activeEditor.dateIso,
                  'H',
                  redeemHolPCO,
                  customHolRef
                );
                setActiveEditor(null);
              }}
              className="rounded bg-purple-700 px-2 py-0.5 font-semibold text-white hover:bg-purple-800 disabled:opacity-40"
            >
              Set H
            </button>
            <label className="ml-1 inline-flex items-center gap-1 text-[10px] text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={redeemHolPCO}
                onChange={(e) => setRedeemHolPCO(e.target.checked)}
                className="rounded border-slate-300 text-purple-700"
              />
              Redeem PCO
            </label>
          </div>
        </div>
      )}
    </div>
  );
};
