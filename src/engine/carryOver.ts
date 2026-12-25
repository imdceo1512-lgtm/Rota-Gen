import {
  CarryOverMap,
  MemberCarryOver,
  MonthRecord,
  TeamMember,
} from '../types';
import { addDaysIso, getExtendedMonthDays, getMonthDays } from '../utils/dateUtils';
import { toMonthKey } from '../utils/storage';
import { computeMemberStats, isActiveWorkingShift } from './stats';

export function emptyCarryOver(): MemberCarryOver {
  return {
    pendingCO: 0,
    weekendBlocks: 0,
    holidayShifts: 0,
    slmSla: 0,
    imlIal: 0,
    standbyDays: 0,
    imShifts: 0,
    iaShifts: 0,
    totalShifts: 0,
    workedFinalWeekendOfPrevMonth: false,
    workedPrevOverflowWeekdays: false,
    lastWeekendSatIso: null,
    lastStandbySatIso: null,
    prevSpilloverCODates: [],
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
      acc.pendingCO = Math.max(0, acc.pendingCO + s.monthNetPendingCO);
      acc.weekendBlocks += Math.ceil(s.weekendShifts / 2);
      acc.holidayShifts += s.holidayShifts;
      acc.slmSla += s.slmSlaCount;
      acc.imlIal += s.imlIalCount;
      acc.standbyDays += s.standbyCount;
      acc.imShifts += s.imCount;
      acc.iaShifts += s.iaCount;
      acc.totalShifts += s.totalShifts;

      // Track latest weekend work & standby Saturday ISO chronologically across all prior months
      for (const d of strictDays) {
        if (!d.isSaturday) continue;
        const sunIso = addDaysIso(d.iso, 1);
        const satCode = rec.grid[s.memberId]?.[d.iso] ?? '';
        const sunCode = rec.grid[s.memberId]?.[sunIso] ?? '';
        if (isActiveWorkingShift(satCode) || isActiveWorkingShift(sunCode)) {
          if (!acc.lastWeekendSatIso || d.iso > acc.lastWeekendSatIso) {
            acc.lastWeekendSatIso = d.iso;
          }
        }
        if (satCode === 'STANDBY' || sunCode === 'STANDBY') {
          if (!acc.lastStandbySatIso || d.iso > acc.lastStandbySatIso) {
            acc.lastStandbySatIso = d.iso;
          }
        }
      }

      result[s.memberId] = acc;
    }

    if (key === immediatePrevKey && strictDays.length > 0) {
      const targetFirstIso = `${targetKey}-01`;
      const extDays = getExtendedMonthDays(rec.year, rec.monthIndex);
      const lastDay = strictDays[strictDays.length - 1];
      const finalSat = [...extDays].reverse().find((d) => d.isSaturday);

      // 1. Preserve any CO placed on overflow weekdays of target month (e.g., Fri 1-Jan from Dec 26-27 weekend)
      const overflowWeekdays = extDays.filter((d) => d.isOverflow && !d.isWeekend);
      for (const m of roster) {
        const coDates = overflowWeekdays
          .filter((d) => rec.grid[m.id]?.[d.iso] === 'CO')
          .map((d) => d.iso);
        if (coDates.length > 0 && result[m.id]) {
          result[m.id].prevSpilloverCODates = coDates;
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
          const finalWeekPrevDays = strictDays.filter(
            (d) => d.weekMonIso === finalSat.weekMonIso && !d.isWeekend
          );
          for (const m of roster) {
            const wasMarked = finalWeekPrevDays.some(
              (d) => rec.grid[m.id]?.[d.iso] === 'Weekend'
            );
            if (wasMarked && result[m.id]) {
              result[m.id].workedPrevOverflowWeekdays = true;
            }
          }
        }
      }
    }
  }

  return result;
}
