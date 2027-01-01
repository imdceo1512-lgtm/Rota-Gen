import type { MonthRecord } from '../../src/types';
import { weekendWriteConflicts } from '../../src/engine/weekendWeekRules';
export { adjacentMonth, weekendWriteConflicts } from '../../src/engine/weekendWeekRules';
export type { WeekendWriteViolation } from '../../src/engine/weekendWeekRules';

/** Check changed months and their successors, which share a boundary week. */
export function weekendWriteConflict(
  proposed: Record<string, MonthRecord>, saved: Record<string, MonthRecord>, changedKeys: string[]
): string | undefined {
  return weekendWriteConflicts(proposed, saved, changedKeys)[0]?.monthKey;
}
