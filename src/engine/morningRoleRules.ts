import type { RotaGrid, ShiftCode, TeamMember } from '../types';

export function validMorningRole(code: ShiftCode, member: TeamMember): boolean {
  if (code === 'SLM') return member.role === 'SME';
  if (code === 'IML') return ['SME', 'Mid', 'Junior', 'Sub Junior'].includes(member.role);
  return true;
}

/** Reject newly assigned Morning leadership roles that the member cannot hold. */
export function changedMorningRoleViolations(grid: RotaGrid, roster: TeamMember[], previous?: RotaGrid) {
  const violations: Array<{ memberId: string; date: string; code: ShiftCode }> = [];
  const members = new Map(roster.map(member => [member.id, member]));
  for (const [memberId, row] of Object.entries(grid)) {
    const member = members.get(memberId);
    for (const [date, code] of Object.entries(row)) {
      if ((code === 'SLM' || code === 'IML') && code !== previous?.[memberId]?.[date] &&
          (!member || !validMorningRole(code, member))) violations.push({ memberId, date, code });
    }
  }
  return violations;
}
