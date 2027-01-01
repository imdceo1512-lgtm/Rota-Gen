import { requestedCredits } from '../utils/validateBackup';
import React, { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  CalendarOff,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FileSpreadsheet,
  Download,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
  Shield,
  Lock,
  Unlock,
  CheckCircle2,
} from 'lucide-react';
import { LOCATIONS, MONTH_NAMES, getLocationBadgeStyle } from '../constants';
import {
  CarryOverMap,
  DayInfo,
  HolidayMap,
  LeaveRequest,
  LeaveRequestType,
  Location,
  MemberStats,
  RotaGrid,
  RotaMetadata,
  TeamMember,
  WeekendConfig,
  WeekendMode,
} from '../types';
import { getMemberCOStatusForDate, isHolidayForMember } from '../engine/stats';
import { addDaysIso, expandDateRange, formatShortDate, getWeekMondayIso, pad2 } from '../utils/dateUtils';

function formatDateRangesSummary(dates: string[]): string {
  const sorted = Array.from(new Set(dates)).sort();
  if (sorted.length === 0) return '';
  const groups: Array<[string, string]> = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    if (cur === addDaysIso(prev, 1)) {
      prev = cur;
    } else {
      groups.push([start, prev]);
      start = cur;
      prev = cur;
    }
  }
  groups.push([start, prev]);
  const text = groups
    .map(([s, e]) => (s === e ? formatShortDate(s) : `${formatShortDate(s)}–${formatShortDate(e)}`))
    .join(', ');
  return sorted.length === 1 ? text : `${text} (${sorted.length}d)`;
}

interface ControlPanelProps {
  locations?: string[];
  year: number;
  monthIndex: number;
  maxDateIso: string;
  onChangeMonthYear: (year: number, monthIndex: number) => void;
  morningHeadcount: number;
  onChangeMorningHeadcount: (count: number) => void;
  afternoonHeadcount: number;
  onChangeAfternoonHeadcount: (count: number) => void;
  teamDefaults?: {
    morning: number;
    afternoon: number;
    weekendMode: WeekendMode;
    enableStandby: boolean;
  };
  roster: TeamMember[];
  stats: MemberStats[];
  holidays: HolidayMap;
  grid: RotaGrid;
  days: DayInfo[];
  metadata?: RotaMetadata | null;
  carryOver?: CarryOverMap | null;
  previousMonthGrid?: RotaGrid | null;
  previousMonthRedeemed?: Record<string, Record<string, boolean>> | null;
  onAddHoliday: (location: Location, dateIso: string) => void;
  onAddHolidayAll: (dateIso: string) => void;
  onRemoveHoliday: (location: Location, dateIso: string) => void;
  leaveRequests: LeaveRequest[];
  onAddLeaveRequest: (req: Omit<LeaveRequest, 'id'>) => void;
  onUpdateLeaveRequest: (id: string, req: Omit<LeaveRequest, 'id'>) => void;
  onRemoveLeaveRequest: (id: string) => void;
  weekends: WeekendConfig[];
  onUpdateWeekend: (id: string, patch: Partial<WeekendConfig>) => void;
  onGenerate: () => void;
  onReset: () => void;
  onExportExcel: () => void;
  onExportCsv: () => void;
  hasGenerated: boolean;
  generatedAt?: string;
  isPublished: boolean;
  publishedAt?: string;
  publishedBy?: string;
  onPublish: () => void;
  onRequestForceUnpublish: () => void;
  isEditMode: boolean;
  unsavedEditCount: number;
  onToggleEditMode: () => void;
  onSaveManualEdits: () => void;
  onCancelManualEdits: () => void;
}

const YEAR_OPTIONS = [2025, 2026, 2027, 2028, 2029];
const WEEKEND_STAFFING: Record<WeekendMode, string> = {
  minimal: '2 (IM, IA)',
  reduced: '3 (IM, IA, Gen)',
  normal: '4 (IM, IML, IA, IAL)',
};

export const ControlPanel: React.FC<ControlPanelProps> = ({
  locations,
  year,
  monthIndex,
  maxDateIso,
  onChangeMonthYear,
  morningHeadcount,
  onChangeMorningHeadcount,
  afternoonHeadcount,
  onChangeAfternoonHeadcount,
  teamDefaults,
  roster,
  stats,
  holidays,
  grid,
  days,
  metadata,
  carryOver,
  previousMonthGrid,
  previousMonthRedeemed,
  onAddHoliday,
  onAddHolidayAll,
  onRemoveHoliday,
  leaveRequests,
  onAddLeaveRequest,
  onUpdateLeaveRequest,
  onRemoveLeaveRequest,
  weekends,
  onUpdateWeekend,
  onGenerate,
  onReset,
  onExportExcel,
  onExportCsv,
  hasGenerated,
  generatedAt,
  isPublished,
  publishedAt,
  publishedBy,
  onPublish,
  onRequestForceUnpublish,
  isEditMode,
  unsavedEditCount,
  onToggleEditMode,
  onSaveManualEdits,
  onCancelManualEdits,
}) => {
  const [expanded, setExpanded] = useState<boolean>(() =>
    !isPublished && (typeof window !== 'undefined' ? window.innerWidth >= 768 : true)
  );
  const [editingInputs, setEditingInputs] = useState(false);
  const previouslyPublished = useRef(isPublished);
  // Manual shift edits use their own save/cancel buffer. Input changes save immediately.
  const inputsLocked = !isEditMode && (isPublished || !editingInputs);
  const pendingGenSnapshotRef = useRef<string | null>(null);
  const [genFeedback, setGenFeedback] = useState<{ text: string; changed: boolean } | null>(null);

  const monthMin = `${year}-${pad2(monthIndex + 1)}-01`;
  const monthMax = maxDateIso;

  const activeLocations = locations && locations.length > 0 ? locations : LOCATIONS;
  // Local holiday picker state per city + All Locations
  const [allHolDate, setAllHolDate] = useState<string>('');
  const [holInput, setHolInput] = useState<Record<string, string>>({});

  // Local leave request form state
  const [leaveMemberId, setLeaveMemberId] = useState<string>(roster[0]?.id ?? '');
  const [leaveStart, setLeaveStart] = useState<string>(monthMin);
  const [leaveEnd, setLeaveEnd] = useState<string>('');
  const [leaveType, setLeaveType] = useState<LeaveRequestType>('CL');
  const [holidayRefDate, setHolidayRefDate] = useState<string>('');
  const [editingLeaveId, setEditingLeaveId] = useState<string | null>(null);
  const [editingCustomDates, setEditingCustomDates] = useState<string[] | null>(null);

  // The panel remounts for each team and month. Only reopen after the draft is confirmed.
  useEffect(() => {
    if (previouslyPublished.current !== isPublished) {
      setExpanded(!isPublished);
      setEditingInputs(!isPublished);
      previouslyPublished.current = isPublished;
    }
    if (isEditMode) {
      setEditingInputs(false);
      setExpanded(true);
    }
  }, [isPublished, isEditMode]);

  useEffect(() => {
    if (!inputsLocked) return;
    setLeaveStart(monthMin);
    setLeaveEnd('');
    setLeaveType('CL');
    setHolidayRefDate('');
    setEditingLeaveId(null);
    setEditingCustomDates(null);
    setAllHolDate('');
    setHolInput({});
  }, [monthMin, inputsLocked]);

  useEffect(() => {
    if (!generatedAt || pendingGenSnapshotRef.current === null) return;
    const changed = pendingGenSnapshotRef.current !== JSON.stringify(grid);
    pendingGenSnapshotRef.current = null;
    const timeStr = new Date(generatedAt).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setGenFeedback({
      changed,
      text: changed
        ? `Generated at ${timeStr} — schedule updated`
        : `Re-generated at ${timeStr} — identical inputs (no schedule changes)`,
    });
  }, [generatedAt, grid]);

  useEffect(() => {
    if (!genFeedback) return;
    const timer = window.setTimeout(() => setGenFeedback(null), 5000);
    return () => window.clearTimeout(timer);
  }, [genFeedback]);

  const handleGenerateClick = () => {
    pendingGenSnapshotRef.current = JSON.stringify(grid);
    onGenerate();
  };

  // Guard against deleted member remaining selected
  const validLeaveMemberId = roster.some((m) => m.id === leaveMemberId)
    ? leaveMemberId
    : roster[0]?.id ?? '';

  const selectedMemberStat = stats.find((s) => s.memberId === validLeaveMemberId);
  const rawPendingCO = selectedMemberStat?.carryOverPendingCO ?? 0;
  const memberObj = roster.find(m => m.id === validLeaveMemberId);
  const otherRequests = leaveRequests.filter(r => r.id !== editingLeaveId);
  const queuedRedeemCount = memberObj ? requestedCredits(otherRequests, memberObj, holidays).length : 0;
  const selectedPendingCO = Math.max(0, rawPendingCO - queuedRedeemCount);

  const handleAddHolidayClick = (loc: Location) => {
    if (inputsLocked) return;
    const val = holInput[loc];
    if (!val) return;
    onAddHoliday(loc, val);
    setHolInput((prev) => ({ ...prev, [loc]: '' }));
  };

  const handleAddAllHolidaysClick = () => {
    if (inputsLocked || !allHolDate) return;
    onAddHolidayAll(allHolDate);
    setAllHolDate('');
  };

  const startEditingLeave = (req: LeaveRequest) => {
    if (inputsLocked) return;
    const sorted = Array.from(new Set(req.dates)).sort();
    const span =
      sorted.length > 0 ? expandDateRange(sorted[0], sorted[sorted.length - 1]) : [];
    const isContiguous = span.length === sorted.length;

    setEditingLeaveId(req.id);
    setLeaveMemberId(req.memberId);
    setLeaveType(req.type);
    setHolidayRefDate(req.holidayRefDate ?? '');
    setLeaveStart(sorted[0] ?? monthMin);
    setLeaveEnd(sorted.length > 1 ? sorted[sorted.length - 1] : '');
    setEditingCustomDates(isContiguous ? null : sorted);
  };

  const cancelEditingLeave = () => {
    setEditingLeaveId(null);
    setEditingCustomDates(null);
    setLeaveStart(monthMin);
    setLeaveEnd('');
    setHolidayRefDate('');
    setLeaveType('CL');
  };

  const handleAddDatesToCustomEdit = () => {
    if (!editingCustomDates || !leaveStart) return;
    const extra = expandDateRange(leaveStart, leaveEnd || leaveStart);
    const merged = Array.from(new Set([...editingCustomDates, ...extra])).sort();
    setEditingCustomDates(merged);
  };

  const handleAddLeaveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (inputsLocked) return;
    if (!validLeaveMemberId) return;

    if (!memberObj) return;
    const requested = editingCustomDates ?? (leaveStart ? expandDateRange(leaveStart, leaveEnd || leaveStart) : []);
    const conflict = requested.find(day => otherRequests.some(r =>
      r.memberId === memberObj.id && r.dates.includes(day)));
    if (conflict) {
      window.alert(memberObj.name + ' already has leave on ' + conflict + '. Edit the existing request.');
      return;
    }
    const datesToCharge = requestedCredits([{id:'preview',memberId:memberObj.id,type:leaveType,
      dates:requested,holidayRefDate}], memberObj, holidays);
    if (datesToCharge.length > selectedPendingCO) {
      window.alert(memberObj.name + ' has ' + selectedPendingCO + ' available opening CO credits. Review ' + datesToCharge.join(', ')+'.');
      return;
    }
    if (leaveType === 'CO') {
      const weekdayDates = requested.filter((d) => {
        const dow = new Date(d).getUTCDay();
        return dow !== 0 && dow !== 6 && !isHolidayForMember(d, memberObj, holidays);
      });
      const firstInMonthIso = days.find((d) => !d.isOverflow)?.iso ?? `${year}-${pad2(monthIndex + 1)}-01`;
      const weekUsed = new Map<string, number>();
      for (const d of weekdayDates) {
        const wkMon = getWeekMondayIso(d);
        const weekendKnown = hasGenerated || addDaysIso(wkMon, -1) < firstInMonthIso;
        if (!weekendKnown) continue;
        const status = getMemberCOStatusForDate({
          member: memberObj,
          dateIso: d,
          days,
          grid,
          holidays,
          metadata,
          carryOver,
          previousMonthGrid,
          previousMonthRedeemed,
        });
        const extraAlreadyInReq = weekUsed.get(wkMon) ?? 0;
        if (status.remainingRecoveryCO - extraAlreadyInReq <= 0) {
          window.alert(
            selectedPendingCO > 0
              ? `${memberObj.name} has no earned weekend comp-off for ${formatShortDate(d)}. Select "Redeem Pending CO" to use their +${selectedPendingCO} Pending CO, or choose CL/FL/SL.`
              : `${memberObj.name} has no earned weekend comp-off and 0 Pending CO available for ${formatShortDate(d)}. Choose CL/FL/SL instead.`
          );
          return;
        }
        weekUsed.set(wkMon, extraAlreadyInReq + 1);
      }
    }
    if (editingLeaveId) {
      const dates = editingCustomDates
        ? editingCustomDates
        : leaveStart
        ? expandDateRange(leaveStart, leaveEnd || leaveStart)
        : [];
      if (dates.length === 0) return;
      onUpdateLeaveRequest(editingLeaveId, {
        memberId: validLeaveMemberId,
        dates,
        type: leaveType,
        holidayRefDate:
          leaveType === 'Holiday Off (H)' && holidayRefDate ? holidayRefDate : undefined,
      });
      cancelEditingLeave();
      return;
    }

    if (!leaveStart) return;
    const dates = expandDateRange(leaveStart, leaveEnd || leaveStart);
    if (dates.length === 0) return;
    onAddLeaveRequest({
      memberId: validLeaveMemberId,
      dates,
      type: leaveType,
      holidayRefDate:
        leaveType === 'Holiday Off (H)' && holidayRefDate ? holidayRefDate : undefined,
    });
    setLeaveEnd('');
    setHolidayRefDate('');
  };

  const stepMonth = (delta: number) => {
    const dt = new Date(year, monthIndex + delta, 1);
    onChangeMonthYear(dt.getFullYear(), dt.getMonth());
  };

  const yearOptions = Array.from(
    new Set([...YEAR_OPTIONS, year])
  ).sort((a, b) => a - b);

  const memberNameById = new Map(roster.map((m) => [m.id, m.name]));

  const listedLocations = Array.from(new Set([
    ...activeLocations,
    ...Object.keys(holidays).filter(loc => holidays[loc]?.length),
  ]));
  const totalHolidays = listedLocations.reduce(
    (sum, loc) => sum + (holidays[loc]?.length ?? 0),
    0
  );

  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3">
          {/* Month / Year selector with Previous / Next buttons */}
          <div className="flex max-w-full min-w-0 flex-wrap items-center gap-1 rounded-lg border border-slate-300 bg-white px-1.5 py-1 shadow-xs">
            <button
              type="button"
              onClick={() => stepMonth(-1)}
              className="rounded p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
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
              className="rounded p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              title="Next Month"
              aria-label="Next Month"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={expanded ? 'rota-inputs' : undefined}
            onClick={() => setExpanded((e) => !e)}
            className="inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            <span>{expanded ? 'Hide Inputs' : 'Show Inputs'}</span>
            <span className="ml-1 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
              {totalHolidays} hol · {leaveRequests.length} leave · {weekends.length} wknd
            </span>
          </button>
          {!isPublished && !isEditMode && (
            <button
              type="button"
              onClick={() => {
                setExpanded(true);
                setEditingInputs(!editingInputs);
              }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
            >
              {editingInputs ? <Check className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
              {editingInputs ? 'Done editing inputs' : 'Edit Inputs'}
            </button>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {/* Status Badge */}
          {hasGenerated && (
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
              <span
                className={`inline-flex min-w-0 max-w-full items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ${
                  isPublished
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : 'border-amber-300 bg-amber-50 text-amber-800'
                }`}
                title={
                  isPublished
                    ? `Published${publishedBy ? ` by ${publishedBy}` : ''}${
                        publishedAt ? ` on ${new Date(publishedAt).toLocaleString()}` : ''
                      }`
                    : 'Draft mode'
                }
              >
                {isPublished ? (
                  <>
                    <Lock className="h-3 w-3 shrink-0" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">Published{publishedBy ? ` · ${publishedBy}` : ''}</span>
                  </>
                ) : (
                  'Draft'
                )}
              </span>
              {generatedAt && (
                <span className="text-[11px] font-medium text-slate-500">
                  Generated{' '}
                  {new Date(generatedAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
              )}
              {genFeedback && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    genFeedback.changed
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-sky-200 bg-sky-50 text-sky-800'
                  }`}
                >
                  <CheckCircle2 className="h-3 w-3" />
                  {genFeedback.text}
                </span>
              )}
            </div>
          )}

          {/* Step 1: Generate (Draft) vs Step 2: Final Publish */}
          {!isPublished && !isEditMode && (
            <>
              <button
                type="button"
                onClick={handleGenerateClick}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-emerald-800 disabled:opacity-45"
                title="Generate or regenerate the entire selected month"
              >
                <Sparkles className="h-4 w-4" />
                {hasGenerated ? 'Regenerate entire month' : 'Generate Rota'}
              </button>

              {hasGenerated && (
                <button
                  type="button"
                  onClick={onPublish}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-3.5 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-800 disabled:opacity-45"
                  title="Publish final rota and lock regeneration. Manual edits will still be available via Edit Mode."
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Final Publish
                </button>
              )}

              <button
                type="button"
                onClick={onReset}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-45"
                title="Clear current draft grid and reset requests"
              >
                <RotateCcw className="h-4 w-4" />
                Reset Draft
              </button>
            </>
          )}

          {/* Explicit Manual Edit Mode toggle / Save / Cancel */}
          {hasGenerated &&
            (isEditMode ? (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1">
                <span className="text-[11px] font-semibold text-amber-900">
                  Editing{unsavedEditCount > 0 ? ` (${unsavedEditCount})` : ''}
                </span>
                <button
                  type="button"
                  onClick={onSaveManualEdits}
                  className="rounded-md bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  Save Changes
                </button>
                <button
                  type="button"
                  onClick={onCancelManualEdits}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onToggleEditMode}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100"
                title="Enable manual editing for rota cells and schedule inputs"
              >
                Manual Edit
              </button>
            ))}

          {hasGenerated && isPublished && !isEditMode && (
            <button
              type="button"
              onClick={onRequestForceUnpublish}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100"
              title="Emergency unlock: return to Draft to edit inputs, regenerate, or reset this rota"
            >
              <Unlock className="h-3.5 w-3.5" />
              Return to draft
            </button>
          )}

          <div className="flex items-center overflow-hidden rounded-lg border border-slate-300 bg-white">
            <button
              type="button"
              onClick={onExportExcel}
              disabled={!hasGenerated}
              className="inline-flex min-h-[38px] items-center gap-1.5 px-3 py-2 text-sm font-medium text-emerald-800 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-45"
              title="Download multi-sheet Excel workbook (.xlsx)"
            >
              <FileSpreadsheet className="h-4 w-4" />
              Export .xlsx
            </button>
            <button
              type="button"
              onClick={onExportCsv}
              disabled={!hasGenerated}
              className="inline-flex min-h-[38px] items-center gap-1 border-l border-slate-200 px-2.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
              title="Download CSV"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
          </div>
        </div>
      </div>

      {expanded && inputsLocked && (
        <section
          id="rota-inputs"
          aria-label="Schedule inputs"
          className="grid grid-cols-1 divide-y divide-slate-200 text-xs text-slate-700 [overflow-wrap:anywhere] lg:grid-cols-3 lg:divide-x lg:divide-y-0"
        >
          <div className="min-w-0 p-4">
            <h3 className="mb-3 flex items-center gap-2 font-semibold text-slate-900">
              <MapPin aria-hidden="true" className="h-4 w-4 text-orange-700" /> Holidays by location
            </h3>
            <dl className="space-y-2">
              {listedLocations.map(loc => (
                <div key={loc} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <dt className="font-semibold">{loc}</dt>
                  <dd>{formatDateRangesSummary(holidays[loc] ?? []) || 'No holidays'}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="min-w-0 p-4">
            <h3 className="mb-3 flex items-center gap-2 font-semibold text-slate-900">
              <CalendarOff aria-hidden="true" className="h-4 w-4 text-rose-700" /> Leave and comp-off requests
            </h3>
            {leaveRequests.length === 0 ? <p>No requests this month.</p> : (
              <ul className="space-y-2">
                {leaveRequests.map(req => (
                  <li key={req.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="font-semibold">{memberNameById.get(req.memberId) ?? 'Former member'}</span>
                    <span>{req.type}{req.holidayRefDate && ` for ${formatShortDate(req.holidayRefDate)}`}</span>
                    <span>{formatDateRangesSummary(req.dates)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="min-w-0 p-4">
            <h3 className="mb-3 flex items-center gap-2 font-semibold text-slate-900">
              <Calendar aria-hidden="true" className="h-4 w-4 text-sky-700" /> Shift coverage
            </h3>
            <p className="mb-2">Weekdays · Morning {morningHeadcount} · Afternoon {afternoonHeadcount}</p>
            <ul className="space-y-2">
              {weekends.map(wk => (
                <li key={wk.id || wk.satDate} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="font-semibold">{wk.label}</span>
                  <span>{WEEKEND_STAFFING[wk.mode]}</span>
                  <span>Standby {wk.enableStandby ? 'on' : 'off'}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
      {expanded && !inputsLocked && (
        <fieldset
          id="rota-inputs"
          aria-label="Edit schedule inputs"
          className="grid min-w-0 grid-cols-1 divide-y divide-slate-200 lg:grid-cols-3 lg:divide-x lg:divide-y-0"
        >
          {isEditMode && (
            <p className="col-span-full border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs leading-relaxed text-amber-950">
              Schedule input changes save immediately and are logged. Save Changes and Cancel apply to shift-cell edits.
            </p>
          )}
          {/* 1. Location-Wise Holidays */}
          <div className="p-4">
            <div className="mb-3 flex items-center gap-2">
              <MapPin className="h-4 w-4 text-orange-600" />
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                Location-Wise Holidays
              </h3>
            </div>
            {/* All Locations quick add */}
            <div className="mb-3 flex items-center gap-2 rounded-lg border border-orange-200 bg-orange-50/60 p-2">
              <span className="inline-flex w-20 justify-center rounded-full border border-orange-300 bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-800">
                All Cities
              </span>
              <input
                type="date"
                min={monthMin}
                max={monthMax}
                aria-label="Holiday for all locations"
                value={allHolDate}
                onChange={(e) => setAllHolDate(e.target.value)}
                className="min-w-0 flex-1 rounded-md border border-orange-200 bg-white px-2 py-1 text-xs focus:border-orange-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddAllHolidaysClick}
                disabled={!allHolDate}
                className="inline-flex h-7 items-center gap-1 rounded-md bg-orange-600 px-2 text-[11px] font-semibold text-white hover:bg-orange-700 disabled:opacity-40"
                title="Add holiday to all team cities at once"
              >
                <Plus className="h-3.5 w-3.5" />
                All
              </button>
            </div>
            <div className="space-y-3">
              {activeLocations.map((loc) => {
                const dates = holidays[loc] ?? [];
                return (
                  <div key={loc} className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex w-20 justify-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getLocationBadgeStyle(loc, activeLocations)}`}
                      >
                        {loc}
                      </span>
                      <input
                        type="date"
                        min={monthMin}
                        max={monthMax}
                        aria-label={`Holiday for ${loc}`}
                        value={holInput[loc] ?? ''}
                        onChange={(e) =>
                          setHolInput((prev) => ({ ...prev, [loc]: e.target.value }))
                        }
                        className="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1 text-xs focus:border-emerald-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddHolidayClick(loc)}
                        disabled={!holInput[loc]}
                        className="inline-flex min-h-[34px] min-w-[34px] sm:min-h-0 sm:h-7 sm:w-7 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                        title={`Add ${loc} holiday`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {dates.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pl-1 sm:pl-[88px]">
                        {dates.map((iso) => (
                          <span
                            key={iso}
                            className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700"
                          >
                            {formatShortDate(iso)}
                            <button
                              type="button"
                              onClick={() => onRemoveHoliday(loc, iso)}
                              className="text-slate-600 hover:text-red-700"
                              title="Remove holiday"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 2. Leave & Comp-Off Requests */}
          <div className="p-4">
            <div className="mb-3 flex items-center gap-2">
              <CalendarOff className="h-4 w-4 text-rose-600" />
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                Leave &amp; Comp-Off Requests
              </h3>
            </div>
            <form
              onSubmit={handleAddLeaveSubmit}
              className={`space-y-2.5 ${
                editingLeaveId
                  ? 'rounded-lg border border-indigo-300 bg-indigo-50/40 p-2.5'
                  : ''
              }`}
            >
              {editingLeaveId && (
                <div className="flex items-center justify-between text-[11px] font-semibold text-indigo-800">
                  <span>Editing selected leave / comp-off request</span>
                  <button
                    type="button"
                    onClick={cancelEditingLeave}
                    className="text-slate-500 hover:text-slate-800"
                  >
                    Cancel edit
                  </button>
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="leave-member" className="mb-0.5 block text-[11px] text-slate-600">Member</label>
                  <select
                    id="leave-member"
                    value={validLeaveMemberId}
                    onChange={(e) => setLeaveMemberId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs focus:border-emerald-600 focus:outline-none"
                  >
                    {roster.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.role})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="leave-type" className="mb-0.5 block text-[11px] text-slate-600">Type</label>
                  <select
                    id="leave-type"
                    value={leaveType}
                    onChange={(e) => setLeaveType(e.target.value as LeaveRequestType)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs focus:border-emerald-600 focus:outline-none"
                  >
                    <option value="CL">CL (Casual Leave)</option>
                    <option value="FL">FL (Flexi Leave)</option>
                    <option value="SL">SL (Sick Leave)</option>
                    <option value="CO">CO (Comp Off)</option>
                    <option value="Redeem Pending CO">Redeem Pending CO</option>
                    <option value="Mixed (Auto)">Mixed (Auto: H → PCO → CL)</option>
                    <option value="Holiday Off (H)">Holiday Off (H for another date)</option>
                  </select>
                </div>
              </div>
              {leaveType === 'Holiday Off (H)' && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-purple-200 bg-purple-50/70 px-2.5 py-1.5 text-[11px]">
                  <span className="font-semibold text-purple-900">For Holiday Date:</span>
                  {Array.from(
                    new Set(Object.values(holidays).flat())
                  )
                    .sort()
                    .map((iso) => (
                      <button
                        key={iso}
                        type="button"
                        onClick={() => setHolidayRefDate(iso)}
                        className={`rounded border px-1.5 py-0.5 font-medium ${
                          holidayRefDate === iso
                            ? 'border-purple-700 bg-purple-700 text-white'
                            : 'border-purple-300 bg-white text-purple-900 hover:bg-purple-100'
                        }`}
                      >
                        {formatShortDate(iso)}
                      </button>
                    ))}
                  <input
                    type="date"
                    value={holidayRefDate}
                    onChange={(e) => setHolidayRefDate(e.target.value)}
                    className="rounded border border-purple-300 bg-white px-1.5 py-0.5 text-[11px]"
                    title="Original holiday date this off replaces"
                  />
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] items-end gap-2">
                <div>
                  <label htmlFor="leave-start" className="mb-0.5 block text-[11px] text-slate-600">From</label>
                  <input
                    type="date"
                    min={monthMin}
                    max={monthMax}
                    id="leave-start"
                    value={leaveStart}
                    onChange={(e) => {
                      const nextStart = e.target.value;
                      setLeaveStart(nextStart);
                      if (leaveEnd && nextStart && leaveEnd < nextStart) {
                        setLeaveEnd('');
                      }
                    }}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="leave-end" className="mb-0.5 block text-[11px] text-slate-600">To (optional)</label>
                  <input
                    type="date"
                    min={leaveStart || monthMin}
                    max={monthMax}
                    id="leave-end"
                    value={leaveEnd}
                    onChange={(e) => setLeaveEnd(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-1">
                  {editingCustomDates ? (
                    <button
                      type="button"
                      onClick={handleAddDatesToCustomEdit}
                      className="inline-flex h-[26px] items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      title="Include selected From–To date(s) in custom date list"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Dates
                    </button>
                  ) : null}
                  <button
                    type="submit"
                    className={`inline-flex min-h-[36px] sm:min-h-0 sm:h-[26px] items-center justify-center gap-1 rounded-md px-3 sm:px-2.5 text-xs font-medium text-white ${
                      editingLeaveId
                        ? 'bg-indigo-700 hover:bg-indigo-800'
                        : 'bg-slate-800 hover:bg-slate-900'
                    }`}
                  >
                    {editingLeaveId ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Save
                      </>
                    ) : (
                      <>
                        <Plus className="h-3.5 w-3.5" />
                        Add
                      </>
                    )}
                  </button>
                </div>
              </div>
              {editingCustomDates && (
                <div className="rounded-md border border-indigo-200 bg-white p-2 space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] text-slate-500">
                    <span>Selected non-contiguous dates ({editingCustomDates.length}d):</span>
                    <button
                      type="button"
                      onClick={() => setEditingCustomDates(null)}
                      className="font-semibold text-indigo-700 hover:underline"
                    >
                      Switch to From–To span
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {editingCustomDates.map((iso) => (
                      <span
                        key={iso}
                        className="inline-flex items-center gap-1 rounded-full bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[10px] font-medium text-indigo-800"
                      >
                        {formatShortDate(iso)}
                        {editingCustomDates.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setEditingCustomDates((prev) =>
                                prev ? prev.filter((d) => d !== iso) : null
                              )
                            }
                            className="text-indigo-400 hover:text-red-600"
                            title="Remove date"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {/* Pending CO check helper when requesting CO / Redeem Pending CO / Mixed */}
              {(leaveType === 'CO' ||
                leaveType === 'Redeem Pending CO' ||
                leaveType === 'Mixed (Auto)') && (() => {
                const requested = editingCustomDates ?? (leaveStart ? expandDateRange(leaveStart, leaveEnd || leaveStart) : []);
                const weekdayDates = requested.filter((d) => {
                  const dow = new Date(d).getUTCDay();
                  return dow !== 0 && dow !== 6 && (!memberObj || !isHolidayForMember(d, memberObj, holidays));
                });
                const sampleDate = weekdayDates[0] ?? leaveStart ?? `${year}-${pad2(monthIndex + 1)}-01`;
                const coStatus = memberObj
                  ? getMemberCOStatusForDate({
                      member: memberObj,
                      dateIso: sampleDate,
                      days,
                      grid,
                      holidays,
                      metadata,
                      carryOver,
                      previousMonthGrid,
                      previousMonthRedeemed,
                    })
                  : null;
                const noRecoveryOrPCO = leaveType === 'CO' && !coStatus?.workedPriorWeekend && selectedPendingCO === 0;
                const ok = leaveType === 'CO'
                  ? (Boolean(coStatus?.workedPriorWeekend && (coStatus?.remainingRecoveryCO ?? 0) > 0) || selectedPendingCO > 0)
                  : selectedPendingCO > 0;
                return (
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-[11px] ${
                    noRecoveryOrPCO
                      ? 'border-red-300 bg-red-50 text-red-900'
                      : ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  <span>
                    {selectedMemberStat?.name ?? 'Member'} Opening CO available:{' '}
                    <strong>{selectedPendingCO > 0 ? `+${selectedPendingCO}` : '0'}</strong>
                    {leaveType === 'Mixed (Auto)' ? (
                      <span className="ml-1 text-slate-600">
                        — auto-splits Holidays (H) → Pending CO → CL
                      </span>
                    ) : leaveType === 'CO' && coStatus?.workedPriorWeekend && coStatus.remainingRecoveryCO > 0 ? (
                      <span className="ml-1 text-emerald-800">
                        — {coStatus.remainingRecoveryCO} weekend recovery CO day(s) available
                      </span>
                    ) : noRecoveryOrPCO ? (
                      <span className="ml-1 font-medium text-red-800">
                        — no prior weekend comp-off or Pending CO (Generate &amp; Publish block unbacked CO)
                      </span>
                    ) : (
                      selectedPendingCO === 0 && (
                        <span className="ml-1 text-amber-700">
                          — consider adjusting a weekend shift, Mixed (Auto), or CL
                        </span>
                      )
                    )}
                  </span>
                  {selectedPendingCO > 0 && leaveType === 'CO' && (
                    <button
                      type="button"
                      onClick={() => setLeaveType('Redeem Pending CO')}
                      className="rounded bg-emerald-700 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-emerald-800"
                    >
                      Redeem Pending CO
                    </button>
                  )}
                </div>
                );
              })()}
            </form>

            {/* Existing Requests */}
            <div className="mt-3 max-h-36 space-y-1.5 overflow-y-auto pr-1">
              {leaveRequests.length === 0 ? (
                <p className="text-xs text-slate-600">No leave requests added yet.</p>
              ) : (
                leaveRequests.map((req) => (
                  <div
                    key={req.id}
                    className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1 text-xs ${
                      editingLeaveId === req.id
                        ? 'border-indigo-400 bg-indigo-50/70'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-slate-800">
                        {memberNameById.get(req.memberId) ?? 'Unknown'}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          req.type === 'CL'
                            ? 'bg-red-800 text-white'
                            : req.type === 'FL'
                            ? 'bg-fuchsia-100 text-fuchsia-800 border border-fuchsia-300'
                            : req.type === 'SL'
                            ? 'bg-orange-200 text-orange-900 border border-orange-300'
                            : req.type === 'Mixed (Auto)'
                            ? 'bg-indigo-100 text-indigo-800 border border-indigo-300'
                            : req.type === 'Holiday Off (H)'
                            ? 'bg-purple-600 text-white'
                            : req.type === 'Redeem Pending CO'
                            ? 'bg-rose-200 text-rose-900'
                            : 'bg-rose-100 text-rose-700'
                        }`}
                      >
                        {req.type === 'Holiday Off (H)' && req.holidayRefDate
                          ? `H (${formatShortDate(req.holidayRefDate)})`
                          : req.type}
                      </span>
                      <span className="text-[11px] text-slate-500 truncate">
                        {formatDateRangesSummary(req.dates)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditingLeave(req)}
                        className="min-h-[32px] min-w-[32px] sm:min-h-0 sm:min-w-0 flex items-center justify-center rounded text-slate-600 hover:text-indigo-700"
                        title="Edit request"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (editingLeaveId === req.id) cancelEditingLeave();
                          onRemoveLeaveRequest(req.id);
                        }}
                        className="min-h-[32px] min-w-[32px] sm:min-h-0 sm:min-w-0 flex items-center justify-center rounded text-slate-600 hover:text-red-700"
                        title="Remove request"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* 3. Per-Weekday & Per-Weekend Configurations (Separate Sections) */}
          <div className="p-4 space-y-4">
            {/* 3A. Per-Weekday Shift Configuration */}
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/80 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5 text-sky-700" />
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                    Per-Weekday Shift Configuration
                  </h3>
                </div>
                {(morningHeadcount !== (teamDefaults?.morning ?? 2) ||
                  afternoonHeadcount !== (teamDefaults?.afternoon ?? 4)) && (
                  <button
                    type="button"
                    onClick={() => {
                      onChangeMorningHeadcount(teamDefaults?.morning ?? 2);
                      onChangeAfternoonHeadcount(teamDefaults?.afternoon ?? 4);
                    }}
                    className="text-[10px] font-semibold text-sky-700 hover:underline"
                  >
                    Reset to Team Defaults ({teamDefaults?.morning ?? 2}/{teamDefaults?.afternoon ?? 4})
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-xs">
                  <span className="block text-[11px] font-medium text-slate-600">
                    Mrng (IM) · Default {teamDefaults?.morning ?? 2}
                  </span>
                  <select
                    aria-label="Weekday Morning Headcount"
                    value={Math.max(2, morningHeadcount)}
                    onChange={(e) => onChangeMorningHeadcount(Number(e.target.value))}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-800"
                  >
                    <option value={2}>2 (SLM + IML)</option>
                    <option value={3}>3 (SLM + IML + 1 IM)</option>
                    <option value={4}>4 (SLM + IML + 2 IM)</option>
                    <option value={5}>5 (SLM + IML + 3 IM)</option>
                    <option value={6}>6 (SLM + IML + 4 IM)</option>
                  </select>
                </label>
                <label className="space-y-1 text-xs">
                  <span className="block text-[11px] font-medium text-slate-600">
                    Aftn (IA) · Default {teamDefaults?.afternoon ?? 4}
                  </span>
                  <select
                    aria-label="Weekday Afternoon Headcount"
                    value={afternoonHeadcount}
                    onChange={(e) => onChangeAfternoonHeadcount(Number(e.target.value))}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-800"
                  >
                    <option value={1}>1 (SLA only)</option>
                    <option value={2}>2 (SLA + IAL)</option>
                    <option value={3}>3 (SLA + IAL + 1 IA)</option>
                    <option value={4}>4 (SLA + IAL + 2 IA)</option>
                    <option value={5}>5 (SLA + IAL + 3 IA)</option>
                    <option value={6}>6 (SLA + IAL + 4 IA)</option>
                    <option value={7}>7 (SLA + IAL + 5 IA)</option>
                    <option value={8}>8 (SLA + IAL + 6 IA)</option>
                  </select>
                </label>
              </div>
            </div>

            {/* 3B. Per-Week Weekend Configuration */}
            <div>
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Shield className="h-4 w-4 text-indigo-600" />
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                    Per-Weekend Configuration
                  </h3>
                </div>
                {weekends.some(
                  (w) =>
                    w.mode !== (teamDefaults?.weekendMode ?? 'reduced') ||
                    w.enableStandby !== (teamDefaults?.enableStandby ?? true)
                ) && (
                  <button
                    type="button"
                    onClick={() =>
                      weekends.forEach((w) =>
                        onUpdateWeekend(w.id, {
                          mode: teamDefaults?.weekendMode ?? 'reduced',
                          enableStandby: teamDefaults?.enableStandby ?? true,
                        })
                      )
                    }
                    className="text-[10px] font-semibold text-indigo-700 hover:underline"
                    title="Reset all weekends to this team's default mode and STANDBY setting"
                  >
                    Reset to Team Default
                  </button>
                )}
              </div>
              <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                {weekends.map((wk, wkIdx) => (
                  <div
                    key={wk.id || wk.satDate || `wk-${wkIdx}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5"
                  >
                    <span className="text-xs font-semibold text-slate-800 min-w-[74px]">
                      {wk.label}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <div className="inline-flex overflow-hidden rounded-md border border-slate-300 bg-white text-[11px]">
                        <button
                          type="button"
                          onClick={() => onUpdateWeekend(wk.id, { mode: 'minimal' })}
                          className={`px-2 py-0.5 font-medium transition ${
                            wk.mode === 'minimal'
                              ? 'bg-sky-700 text-white'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                          title="Small-team 2 people: IM, IA"
                        >
                          2 (IM/IA)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateWeekend(wk.id, { mode: 'reduced', enableStandby: true })
                          }
                          className={`border-l border-slate-300 px-2 py-0.5 font-medium transition ${
                            wk.mode === 'reduced'
                              ? 'bg-indigo-700 text-white'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                          title="Default 3 people: IM, IA, Gen (Standby ON by default)"
                        >
                          3 (IM/IA/Gen)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateWeekend(wk.id, { mode: 'normal', enableStandby: false })
                          }
                          className={`border-l border-slate-300 px-2 py-0.5 font-medium transition ${
                            wk.mode === 'normal'
                              ? 'bg-slate-800 text-white'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                          title="4 people: IM, IML, IA, IAL (No Standby by default)"
                        >
                          4 (IM/IML/IA/IAL)
                        </button>
                      </div>
                      <label
                        className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-slate-700"
                        title="Auto-assign an eligible STANDBY backup on Sat/Sun"
                      >
                        <input
                          type="checkbox"
                          checked={wk.enableStandby}
                          onChange={(e) =>
                            onUpdateWeekend(wk.id, { enableStandby: e.target.checked })
                          }
                          className="h-3.5 w-3.5 rounded border-slate-300 accent-red-600"
                        />
                        <span className={wk.enableStandby ? 'text-red-600 font-semibold' : 'text-slate-500'}>
                          STANDBY
                        </span>
                      </label>
                    </div>
                  </div>
                ))}
                {weekends.length === 0 && (
                  <p className="text-xs text-slate-600">No weekends found in this month.</p>
                )}
              </div>
            </div>
          </div>
        </fieldset>
      )}
    </section>
  );
};
