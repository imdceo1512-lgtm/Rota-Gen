import type { DayInfo, MonthRecord, RotaGrid, ShiftCode } from '../types';
import { addDaysIso, getExtendedMonthDays, getMonthDays, getWeekMondayIso } from '../utils/dateUtils';
import { isActiveWorkingShift, isAfternoonShift, isMorningShift } from './stats';

export interface ProtectedBoundary {
  cells: RotaGrid;
  redeemed: Record<string, Record<string, boolean>>;
  holidayRefs: Record<string, Record<string, string>>;
}
export type BoundaryCarry = Record<string, {
  prevBoundaryWeekdayRoles?: Record<string, ShiftCode>;
  prevBoundaryWeekendWorked?: boolean;
}>;

/** Extract only the preceding month's part of the shared week. */
export function boundaryCarryFromPrevious(previous: MonthRecord | undefined, year: number, monthIndex: number): BoundaryCarry {
  const result: BoundaryCarry = {};
  if (!previous?.hasGenerated) return result;
  const first = `${year}-${String(monthIndex + 1).padStart(2, '0')}-01`;
  const monday = getWeekMondayIso(first);
  const days = getMonthDays(previous.year, previous.monthIndex).filter(d => d.weekMonIso === monday);
  for (const [id, row] of Object.entries(previous.grid)) {
    const roles: Record<string, ShiftCode> = {};
    for (const day of days) if (!day.isWeekend && isActiveWorkingShift(row[day.iso] ?? '')) roles[day.iso] = row[day.iso];
    result[id] = { prevBoundaryWeekdayRoles: roles,
      prevBoundaryWeekendWorked: days.some(d => d.isSaturday && isActiveWorkingShift(row[d.iso] ?? '')) };
  }
  return result;
}

/** Preserve the shared final week when the following month already exists. */
export function protectedEndBoundary(
  days: DayInfo[], current?: MonthRecord, next?: MonthRecord
): ProtectedBoundary | undefined {
  const firstOverflow = days.find(d => d.isOverflow);
  if (!firstOverflow || !next?.hasGenerated) return undefined;
  const result: ProtectedBoundary = { cells: {}, redeemed: {}, holidayRefs: {} };
  for (const day of days.filter(d => d.weekMonIso === firstOverflow.weekMonIso)) {
    const source = day.isOverflow ? next : current?.hasGenerated ? current : undefined;
    if (!source) continue;
    for (const [id, row] of Object.entries(source.grid)) {
      if (!(day.iso in row)) continue;
      (result.cells[id] ??= {})[day.iso] = row[day.iso];
      if (source.metadata?.redeemedCOCells[id]?.[day.iso])
        (result.redeemed[id] ??= {})[day.iso] = true;
      const ref = source.metadata?.holidayRefCells?.[id]?.[day.iso];
      if (ref) (result.holidayRefs[id] ??= {})[day.iso] = ref;
    }
  }
  return result;
}

export function weekdayRoleAssignments(
  grid: RotaGrid, memberId: string, weekMon: string, prior: Record<string, ShiftCode> = {}
): Record<string, ShiftCode> {
  const assignments: Record<string, ShiftCode> = {};
  for (let offset = 0; offset < 5; offset++) {
    const date = addDaysIso(weekMon, offset);
    const code = grid[memberId]?.[date] ?? prior[date] ?? '';
    if (isActiveWorkingShift(code)) assignments[date] = code;
  }
  return assignments;
}

export function canWorkWeekend(
  grid: RotaGrid, memberId: string, weekMon: string, prior?: Record<string, ShiftCode>
): boolean {
  const assignments = Object.entries(weekdayRoleAssignments(grid, memberId, weekMon, prior));
  return assignments.length <= 2 && assignments.every(([date, code]) =>
    date !== addDaysIso(weekMon, 3) && isAfternoonShift(code));
}

/** Weekend staff may take at most two afternoon weekday roles in the same week. */
export function canUseWeekendWeekdayRole(
  grid: RotaGrid, memberId: string, weekMon: string, date: string, code: ShiftCode,
  prior?: Record<string, ShiftCode>, reservedDates: string[] = []
): boolean {
  const weekdays = Array.from({ length: 5 }, (_, i) => addDaysIso(weekMon, i));
  if (!weekdays.includes(date) || date === weekdays[3] || !isAfternoonShift(code)) return false;
  if (!canWorkWeekend(grid, memberId, weekMon, prior)) return false;
  const assignments = weekdayRoleAssignments(grid, memberId, weekMon, prior);
  const used = new Set([...Object.keys(assignments), ...reservedDates.filter(d => weekdays.includes(d)), date]);
  return used.size <= 2;
}

export interface WeekendViolation {
  memberId: string;
  weekMon: string;
  hasMorning: boolean;
  detail: string;
}

/** Find conflicts in actual weekend duty, including a Saturday in the prior month. */
export function weekendWeekViolations(
  grid: RotaGrid, days: DayInfo[], carryOver?: BoundaryCarry | null
): WeekendViolation[] {
  const found: WeekendViolation[] = [];
  const firstWeek = days[0]?.weekMonIso;
  for (const [memberId, row] of Object.entries(grid)) {
    const weeks = new Set(days.filter(d => d.isWeekend && isActiveWorkingShift(row[d.iso] ?? '')).map(d => d.weekMonIso));
    if (firstWeek && carryOver?.[memberId]?.prevBoundaryWeekendWorked) weeks.add(firstWeek);
    for (const weekMon of weeks) {
      const prior = carryOver?.[memberId]?.prevBoundaryWeekdayRoles;
      if (canWorkWeekend(grid, memberId, weekMon, prior)) continue;
      const assignments = Object.entries(weekdayRoleAssignments(grid, memberId, weekMon, prior));
      const mornings = assignments.filter(([, code]) => isMorningShift(code));
      const reasons = [];
      if (mornings.length) {
        reasons.push('Weekend DBAs cannot work weekday mornings. Remove ' +
          mornings.map(([date, code]) => code + ' on ' + date).join(', ') + ' or reassign weekend duty.');
      }
      for (const [date, code] of assignments) {
        if (isMorningShift(code)) continue;
        if (date === addDaysIso(weekMon, 3)) reasons.push(code + ' on ' + date + ' falls on Thursday.');
        if (!isAfternoonShift(code)) reasons.push(code + ' on ' + date + ' is outside afternoon coverage.');
      }
      if (assignments.length > 2) reasons.push(assignments.length + ' weekday duties exceed the normal limit of two.');
      found.push({ memberId, weekMon, hasMorning: mornings.length > 0, detail: reasons.join(' ') });
    }
  }
  return found;
}

/** Keep unchanged or inherited boundary conflicts readable while rejecting new conflicting edits. */
export function changedWeekendViolations(
  record: MonthRecord, previousMonth?: MonthRecord, savedRecord?: MonthRecord, savedPreviousMonth?: MonthRecord | null
): WeekendViolation[] {
  const extended = getExtendedMonthDays(record.year, record.monthIndex);
  const carry = boundaryCarryFromPrevious(previousMonth, record.year, record.monthIndex);
  const oldCarry = boundaryCarryFromPrevious(savedPreviousMonth === undefined ? previousMonth : savedPreviousMonth ?? undefined,
    record.year, record.monthIndex);
  const oldIssues = new Set(savedRecord ? weekendWeekViolations(savedRecord.grid, extended, oldCarry)
    .map(v => `${v.memberId}|${v.weekMon}`) : []);
  const firstWeek = extended[0]?.weekMonIso;
  const prevSavedExtended = savedPreviousMonth?.hasGenerated
    ? getExtendedMonthDays(savedPreviousMonth.year, savedPreviousMonth.monthIndex)
    : [];
  const prevSavedIssues = new Set(
    savedPreviousMonth?.hasGenerated
      ? weekendWeekViolations(savedPreviousMonth.grid, prevSavedExtended).map(v => `${v.memberId}|${v.weekMon}`)
      : []
  );
  const matchesSavedPreviousBoundary = (memberId: string, weekMon: string): boolean => {
    if (!firstWeek || weekMon !== firstWeek || !savedPreviousMonth?.hasGenerated || !previousMonth?.hasGenerated) {
      return false;
    }
    if (!prevSavedIssues.has(`${memberId}|${weekMon}`)) return false;
    const prevOverlapWeekDays = prevSavedExtended.filter(
      d => d.weekMonIso === weekMon && extended.some(ed => ed.iso === d.iso)
    );
    return (
      prevOverlapWeekDays.length > 0 &&
      prevOverlapWeekDays.every(
        d =>
          (record.grid[memberId]?.[d.iso] ?? '') === (savedPreviousMonth.grid[memberId]?.[d.iso] ?? '') &&
          (previousMonth.grid[memberId]?.[d.iso] ?? '') === (savedPreviousMonth.grid[memberId]?.[d.iso] ?? '')
      )
    );
  };
  return weekendWeekViolations(record.grid, extended, carry).filter(({ memberId, weekMon, hasMorning }) => {
    if (!hasMorning && matchesSavedPreviousBoundary(memberId, weekMon)) return false;
    return (
      !savedRecord || !oldIssues.has(`${memberId}|${weekMon}`) ||
      JSON.stringify(carry[memberId] ?? {}) !== JSON.stringify(oldCarry[memberId] ?? {}) ||
      extended.some(d => d.weekMonIso === weekMon &&
        (record.grid[memberId]?.[d.iso] ?? '') !== (savedRecord.grid[memberId]?.[d.iso] ?? ''))
    );
  });
}

/** True when a post-generation conflict belongs strictly to an adjacent month's preserved boundary week. */
export function isPreservedBoundaryWeekConflict(
  violation: WeekendViolation,
  generatedGrid: RotaGrid,
  days: DayInfo[],
  prevRecord?: MonthRecord,
  nextRecord?: MonthRecord
): boolean {
  const { memberId, weekMon } = violation;
  const firstWeek = days[0]?.weekMonIso;
  if (firstWeek && weekMon === firstWeek && prevRecord?.hasGenerated) {
    const prevExt = getExtendedMonthDays(prevRecord.year, prevRecord.monthIndex);
    const prevConflicts = weekendWeekViolations(prevRecord.grid, prevExt);
    if (prevConflicts.some(c => c.memberId === memberId && c.weekMon === weekMon)) {
      const sharedDays = prevExt.filter(d => d.weekMonIso === weekMon && days.some(ed => ed.iso === d.iso));
      if (sharedDays.every(d => (generatedGrid[memberId]?.[d.iso] ?? '') === (prevRecord.grid[memberId]?.[d.iso] ?? ''))) {
        return true;
      }
    }
  }
  const firstOverflow = days.find(d => d.isOverflow);
  if (firstOverflow && weekMon === firstOverflow.weekMonIso && nextRecord?.hasGenerated) {
    const nextExt = getExtendedMonthDays(nextRecord.year, nextRecord.monthIndex);
    const nextOverflowWeekDays = days.filter(d => d.isOverflow && d.weekMonIso === weekMon);
    if (
      nextExt.some(d => d.weekMonIso === weekMon) &&
      nextOverflowWeekDays.every(d => (generatedGrid[memberId]?.[d.iso] ?? '') === (nextRecord.grid[memberId]?.[d.iso] ?? ''))
    ) {
      return true;
    }
  }
  return false;
}

export function adjacentMonth(key: string, offset: number): string {
  const [year, month] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 7);
}

export interface WeekendWriteViolation extends WeekendViolation {
  monthKey: string;
}

/** List changed months and successor boundary-week weekend conflicts. */
export function weekendWriteConflicts(
  proposed: Record<string, MonthRecord>, saved: Record<string, MonthRecord>, changedKeys: string[]
): WeekendWriteViolation[] {
  const found: WeekendWriteViolation[] = [];
  const keys = new Set(changedKeys.flatMap(key => [key, adjacentMonth(key, 1)]));
  for (const key of keys) {
    const record = proposed[key];
    if (!record?.hasGenerated) continue;
    const prev = adjacentMonth(key, -1);
    for (const v of changedWeekendViolations(record, proposed[prev], saved[key], saved[prev] ?? null)) {
      found.push({ monthKey: key, ...v });
    }
  }
  return found;
}
