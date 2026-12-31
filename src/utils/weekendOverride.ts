import type { HolidayMap, RotaGrid, RotaMetadata, TeamMember, WeekendMode } from '../types';
import { isActiveWorkingShift, isHolidayForMember } from '../engine/stats';

/** Assign one weekend side while preserving its plain and alert slot limits. */
export function applyWeekendSideOverride(
  grid: RotaGrid,
  roster: TeamMember[],
  memberId: string,
  dates: string[],
  side: 'IM' | 'IA',
  mode: WeekendMode
): RotaGrid | null {
  if (!grid[memberId] || !roster.some(m => m.id === memberId)) return null;
  const alert = side === 'IM' ? 'IML' : 'IAL';
  const applicableDates = dates.filter(date => date in grid[memberId]);
  if (!applicableDates.length) return null;
  // Do not displace an existing SME from the plain slot.
  if (applicableDates.some(date => roster.some(m =>
    m.id !== memberId && m.role === 'SME' && grid[m.id]?.[date] === side
  ))) return null;

  const next: RotaGrid = { ...grid, [memberId]: { ...grid[memberId] } };
  for (const date of applicableDates) {
    next[memberId][date] = side;
    let hasAlert = roster.some(m => m.id !== memberId && next[m.id]?.[date] === alert);
    for (const member of roster) {
      if (member.id === memberId || next[member.id]?.[date] !== side) continue;
      const replacement = mode === 'normal' && !hasAlert ? alert : '';
      next[member.id] = { ...next[member.id], [date]: replacement };
      if (replacement === alert) hasAlert = true;
    }
  }
  return next;
}

/** Keep credit flags aligned with cells changed by an approved override. */
export function reconcileOverrideCredits(
  before: RotaGrid, after: RotaGrid, roster: TeamMember[], holidays: HolidayMap, metadata: RotaMetadata
): RotaMetadata {
  const worked = { ...metadata.holidayWorkedCells };
  const redeemed = { ...metadata.redeemedCOCells };
  const refs = { ...metadata.holidayRefCells };
  for (const member of roster) {
    const row = after[member.id] ?? {};
    const changed = Object.keys(row).filter(date => row[date] !== before[member.id]?.[date]);
    if (!changed.length) continue;
    const memberWorked = { ...(worked[member.id] ?? {}) };
    const memberRedeemed = { ...(redeemed[member.id] ?? {}) };
    const memberRefs = { ...(refs[member.id] ?? {}) };
    for (const date of changed) {
      const code = row[date];
      if ((isActiveWorkingShift(code) || code === 'Weekend') && isHolidayForMember(date, member, holidays)) memberWorked[date] = true;
      else delete memberWorked[date];
      if (code !== 'CO' && code !== 'H') delete memberRedeemed[date];
      if (code !== 'H') delete memberRefs[date];
    }
    worked[member.id] = memberWorked;
    redeemed[member.id] = memberRedeemed;
    refs[member.id] = memberRefs;
  }
  return { ...metadata, holidayWorkedCells: worked, redeemedCOCells: redeemed, holidayRefCells: refs };
}
