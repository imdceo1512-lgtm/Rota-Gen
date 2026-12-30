import type { DayInfo, HolidayMap, LeaveRequest, Role, RotaGrid, ShiftCode, TeamMember } from '../types';

export const BULK_WEEKDAY_CODES: ShiftCode[] = ['SLM', 'SLA', 'IML', 'IAL', 'IM', 'IA', 'Gen'];
const protectedCodes = new Set<ShiftCode>(['CO', 'CL', 'FL', 'SL', 'H', 'Weekend', 'STANDBY']);
function eligible(role: Role, code: ShiftCode): boolean {
  if (code === '') return true;
  if (code === 'SLM') return role === 'SME';
  if (code === 'SLA') return role === 'SME' || role === 'Mid';
  if (code === 'IML' || code === 'IAL') return ['SME', 'Mid', 'Junior', 'Sub Junior'].includes(role);
  return !protectedCodes.has(code) && role !== 'Lead' && role !== 'New Joinee';
}
export function planBulkShift(input: {
  roster: TeamMember[]; days: DayInfo[]; grid: RotaGrid; leaveRequests: LeaveRequest[];
  memberIds: string[]; weekdays: number[]; code: ShiftCode; holidays: HolidayMap; swapExisting?: boolean;
}) {
  const { roster, days, grid, leaveRequests, memberIds, weekdays, code, holidays, swapExisting = false } = input;
  const changes: { memberId: string; dateIso: string; code: ShiftCode }[] = [];
  let skipped = 0, swaps = 0;
  const result = () => ({ changes, skipped, swaps, issue: undefined as string | undefined });
  if (!BULK_WEEKDAY_CODES.includes(code)) return result();
  const selectedMembers = new Set(memberIds), selectedDays = new Set(weekdays);
  const special = ['SLM', 'SLA', 'IML', 'IAL'].includes(code);
  if (special && roster.filter(m => selectedMembers.has(m.id) && eligible(m.role, code)).length > 1) {
    return { ...result(), issue: 'Select one eligible member for a lead or alert shift.' };
  }
  const leave = new Set(leaveRequests.flatMap(r => r.dates.map(d => r.memberId + '|' + d)));
  const protectedAt = (m: TeamMember, iso: string) => leave.has(m.id + '|' + iso) || (holidays[m.location] ?? []).includes(iso);
  for (const member of roster) {
    if (!selectedMembers.has(member.id)) continue;
    for (const day of days) {
      if (day.isOverflow || day.isWeekend || !selectedDays.has(day.dow)) continue;
      const old = grid[member.id]?.[day.iso] ?? '';
      if (old === code) continue;
      if (!eligible(member.role, code) || protectedCodes.has(old) || protectedAt(member, day.iso)) {
        skipped++;
        continue;
      }
      const holders = special ? roster.filter(m => m.id !== member.id && grid[m.id]?.[day.iso] === code) : [];
      if (holders.length) {
        const holder = holders[0];
        if (!swapExisting || holders.length !== 1 || protectedAt(holder, day.iso) || !eligible(holder.role, old)) {
          skipped++;
          continue;
        }
        changes.push({ memberId: holder.id, dateIso: day.iso, code: old });
        swaps++;
      }
      changes.push({ memberId: member.id, dateIso: day.iso, code });
    }
  }
  return result();
}
