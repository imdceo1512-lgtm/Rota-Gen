import type { MonthRecord } from '../../src/types';
import { changedWeekendViolations } from '../../src/engine/weekendWeekRules';

function adjacentMonth(key: string, offset: number): string {
  const [year, month] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 7);
}

/** Check changed months and their successors, which share a boundary week. */
export function weekendWriteConflict(
  proposed: Record<string, MonthRecord>, saved: Record<string, MonthRecord>, changedKeys: string[]
): string | undefined {
  const keys = new Set(changedKeys.flatMap(key => [key, adjacentMonth(key, 1)]));
  for (const key of keys) {
    const record = proposed[key];
    if (!record?.hasGenerated) continue;
    const prev = adjacentMonth(key, -1);
    if (changedWeekendViolations(record, proposed[prev], saved[key], saved[prev] ?? null).length) return key;
  }
  return undefined;
}
