import type {
  CarryOverMap,
  MemberCarryOver,
  MonthRecord,
  ShiftCode,
  TeamMember,
} from '../types';
import { addDaysIso, getExtendedMonthDays, getMonthDays, getWeekMondayIso } from '../utils/dateUtils';
import { toMonthKey } from '../utils/storage';
import { computeMemberStats, isActiveWorkingShift } from './stats';

export function emptyCarryOver(): MemberCarryOver {
  return {
    pendingCO: 0,
    weekendBlocks: 0,
    weekendShifts: 0,
    holidayShifts: 0,
    slmSla: 0,
    imlIal: 0,
    standbyDays: 0,
    imShifts: 0,
    iaShifts: 0,
    genShifts: 0,
    totalShifts: 0,
    coTaken: 0,
    clTaken: 0,
    flTaken: 0,
    slTaken: 0,
    holidaysMarked: 0,
    workedFinalWeekendOfPrevMonth: false,
    workedPrevOverflowWeekdays: false,
    lastWeekendSatIso: null,
    lastStandbySatIso: null,
    prevSpilloverCODates: [],
    prevBoundaryCells: {},
    prevBoundaryRedeemed: {},
    prevBoundaryHolidayRef: {},
  };
}

/**
 * Aggregates cumulative pending CO and fairness stats from ALL saved months strictly
 * BEFORE `targetYear`/`targetMonthIndex` (using strict calendar days and roster snapshots
 * to prevent double-counting or retroactive location/role drift).
 * Also extracts boundary continuity from the immediately preceding month:
 *  - Who worked the final weekend ending on the boundary (for Week-1 recovery CO)
 *  - Any staggered recovery CO from prev month's penultimate weekend landing on early days of target month
 *  - Who was already marked 'Weekend' on Mon–Thu of a month-straddling week
 */
export function computeCarryOver(
  roster: TeamMember[],
  allRecords: Record<string, MonthRecord>,
  targetYear: number,
  targetMonthIndex: number
): CarryOverMap {
  const targetKey = toMonthKey(targetYear, targetMonthIndex);
  const result: CarryOverMap = {};
  for (const m of roster) {
    result[m.id] = emptyCarryOver();
  }

  const priorKeys = Object.keys(allRecords)
    .filter((k) => k < targetKey && allRecords[k]?.hasGenerated)
    .sort();

  const prevMonthDate = new Date(targetYear, targetMonthIndex - 1, 1);
  const immediatePrevKey = toMonthKey(
    prevMonthDate.getFullYear(),
    prevMonthDate.getMonth()
  );

  const rawPendingBalances = new Map<string, number>();
  const weekendsByMember = new Map<string, Set<string>>();
  for (const key of priorKeys) {
    const rec = allRecords[key];
    const strictDays = getMonthDays(rec.year, rec.monthIndex);
    // Use frozen rosterSnapshot if available so historical city/role edits don't rewrite past Pending CO
    const evalRoster = rec.rosterSnapshot && rec.rosterSnapshot.length > 0 ? rec.rosterSnapshot : roster;
    const monthStats = computeMemberStats(
      evalRoster,
      strictDays,
      rec.grid,
      rec.holidays,
      rec.metadata
    );

    for (const s of monthStats) {
      const acc = result[s.memberId] ?? emptyCarryOver();
      const nextRawBalance = (rawPendingBalances.get(s.memberId) ?? 0) + s.monthNetPendingCO;
      rawPendingBalances.set(s.memberId, nextRawBalance);
      acc.pendingCO = Math.max(0, nextRawBalance);
      acc.pendingCODeficit = Math.max(0, -nextRawBalance);
      const weekends = weekendsByMember.get(s.memberId) ?? new Set<string>();
      weekendsByMember.set(s.memberId, weekends);
      acc.weekendShifts = (acc.weekendShifts ?? 0) + s.weekendShifts;
      acc.holidayShifts += s.holidayShifts;
      acc.slmSla += s.slmSlaCount;
      acc.imlIal += s.imlIalCount;
      acc.standbyDays += s.standbyCount;
      acc.imShifts += s.imCount;
      acc.iaShifts += s.iaCount;
      acc.genShifts = (acc.genShifts ?? 0) + s.genCount;
      acc.totalShifts += s.totalShifts;
      acc.coTaken = (acc.coTaken ?? 0) + s.coTaken;
      acc.clTaken = (acc.clTaken ?? 0) + s.clTaken;
      acc.flTaken = (acc.flTaken ?? 0) + s.flTaken;
      acc.slTaken = (acc.slTaken ?? 0) + s.slTaken;
      acc.holidaysMarked = (acc.holidaysMarked ?? 0) + s.holidaysMarked;

      // Each strict date contributes once, including Sundays whose Saturday is in a prior month.
      for (const d of strictDays) {
        if (!d.isWeekend) continue;
        const saturday = d.isSunday ? addDaysIso(d.iso, -1) : d.iso;
        const code = rec.grid[s.memberId]?.[d.iso] ?? '';
        if (isActiveWorkingShift(code)) {
          weekends.add(saturday);
          if (!acc.lastWeekendSatIso || saturday > acc.lastWeekendSatIso) acc.lastWeekendSatIso = saturday;
        }
        if (code === 'STANDBY' && (!acc.lastStandbySatIso || saturday > acc.lastStandbySatIso)) {
          acc.lastStandbySatIso = saturday;
        }
      }
      acc.weekendBlocks = weekends.size;

      result[s.memberId] = acc;
    }

    if (key === immediatePrevKey && strictDays.length > 0) {
      const targetFirstIso = `${targetKey}-01`;
      const sharedWeekMon = getWeekMondayIso(targetFirstIso);
      const extDays = getExtendedMonthDays(rec.year, rec.monthIndex);
      const lastDay = strictDays[strictDays.length - 1];
      const finalSat = [...extDays].reverse().find((d) => d.isSaturday);

      // 1. Preserve ALL assigned cells on overflow days of target month (e.g. Fri 1-Jan, Sat 2-Jan, Sun 3-Jan)
      // so a month-straddling week (Mon Dec 28 – Sun Jan 3) stays seamless and intact.
      const overflowDays = extDays.filter((d) => d.isOverflow);
      for (const m of roster) {
        const boundaryMap: Record<string, ShiftCode> = {};
        const boundaryRedeem: Record<string, boolean> = {};
        const boundaryHolRef: Record<string, string> = {};
        const coDates: string[] = [];

        const priorRoles: Record<string, ShiftCode> = {};
        for (const day of strictDays.filter(d => !d.isWeekend && d.weekMonIso === sharedWeekMon)) {
          const code = rec.grid[m.id]?.[day.iso] ?? '';
          if (isActiveWorkingShift(code)) priorRoles[day.iso] = code;
        }
        result[m.id].prevBoundaryWeekdayRoles = priorRoles;
        const priorSaturday = addDaysIso(targetFirstIso, -1);
        result[m.id].prevBoundaryWeekendWorked = sharedWeekMon === getWeekMondayIso(priorSaturday) &&
          strictDays.some(d => d.iso === priorSaturday && d.isSaturday) &&
          isActiveWorkingShift(rec.grid[m.id]?.[priorSaturday] ?? '');

        for (const d of overflowDays) {
          const row = rec.grid[m.id];
          const code = row?.[d.iso] ?? '';
          if (row && d.iso in row) {
            boundaryMap[d.iso] = code;
            if (rec.metadata?.redeemedCOCells?.[m.id]?.[d.iso]) {
              boundaryRedeem[d.iso] = true;
            }
            const ref = rec.metadata?.holidayRefCells?.[m.id]?.[d.iso];
            if (ref) {
              boundaryHolRef[d.iso] = ref;
            }
            if (!d.isWeekend && code === 'CO') {
              coDates.push(d.iso);
            }
          }
        }

        if (result[m.id]) {
          result[m.id].prevSpilloverCODates = coDates;
          result[m.id].prevBoundaryCells = boundaryMap;
          result[m.id].prevBoundaryRedeemed = boundaryRedeem;
          result[m.id].prevBoundaryHolidayRef = boundaryHolRef;
        }
      }

      if (finalSat) {
        const finalSunIso = addDaysIso(finalSat.iso, 1);
        const spillsOrTouchesBoundary =
          finalSat.iso <= lastDay.iso && finalSunIso >= lastDay.iso;
        const isImmediateOverflow =
          finalSat.isOverflow && finalSat.iso >= targetFirstIso;

        // 2. If month ended on Sat or Sun, its recovery CO carries into Week 1 of target month
        if (spillsOrTouchesBoundary && !isImmediateOverflow) {
          const wkndIsos = [finalSat.iso, finalSunIso];
          for (const m of roster) {
            const worked = wkndIsos.some((iso) =>
              isActiveWorkingShift(rec.grid[m.id]?.[iso] ?? '')
            );
            if (worked && result[m.id]) {
              result[m.id].workedFinalWeekendOfPrevMonth = true;
            }
          }
        } else if (isImmediateOverflow) {
          // 3. If month ended mid-week (Mon-Thu), carry preference for who was already marked 'Weekend' on Mon-Thu
          // (or already scheduled on Sat/Sun overflow days)
          const finalWeekPrevDays = strictDays.filter(
            (d) => d.weekMonIso === finalSat.weekMonIso && !d.isWeekend
          );
          for (const m of roster) {
            const wasMarked = finalWeekPrevDays.some(
              (d) => rec.grid[m.id]?.[d.iso] === 'Weekend'
            );
            const workedOverflowWknd =
              isActiveWorkingShift(rec.grid[m.id]?.[finalSat.iso] ?? '') ||
              isActiveWorkingShift(rec.grid[m.id]?.[finalSunIso] ?? '');
            if ((wasMarked || workedOverflowWknd) && result[m.id]) {
              result[m.id].workedPrevOverflowWeekdays = true;
            }
          }
        }
      }
    }
  }

  return result;
}
