import {
  CarryOverMap,
  DayCoverage,
  DayInfo,
  FairnessAlert,
  GenerationWarning,
  HolidayMap,
  MemberStats,
  RotaGrid,
  RotaMetadata,
  ShiftCode,
  TeamMember,
} from '../types';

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
    const carryOverPendingCO = carryOver?.[member.id]?.pendingCO ?? 0;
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

export function computeDayCoverage(
  roster: TeamMember[],
  days: DayInfo[],
  grid: RotaGrid,
  morningHeadcount: 2 | 3 = 2
): DayCoverage[] {
  // Build active Weekend DBA set per week (Mon-Sun) to flag weekday offs/leaves/holidays for Weekend DBAs
  const weekendWorkersByWeek = new Map<string, TeamMember[]>();
  for (const day of days) {
    if (!day.isWeekend) continue;
    const list = weekendWorkersByWeek.get(day.weekMonIso) ?? [];
    for (const member of roster) {
      const code = grid[member.id]?.[day.iso] ?? '';
      if (isActiveWorkingShift(code) && !list.some((x) => x.id === member.id)) {
        list.push(member);
      }
    }
    weekendWorkersByWeek.set(day.weekMonIso, list);
  }

  return days.map((day) => {
    let imCount = 0;
    let iaCount = 0;
    let genCount = 0;
    let standbyCount = 0;
    let imHasSME = false;
    let iaHasSME = false;
    let hasSLM = false;
    let hasSLA = false;
    let hasIML = false;
    let hasIAL = false;

    for (const member of roster) {
      const code = grid[member.id]?.[day.iso] ?? '';
      if (code === 'STANDBY') {
        standbyCount++;
        continue;
      }

      if (member.role === 'Lead' || member.role === 'New Joinee') continue;

      if (isMorningShift(code)) {
        imCount++;
        if (member.role === 'SME') imHasSME = true;
        if (code === 'SLM') hasSLM = true;
        if (code === 'IML') hasIML = true;
      } else if (isAfternoonShift(code)) {
        iaCount++;
        if (member.role === 'SME') iaHasSME = true;
        if (code === 'SLA') hasSLA = true;
        if (code === 'IAL') hasIAL = true;
      } else if (code === 'Gen') {
        genCount++;
      }
    }

    const warnings: string[] = [];
    const minIM = day.isWeekend ? 1 : morningHeadcount;
    const minIA = day.isWeekend ? 1 : 4;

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
    } else if (imCount >= 2 && !hasIML) {
      warnings.push('IM missing IML');
    }
    if (!day.isWeekend) {
      if (!hasSLA) warnings.push('IA missing SLA');
      if (!hasIAL) warnings.push('IA missing IAL');
      if (iaCount > 0 && iaCount < 2) {
        warnings.push(`IA critical (${iaCount}/4 — need SLA + IAL + 2 IA)`);
      } else if (iaCount >= 2 && iaCount < minIA) {
        warnings.push(
          `IA exception (${iaCount}/4 — ${minIA - iaCount} IA bargained; target SLA+IAL+2 IA)`
        );
      }
      // Flag any Weekend DBA who has an off, leave, holiday, or blank on a weekday instead of Weekend
      const wkWorkers = weekendWorkersByWeek.get(day.weekMonIso) ?? [];
      for (const wkMember of wkWorkers) {
        const wCode = grid[wkMember.id]?.[day.iso] ?? '';
        if (
          wCode === '' ||
          wCode === 'CO' ||
          wCode === 'CL' ||
          wCode === 'FL' ||
          wCode === 'SL' ||
          wCode === 'H'
        ) {
          warnings.push(
            `Weekend DBA ${wkMember.name} on ${wCode || 'Blank'} (missing Weekend)`
          );
        }
      }
    } else {
      if (iaCount > 0 && iaCount < minIA) {
        warnings.push(`IA low (${iaCount}/${minIA})`);
      }
      if (iaCount >= 2 && !hasIAL) {
        warnings.push('IA missing IAL');
      }
    }

    const isCritical =
      imCount === 0 ||
      iaCount === 0 ||
      !imHasSME ||
      !iaHasSME ||
      (!day.isWeekend && iaCount < 2);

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
export function computeFairnessAlerts(stats: MemberStats[]): FairnessAlert[] {
  const workable = stats.filter((s) => s.role !== 'Lead' && s.role !== 'New Joinee');
  if (workable.length < 2 || workable.every((s) => s.totalShifts === 0)) {
    return [];
  }

  const alerts: FairnessAlert[] = [];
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

  // 5. Morning (IM) shift balance across active workable DBAs
  const activeWorkable = workable.filter((s) => s.totalShifts >= 8);
  const totalIMAll = activeWorkable.reduce((acc, s) => acc + s.imCount, 0);
  if (activeWorkable.length >= 2 && totalIMAll > 0) {
    const zeroIM = activeWorkable.filter((s) => s.imCount === 0);
    if (zeroIM.length > 0) {
      alerts.push({
        id: 'fair-zero-im',
        category: 'IM Balance',
        message: `${zeroIM.map((z) => z.name).join(', ')} had 0 Morning (IM/SLM/IML) shifts.`,
        severity: 'warning',
      });
    } else {
      const minIM = [...activeWorkable].sort((a, b) => a.imCount - b.imCount)[0];
      const maxIM = [...activeWorkable].sort((a, b) => b.imCount - a.imCount)[0];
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
  morningHeadcount: 2 | 3 = 2,
  precomputedCoverage?: DayCoverage[]
): GenerationWarning[] {
  if (warnings.length === 0) return warnings;

  const coverage =
    precomputedCoverage ?? computeDayCoverage(roster, days, grid, morningHeadcount);
  const covByIso = new Map(coverage.map((c) => [c.iso, c]));
  const dayByIso = new Map(days.map((d) => [d.iso, d]));

  const weekendWorkersByWeekMon = new Map<string, Set<string>>();
  for (const day of days) {
    if (!day.isWeekend) continue;
    const set = weekendWorkersByWeekMon.get(day.weekMonIso) ?? new Set<string>();
    for (const m of roster) {
      if (isActiveWorkingShift(grid[m.id]?.[day.iso] ?? '')) {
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
      (msg.includes('free for STANDBY') || msg.includes('STANDBY left unfilled')) &&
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
      if (cov.iaCount >= 4) continue;
      const gap = 4 - cov.iaCount;
      next.push({
        ...w,
        message:
          cov.iaCount < 2
            ? `${day.shortLabel}: Afternoon IA critically low (${cov.iaCount}/4 — need SLA + IAL + 2 IA).`
            : `${day.shortLabel}: Afternoon IA at ${cov.iaCount}/4 (exception — ${gap} IA bargained due to staff availability/leaves).`,
        severity: cov.iaCount < 2 ? 'error' : 'info',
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
