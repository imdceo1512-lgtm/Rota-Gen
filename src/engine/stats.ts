import type {
  CarryOverMap,
  DayCoverage,
  DayInfo,
  FairnessAlert,
  FlagSummaryItem,
  GenerationWarning,
  HolidayMap,
  MemberStats,
  RotaGrid,
  RotaMetadata,
  ShiftCode,
  TeamMember,
  WeekendConfig,
} from '../types';
import { addDaysIso, getWeekMondayIso } from '../utils/dateUtils';
import { validMorningRole } from './morningRoleRules';

export function isMorningShift(code: ShiftCode): boolean {
  return code === 'IM' || code === 'SLM' || code === 'IML';
}

export function isAfternoonShift(code: ShiftCode): boolean {
  return code === 'IA' || code === 'SLA' || code === 'IAL';
}

export function isActiveWorkingShift(code: ShiftCode): boolean {
  return (
    code === 'IM' ||
    code === 'IA' ||
    code === 'SLM' ||
    code === 'SLA' ||
    code === 'IML' ||
    code === 'IAL' ||
    code === 'Gen'
  );
}

/** True when a Lead is manually assigned a non-default role (excluding normal weekday IA, leaves, and holidays). */
export function isLeadManualRole(
  member: TeamMember,
  code: ShiftCode,
  isWeekend: boolean
): boolean {
  if (member.role !== 'Lead' || !code) return false;
  if (!isWeekend && code === 'IA') return false;
  return !['CO', 'CL', 'FL', 'SL', 'H'].includes(code);
}

/** Include Saturday duty carried from the previous month when the month starts on Sunday (excluding manual Lead overrides). */
function weekendWorkersForWeek(roster: TeamMember[], days: DayInfo[], grid: RotaGrid, carryOver?: CarryOverMap | null) {
  const workers = new Map<string, TeamMember[]>();
  const firstWeek = days[0]?.weekMonIso;
  if (firstWeek) workers.set(firstWeek, roster.filter(m => m.role !== 'Lead' && carryOver?.[m.id]?.prevBoundaryWeekendWorked));
  for (const day of days) {
    if (!day.isWeekend) continue;
    const list = workers.get(day.weekMonIso) ?? [];
    for (const member of roster) {
      if (member.role !== 'Lead' && isActiveWorkingShift(grid[member.id]?.[day.iso] ?? '') && !list.some(m => m.id === member.id)) list.push(member);
    }
    workers.set(day.weekMonIso, list);
  }
  return workers;
}

function weekendWeekdayStatus(grid: RotaGrid, memberId: string, day: DayInfo, carryOver?: CarryOverMap | null) {
  const code = grid[memberId]?.[day.iso] ?? '';
  if (!isActiveWorkingShift(code)) return null;
  const prior = carryOver?.[memberId]?.prevBoundaryWeekdayRoles;
  const assignments = Array.from({ length: 5 }, (_, i) => addDaysIso(day.weekMonIso, i))
    .filter(date => isActiveWorkingShift(grid[memberId]?.[date] ?? prior?.[date] ?? ''));
  if (isMorningShift(code)) return { severity: 'error' as const, detail: 'weekday Morning ' + code + ' is blocked' };
  if (day.iso === addDaysIso(day.weekMonIso, 3) || !isAfternoonShift(code))
    return { severity: 'error' as const, detail: 'weekday ' + code + ' is outside the allowed afternoon roles' };
  if (assignments.indexOf(day.iso) >= 2)
    return { severity: 'error' as const, detail: 'more than two weekday roles in this week' };
  return { severity: 'warning' as const, detail: 'weekday ' + code + ' is a rare exception requiring approval' };
}

export function isHolidayForMember(
  iso: string,
  member: TeamMember,
  holidays: HolidayMap
): boolean {
  return holidays[member.location]?.includes(iso) ?? false;
}

export function computeMemberStats(
  roster: TeamMember[],
  days: DayInfo[],
  grid: RotaGrid,
  holidays: HolidayMap,
  metadata?: RotaMetadata | null,
  carryOver?: CarryOverMap | null
): MemberStats[] {
  // Exclude overflow days (past month end) so monthly totals and carry-over match 100% with zero double-counting
  const inMonthDays = days.filter((d) => !d.isOverflow);

  return roster.map((member) => {
    const row = grid[member.id] ?? {};
    let weekdayShifts = 0;
    let weekendShifts = 0;
    let holidayShifts = 0;
    let earnedPendingCO = 0;
    let redeemedCO = 0;
    let coTaken = 0;
    let clTaken = 0;
    let flTaken = 0;
    let slTaken = 0;
    let holidaysMarked = 0;
    let slmSlaCount = 0;
    let imlIalCount = 0;
    let standbyCount = 0;
    let imCount = 0;
    let iaCount = 0;
    let genCount = 0;

    for (const day of inMonthDays) {
      const code = row[day.iso] ?? '';
      // Working weekday 'Weekend' role is a shift (and earns holiday Pending CO if on city holiday without off)
      const isWorkingShift =
        isActiveWorkingShift(code) || (!day.isWeekend && code === 'Weekend');
      if (isWorkingShift) {
        if (day.isWeekend) {
          weekendShifts++;
        } else {
          weekdayShifts++;
        }

        if (
          isHolidayForMember(day.iso, member, holidays) &&
          member.role !== 'Lead' &&
          member.role !== 'New Joinee'
        ) {
          holidayShifts++;
          earnedPendingCO++;
        }
      }

      if (code === 'CO') coTaken++;
      if (code === 'H') holidaysMarked++;
      if ((code === 'CO' || code === 'H') && metadata?.redeemedCOCells?.[member.id]?.[day.iso]) {
        redeemedCO++;
      }
      if (code === 'CL') clTaken++;
      if (code === 'FL') flTaken++;
      if (code === 'SL') slTaken++;
      if (code === 'SLM' || code === 'SLA') slmSlaCount++;
      if (code === 'IML' || code === 'IAL') imlIalCount++;
      if (code === 'STANDBY') standbyCount++;
      if (isMorningShift(code)) imCount++;
      if (isAfternoonShift(code)) iaCount++;
      if (code === 'Gen') genCount++;
    }

    const totalShifts = weekdayShifts + weekendShifts;
    const carryOverPendingCO = (carryOver?.[member.id]?.pendingCO ?? 0) -
      (carryOver?.[member.id]?.pendingCODeficit ?? 0);
    const deferredWeekendCO = metadata?.deferredWeekendPendingCO?.[member.id] ?? 0;
    const monthNetPendingCO = earnedPendingCO + deferredWeekendCO - redeemedCO;
    const pendingCO = Math.max(0, carryOverPendingCO + monthNetPendingCO);

    return {
      memberId: member.id,
      name: member.name,
      location: member.location,
      role: member.role,
      totalShifts,
      weekdayShifts,
      weekendShifts,
      holidayShifts,
      carryOverPendingCO,
      monthNetPendingCO,
      pendingCO,
      coTaken,
      clTaken,
      flTaken,
      slTaken,
      holidaysMarked,
      slmSlaCount,
      imlIalCount,
      standbyCount,
      imCount,
      iaCount,
      genCount,
    };
  });
}

/** A removed cell or omitted row changes coverage just like a cell set to blank. */
export function changedShiftDates(before: RotaGrid, after: RotaGrid): Set<string> {
  const changed = new Set<string>();
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const oldRow = before[id] ?? {};
    const newRow = after[id] ?? {};
    for (const date of new Set([...Object.keys(oldRow), ...Object.keys(newRow)])) {
      if ((oldRow[date] ?? '') !== (newRow[date] ?? '')) changed.add(date);
    }
  }
  return changed;
}

export function computeDayCoverage(
  roster: TeamMember[],
  days: DayInfo[],
  grid: RotaGrid,
  morningHeadcount: number = 2,
  afternoonHeadcount: number = 4,
  carryOver?: CarryOverMap | null
): DayCoverage[] {
  const weekendWorkersByWeek = weekendWorkersForWeek(roster, days, grid, carryOver);

  return days.map((day) => {
    let imCount = 0;
    let iaCount = 0;
    let genCount = 0;
    let standbyCount = 0;
    let imHasSME = false;
    let iaHasSME = false;
    let hasSLM = false;
    let slmCount = 0;
    let imlCount = 0;
    let hasSLA = false;
    let hasIML = false;
    let hasIAL = false;
    let hasAnyEntry = false;
    const midSlaNames: string[] = [];
    const smeAlertDetails: string[] = [];
    const leadRoleDetails: string[] = [];

    for (const member of roster) {
      const code = grid[member.id]?.[day.iso] ?? '';
      if (code) hasAnyEntry = true;
      if (member.role === 'New Joinee') {
        if (code === 'STANDBY') standbyCount++;
        continue;
      }

      const isLead = member.role === 'Lead';
      const leadManual = isLeadManualRole(member, code, day.isWeekend);
      if (isLead && !leadManual) continue;
      if (leadManual) {
        leadRoleDetails.push(`${code}:${member.name}`);
      }

      if (code === 'STANDBY') {
        standbyCount++;
        continue;
      }

      if (isMorningShift(code)) {
        imCount++;
        if (member.role === 'SME' || isLead) imHasSME = true;
        if (code === 'SLM') {
          slmCount++;
          if (validMorningRole(code, member) || isLead) hasSLM = true;
        }
        if (code === 'IML') {
          imlCount++;
          if (validMorningRole(code, member) || isLead) hasIML = true;
          if (member.role === 'SME') smeAlertDetails.push(`IML:${member.name}`);
        }
      } else if (isAfternoonShift(code)) {
        iaCount++;
        if (member.role === 'SME' || isLead) iaHasSME = true;
        if (code === 'SLA') {
          hasSLA = true;
          if (member.role === 'Mid') midSlaNames.push(member.name);
        }
        if (code === 'IAL') {
          hasIAL = true;
          if (member.role === 'SME') smeAlertDetails.push(`IAL:${member.name}`);
        }
      } else if (code === 'Gen') {
        genCount++;
      }
    }

    if (day.isOverflow && !hasAnyEntry) {
      return {
        iso: day.iso,
        imCount,
        iaCount,
        genCount,
        standbyCount,
        imHasSME,
        iaHasSME,
        hasSLM,
        hasSLA,
        hasIML,
        hasIAL,
        warnings: [],
        isCritical: false,
      };
    }

    const warnings: string[] = [];
    const minIM = day.isWeekend ? 1 : Math.max(2, morningHeadcount);
    const minIA = day.isWeekend ? 1 : afternoonHeadcount;
    const critIA = day.isWeekend ? 1 : Math.min(2, minIA);

    if (imCount === 0) {
      warnings.push('No IM coverage');
    } else if (!imHasSME) {
      warnings.push('IM missing SME');
    }
    if (iaCount === 0) {
      warnings.push('No IA coverage');
    } else if (!iaHasSME) {
      warnings.push('IA missing SME');
    }
    if (imCount > 0 && imCount < minIM) {
      warnings.push(`IM low (${imCount}/${minIM})`);
    }
    if (!day.isWeekend) {
      if (!hasSLM) warnings.push('IM missing SLM');
      if (!hasIML) warnings.push('IM missing IML');
      if (slmCount > 1) warnings.push('Multiple SLM assignments');
      if (imlCount > 1) warnings.push('Multiple IML assignments');
      if (imCount > Math.max(2, morningHeadcount)) warnings.push('Morning exceeds configured headcount');
    } else if (imCount >= 2 && !hasIML) {
      warnings.push('IM missing IML');
    }
    if (!day.isWeekend) {
      if (!hasSLA) warnings.push('IA missing SLA');
      if (afternoonHeadcount >= 2 && !hasIAL) warnings.push('IA missing IAL');
      if (iaCount > 0 && iaCount < critIA) {
        warnings.push(`IA critical (${iaCount}/${minIA})`);
      } else if (iaCount >= critIA && iaCount < minIA) {
        warnings.push(
          `IA exception (${iaCount}/${minIA} — ${minIA - iaCount} IA bargained)`
        );
      }
      if (midSlaNames.length > 0) {
        warnings.push(`SLA assigned to Mid (${midSlaNames.join(', ')})`);
      }
      if (smeAlertDetails.length > 0) {
        warnings.push(`Alerts assigned to SME (${smeAlertDetails.join(', ')})`);
      }
      if (leadRoleDetails.length > 0) {
        warnings.push(`Lead assigned (${leadRoleDetails.join(', ')})`);
      }
      for (const wkMember of weekendWorkersByWeek.get(day.weekMonIso) ?? []) {
        const code = grid[wkMember.id]?.[day.iso] ?? '';
        if (code === '' || ['CO', 'CL', 'FL', 'SL', 'H'].includes(code)) {
          warnings.push('Weekend DBA ' + wkMember.name + ' on ' + (code || 'Blank') + ' (missing Weekend status)');
        } else {
          const status = weekendWeekdayStatus(grid, wkMember.id, day, carryOver);
          if (status) warnings.push('Weekend DBA ' + wkMember.name + ': ' + status.detail);
        }
      }
    } else {
      if (iaCount > 0 && iaCount < minIA) {
        warnings.push(`IA low (${iaCount}/${minIA})`);
      }
      if (iaCount >= 2 && !hasIAL) {
        warnings.push('IA missing IAL');
      }
      if (smeAlertDetails.length > 0) {
        warnings.push(`Weekend Alerts assigned to SME (${smeAlertDetails.join(', ')})`);
      }
      if (leadRoleDetails.length > 0) {
        warnings.push(`Weekend Lead assigned (${leadRoleDetails.join(', ')})`);
      }
    }

    const isCritical =
      imCount === 0 ||
      iaCount === 0 ||
      !imHasSME ||
      !iaHasSME ||
      (!day.isWeekend && (!hasSLM || !hasIML || !hasSLA || (afternoonHeadcount >= 2 && !hasIAL) ||
        slmCount > 1 || imlCount > 1 ||
        imCount > Math.max(2, morningHeadcount) || iaCount < Math.min(2, afternoonHeadcount)));

    return {
      iso: day.iso,
      imCount,
      iaCount,
      genCount,
      standbyCount,
      imHasSME,
      iaHasSME,
      hasSLM,
      hasSLA,
      hasIML,
      hasIAL,
      warnings,
      isCritical,
    };
  });
}

/**
 * Flags peer fairness imbalances across Total Shifts, Weekends, SLM/SLA,
 * IML/IAL, Morning (IM) vs Afternoon (IA) distribution, Standby, and Holidays.
 */
/**
 * Flags peer fairness imbalances across Total Shifts, Weekends, SLM/SLA,
 * IML/IAL, Morning (IM) vs Afternoon (IA) distribution, Standby, Holidays, and unbacked CO balances.
 */
export function computeDisplayPendingCO(
  stat: Pick<MemberStats, 'carryOverPendingCO' | 'monthNetPendingCO' | 'pendingCO'> | undefined,
  unbackedForMember: ReadonlyArray<Pick<UnbackedCOCell, 'reason'>> = []
): number {
  const plainUnbacked = unbackedForMember.filter(
    (u) => u.reason === 'no_compoff_or_pco' || u.reason === 'missing_pco_tag'
  ).length;
  if (!stat) return -plainUnbacked;
  return stat.carryOverPendingCO + stat.monthNetPendingCO - plainUnbacked;
}

export function computeFairnessAlerts(
  stats: MemberStats[],
  opts?: { morningHeadcount?: number; unbackedCOCells?: UnbackedCOCell[] }
): FairnessAlert[] {
  const alerts: FairnessAlert[] = [];
  const statsById = new Map(stats.map((s) => [s.memberId, s]));
  const unbackedByMember = new Map<string, UnbackedCOCell[]>();
  for (const item of opts?.unbackedCOCells ?? []) {
    const list = unbackedByMember.get(item.memberId) ?? [];
    list.push(item);
    unbackedByMember.set(item.memberId, list);
  }
  for (const [memberId, list] of unbackedByMember.entries()) {
    const dates = list.map((u) => u.dateLabel).join(', ');
    const displayPCO = computeDisplayPendingCO(statsById.get(memberId), list);
    alerts.push({
      id: `fair-co-${memberId}`,
      category: 'CO Balance',
      message: `${list[0].memberName} has ${list.length} unbacked CO date${list.length === 1 ? '' : 's'} without earned comp-off or Pending CO (PCO: ${displayPCO > 0 ? `+${displayPCO}` : displayPCO}; ${dates}).`,
      severity: 'warning',
    });
  }

  const workable = stats.filter((s) => s.role !== 'Lead' && s.role !== 'New Joinee');
  if (workable.length < 2 || workable.every((s) => s.totalShifts === 0)) {
    return alerts;
  }
  const morningHeadcount = opts?.morningHeadcount ?? 2;

  const weekendEligible = workable.filter((s) => s.role !== 'Sub Junior');
  const smes = workable.filter((s) => s.role === 'SME');
  const midMembers = workable.filter((s) => s.role === 'Mid');
  const midAndJuniors = workable.filter((s) => s.role === 'Mid' || s.role === 'Junior');
  const alertEligible = workable.filter(
    (s) => s.role === 'Mid' || s.role === 'Junior' || s.role === 'Sub Junior'
  );

  // 1. Total shifts spread among workable members without leaves (CL/FL/SL)
  const zeroLeaveWorkable = workable.filter(
    (s) => s.clTaken + s.flTaken + s.slTaken === 0
  );
  if (zeroLeaveWorkable.length >= 2) {
    const minS = [...zeroLeaveWorkable].sort((a, b) => a.totalShifts - b.totalShifts)[0];
    const maxS = [...zeroLeaveWorkable].sort((a, b) => b.totalShifts - a.totalShifts)[0];
    if (maxS.totalShifts - minS.totalShifts > 3) {
      alerts.push({
        id: 'fair-total',
        category: 'Total Shifts',
        message: `Total shifts gap among 0-leave DBAs is ${minS.totalShifts}–${maxS.totalShifts} (${minS.name}: ${minS.totalShifts}, ${maxS.name}: ${maxS.totalShifts}).`,
        severity: 'warning',
      });
    }
  }

  // 2. Weekend shifts spread within SMEs and within Mid/Juniors
  const checkWkndGroup = (group: MemberStats[], label: string, id: string) => {
    if (group.length < 2) return;
    const minW = [...group].sort((a, b) => a.weekendShifts - b.weekendShifts)[0];
    const maxW = [...group].sort((a, b) => b.weekendShifts - a.weekendShifts)[0];
    if (maxW.weekendShifts - minW.weekendShifts > 2) {
      alerts.push({
        id,
        category: 'Weekends',
        message: `${label} weekend shifts range is ${minW.weekendShifts}–${maxW.weekendShifts} (${minW.name}: ${minW.weekendShifts}, ${maxW.name}: ${maxW.weekendShifts}).`,
        severity: 'warning',
      });
    }
  };
  checkWkndGroup(smes, 'SME', 'fair-wknd-sme');
  checkWkndGroup(midAndJuniors, 'Mid/Junior', 'fair-wknd-midjr');

  // 3. SLM / SLA fairness among SMEs + Mid SLA eligibility check
  if (smes.length >= 2) {
    const minSL = [...smes].sort((a, b) => a.slmSlaCount - b.slmSlaCount)[0];
    const maxSL = [...smes].sort((a, b) => b.slmSlaCount - a.slmSlaCount)[0];
    if (maxSL.slmSlaCount - minSL.slmSlaCount > 6) {
      alerts.push({
        id: 'fair-sl',
        category: 'SLM / SLA',
        message: `SME Shift Lead spread is ${minSL.slmSlaCount}–${maxSL.slmSlaCount} (${minSL.name}: ${minSL.slmSlaCount}, ${maxSL.name}: ${maxSL.slmSlaCount}).`,
        severity: 'warning',
      });
    }
    if (
      midMembers.length > 0 &&
      smes.every((s) => s.slmSlaCount >= 5) &&
      midMembers.some((m) => m.slmSlaCount === 0 && m.clTaken + m.flTaken + m.slTaken === 0)
    ) {
      const zeroMids = midMembers
        .filter((m) => m.slmSlaCount === 0)
        .map((m) => m.name)
        .join(', ');
      alerts.push({
        id: 'fair-mid-sla',
        category: 'Mid SLA',
        message: `Mid (${zeroMids}) has 0 SLA shifts this month despite SMEs holding 5+ each.`,
        severity: 'info',
      });
    }
  }

  // 4. IML / IAL (Alerts) spread among Alert-eligible DBAs
  if (alertEligible.length >= 2) {
    const minAl = [...alertEligible].sort((a, b) => a.imlIalCount - b.imlIalCount)[0];
    const maxAl = [...alertEligible].sort((a, b) => b.imlIalCount - a.imlIalCount)[0];
    if (maxAl.imlIalCount - minAl.imlIalCount > 6) {
      alerts.push({
        id: 'fair-alerts',
        category: 'IML / IAL',
        message: `Alerts (IML/IAL) spread is ${minAl.imlIalCount}–${maxAl.imlIalCount} (${minAl.name}: ${minAl.imlIalCount}, ${maxAl.name}: ${maxAl.imlIalCount}).`,
        severity: 'warning',
      });
    }
  }

  // 5. Morning (IM) & Afternoon (IA) shift balance across active workable DBAs
  const activeWorkable = workable.filter((s) => s.totalShifts >= 8);
  const imEligiblePool = activeWorkable;
  const totalIMAll = imEligiblePool.reduce((acc, s) => acc + s.imCount, 0);
  if (imEligiblePool.length >= 2 && totalIMAll > 0) {
    const zeroIM = imEligiblePool.filter((s) => s.imCount === 0);
    if (zeroIM.length > 0) {
      const formattedNames = zeroIM
        .map((z) => `${z.name} (${z.role === 'SME' ? 'IM/SLM/IML' : 'IM/IML'})`)
        .join(', ');
      alerts.push({
        id: 'fair-zero-im',
        category: 'IM Balance',
        message: `0 Morning shifts for: ${formattedNames}.`,
        severity: 'warning',
      });
    } else {
      const minIM = [...imEligiblePool].sort((a, b) => a.imCount - b.imCount)[0];
      const maxIM = [...imEligiblePool].sort((a, b) => b.imCount - a.imCount)[0];
      if (maxIM.imCount - minIM.imCount > 7) {
        alerts.push({
          id: 'fair-im-spread',
          category: 'IM Balance',
          message: `Morning (IM) shift spread is ${minIM.imCount}–${maxIM.imCount} (${minIM.name}: ${minIM.imCount}, ${maxIM.name}: ${maxIM.imCount}).`,
          severity: 'info',
        });
      }
    }
  }

  const totalIAAll = activeWorkable.reduce((acc, s) => acc + s.iaCount, 0);
  if (activeWorkable.length >= 2 && totalIAAll > 0) {
    const minIA = [...activeWorkable].sort((a, b) => a.iaCount - b.iaCount)[0];
    const maxIA = [...activeWorkable].sort((a, b) => b.iaCount - a.iaCount)[0];
    if (maxIA.iaCount - minIA.iaCount > 8) {
      alerts.push({
        id: 'fair-ia-spread',
        category: 'IA Balance',
        message: `Afternoon (IA) shift spread is ${minIA.iaCount}–${maxIA.iaCount} (${minIA.name}: ${minIA.iaCount}, ${maxIA.name}: ${maxIA.iaCount}).`,
        severity: 'info',
      });
    }
  }

  // 6. Standby spread across weekend-eligible DBAs
  if (weekendEligible.length >= 2) {
    const minStd = [...weekendEligible].sort((a, b) => a.standbyCount - b.standbyCount)[0];
    const maxStd = [...weekendEligible].sort((a, b) => b.standbyCount - a.standbyCount)[0];
    if (maxStd.standbyCount - minStd.standbyCount > 2) {
      alerts.push({
        id: 'fair-standby',
        category: 'Standby',
        message: `Standby days spread is ${minStd.standbyCount}–${maxStd.standbyCount} (${minStd.name}: ${minStd.standbyCount}, ${maxStd.name}: ${maxStd.standbyCount}).`,
        severity: 'warning',
      });
    }
  }

  // 7. Holiday shifts spread (when holidays exist)
  const totalHolWorked = workable.reduce((acc, s) => acc + s.holidayShifts, 0);
  if (totalHolWorked > 0) {
    const minHol = [...workable].sort((a, b) => a.holidayShifts - b.holidayShifts)[0];
    const maxHol = [...workable].sort((a, b) => b.holidayShifts - a.holidayShifts)[0];
    if (maxHol.holidayShifts - minHol.holidayShifts > 1) {
      alerts.push({
        id: 'fair-holiday',
        category: 'Holidays',
        message: `Holiday shifts worked spread is ${minHol.holidayShifts}–${maxHol.holidayShifts} (${minHol.name}: ${minHol.holidayShifts}, ${maxHol.name}: ${maxHol.holidayShifts}).`,
        severity: 'info',
      });
    }
  }

  return alerts;
}

/**
 * Reconciles generation-time scheduling notices against the live grid/coverage
 * so manually fixed shifts or headcounts automatically clear resolved notices.
 */
export function reconcileWarningsWithGrid(
  warnings: GenerationWarning[],
  roster: TeamMember[],
  days: DayInfo[],
  grid: RotaGrid,
  morningHeadcount: number = 2,
  precomputedCoverage?: DayCoverage[],
  afternoonHeadcount: number = 4
): GenerationWarning[] {
  if (warnings.length === 0) return warnings;

  const coverage =
    precomputedCoverage ??
    computeDayCoverage(roster, days, grid, morningHeadcount, afternoonHeadcount);
  const covByIso = new Map(coverage.map((c) => [c.iso, c]));
  const dayByIso = new Map(days.map((d) => [d.iso, d]));

  const weekendWorkersByWeekMon = new Map<string, Set<string>>();
  for (const day of days) {
    if (!day.isWeekend) continue;
    const set = weekendWorkersByWeekMon.get(day.weekMonIso) ?? new Set<string>();
    for (const m of roster) {
      if (m.role !== 'Lead' && isActiveWorkingShift(grid[m.id]?.[day.iso] ?? '')) {
        set.add(m.id);
      }
    }
    weekendWorkersByWeekMon.set(day.weekMonIso, set);
  }

  const next: GenerationWarning[] = [];
  for (const w of warnings) {
    const cov = covByIso.get(w.dateIso);
    const day = dayByIso.get(w.dateIso);
    if (!cov || !day) {
      next.push(w);
      continue;
    }

    const msg = w.message;
    if ((msg.includes('SLM unfilled') || msg.includes('SLM left unfilled')) && cov.hasSLM) {
      continue;
    }
    if (
      (msg.includes('IML unfilled') ||
        msg.includes('IML left unfilled') ||
        msg.includes('eligible for IML')) &&
      cov.hasIML
    ) {
      continue;
    }
    if ((msg.includes('SLA unfilled') || msg.includes('SLA left unfilled')) && cov.hasSLA) {
      continue;
    }
    if (
      (msg.includes('IAL unfilled') ||
        msg.includes('IAL left unfilled') ||
        msg.includes('eligible for IAL')) &&
      cov.hasIAL
    ) {
      continue;
    }
    if (
      (msg.includes('No free SME available for IM') ||
        msg.includes('weekend IM is missing an SME')) &&
      cov.imHasSME
    ) {
      continue;
    }
    if (
      (msg.includes('No free SME available for IA') ||
        msg.includes('weekend IA is missing an SME')) &&
      cov.iaHasSME
    ) {
      continue;
    }
    if (
      (msg.includes('free for STANDBY') ||
        msg.includes('free for weekend STANDBY') ||
        msg.includes('STANDBY left unfilled')) &&
      cov.standbyCount > 0
    ) {
      continue;
    }
    if (
      msg.includes('No non-Lead non-weekend staff available for weekday shifts') &&
      (cov.imCount > 0 || cov.iaCount > 0)
    ) {
      continue;
    }
    if (msg.includes(': IM left unfilled (exception cancelled)') && cov.imCount > 0) continue;
    if (msg.includes(': IA left unfilled (exception cancelled)') && cov.iaCount > 0) continue;
    if (msg.includes(': Gen left unfilled (exception cancelled)') && cov.genCount > 0) continue;

    if (msg.includes('Afternoon IA critically low') || msg.includes('Afternoon IA at ')) {
      if (cov.iaCount >= afternoonHeadcount) continue;
      const gap = afternoonHeadcount - cov.iaCount;
      const critIA = Math.min(2, afternoonHeadcount);
      next.push({
        ...w,
        message:
          cov.iaCount < critIA
            ? `${day.shortLabel}: Afternoon IA critically low (${cov.iaCount}/${afternoonHeadcount}).`
            : `${day.shortLabel}: Afternoon IA at ${cov.iaCount}/${afternoonHeadcount} (exception — ${gap} IA bargained due to staff availability/leaves).`,
        severity: cov.iaCount < critIA ? 'error' : 'info',
      });
      continue;
    }

    if (msg.includes('Weekend DBA ') && msg.includes('missing Weekend availability')) {
      const matched = roster.find((m) =>
        msg.startsWith(`${day.shortLabel}: Weekend DBA ${m.name} has `)
      );
      if (matched) {
        const isStillWeekendWorker = weekendWorkersByWeekMon
          .get(day.weekMonIso)
          ?.has(matched.id);
        if (!isStillWeekendWorker || grid[matched.id]?.[w.dateIso] === 'Weekend') {
          continue;
        }
      }
    }

    next.push(w);
  }

  return next;
}

/**
 * Computes a complete live Flag Summary from the active grid, coverage, weekend configs,
 * and reconciled generation notices (covering missed SLM/SLA/IML/IAL, bargained IA,
 * Mid assigned SLA, SME assigned Alerts, Weekend DBAs on weekday shifts or off, standby,
 * and unbacked CO assignments).
 */
export interface UnbackedCOCell {
  memberId: string;
  memberName: string;
  dateIso: string;
  dateLabel: string;
  reason: 'no_compoff_or_pco' | 'missing_pco_tag' | 'insufficient_pco';
  message: string;
}

export interface MemberWeekCOStatus {
  workedPriorWeekend: boolean;
  weekendQuota: number;
  usedRecoveryCO: number;
  remainingRecoveryCO: number;
  pendingCO: number;
}

function getWeekRecoveryQuota(
  memberId: string,
  weekMonIso: string,
  days: DayInfo[],
  grid: RotaGrid,
  carryOver?: CarryOverMap | null,
  previousMonthGrid?: RotaGrid | null,
  previousMonthRedeemed?: Record<string, Record<string, boolean>> | null
): { workedPriorWeekend: boolean; quota: number } {
  const prevSat = addDaysIso(weekMonIso, -2);
  const prevSun = addDaysIso(weekMonIso, -1);
  const firstRecoveryWeekMon =
    days.length > 0 ? addDaysIso(days[0].weekMonIso, days[0].isSunday ? 7 : 0) : '';
  const carry = carryOver?.[memberId];

  const workedInGrid =
    isActiveWorkingShift(grid[memberId]?.[prevSat] ?? '') ||
    isActiveWorkingShift(grid[memberId]?.[prevSun] ?? '');
  const workedInPrevGrid =
    isActiveWorkingShift(previousMonthGrid?.[memberId]?.[prevSat] ?? '') ||
    isActiveWorkingShift(previousMonthGrid?.[memberId]?.[prevSun] ?? '');
  const workedInCarry =
    carry?.lastWeekendSatIso === prevSat ||
    Boolean(carry?.prevBoundaryWeekendWorked && weekMonIso === days[0]?.weekMonIso) ||
    Boolean(carry?.workedFinalWeekendOfPrevMonth && weekMonIso === firstRecoveryWeekMon) ||
    Boolean(carry?.prevSpilloverCODates?.some((d) => getWeekMondayIso(d) === weekMonIso));

  const workedPriorWeekend = workedInGrid || workedInPrevGrid || workedInCarry;
  if (!workedPriorWeekend) return { workedPriorWeekend: false, quota: 0 };

  let usedInPrevMonth = 0;
  const firstInMonthIso = days.find((d) => !d.isOverflow)?.iso ?? days[0]?.iso ?? '';
  if (previousMonthGrid?.[memberId] && weekMonIso < firstInMonthIso) {
    for (let offset = 0; offset < 5; offset++) {
      const dIso = addDaysIso(weekMonIso, offset);
      if (dIso >= firstInMonthIso) break;
      if (
        previousMonthGrid[memberId][dIso] === 'CO' &&
        !previousMonthRedeemed?.[memberId]?.[dIso]
      ) {
        usedInPrevMonth++;
      }
    }
  }
  return { workedPriorWeekend: true, quota: Math.max(0, 2 - usedInPrevMonth) };
}

function getMemberNetPCOBalance(
  member: TeamMember,
  inMonthDays: DayInfo[],
  grid: RotaGrid,
  holidays: HolidayMap,
  metadata?: RotaMetadata | null,
  carryOver?: CarryOverMap | null
): { beforeRedemptions: number; afterAllRedemptions: number } {
  const row = grid[member.id] ?? {};
  const opening =
    (carryOver?.[member.id]?.pendingCO ?? 0) -
    (carryOver?.[member.id]?.pendingCODeficit ?? 0);
  let earned = 0;
  let redeemed = 0;
  for (const d of inMonthDays) {
    const code = row[d.iso] ?? '';
    const isWorkingShift =
      isActiveWorkingShift(code) || (!d.isWeekend && code === 'Weekend');
    if (
      isWorkingShift &&
      member.role !== 'Lead' &&
      member.role !== 'New Joinee' &&
      isHolidayForMember(d.iso, member, holidays)
    ) {
      earned++;
    }
    if ((code === 'CO' || code === 'H') && metadata?.redeemedCOCells?.[member.id]?.[d.iso]) {
      redeemed++;
    }
  }
  const deferred = metadata?.deferredWeekendPendingCO?.[member.id] ?? 0;
  const beforeRedemptions = opening + earned + deferred;
  return { beforeRedemptions, afterAllRedemptions: beforeRedemptions - redeemed };
}

export function getMemberCOStatusForDate(input: {
  member: TeamMember;
  dateIso: string;
  days: DayInfo[];
  grid: RotaGrid;
  holidays?: HolidayMap;
  metadata?: RotaMetadata | null;
  carryOver?: CarryOverMap | null;
  previousMonthGrid?: RotaGrid | null;
  previousMonthRedeemed?: Record<string, Record<string, boolean>> | null;
}): MemberWeekCOStatus {
  const {
    member,
    dateIso,
    days,
    grid,
    holidays = {},
    metadata,
    carryOver,
    previousMonthGrid,
    previousMonthRedeemed,
  } = input;
  const inMonthDays = days.filter((d) => !d.isOverflow);
  const weekMonIso = getWeekMondayIso(dateIso);
  const { workedPriorWeekend, quota } = getWeekRecoveryQuota(
    member.id,
    weekMonIso,
    days,
    grid,
    carryOver,
    previousMonthGrid,
    previousMonthRedeemed
  );
  let usedRecoveryCO = 0;
  for (const d of days) {
    if (d.weekMonIso !== weekMonIso || d.iso === dateIso) continue;
    if (
      grid[member.id]?.[d.iso] === 'CO' &&
      !metadata?.redeemedCOCells?.[member.id]?.[d.iso]
    ) {
      usedRecoveryCO++;
    }
  }
  const { afterAllRedemptions } = getMemberNetPCOBalance(
    member,
    inMonthDays,
    grid,
    holidays,
    metadata,
    carryOver
  );
  return {
    workedPriorWeekend,
    weekendQuota: quota,
    usedRecoveryCO,
    remainingRecoveryCO: Math.max(0, quota - usedRecoveryCO),
    pendingCO: Math.max(0, afterAllRedemptions),
  };
}

export function findUnbackedCOCells(input: {
  roster: TeamMember[];
  days: DayInfo[];
  grid: RotaGrid;
  holidays?: HolidayMap;
  metadata?: RotaMetadata | null;
  carryOver?: CarryOverMap | null;
  previousMonthGrid?: RotaGrid | null;
  previousMonthRedeemed?: Record<string, Record<string, boolean>> | null;
}): UnbackedCOCell[] {
  const {
    roster,
    days,
    grid,
    holidays = {},
    metadata,
    carryOver,
    previousMonthGrid,
    previousMonthRedeemed,
  } = input;
  const inMonthDays = days.filter((d) => !d.isOverflow);
  const dayIsoSet = new Set(days.map((d) => d.iso));
  const results: UnbackedCOCell[] = [];

  for (const member of roster) {
    const row = grid[member.id] ?? {};
    const { beforeRedemptions } = getMemberNetPCOBalance(
      member,
      inMonthDays,
      grid,
      holidays,
      metadata,
      carryOver
    );
    let pcoRemaining = beforeRedemptions;

    // Deduct in-month Holiday credit redemptions first, matching computeMemberStats order
    for (const d of inMonthDays) {
      if (row[d.iso] === 'H' && metadata?.redeemedCOCells?.[member.id]?.[d.iso]) {
        pcoRemaining--;
      }
    }

    // Check explicit CO (Redeem PCO) cells within this month
    for (const d of inMonthDays) {
      if (row[d.iso] === 'CO' && metadata?.redeemedCOCells?.[member.id]?.[d.iso]) {
        pcoRemaining--;
        if (pcoRemaining < 0) {
          results.push({
            memberId: member.id,
            memberName: member.name,
            dateIso: d.iso,
            dateLabel: d.shortLabel,
            reason: 'insufficient_pco',
            message: `${d.shortLabel}: CO (Redeem PCO) assigned to ${member.name} with no Pending CO available`,
          });
        }
      }
    }

    // Check plain CO cells against per-week weekend recovery quota, then remaining Pending CO
    const quotaByWeek = new Map<string, number>();
    for (const d of days) {
      if (row[d.iso] !== 'CO' || metadata?.redeemedCOCells?.[member.id]?.[d.iso]) continue;
      if (d.isOverflow) {
        if (d.isWeekend) continue;
        const prevSat = addDaysIso(d.weekMonIso, -2);
        const prevSun = addDaysIso(d.weekMonIso, -1);
        if (!dayIsoSet.has(prevSat) && !dayIsoSet.has(prevSun)) continue;
      }

      if (!quotaByWeek.has(d.weekMonIso)) {
        quotaByWeek.set(
          d.weekMonIso,
          getWeekRecoveryQuota(
            member.id,
            d.weekMonIso,
            days,
            grid,
            carryOver,
            previousMonthGrid,
            previousMonthRedeemed
          ).quota
        );
      }
      const quotaLeft = quotaByWeek.get(d.weekMonIso) ?? 0;
      if (quotaLeft > 0) {
        quotaByWeek.set(d.weekMonIso, quotaLeft - 1);
      } else if (pcoRemaining > 0) {
        pcoRemaining--;
        results.push({
          memberId: member.id,
          memberName: member.name,
          dateIso: d.iso,
          dateLabel: d.shortLabel,
          reason: 'missing_pco_tag',
          message: `${d.shortLabel}: CO assigned to ${member.name} without a prior weekend shift — use CO (Redeem PCO) to redeem Pending CO`,
        });
      } else {
        results.push({
          memberId: member.id,
          memberName: member.name,
          dateIso: d.iso,
          dateLabel: d.shortLabel,
          reason: 'no_compoff_or_pco',
          message: `${d.shortLabel}: CO assigned to ${member.name} with no earned weekend comp-off or Pending CO available`,
        });
      }
    }
  }

  return results;
}

export function computeFlagSummary(input: {
  roster: TeamMember[];
  days: DayInfo[];
  grid: RotaGrid;
  weekends: WeekendConfig[];
  morningHeadcount?: number;
  afternoonHeadcount?: number;
  generationWarnings?: GenerationWarning[];
  coverage?: DayCoverage[];
  carryOver?: CarryOverMap | null;
  holidays?: HolidayMap;
  metadata?: RotaMetadata | null;
  previousMonthGrid?: RotaGrid | null;
  previousMonthRedeemed?: Record<string, Record<string, boolean>> | null;
  unbackedCOCells?: UnbackedCOCell[];
}): FlagSummaryItem[] {
  const {
    roster,
    days,
    grid,
    weekends,
    morningHeadcount = 2,
    afternoonHeadcount = 4,
    generationWarnings = [],
    carryOver,
    holidays,
    metadata,
    previousMonthGrid,
    previousMonthRedeemed,
  } = input;
  const coverage =
    input.coverage ??
    computeDayCoverage(roster, days, grid, morningHeadcount, afternoonHeadcount, carryOver);
  const covByIso = new Map(coverage.map((c) => [c.iso, c]));
  const weekendBySat = new Map(weekends.map((w) => [w.satDate, w]));

  const weekendWorkersByWeek = weekendWorkersForWeek(roster, days, grid, carryOver);

  const items: FlagSummaryItem[] = [];
  const seenKeys = new Set<string>();
  const pushFlag = (item: FlagSummaryItem) => {
    const key = `${item.category}|${item.dateIso}|${item.message}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    items.push(item);
  };

  for (const day of days) {
    const c = covByIso.get(day.iso);
    if (!c) continue;
    const hasAnyEntry = roster.some((m) => Boolean(grid[m.id]?.[day.iso]));
    if (day.isOverflow && !hasAnyEntry) continue;

    if (!day.isWeekend) {
      // 1. Missing mandatory roles & SME on weekdays
      if (c.imCount === 0) {
        pushFlag({
          id: `flag-no-im-${day.iso}`,
          category: 'missing_role',
          dateIso: day.iso,
          dateLabel: day.shortLabel,
          message: `${day.shortLabel}: Morning IM has no coverage`,
          severity: 'error',
        });
      } else {
        if (!c.imHasSME) {
          pushFlag({
            id: `flag-im-sme-${day.iso}`,
            category: 'missing_role',
            dateIso: day.iso,
            dateLabel: day.shortLabel,
            message: `${day.shortLabel}: Morning IM missing SME`,
            severity: 'error',
          });
        }
        if (!c.hasSLM) {
          pushFlag({
            id: `flag-slm-${day.iso}`,
            category: 'missing_role',
            dateIso: day.iso,
            dateLabel: day.shortLabel,
            message: `${day.shortLabel}: Missed SLM`,
            severity: 'error',
          });
        }
        if (!c.hasIML) {
          pushFlag({
            id: `flag-iml-${day.iso}`,
            category: 'missing_role',
            dateIso: day.iso,
            dateLabel: day.shortLabel,
            message: `${day.shortLabel}: Missed IML`,
            severity: 'error',
          });
        }
      }

      if (c.iaCount === 0) {
        pushFlag({
          id: `flag-no-ia-${day.iso}`,
          category: 'missing_role',
          dateIso: day.iso,
          dateLabel: day.shortLabel,
          message: `${day.shortLabel}: Afternoon IA has no coverage`,
          severity: 'error',
        });
      } else {
        if (!c.iaHasSME) {
          pushFlag({
            id: `flag-ia-sme-${day.iso}`,
            category: 'missing_role',
            dateIso: day.iso,
            dateLabel: day.shortLabel,
            message: `${day.shortLabel}: Afternoon IA missing SME`,
            severity: 'error',
          });
        }
        if (!c.hasSLA) {
          pushFlag({
            id: `flag-sla-${day.iso}`,
            category: 'missing_role',
            dateIso: day.iso,
            dateLabel: day.shortLabel,
            message: `${day.shortLabel}: Missed SLA`,
            severity: 'warning',
          });
        }
        if (afternoonHeadcount >= 2 && !c.hasIAL) {
          pushFlag({
            id: `flag-ial-${day.iso}`,
            category: 'missing_role',
            dateIso: day.iso,
            dateLabel: day.shortLabel,
            message: `${day.shortLabel}: Missed IAL`,
            severity: 'warning',
          });
        }
      }

      for (const warning of c.warnings.filter(w => w === 'Multiple SLM assignments' ||
        w === 'Multiple IML assignments' || w === 'Morning exceeds configured headcount')) {
        pushFlag({ id: 'flag-morning-overlap-' + day.iso + '-' + warning, category: 'missing_role',
          dateIso: day.iso, dateLabel: day.shortLabel, message: day.shortLabel + ': ' + warning, severity: 'error' });
      }

      // 2. Low IM / Bargained IA headcount
      if (c.imCount > 0 && c.imCount < morningHeadcount) {
        pushFlag({
          id: `flag-im-low-${day.iso}`,
          category: 'bargained_headcount',
          dateIso: day.iso,
          dateLabel: day.shortLabel,
          message: `${day.shortLabel}: Morning IM low (${c.imCount}/${morningHeadcount})`,
          severity: 'warning',
        });
      }
      const critIA = Math.min(2, afternoonHeadcount);
      if (c.iaCount > 0 && c.iaCount < critIA) {
        pushFlag({
          id: `flag-ia-crit-${day.iso}`,
          category: 'bargained_headcount',
          dateIso: day.iso,
          dateLabel: day.shortLabel,
          message: `${day.shortLabel}: Afternoon IA critical (${c.iaCount}/${afternoonHeadcount})`,
          severity: 'error',
        });
      } else if (c.iaCount >= critIA && c.iaCount < afternoonHeadcount) {
        const gap = afternoonHeadcount - c.iaCount;
        pushFlag({
          id: `flag-ia-bargain-${day.iso}`,
          category: 'bargained_headcount',
          dateIso: day.iso,
          dateLabel: day.shortLabel,
          message: `${day.shortLabel}: Bargained IA (${c.iaCount}/${afternoonHeadcount} — ${gap} IA short)`,
          severity: 'info',
        });
      }

      // 3. Rare role assignments (Mid on SLA, SME on IML/IAL, Lead manual case-by-case roles)
      for (const m of roster) {
        const code = grid[m.id]?.[day.iso] ?? '';
        if (isLeadManualRole(m, code, false)) {
          pushFlag({
            id: `flag-lead-role-${day.iso}-${m.id}`,
            category: 'rare_role',
            dateIso: day.iso,
            dateLabel: day.shortLabel,
            message: `${day.shortLabel}: Lead (${m.name}) was assigned to ${code}`,
            severity: 'info',
          });
        }
        if (m.role === 'Mid' && code === 'SLA') {
          pushFlag({
            id: `flag-mid-sla-${day.iso}-${m.id}`,
            category: 'rare_role',
            dateIso: day.iso,
            dateLabel: day.shortLabel,
            message: `${day.shortLabel}: SLA assigned to Mid (${m.name})`,
            severity: 'info',
          });
        }
        if (m.role === 'SME' && (code === 'IML' || code === 'IAL')) {
          pushFlag({
            id: `flag-sme-alert-${day.iso}-${m.id}`,
            category: 'rare_role',
            dateIso: day.iso,
            dateLabel: day.shortLabel,
            message: `${day.shortLabel}: ${code} assigned to SME fallback (${m.name})`,
            severity: 'info',
          });
        }
        if ((code === 'SLM' || code === 'IML') && m.role !== 'Lead' && !validMorningRole(code, m)) {
          pushFlag({
            id: `flag-morning-override-${day.iso}-${m.id}`,
            category: 'rare_role',
            dateIso: day.iso,
            dateLabel: day.shortLabel,
            message: `${day.shortLabel}: ${code} overridden onto ${m.role} (${m.name})`,
            severity: 'error',
          });
        }
      }

      for (const wkMember of weekendWorkersByWeek.get(day.weekMonIso) ?? []) {
        const code = grid[wkMember.id]?.[day.iso] ?? '';
        if (code === '' || ['CO', 'CL', 'FL', 'SL', 'H'].includes(code)) {
          pushFlag({
            id: 'flag-wknd-off-' + day.iso + '-' + wkMember.id,
            category: 'weekend_weekday_off', dateIso: day.iso, dateLabel: day.shortLabel,
            message: day.shortLabel + ': Weekend DBA ' + wkMember.name + ' on ' + (code || 'Blank'),
            severity: 'warning',
          });
        } else {
          const status = weekendWeekdayStatus(grid, wkMember.id, day, carryOver);
          if (status) pushFlag({
            id: 'flag-wknd-work-' + day.iso + '-' + wkMember.id,
            category: 'weekend_weekday_work', dateIso: day.iso, dateLabel: day.shortLabel,
            message: day.shortLabel + ': Weekend DBA ' + wkMember.name + ' — ' + status.detail,
            severity: status.severity,
          });
        }
      }
    } else {
      // Weekend checks (Sat/Sun)
      const satIso = day.isSaturday ? day.iso : addDaysIso(day.iso, -1);
      const wkCfg = weekendBySat.get(satIso);
      const wkLabel = wkCfg?.label ?? day.shortLabel;

      if (c.imCount === 0 || !c.imHasSME) {
        pushFlag({
          id: `flag-wk-im-${day.iso}`,
          category: 'missing_role',
          dateIso: day.iso,
          dateLabel: day.shortLabel,
          message: `${day.shortLabel}: Weekend IM ${c.imCount === 0 ? 'unfilled' : 'missing SME'}`,
          severity: 'error',
        });
      }
      if (c.iaCount === 0 || !c.iaHasSME) {
        pushFlag({
          id: `flag-wk-ia-${day.iso}`,
          category: 'missing_role',
          dateIso: day.iso,
          dateLabel: day.shortLabel,
          message: `${day.shortLabel}: Weekend IA ${c.iaCount === 0 ? 'unfilled' : 'missing SME'}`,
          severity: 'error',
        });
      }
      if (wkCfg?.mode === 'normal') {
        if (!c.hasIML) {
          pushFlag({
            id: `flag-wk-iml-${day.iso}`,
            category: 'missing_role',
            dateIso: day.iso,
            dateLabel: day.shortLabel,
            message: `${day.shortLabel}: Weekend missed IML (4-person mode)`,
            severity: 'warning',
          });
        }
        if (!c.hasIAL) {
          pushFlag({
            id: `flag-wk-ial-${day.iso}`,
            category: 'missing_role',
            dateIso: day.iso,
            dateLabel: day.shortLabel,
            message: `${day.shortLabel}: Weekend missed IAL (4-person mode)`,
            severity: 'warning',
          });
        }
      } else if (wkCfg?.mode === 'reduced' && c.genCount === 0) {
        pushFlag({
          id: `flag-wk-gen-${day.iso}`,
          category: 'missing_role',
          dateIso: day.iso,
          dateLabel: day.shortLabel,
          message: `${day.shortLabel}: Weekend missing Gen (3-person mode)`,
          severity: 'warning',
        });
      }
      if (wkCfg?.enableStandby && c.standbyCount === 0) {
        pushFlag({
          id: `flag-wk-std-${day.iso}`,
          category: 'missing_role',
          dateIso: day.iso,
          dateLabel: day.shortLabel,
          message: `${wkLabel}: Weekend missing STANDBY`,
          severity: 'warning',
        });
      }

      for (const m of roster) {
        const code = grid[m.id]?.[day.iso] ?? '';
        if (isLeadManualRole(m, code, true)) {
          pushFlag({
            id: `flag-wk-lead-role-${day.iso}-${m.id}`,
            category: 'rare_role',
            dateIso: day.iso,
            dateLabel: day.shortLabel,
            message: `${day.shortLabel}: Lead (${m.name}) was assigned to ${code}`,
            severity: 'info',
          });
        }
        if (m.role === 'SME' && (code === 'IML' || code === 'IAL')) {
          pushFlag({
            id: `flag-wk-sme-alert-${day.iso}-${m.id}`,
            category: 'rare_role',
            dateIso: day.iso,
            dateLabel: day.shortLabel,
            message: `${day.shortLabel}: Weekend ${code} assigned to SME fallback (${m.name})`,
            severity: 'info',
          });
        }
      }
    }
  }

  // 6. Warn on CO assignments lacking earned weekend comp-offs or available Pending CO
  const unbackedCO =
    input.unbackedCOCells ??
    findUnbackedCOCells({
      roster,
      days,
      grid,
      holidays,
      metadata,
      carryOver,
      previousMonthGrid,
      previousMonthRedeemed,
    });
  for (const item of unbackedCO) {
    pushFlag({
      id: `flag-co-unbacked-${item.dateIso}-${item.memberId}`,
      category: 'co_credit',
      dateIso: item.dateIso,
      dateLabel: item.dateLabel,
      message: item.message,
      severity: item.reason === 'missing_pco_tag' ? 'warning' : 'error',
    });
  }

  // 7. Merge remaining reconciled generation-time notices that aren't duplicates of live day flags
  const reconciled = reconcileWarningsWithGrid(
    generationWarnings,
    roster,
    days,
    grid,
    morningHeadcount,
    coverage,
    afternoonHeadcount
  );
  for (let i = 0; i < reconciled.length; i++) {
    const w = reconciled[i];
    const msg = w.message;
    // Skip generation warnings already represented cleanly by live grid flags above
    if (
      msg.includes('SLM unfilled') ||
      msg.includes('IML unfilled') ||
      msg.includes('SLA unfilled') ||
      msg.includes('IAL unfilled') ||
      msg.includes('Afternoon IA critically low') ||
      msg.includes('Afternoon IA at ') ||
      msg.includes('missing Weekend availability') ||
      msg.includes('free for STANDBY') ||
      msg.includes('free for weekend STANDBY') ||
      msg.includes('weekend IM is missing an SME') ||
      msg.includes('weekend IA is missing an SME')
    ) {
      continue;
    }
    pushFlag({
      id: `flag-gen-${w.dateIso}-${i}`,
      category: 'schedule_exception',
      dateIso: w.dateIso,
      dateLabel: w.dateIso,
      message: msg,
      severity: w.severity,
    });
  }

  return items.sort((a, b) => a.dateIso.localeCompare(b.dateIso));
}
