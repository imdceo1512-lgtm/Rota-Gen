import type { MonthRecord } from '../../src/types';
import { changedWeekendViolations, type WeekendViolation } from '../../src/engine/weekendWeekRules';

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

/** Check changed months and their successors, which share a boundary week. */
export function weekendWriteConflict(
  proposed: Record<string, MonthRecord>, saved: Record<string, MonthRecord>, changedKeys: string[]
): string | undefined {
  return weekendWriteConflicts(proposed, saved, changedKeys)[0]?.monthKey;
}
