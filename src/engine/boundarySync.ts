import type { MonthRecord, RotaGrid, TeamMember } from '../types';
import { getExtendedMonthDays } from '../utils/dateUtils';
import {
  isActiveWorkingShift,
  isHolidayForMember,
  reconcileWarningsWithGrid,
} from './stats';

/** Return the overflow dates (`isOverflow`) at the end of `year/monthIndex` shared with the following month. */
export function sharedBoundaryDates(year: number, monthIndex: number): string[] {
  return getExtendedMonthDays(year, monthIndex)
    .filter((d) => d.isOverflow)
    .map((d) => d.iso);
}

/** Format a compact date range label for audit/UI banners, e.g. `2027-01-01–2027-01-03`. */
export function boundaryRangeLabel(sharedIsos: string[]): string {
  if (sharedIsos.length === 0) return '';
  if (sharedIsos.length === 1) return sharedIsos[0];
  return `${sharedIsos[0]}–${sharedIsos[sharedIsos.length - 1]}`;
}

function resolveMemberIds(source: MonthRecord, target: MonthRecord, roster: TeamMember[]): Set<string> {
  const targetMembers = target.rosterSnapshot?.length ? target.rosterSnapshot : roster;
  const ids = new Set(targetMembers.map((m) => m.id));
  if (ids.size === 0) {
    for (const id of Object.keys(source.grid)) ids.add(id);
    for (const id of Object.keys(target.grid)) ids.add(id);
  }
  return ids;
}

// An absent source cell carries no instruction. An explicit blank can clear a shift.
function differs(source: MonthRecord, other: MonthRecord, id: string, iso: string) {
  return (source.grid[id]?.[iso] ?? '') !== (other.grid[id]?.[iso] ?? '') ||
    Boolean(source.metadata?.redeemedCOCells?.[id]?.[iso]) !== Boolean(other.metadata?.redeemedCOCells?.[id]?.[iso]) ||
    (source.metadata?.holidayRefCells?.[id]?.[iso] ?? '') !== (other.metadata?.holidayRefCells?.[id]?.[iso] ?? '');
}

function shouldSync(source: MonthRecord, target: MonthRecord, id: string, iso: string, before?: MonthRecord) {
  return source.grid[id]?.[iso] !== undefined && differs(source, target, id, iso) &&
    (!before || differs(source, before, id, iso));
}

export function changedBoundaryDates(
  source: MonthRecord | undefined,
  target: MonthRecord | undefined,
  sharedIsos: string[],
  roster: TeamMember[] = [],
  before?: MonthRecord
): string[] {
  if (!source || !target || !sharedIsos.length) return [];
  const ids = [...resolveMemberIds(source, target, roster)];
  return sharedIsos.filter(iso => ids.some(id => shouldSync(source, target, id, iso, before)));
}

/** Check whether shared boundary dates differ between `source` and `target`. */
export function hasBoundaryDifference(
  source: MonthRecord,
  target: MonthRecord,
  sharedIsos: string[],
  roster: TeamMember[] = []
): boolean {
  return changedBoundaryDates(source, target, sharedIsos, roster).length > 0;
}

/** Return a copy of `target` with `sharedIsos` synchronized cleanly from `source`. */
export function applyBoundaryCells(
  source: MonthRecord,
  target: MonthRecord,
  sharedIsos: string[],
  roster: TeamMember[],
  nextUpdatedAt?: string,
  before?: MonthRecord
): MonthRecord {
  const targetMembers = target.rosterSnapshot?.length ? target.rosterSnapshot : roster;
  const memberById = new Map(targetMembers.map((m) => [m.id, m]));
  const memberIds = resolveMemberIds(source, target, roster);

  const nextGrid: RotaGrid = {};
  for (const [id, row] of Object.entries(target.grid)) {
    nextGrid[id] = { ...row };
  }

  const nextWorked: Record<string, Record<string, boolean>> = {};
  for (const [id, row] of Object.entries(target.metadata?.holidayWorkedCells ?? {})) {
    nextWorked[id] = { ...row };
  }
  const nextRedeemed: Record<string, Record<string, boolean>> = {};
  for (const [id, row] of Object.entries(target.metadata?.redeemedCOCells ?? {})) {
    nextRedeemed[id] = { ...row };
  }
  const nextRefs: Record<string, Record<string, string>> = {};
  for (const [id, row] of Object.entries(target.metadata?.holidayRefCells ?? {})) {
    nextRefs[id] = { ...row };
  }

  for (const id of memberIds) {
    const changed = sharedIsos.filter(iso => shouldSync(source, target, id, iso, before));
    if (!changed.length) continue;
    const member = memberById.get(id);
    const row = (nextGrid[id] = { ...(nextGrid[id] ?? {}) });
    const workedRow = (nextWorked[id] = { ...(nextWorked[id] ?? {}) });
    const redeemedRow = (nextRedeemed[id] = { ...(nextRedeemed[id] ?? {}) });
    const refRow = (nextRefs[id] = { ...(nextRefs[id] ?? {}) });

    for (const iso of changed) {
      const code = source.grid[id][iso];
      row[iso] = code;

      const srcRedeemed = Boolean(source.metadata?.redeemedCOCells?.[id]?.[iso]);
      if (srcRedeemed && (code === 'CO' || code === 'H')) {
        redeemedRow[iso] = true;
      } else {
        delete redeemedRow[iso];
      }

      const srcRef = source.metadata?.holidayRefCells?.[id]?.[iso];
      if (srcRef && code === 'H') {
        refRow[iso] = srcRef;
      } else {
        delete refRow[iso];
      }

      const worksHoliday =
        Boolean(member) &&
        member!.role !== 'Lead' &&
        member!.role !== 'New Joinee' &&
        isHolidayForMember(iso, member!, target.holidays ?? {}) &&
        (isActiveWorkingShift(code) || code === 'Weekend');
      if (worksHoliday) {
        workedRow[iso] = true;
      } else {
        delete workedRow[iso];
      }
    }

    if (Object.keys(workedRow).length === 0) delete nextWorked[id];
    if (Object.keys(redeemedRow).length === 0) delete nextRedeemed[id];
    if (Object.keys(refRow).length === 0) delete nextRefs[id];
  }

  const extDays = getExtendedMonthDays(target.year, target.monthIndex);
  const nextMetadata = target.metadata
    ? {
        ...target.metadata,
        holidayWorkedCells: nextWorked,
        redeemedCOCells: nextRedeemed,
        holidayRefCells: nextRefs,
        warnings: reconcileWarningsWithGrid(
          target.metadata.warnings ?? [],
          targetMembers,
          extDays,
          nextGrid,
          target.morningHeadcount ?? 2,
          undefined,
          target.afternoonHeadcount ?? 4
        ),
      }
    : target.metadata;

  return {
    ...target,
    grid: nextGrid,
    metadata: nextMetadata,
    ...(nextUpdatedAt ? { updatedAt: nextUpdatedAt } : {}),
  };
}
