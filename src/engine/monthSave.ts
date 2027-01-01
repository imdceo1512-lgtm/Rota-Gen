import type { MonthRecord, TeamMember } from '../types';
import { getExtendedMonthDays } from '../utils/dateUtils';
import { applyBoundaryCells, changedBoundaryDates, sharedBoundaryDates } from './boundarySync';
import { changedMorningRoleViolations } from './morningRoleRules';
import { changedShiftDates, computeDayCoverage } from './stats';
import { adjacentMonth, weekendWriteConflicts } from './weekendWeekRules';

type Months = Record<string, MonthRecord>;

/** Derive both neighbors from the same saved state before checking any rules. */
export function planMonthSave(source: MonthRecord, saved: Months, roster: TeamMember[]) {
  const key = source.monthKey;
  const before = saved[key]?.hasGenerated ? saved[key] : undefined;
  const history: Months = { ...saved, [key]: source };
  const synced: { key: string; dates: string[] }[] = [];
  if (source.hasGenerated) {
    for (const offset of [-1, 1]) {
      const neighbor = saved[adjacentMonth(key, offset)];
      if (!neighbor?.hasGenerated) continue;
      const earlier = offset < 0 ? neighbor : source;
      const shared = sharedBoundaryDates(earlier.year, earlier.monthIndex);
      const dates = changedBoundaryDates(source, neighbor, shared, roster, before);
      if (!dates.length) continue;
      history[neighbor.monthKey] = applyBoundaryCells(source, neighbor, dates, roster, undefined, before);
      synced.push({ key: neighbor.monthKey, dates });
    }
  }
  const keys = [key, ...synced.map(n => n.key)].sort();
  return { history, synced, keys };
}

export function reviewMonthSave(
  plan: ReturnType<typeof planMonthSave>, saved: Months, roster: TeamMember[], manual: boolean
) {
  const { history, keys } = plan;
  const weekendConflicts = weekendWriteConflicts(history, saved, keys);
  const invalidMorningRoles = keys.flatMap(key => {
    const currentIds = new Set(roster.map(m => m.id));
    const eligible = [...roster, ...(saved[key]?.rosterSnapshot ?? []).filter(m => !currentIds.has(m.id))];
    return changedMorningRoleViolations(history[key].grid, eligible, saved[key]?.grid);
  });
  const gaps = keys.flatMap(key => {
    // A generated draft may be incomplete. An already published neighbor may not
    // silently lose coverage, even on an automatic save or version restore.
    if (!manual && !saved[key]?.isPublished) return [];
    const month = history[key];
    const changed = changedShiftDates(saved[key]?.grid ?? {}, month.grid);
    if (!changed.size) return [];
    return computeDayCoverage(month.rosterSnapshot ?? roster,
      getExtendedMonthDays(month.year, month.monthIndex), month.grid,
      month.morningHeadcount, month.afternoonHeadcount)
      .filter(day => changed.has(day.iso) && day.isCritical);
  });
  return { weekendConflicts, invalidMorningRoles, gaps };
}
