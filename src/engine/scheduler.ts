import {
  CarryOverMap,
  DayInfo,
  ExtremeOverrideProposal,
  GenerationWarning,
  HolidayMap,
  LeaveRequest,
  Role,
  RotaGrid,
  RotaMetadata,
  ShiftCode,
  TeamMember,
  WeekendConfig,
} from '../types';
import { addDaysIso, formatShortDate, getWeekMondayIso } from '../utils/dateUtils';
import { isActiveWorkingShift, isAfternoonShift, isHolidayForMember, isMorningShift } from './stats';
import { canUseWeekendWeekdayRole, canWorkWeekend, weekdayRoleAssignments, type ProtectedBoundary } from './weekendWeekRules';

export interface GenerateRotaInput {
  roster: TeamMember[];
  days: DayInfo[];
  holidays: HolidayMap;
  leaveRequests: LeaveRequest[];
  weekends: WeekendConfig[];
  carryOver?: CarryOverMap | null;
  /** Keep the preceding month's projected boundary cells on initial generation. */
  preserveBoundaryCells?: boolean;
  protectedEndBoundary?: ProtectedBoundary;
  /** Default 2 (SLM + IML). Configurable per team / month. */
  morningHeadcount?: number;
  /** Default 4 (SLA + IAL + 2 IA). Configurable per team / month. */
  afternoonHeadcount?: number;
}

export interface GenerateRotaOutput {
  grid: RotaGrid;
  metadata: RotaMetadata;
  extremeOverrides: ExtremeOverrideProposal[];
}

interface MemberCounter {
  weekendDays: number;
  weekendBlocks: number;
  slmSla: number;
  imlIal: number;
  imShifts: number;
  iaShifts: number;
  holidayShifts: number;
  standbyDays: number;
  totalShifts: number;
  lastStandbyWeekendId: string | null;
  lastWorkedWeekendSatIso: string | null;
  lastStandbySatIso: string | null;
}

const CO_PAIRS: Array<[number, number]> = [
  [0, 1], // Mon-Tue
  [1, 2], // Tue-Wed
  [2, 3], // Wed-Thu
  [3, 4], // Thu-Fri
];

export function generateRota(input: GenerateRotaInput): GenerateRotaOutput {
  const {
    roster,
    days,
    holidays,
    leaveRequests,
    weekends,
    carryOver,
    preserveBoundaryCells = true,
    protectedEndBoundary,
    morningHeadcount: requestedMorningHeadcount = 2,
    afternoonHeadcount = 4,
  } = input;

  const morningHeadcount = Math.max(2, requestedMorningHeadcount);
  const dayByIso = new Map<string, DayInfo>();
  for (const d of days) dayByIso.set(d.iso, d);
  const dayIsoSet = new Set(dayByIso.keys());

  const warnings: GenerationWarning[] = [];
  const extremeOverrides: ExtremeOverrideProposal[] = [];

  // Initialize blank grid & counters
  const grid: RotaGrid = {};
  const holidayWorkedCells: Record<string, Record<string, boolean>> = {};
  const redeemedCOCells: Record<string, Record<string, boolean>> = {};
  const holidayRefCells: Record<string, Record<string, string>> = {};
  const deferredWeekendPendingCO: Record<string, number> = {};
  const counters: Record<string, MemberCounter> = {};
  const monthCounters: Record<
    string,
    {
      slmSla: number;
      imlIal: number;
      imShifts: number;
      iaShifts: number;
      totalShifts: number;
    }
  > = {};

  for (const m of roster) {
    grid[m.id] = {};
    holidayWorkedCells[m.id] = {};
    redeemedCOCells[m.id] = {};
    holidayRefCells[m.id] = {};
    deferredWeekendPendingCO[m.id] = 0;
    monthCounters[m.id] = {
      slmSla: 0,
      imlIal: 0,
      imShifts: 0,
      iaShifts: 0,
      totalShifts: 0,
    };
    const prev = carryOver?.[m.id];
    counters[m.id] = {
      weekendDays: prev?.weekendShifts ?? (prev?.weekendBlocks ?? 0) * 2,
      weekendBlocks: prev?.weekendBlocks ?? 0,
      slmSla: prev?.slmSla ?? 0,
      imlIal: prev?.imlIal ?? 0,
      imShifts: prev?.imShifts ?? 0,
      iaShifts: prev?.iaShifts ?? 0,
      holidayShifts: prev?.holidayShifts ?? 0,
      standbyDays: prev?.standbyDays ?? 0,
      totalShifts: prev?.totalShifts ?? 0,
      lastStandbyWeekendId: null,
      lastWorkedWeekendSatIso: prev?.lastWeekendSatIso ?? null,
      lastStandbySatIso: prev?.lastStandbySatIso ?? null,
    };
    for (const d of days) {
      grid[m.id][d.iso] = '';
    }
  }

  // Track requested leaves (CL / FL / SL / CO / Redeem Pending CO / Mixed (Auto))
  const requestedLeave = new Map<string, LeaveRequest['type']>();
  const requestedAnyDates = new Set<string>();
  const mixedAutoWeekdays = new Set<string>();
  const explicitCOWeekdays = new Set<string>();
  const mixedAutoOrderByMember = new Map<string, string[]>();
  const leaveKey = (memberId: string, iso: string) => `${memberId}|${iso}`;

  const availablePCO = new Map<string, number>();
  for (const m of roster) {
    availablePCO.set(m.id, carryOver?.[m.id]?.pendingCO ?? 0);
  }

  const memberById = new Map(roster.map((m) => [m.id, m]));

  const orderedRequests = [...leaveRequests].sort((a,b) =>
    Number(a.type === 'Mixed (Auto)') - Number(b.type === 'Mixed (Auto)'));
  for (const req of orderedRequests) {
    if (!grid[req.memberId]) continue;
    const member = memberById.get(req.memberId);
    const sortedDates = [...req.dates].sort();

    for (const iso of sortedDates) {
      const dayObj = dayByIso.get(iso);
      if (!dayObj) continue;

      // Leave requested on Sat/Sun: keep weekend cells blank, simply exclude from weekend duty
      if (dayObj.isWeekend) {
        requestedLeave.set(leaveKey(req.memberId, iso), req.type);
        continue;
      }

      if (req.type === 'CO') {
        explicitCOWeekdays.add(leaveKey(req.memberId, iso));
      }

      // Leave on city holiday defaults to H (does not consume leave or CO),
      // while still recording requestedLeave so boundary conflicts are caught cleanly.
      requestedAnyDates.add(leaveKey(req.memberId, iso));
      if (member && isHolidayForMember(iso, member, holidays)) {
        requestedLeave.set(leaveKey(req.memberId, iso), req.type);
        grid[req.memberId][iso] = 'H';
        continue;
      }

      const needsCredit = req.type === 'Redeem Pending CO' ||
        (req.type === 'Holiday Off (H)' && req.holidayRefDate && req.holidayRefDate !== iso);
      if (needsCredit && (availablePCO.get(req.memberId) ?? 0) < 1) {
        requestedAnyDates.delete(leaveKey(req.memberId, iso));
        warnings.push({dateIso: iso, severity: 'error',
          message: (member?.name ?? req.memberId) + ' has no remaining pending CO for ' + iso + '. Leave was not applied.'});
        continue;
      }
      if (req.type === 'Mixed (Auto)') {
        const k = leaveKey(req.memberId, iso);
        mixedAutoWeekdays.add(k);
        const list = mixedAutoOrderByMember.get(req.memberId) ?? [];
        if (!list.includes(iso)) list.push(iso);
        mixedAutoOrderByMember.set(req.memberId, list);

        const pcoLeft = availablePCO.get(req.memberId) ?? 0;
        if (pcoLeft > 0) {
          grid[req.memberId][iso] = 'CO';
          redeemedCOCells[req.memberId][iso] = true;
          availablePCO.set(req.memberId, pcoLeft - 1);
          requestedLeave.set(k, 'Redeem Pending CO');
        } else {
          grid[req.memberId][iso] = 'CL';
          requestedLeave.set(k, 'CL');
        }
        continue;
      }

      if (req.type === 'Holiday Off (H)') {
        requestedLeave.set(leaveKey(req.memberId, iso), req.type);
        grid[req.memberId][iso] = 'H';
        if (req.holidayRefDate && req.holidayRefDate !== iso) {
          holidayRefCells[req.memberId][iso] = req.holidayRefDate;
          redeemedCOCells[req.memberId][iso] = true;
          availablePCO.set(
            req.memberId,
            Math.max(0, (availablePCO.get(req.memberId) ?? 0) - 1)
          );
        }
        continue;
      }

      requestedLeave.set(leaveKey(req.memberId, iso), req.type);
      const code: ShiftCode =
        req.type === 'CL'
          ? 'CL'
          : req.type === 'FL'
          ? 'FL'
          : req.type === 'SL'
          ? 'SL'
          : 'CO';
      grid[req.memberId][iso] = code;
      if (req.type === 'Redeem Pending CO') {
        redeemedCOCells[req.memberId][iso] = true;
        availablePCO.set(req.memberId, Math.max(0, (availablePCO.get(req.memberId) ?? 0) - 1));
      }
    }
  }

  const isOnRequestedLeave = (memberId: string, iso: string) =>
    requestedLeave.has(leaveKey(memberId, iso));

  const isPrimaryAlertRole = (role: Role): boolean =>
    role === 'Mid' || role === 'Junior' || role === 'Sub Junior';

  // SME is alert-eligible only as a rare fallback when no Mid / Junior / Sub Junior is free
  const isAlertEligibleRole = (role: Role): boolean =>
    isPrimaryAlertRole(role) || role === 'SME';

  const isWeekendEligibleRole = (role: Role): boolean =>
    role === 'SME' || role === 'Mid' || role === 'Junior';

  // Workable DBAs on weekdays (excludes Lead & New Joinee)
  const nonLeadRoster = roster.filter(
    (m) => m.role !== 'Lead' && m.role !== 'New Joinee'
  );
  const teamTotalSmes = nonLeadRoster.filter((m) => m.role === 'SME').length;
  // Weekend-eligible DBAs (excludes Lead, New Joinee, and Sub Junior)
  const weekendRoster = roster.filter((m) => isWeekendEligibleRole(m.role));
  // Fixed IA-only non-workable roles (Lead & New Joinee)
  const leadRoster = roster.filter(
    (m) => m.role === 'Lead' || m.role === 'New Joinee'
  );

  // Check if member has Mixed (Auto) leave starting right after `sunIso` (Mon, Tue, or Wed)
  const hasMixedLeaveRightAfter = (memberId: string, sunIso: string): boolean => {
    for (let offset = 1; offset <= 3; offset++) {
      if (mixedAutoWeekdays.has(leaveKey(memberId, addDaysIso(sunIso, offset)))) {
        return true;
      }
    }
    return false;
  };

  // Check if member requested explicit CO (weekend comp-off) in the Mon–Fri immediately after `sunIso`
  const hasCORequestInNextWeek = (memberId: string, sunIso: string): boolean => {
    for (let offset = 1; offset <= 5; offset++) {
      const iso = addDaysIso(sunIso, offset);
      if (explicitCOWeekdays.has(leaveKey(memberId, iso))) {
        return true;
      }
    }
    return false;
  };

  // Helper: list explicit weekday offs (CO/CL/FL/SL/H) on Mon-Fri of `satIso`'s week
  const getWeekdayOffDetailsInWeek = (memberId: string, satIso: string): string[] => {
    const monIso = addDaysIso(satIso, -5);
    const details: string[] = [];
    for (let offset = 0; offset < 5; offset++) {
      const wdIso = addDaysIso(monIso, offset);
      const code = grid[memberId]?.[wdIso] ?? '';
      if (
        code === 'CO' ||
        code === 'CL' ||
        code === 'FL' ||
        code === 'SL' ||
        code === 'H'
      ) {
        const dowName = dayByIso.get(wdIso)?.dowLabel ?? '';
        details.push(`${code} on ${dowName ? `${dowName} ` : ''}${formatShortDate(wdIso)}`);
      }
    }
    return details;
  };

  // Helper: count how many weekday offs (CO/CL/FL/SL) a member already has in the Mon-Fri week of `satIso`
  const getWeekdayOffCountInWeek = (memberId: string, satIso: string): number => {
    const monIso = addDaysIso(satIso, -5);
    let count = 0;
    for (let offset = 0; offset < 5; offset++) {
      const wdIso = addDaysIso(monIso, offset);
      const code = grid[memberId]?.[wdIso] ?? '';
      if (code === 'CO' || code === 'CL' || code === 'FL' || code === 'SL' || code === 'H') {
        count++;
      }
    }
    return count;
  };

  // Helper: true when member has in-month weekdays in the IMMEDIATELY preceding Mon-Fri week
  // and 0 active/available weekdays in that week (e.g. entire prior week was CL/H/CO)
  const hadZeroActiveWorkInPrevWeek = (memberId: string, satIso: string): boolean => {
    const prevMon = addDaysIso(satIso, -12);
    let inGridCount = 0;
    let activeCount = 0;
    for (let offset = 0; offset < 5; offset++) {
      const wdIso = addDaysIso(prevMon, offset);
      if (!dayIsoSet.has(wdIso)) continue;
      inGridCount++;
      const code = grid[memberId]?.[wdIso] ?? '';
      if (code === '' || code === 'Weekend') {
        activeCount++;
      }
    }
    return inGridCount >= 3 && activeCount === 0;
  };

  // Helper: check if member is available on BOTH Wednesday and Thursday of `satIso`'s week
  // (neither day in month is an off code CO/CL/FL/SL or a city holiday H)
  const isAvailableWedThuInWeek = (member: TeamMember, satIso: string): boolean => {
    const wedIso = addDaysIso(satIso, -3);
    const thuIso = addDaysIso(satIso, -2);
    for (const wdIso of [wedIso, thuIso]) {
      if (!dayIsoSet.has(wdIso)) continue;
      const code = grid[member.id]?.[wdIso] ?? '';
      if (
        code === 'CO' ||
        code === 'CL' ||
        code === 'FL' ||
        code === 'SL' ||
        code === 'H' ||
        isHolidayForMember(wdIso, member, holidays)
      ) {
        return false;
      }
    }
    return true;
  };

  // Pre-compute members reserved for an upcoming weekend because of Mixed (Auto) leave right after it,
  // plus SMEs with 0 planned weekday/weekend leaves in that upcoming week (lookahead for heavy-leave weeks).
  const sortedWeekendsPre = [...weekends].sort((a, b) => a.satDate.localeCompare(b.satDate));
  const reservedMixedBySat = new Map<string, Set<string>>();
  const strictRequestFreeSmesBySat = new Map<string, Set<string>>();
  for (const wk of sortedWeekendsPre) {
    const set = new Set<string>();
    const smeFree = new Set<string>();
    for (const m of weekendRoster) {
      if (hasMixedLeaveRightAfter(m.id, wk.sunDate)) {
        set.add(m.id);
      }
      if (
        m.role === 'SME' &&
        !isOnRequestedLeave(m.id, wk.satDate) &&
        !isOnRequestedLeave(m.id, wk.sunDate)
      ) {
        const monIso = wk.weekMonDate;
        const hasWdOff = [0, 1, 2, 3, 4].some((off) =>
          isOnRequestedLeave(m.id, addDaysIso(monIso, off))
        );
        if (!hasWdOff) smeFree.add(m.id);
      }
    }
    reservedMixedBySat.set(wk.satDate, set);
    strictRequestFreeSmesBySat.set(wk.satDate, smeFree);
  }

  const weekendGapWeeks = (prevSatIso: string | null, targetSatIso: string): number => {
    if (!prevSatIso) return 99;
    const t1 = new Date(`${prevSatIso}T00:00:00Z`).getTime();
    const t2 = new Date(`${targetSatIso}T00:00:00Z`).getTime();
    const diffWeeks = Math.round((t2 - t1) / (7 * 86400000));
    return Math.max(0, diffWeeks - 1);
  };

  const sortByWeekendFairness = (
    candidates: TeamMember[],
    prevWeekendWorkerIds: Set<string>,
    satIso: string,
    sunIso: string,
    preferPrevOverflowWeek = false,
    nextWeekendSatIso?: string
  ) => {
    const thuOfSameWeek = addDaysIso(satIso, -2);
    const nextWkndReserved = nextWeekendSatIso ? reservedMixedBySat.get(nextWeekendSatIso) : undefined;
    const nextStrictSmes = nextWeekendSatIso
      ? strictRequestFreeSmesBySat.get(nextWeekendSatIso)
      : undefined;

    const isTier0WeekendEligible = (m: TeamMember) =>
      getWeekdayOffCountInWeek(m.id, satIso) < 2 && isAvailableWedThuInWeek(m, satIso);

    return [...candidates].sort((a, b) => {
      // 1. Exclude/deprioritize anyone with >= 2 weekday offs OR unavailable on Wed/Thu (only fallback if short)
      const aOk = isTier0WeekendEligible(a) ? 1 : 0;
      const bOk = isTier0WeekendEligible(b) ? 1 : 0;
      if (aOk !== bOk) return bOk - aOk;

      // 2. Never assign continuous/consecutive weekends (across both current & prior month boundaries)
      const ca = counters[a.id];
      const cb = counters[b.id];
      const gapA = weekendGapWeeks(ca.lastWorkedWeekendSatIso, satIso);
      const gapB = weekendGapWeeks(cb.lastWorkedWeekendSatIso, satIso);
      const aNotConsec = !prevWeekendWorkerIds.has(a.id) && gapA >= 1 ? 1 : 0;
      const bNotConsec = !prevWeekendWorkerIds.has(b.id) && gapB >= 1 ? 1 : 0;
      if (aNotConsec !== bNotConsec) return bNotConsec - aNotConsec;

      // 3. Highest priority among eligible: members with Mixed (Auto) leave starting right after THIS weekend
      const aMixed = hasMixedLeaveRightAfter(a.id, sunIso) ? 1 : 0;
      const bMixed = hasMixedLeaveRightAfter(b.id, sunIso) ? 1 : 0;
      if (aMixed !== bMixed) return bMixed - aMixed;

      // 4. Avoid picking someone who is reserved for NEXT weekend (prevents back-to-back weekends & split Mon-Fri!)
      if (nextWkndReserved) {
        const aResNext = nextWkndReserved.has(a.id) ? 1 : 0;
        const bResNext = nextWkndReserved.has(b.id) ? 1 : 0;
        if (aResNext !== bResNext) return aResNext - bResNext;
      }

      // 5. Prioritize members requesting explicit Weekend CO in the week right after THIS weekend
      const aCO = hasCORequestInNextWeek(a.id, sunIso) ? 1 : 0;
      const bCO = hasCORequestInNextWeek(b.id, sunIso) ? 1 : 0;
      if (aCO !== bCO) return bCO - aCO;

      // 5b. If NEXT weekend has tight SME supply (<=3 request-free SMEs), avoid burning an SME needed for next week
      if (nextStrictSmes && nextStrictSmes.size <= 3 && a.role === 'SME' && b.role === 'SME') {
        const aNeededNext = nextStrictSmes.has(a.id) ? 1 : 0;
        const bNeededNext = nextStrictSmes.has(b.id) ? 1 : 0;
        if (aNeededNext !== bNeededNext) return aNeededNext - bNeededNext;
      }

      // 6. On a boundary spillover Week-1 weekend, keep those already marked 'Weekend' on prev month's Mon–Thu
      if (preferPrevOverflowWeek) {
        const aOv = carryOver?.[a.id]?.workedPrevOverflowWeekdays ? 1 : 0;
        const bOv = carryOver?.[b.id]?.workedPrevOverflowWeekdays ? 1 : 0;
        if (aOv !== bOv) return bOv - aOv;
      }

      // 7. Strict cumulative fairness: fewest cumulative weekend blocks
      if (ca.weekendBlocks !== cb.weekendBlocks) return ca.weekendBlocks - cb.weekendBlocks;

      // 8. Default cadence: prefer 1 per 3+ weekends (gap >= 2) over 1 per 2 weekends (gap === 1)
      const aGap2Plus = gapA >= 2 ? 1 : 0;
      const bGap2Plus = gapB >= 2 ? 1 : 0;
      if (aGap2Plus !== bGap2Plus) return bGap2Plus - aGap2Plus;

      // 9. Avoid working a weekend right after STANDBY on the preceding weekend
      const aWasStd = weekendGapWeeks(ca.lastStandbySatIso, satIso) === 0 ? 1 : 0;
      const bWasStd = weekendGapWeeks(cb.lastStandbySatIso, satIso) === 0 ? 1 : 0;
      if (aWasStd !== bWasStd) return aWasStd - bWasStd;

      // 10. Avoid assigning weekend right after an all-off week when returning with another leave in this week
      const aOff = getWeekdayOffCountInWeek(a.id, satIso);
      const bOff = getWeekdayOffCountInWeek(b.id, satIso);
      const aZeroStreak = hadZeroActiveWorkInPrevWeek(a.id, satIso) && aOff > 0 ? 1 : 0;
      const bZeroStreak = hadZeroActiveWorkInPrevWeek(b.id, satIso) && bOff > 0 ? 1 : 0;
      if (aZeroStreak !== bZeroStreak) return aZeroStreak - bZeroStreak;

      // 11. Prefer longer rest since last weekend shift
      if (gapA !== gapB) return gapB - gapA;

      // 12. Avoid city holidays on Sat/Sun or Thursday of that same week if alternatives exist
      const aHol =
        (isHolidayForMember(satIso, a, holidays) ? 1 : 0) +
        (isHolidayForMember(sunIso, a, holidays) ? 1 : 0) +
        (isHolidayForMember(thuOfSameWeek, a, holidays) ? 2 : 0);
      const bHol =
        (isHolidayForMember(satIso, b, holidays) ? 1 : 0) +
        (isHolidayForMember(sunIso, b, holidays) ? 1 : 0) +
        (isHolidayForMember(thuOfSameWeek, b, holidays) ? 2 : 0);
      if (aHol !== bHol) return aHol - bHol;

      // 13. Prefer members available ALL 5 weekdays (0 offs) over those with 1 weekday off (Mon > Tue > Fri)
      if (aOff !== bOff) return aOff - bOff;
      if (aOff === 1 && bOff === 1) {
        const offPriority = (memberId: string): number => {
          const monIso = addDaysIso(satIso, -5);
          for (let offset = 0; offset < 5; offset++) {
            const c = grid[memberId]?.[addDaysIso(monIso, offset)] ?? '';
            if (c === 'CO' || c === 'CL' || c === 'FL' || c === 'SL') return offset; // 0=Mon, 1=Tue, 4=Fri
          }
          return 9;
        };
        const opDiff = offPriority(a.id) - offPriority(b.id);
        if (opDiff !== 0) return opDiff;
      }

      // 14. Prefer members who worked active weekdays in previous week
      const aPrevZero = hadZeroActiveWorkInPrevWeek(a.id, satIso) ? 1 : 0;
      const bPrevZero = hadZeroActiveWorkInPrevWeek(b.id, satIso) ? 1 : 0;
      if (aPrevZero !== bPrevZero) return aPrevZero - bPrevZero;

      if (ca.holidayShifts !== cb.holidayShifts) return ca.holidayShifts - cb.holidayShifts;
      if (ca.totalShifts !== cb.totalShifts) return ca.totalShifts - cb.totalShifts;
      return a.name.localeCompare(b.name);
    });
  };

  const weekendWorkersByWeekMon = new Map<string, Set<string>>();
  const pendingWeekendWorkersByWeekMon = new Map<string, Set<string>>();
  const reservedWeekdayOverrides = new Map<string, Set<string>>();
  const preservedBoundaryWeekdayIsos = new Set<string>();
  const preservedBoundaryWeekendSats = new Set<string>();
  const coDaysByMember = new Map<string, Set<string>>();
  const nextWeekCOPairByMemberWeek = new Map<string, string[]>();
  for (const m of roster) coDaysByMember.set(m.id, new Set());

  const sortedWeekends = [...weekends].sort((a, b) => a.satDate.localeCompare(b.satDate));
  const weekendByWeekMon = new Map<string, WeekendConfig>();
  for (const wk of sortedWeekends) {
    weekendByWeekMon.set(wk.weekMonDate, wk);
  }

  // Coverage-aware guard: checks whether giving `member` an unrequested CO on `iso`
  // leaves enough workable DBAs (accounting for leaves, holidays, and unscheduled weekend reserve)
  // to maintain morningHeadcount + Afternoon SLA/IAL/IA (>=3 exception floor, >=4 target).
  const canSafelyPlaceUnrequestedCO = (member: TeamMember, iso: string): boolean => {
    if (!dayIsoSet.has(iso)) return false;
    if (preservedBoundaryWeekdayIsos.has(iso)) return false;
    if (isHolidayForMember(iso, member, holidays)) return false;
    const k = leaveKey(member.id, iso);
    if (mixedAutoWeekdays.has(k)) return true; // member already requested off on this day
    if (isOnRequestedLeave(member.id, iso)) return false;

    const weekMon = getWeekMondayIso(iso);
    const wkInWeek = weekendByWeekMon.get(weekMon);
    const alreadyPickedWknd = weekendWorkersByWeekMon.has(weekMon);
    const needsReserve =
      Boolean(wkInWeek) &&
      !alreadyPickedWknd &&
      (dayIsoSet.has(wkInWeek!.satDate) || dayIsoSet.has(wkInWeek!.sunDate));
    const minWeekdaySmes = teamTotalSmes >= 4 ? 2 : Math.min(1, teamTotalSmes);
    const resSme = !needsReserve
      ? 0
      : teamTotalSmes >= 4
      ? 2
      : Math.max(
          0,
          Math.min(
            2,
            (member.role === 'SME' ? teamTotalSmes - 1 : teamTotalSmes) - minWeekdaySmes
          )
        );
    const resMidJr = needsReserve
      ? wkInWeek!.mode === 'minimal'
        ? 0
        : wkInWeek!.mode === 'reduced'
        ? 1
        : 2
      : 0;

    const freeOthers = nonLeadRoster.filter(
      (o) =>
        o.id !== member.id &&
        grid[o.id][iso] === '' &&
        !isHolidayForMember(iso, o, holidays)
    );
    const freeSmes = freeOthers.filter((o) => o.role === 'SME').length - resSme;
    const freeAlerts =
      freeOthers.filter((o) => isAlertEligibleRole(o.role)).length - resMidJr;
    const freeTotal = freeOthers.length - resSme - resMidJr;

    const needAlerts = (morningHeadcount >= 2 ? 1 : 0) + (afternoonHeadcount >= 2 ? 1 : 0);
    const minTotalTarget = Math.min(
      morningHeadcount + Math.max(1, afternoonHeadcount - 1),
      Math.max(2, nonLeadRoster.length - resSme - resMidJr - 1)
    );
    return (
      freeSmes >= minWeekdaySmes &&
      freeAlerts >= needAlerts &&
      freeTotal >= minTotalTarget
    );
  };

  // Helper to check if placing CO on `iso` still preserves full configured IA target (morningHeadcount + afternoonHeadcount)
  const preservesFullAfternoonIAOn = (member: TeamMember, iso: string): boolean => {
    if (mixedAutoWeekdays.has(leaveKey(member.id, iso))) return true;
    const weekMon = getWeekMondayIso(iso);
    const wkInWeek = weekendByWeekMon.get(weekMon);
    const alreadyPickedWknd = weekendWorkersByWeekMon.has(weekMon);
    const needsReserve =
      Boolean(wkInWeek) &&
      !alreadyPickedWknd &&
      (dayIsoSet.has(wkInWeek!.satDate) || dayIsoSet.has(wkInWeek!.sunDate));
    const resTotal = needsReserve
      ? 2 + (wkInWeek!.mode === 'minimal' ? 0 : wkInWeek!.mode === 'reduced' ? 1 : 2)
      : 0;
    const freeOthers = nonLeadRoster.filter(
      (o) =>
        o.id !== member.id &&
        grid[o.id][iso] === '' &&
        !isHolidayForMember(iso, o, holidays)
    );
    return freeOthers.length - resTotal >= morningHeadcount + afternoonHeadcount;
  };

  // Helper to place 2 consecutive CO days in a target Mon-Fri week, staggered across Mon-Tue / Tue-Wed / Wed-Thu / Thu-Fri.
  // If a week is packed with leaves such that placing unrequested CO would break weekday coverage,
  // defer the unplaced recovery day(s) to Pending CO instead of forcing off people who did not ask.
  let globalCoCursor = 0;
  const assignStaggeredCO = (
    members: TeamMember[],
    weekMonIso: string,
    preferMonTueIds?: Set<string>
  ) => {
    const weekDays = [0, 1, 2, 3, 4].map((offset) => addDaysIso(weekMonIso, offset));
    const inGridWeekdays = weekDays.filter((iso) => dayIsoSet.has(iso));
    if (inGridWeekdays.length === 0) return;

    const usedPairCounts = new Map<string, number>();

    // Helper: count how many OTHER workable members are already off (CO/CL/FL/SL/H) on `iso`
    const teamOffLoadOn = (iso: string, excludeMemberId: string): number => {
      if (!dayIsoSet.has(iso)) return 0;
      let cnt = 0;
      for (const other of nonLeadRoster) {
        if (other.id === excludeMemberId) continue;
        const c = grid[other.id]?.[iso] ?? '';
        if (c === 'CO' || c === 'CL' || c === 'FL' || c === 'SL' || c === 'H') {
          cnt++;
        }
      }
      return cnt;
    };

    const deferUnplacedCO = (m: TeamMember, count: number) => {
      if (count <= 0) return;
      deferredWeekendPendingCO[m.id] = (deferredWeekendPendingCO[m.id] ?? 0) + count;
      const monLabel = dayByIso.get(inGridWeekdays[0])?.shortLabel ?? weekMonIso;
      const hasWeekLeaves = inGridWeekdays.some((d) =>
        nonLeadRoster.some((o) => {
          const c = grid[o.id]?.[d] ?? '';
          return c === 'CL' || c === 'FL' || c === 'SL' || c === 'H' || isOnRequestedLeave(o.id, d);
        })
      );
      warnings.push({
        dateIso: inGridWeekdays[0],
        message: `Week of ${monLabel}: ${
          hasWeekLeaves ? 'Heavy leaves' : 'Tight team capacity'
        } — deferred ${m.name}'s ${count} recovery CO day(s) to Pending CO to preserve shift coverage.`,
        severity: 'info',
      });
    };

    const placeForMember = (m: TeamMember, startOffset: number, preferMixed: boolean) => {
      // Check how many explicit CO days this member already placed in `weekDays`
      const existingCOs = weekDays.filter((iso) => grid[m.id]?.[iso] === 'CO');
      const explicitReqInWeek = weekDays.filter((iso) =>
        explicitCOWeekdays.has(leaveKey(m.id, iso))
      ).length;
      const needed = Math.max(0, 2 - existingCOs.length);
      if (needed === 0) {
        nextWeekCOPairByMemberWeek.set(`${m.id}|${weekMonIso}`, existingCOs);
        return;
      }

      if (needed === 1) {
        // Place 1 additional CO day ONLY if coverage remains safe (and adjacent if member asked specific CO dates)
        const candidates = weekDays
          .filter((iso) => {
            if (!dayIsoSet.has(iso)) return false;
            if (grid[m.id][iso] === 'CO') return false;
            if (!canSafelyPlaceUnrequestedCO(m, iso)) return false;
            if (explicitReqInWeek >= 2 && existingCOs.length > 0) {
              const idx = weekDays.indexOf(iso);
              const isAdj = existingCOs.some(
                (e) => Math.abs(idx - weekDays.indexOf(e)) === 1
              );
              if (!isAdj) return false;
            }
            return true;
          })
          .sort((a, b) => {
            const aMixed = mixedAutoWeekdays.has(leaveKey(m.id, a)) ? 0 : 1;
            const bMixed = mixedAutoWeekdays.has(leaveKey(m.id, b)) ? 0 : 1;
            if (aMixed !== bMixed) return aMixed - bMixed;
            const aAdj = existingCOs.some(
              (e) => Math.abs(weekDays.indexOf(a) - weekDays.indexOf(e)) === 1
            )
              ? 0
              : 1;
            const bAdj = existingCOs.some(
              (e) => Math.abs(weekDays.indexOf(b) - weekDays.indexOf(e)) === 1
            )
              ? 0
              : 1;
            if (aAdj !== bAdj) return aAdj - bAdj;
            return teamOffLoadOn(a, m.id) - teamOffLoadOn(b, m.id);
          });
        const pick = candidates[0];
        const placed = [...existingCOs];
        if (pick) {
          const k = leaveKey(m.id, pick);
          if (mixedAutoWeekdays.has(k) && redeemedCOCells[m.id][pick]) {
            redeemedCOCells[m.id][pick] = false;
            availablePCO.set(m.id, (availablePCO.get(m.id) ?? 0) + 1);
          }
          grid[m.id][pick] = 'CO';
          coDaysByMember.get(m.id)?.add(pick);
          placed.push(pick);
        } else {
          deferUnplacedCO(m, 1);
        }
        nextWeekCOPairByMemberWeek.set(`${m.id}|${weekMonIso}`, placed);
        return;
      }

      const rotatedPairs =
        preferMixed || preferMonTueIds?.has(m.id)
          ? CO_PAIRS
          : [
              ...CO_PAIRS.slice(startOffset % CO_PAIRS.length),
              ...CO_PAIRS.slice(0, startOffset % CO_PAIRS.length),
            ];

      let bestPair: [number, number] | null = null;
      let bestScore = Infinity;

      for (let pi = 0; pi < rotatedPairs.length; pi++) {
        const [i1, i2] = rotatedPairs[pi];
        const d1 = weekDays[i1];
        const d2 = weekDays[i2];

        const d1In = dayIsoSet.has(d1);
        const d2In = dayIsoSet.has(d2);
        if (!d1In || !d2In) continue;

        if (!canSafelyPlaceUnrequestedCO(m, d1) || !canSafelyPlaceUnrequestedCO(m, d2)) {
          continue;
        }

        const mixedHits =
          (mixedAutoWeekdays.has(leaveKey(m.id, d1)) ? 1 : 0) +
          (mixedAutoWeekdays.has(leaveKey(m.id, d2)) ? 1 : 0);

        const pairKey = `${i1}-${i2}`;
        const overlap = usedPairCounts.get(pairKey) ?? 0;
        const teamLoad = teamOffLoadOn(d1, m.id) + teamOffLoadOn(d2, m.id);
        const exceptionPenalty =
          (preservesFullAfternoonIAOn(m, d1) ? 0 : 140) +
          (preservesFullAfternoonIAOn(m, d2) ? 0 : 140);

        // Score: reward Mixed (Auto) overlap, keep 4 Afternoon IA when possible, avoid piling onto high-leave days, then stagger
        const score =
          exceptionPenalty + overlap * 30 + teamLoad * 18 + pi - mixedHits * 500;

        if (score < bestScore) {
          bestScore = score;
          bestPair = [i1, i2];
        }
      }

      if (!bestPair) {
        // Fallback if member has Mixed (Auto) dates in this week even if non-consecutive
        const mixedInWeek = inGridWeekdays.filter((iso) =>
          !preservedBoundaryWeekdayIsos.has(iso) && mixedAutoWeekdays.has(leaveKey(m.id, iso)) && !isHolidayForMember(iso, m, holidays)
        );
        const placedMixed: string[] = [];
        for (const iso of mixedInWeek.slice(0, 2)) {
          if (redeemedCOCells[m.id][iso]) {
            redeemedCOCells[m.id][iso] = false;
            availablePCO.set(m.id, (availablePCO.get(m.id) ?? 0) + 1);
          }
          grid[m.id][iso] = 'CO';
          coDaysByMember.get(m.id)?.add(iso);
          placedMixed.push(iso);
        }
        const remainingNeed = 2 - placedMixed.length;
        if (remainingNeed > 0) {
          deferUnplacedCO(m, remainingNeed);
        }
        nextWeekCOPairByMemberWeek.set(`${m.id}|${weekMonIso}`, placedMixed);
        return;
      }

      const pk = `${bestPair[0]}-${bestPair[1]}`;
      usedPairCounts.set(pk, (usedPairCounts.get(pk) ?? 0) + 1);

      const placedIsos: string[] = [];
      for (const idx of bestPair) {
        const iso = weekDays[idx];
        if (!dayIsoSet.has(iso)) continue;
        if (isHolidayForMember(iso, m, holidays)) continue;
        const k = leaveKey(m.id, iso);
        const isMixedCell = mixedAutoWeekdays.has(k);
        if (isOnRequestedLeave(m.id, iso) && !isMixedCell) continue;
        if (isMixedCell && redeemedCOCells[m.id][iso]) {
          // Release previously consumed PCO so it can be re-applied to remaining Mixed CL days!
          redeemedCOCells[m.id][iso] = false;
          availablePCO.set(m.id, (availablePCO.get(m.id) ?? 0) + 1);
        }
        grid[m.id][iso] = 'CO';
        coDaysByMember.get(m.id)?.add(iso);
        placedIsos.push(iso);
      }
      nextWeekCOPairByMemberWeek.set(`${m.id}|${weekMonIso}`, placedIsos);
    };

    // SMEs first across well-separated pairs to preserve SME coverage across the entire week
    const smes = members.filter((m) => m.role === 'SME');
    const others = members.filter((m) => m.role !== 'SME');
    smes.forEach((m, idx) => {
      const hasMixed = (mixedAutoOrderByMember.get(m.id) ?? []).some((iso) =>
        weekDays.includes(iso)
      );
      placeForMember(m, idx === 0 ? 0 : 3 - (idx % 2), hasMixed);
    });
    others.forEach((m) => {
      const hasMixed = (mixedAutoOrderByMember.get(m.id) ?? []).some((iso) =>
        weekDays.includes(iso)
      );
      placeForMember(m, globalCoCursor++, hasMixed);
    });
  };

  // -------------------------------------------------------
  // STEP 1: Schedule Weekends (Sat/Sun), Weekday 'Weekend' Marker, & Staggered Next-Week CO
  // -------------------------------------------------------
  let prevWeekendWorkerIds = new Set<string>(
    weekendRoster
      .filter((m) => carryOver?.[m.id]?.workedFinalWeekendOfPrevMonth)
      .map((m) => m.id)
  );

  // Restore any preserved boundary-week cells spilling over from the previous month (e.g. Fri 1-Jan, Sat 2-Jan, Sun 3-Jan)
  for (const m of roster) {
    const bCells = { ...(preserveBoundaryCells ? carryOver?.[m.id]?.prevBoundaryCells : {}), ...protectedEndBoundary?.cells[m.id] };
    const bRedeemed = carryOver?.[m.id]?.prevBoundaryRedeemed ?? {};
    const bHolRef = carryOver?.[m.id]?.prevBoundaryHolidayRef ?? {};
    for (const [iso, code] of Object.entries(bCells)) {
      if (!dayIsoSet.has(iso)) continue;
      const dObj = dayByIso.get(iso);
      if (!dObj) continue;
      if (dObj.isWeekend) {
        preservedBoundaryWeekendSats.add(dObj.isSaturday ? iso : addDaysIso(iso, -1));
      } else {
        preservedBoundaryWeekdayIsos.add(iso);
      }
      const k = leaveKey(m.id, iso);
      if (isOnRequestedLeave(m.id, iso)) {
        const isHolidayOff = isHolidayForMember(iso, m, holidays);
        const compatibleMixed =
          mixedAutoWeekdays.has(k) &&
          (code === '' || code === 'CO' || (code === 'H' && isHolidayOff));
        if (!compatibleMixed) {
          if (code && code !== grid[m.id][iso]) {
            warnings.push({
              dateIso: iso,
              message: `Boundary schedule conflicts with ${m.name}'s leave. Review both months.`,
              severity: 'error',
            });
          }
          continue;
        }
      }
      if (mixedAutoWeekdays.has(k) && redeemedCOCells[m.id][iso]) {
        redeemedCOCells[m.id][iso] = false;
        availablePCO.set(m.id, (availablePCO.get(m.id) ?? 0) + 1);
      }
      grid[m.id][iso] = code;
      if (bRedeemed[iso] || protectedEndBoundary?.redeemed[m.id]?.[iso]) redeemedCOCells[m.id][iso] = true;
      const holRef = protectedEndBoundary?.holidayRefs[m.id]?.[iso] ?? bHolRef[iso];
      if (holRef) holidayRefCells[m.id][iso] = holRef;
      if (code === 'CO') coDaysByMember.get(m.id)?.add(iso);
    }
  }

  // Carry over staggered 2-day CO into Week 1 for workers from previous month's final weekend
  if (prevWeekendWorkerIds.size > 0 && days.length > 0) {
    // A month starting on Sunday still belongs to the preceding weekend.
    // Its recovery belongs to the following Monday, even if Sunday was off.
    const firstMonIso = addDaysIso(getWeekMondayIso(days[0].iso), days[0].isSunday ? 7 : 0);
    const prevWorkers = roster.filter((m) => prevWeekendWorkerIds.has(m.id));
    assignStaggeredCO(prevWorkers, firstMonIso);
  }

  // Also preserve any staggered recovery CO dates from prev month's penultimate weekend
  // that spilled onto early weekdays of this month (e.g., Fri 1-Jan from Dec 26–27)
  for (const m of roster) {
    const spillCOs = carryOver?.[m.id]?.prevSpilloverCODates ?? [];
    for (const iso of spillCOs) {
      if (!dayIsoSet.has(iso)) continue;
      if (isHolidayForMember(iso, m, holidays)) continue;
      const k = leaveKey(m.id, iso);
      if (isOnRequestedLeave(m.id, iso) && !mixedAutoWeekdays.has(k)) continue;
      if (mixedAutoWeekdays.has(k) && redeemedCOCells[m.id][iso]) {
        redeemedCOCells[m.id][iso] = false;
        availablePCO.set(m.id, (availablePCO.get(m.id) ?? 0) + 1);
      }
      grid[m.id][iso] = 'CO';
      coDaysByMember.get(m.id)?.add(iso);
    }
  }

  for (let wi = 0; wi < sortedWeekends.length; wi++) {
    const wk = sortedWeekends[wi];
    const satInMonth = dayIsoSet.has(wk.satDate);
    const sunInMonth = dayIsoSet.has(wk.sunDate);
    if (!satInMonth && !sunInMonth) continue;

    const isSpilloverFirstWeekend =
      wi === 0 &&
      (preservedBoundaryWeekendSats.has(wk.satDate) ||
        weekendRoster.some((m) => carryOver?.[m.id]?.workedPrevOverflowWeekdays));

    const nextWkndSatIso = sortedWeekends[wi + 1]?.satDate;

    const boundaryLocked = preservedBoundaryWeekendSats.has(wk.satDate);
    const availWeekendStaff = weekendRoster.filter(
      (m) =>
        !boundaryLocked &&
        canWorkWeekend(grid, m.id, wk.weekMonDate, carryOver?.[m.id]?.prevBoundaryWeekdayRoles) &&
        (!satInMonth || !isOnRequestedLeave(m.id, wk.satDate)) &&
        (!sunInMonth || !isOnRequestedLeave(m.id, wk.sunDate))
    );

    // HARD DEFAULT RULE: Exclude DBAs who have ANY weekday off (CL/CO/FL/SL/H) in Mon–Fri of this week
    const strictEligible = availWeekendStaff.filter(
      (m) => getWeekdayOffDetailsInWeek(m.id, wk.satDate).length === 0
    );
    const weekdayOffPool = sortByWeekendFairness(
      availWeekendStaff.filter(
        (m) => getWeekdayOffDetailsInWeek(m.id, wk.satDate).length > 0
      ),
      prevWeekendWorkerIds,
      wk.satDate,
      wk.sunDate,
      isSpilloverFirstWeekend,
      nextWkndSatIso
    );

    const usedIds = new Set<string>();
    const chosenIM: TeamMember[] = [];
    const chosenIA: TeamMember[] = [];
    const chosenGen: TeamMember[] = [];
    const preservedSideCodes = new Map<string, { sat?: ShiftCode; sun?: ShiftCode }>();
    const preservedStandbyMembers: TeamMember[] = [];

    // Seed any boundary-week weekend cells preserved from the previous month (e.g. Jan 2–3 from Dec 28–Jan 3)
    if (preservedBoundaryWeekendSats.has(wk.satDate)) {
      for (const m of roster) {
        const satC = satInMonth ? grid[m.id]?.[wk.satDate] ?? '' : '';
        const sunC = sunInMonth ? grid[m.id]?.[wk.sunDate] ?? '' : '';
        if (satC === 'STANDBY' || sunC === 'STANDBY') {
          preservedStandbyMembers.push(m);
          usedIds.add(m.id);
          continue;
        }
        if (isActiveWorkingShift(satC) || isActiveWorkingShift(sunC)) {
          usedIds.add(m.id);
          preservedSideCodes.set(m.id, { sat: satC, sun: sunC });
          if (isMorningShift(satC) || isMorningShift(sunC)) chosenIM.push(m);
          else if (isAfternoonShift(satC) || isAfternoonShift(sunC)) chosenIA.push(m);
          else chosenGen.push(m);
        }
      }
    }

    // Keep both mandatory morning roles when a weekend replacement is available.
    // A replacement with weekday leave still goes through the approval proposal below.
    const morningPools = days.filter(d => d.weekMonIso === wk.weekMonDate && !d.isWeekend &&
      !preservedBoundaryWeekdayIsos.has(d.iso)).map(d =>
      nonLeadRoster.filter(m => m.role !== 'New Joinee' && grid[m.id]?.[d.iso] === ''));
    const morningLoss = (candidate: TeamMember) => {
      let lost = 0;
      for (const pool of morningPools) {
        if (!pool.includes(candidate)) continue;
        const others = pool.filter(m => m.id !== candidate.id && !usedIds.has(m.id));
        // One available DBA can cover one role. Two can cover both if one is an SME.
        if (!others.length || (candidate.role === 'SME' && !others.some(m => m.role === 'SME')) ||
            (others.length === 1 && others[0].role === 'SME')) lost++;
      }
      return lost;
    };
    const pickOne = (pool: TeamMember[]): TeamMember | null => {
      const choices = pool.filter(m => !usedIds.has(m.id));
      const found = choices.sort((a, b) => morningLoss(a) - morningLoss(b))[0];
      if (!found) return null;
      const loss = morningLoss(found);
      const openSmeSlots = Number(!chosenIM.some(m => m.role === 'SME')) +
        Number(!chosenIA.some(m => m.role === 'SME'));
      // Keep enough weekend SMEs to fill both sides, including any reserved slot.
      if (loss && found.role === 'SME' &&
          availWeekendStaff.filter(m => m.role === 'SME' && !usedIds.has(m.id)).length > openSmeSlots &&
          weekdayOffPool.some(m =>
        m.role === 'SME' && !usedIds.has(m.id) && morningLoss(m) < loss)) return null;
      usedIds.add(found.id);
      return found;
    };

    const eligibleSMEs = sortByWeekendFairness(
      strictEligible.filter((m) => m.role === 'SME'),
      prevWeekendWorkerIds,
      wk.satDate,
      wk.sunDate,
      isSpilloverFirstWeekend,
      nextWkndSatIso
    );
    const eligibleMidOrJunior = sortByWeekendFairness(
      strictEligible.filter((m) => m.role === 'Mid' || m.role === 'Junior'),
      prevWeekendWorkerIds,
      wk.satDate,
      wk.sunDate,
      isSpilloverFirstWeekend,
      nextWkndSatIso
    );
    const eligibleNonSME = sortByWeekendFairness(
      strictEligible.filter((m) => m.role !== 'SME'),
      prevWeekendWorkerIds,
      wk.satDate,
      wk.sunDate,
      isSpilloverFirstWeekend,
      nextWkndSatIso
    );

    // HARD RULE: At least 1 SME on IM and 1 SME on IA (unless already filled by preserved boundary week)
    if (!chosenIM.some((m) => m.role === 'SME')) {
      const imSme = pickOne(eligibleSMEs);
      if (imSme) chosenIM.push(imSme);
    }
    if (!chosenIA.some((m) => m.role === 'SME')) {
      const iaSme = pickOne(eligibleSMEs);
      if (iaSme) chosenIA.push(iaSme);
    }

    // Reserve missing SME slot for explicit ExtremeOverride approval when a weekday-off SME exists,
    // preventing a Junior/Mid placeholder from duplicating plain IA/IM alongside an approved SME override.
    const availableOverrideSmeCount = weekdayOffPool.filter(
      (m) => !usedIds.has(m.id) && m.role === 'SME'
    ).length;
    const needImSmeSlot = !chosenIM.some((m) => m.role === 'SME');
    const needIaSmeSlot = !chosenIA.some((m) => m.role === 'SME');
    const reserveImSmeForOverride = needImSmeSlot && availableOverrideSmeCount >= 1;
    const reserveIaSmeForOverride =
      needIaSmeSlot && availableOverrideSmeCount >= (reserveImSmeForOverride ? 2 : 1);

    if (wk.mode === 'minimal') {
      // Minimal 2 people (small teams): IM, IA
      if (chosenIM.length === 0 && !reserveImSmeForOverride) {
        const fb = pickOne(eligibleMidOrJunior) ?? pickOne(eligibleNonSME);
        if (fb) chosenIM.push(fb);
      }
      if (chosenIA.length === 0 && !reserveIaSmeForOverride) {
        const fb = pickOne(eligibleMidOrJunior) ?? pickOne(eligibleNonSME);
        if (fb) chosenIA.push(fb);
      }
    } else if (wk.mode === 'reduced') {
      // Default 3 people: IM, IA, Gen
      if (chosenIM.length === 0 && !reserveImSmeForOverride) {
        const fb = pickOne(eligibleMidOrJunior) ?? pickOne(eligibleNonSME);
        if (fb) chosenIM.push(fb);
      }
      if (chosenIA.length === 0 && !reserveIaSmeForOverride) {
        const fb = pickOne(eligibleMidOrJunior) ?? pickOne(eligibleNonSME);
        if (fb) chosenIA.push(fb);
      }
      if (chosenGen.length === 0) {
        const genPick =
          pickOne(eligibleMidOrJunior) ?? pickOne(eligibleNonSME) ?? pickOne(eligibleSMEs);
        if (genPick) chosenGen.push(genPick);
      }
    } else {
      // 4 people: IM, IML, IA, IAL — rotate evenly across Mid & Junior
      if (chosenIM.length === 0 && !reserveImSmeForOverride) {
        const fb = pickOne(eligibleMidOrJunior) ?? pickOne(eligibleNonSME);
        if (fb) chosenIM.push(fb);
      }
      if (chosenIA.length === 0 && !reserveIaSmeForOverride) {
        const fb = pickOne(eligibleMidOrJunior) ?? pickOne(eligibleNonSME);
        if (fb) chosenIA.push(fb);
      }
      if (chosenIM.length < (reserveImSmeForOverride ? 1 : 2)) {
        const imPartner =
          pickOne(eligibleMidOrJunior) ?? pickOne(eligibleNonSME) ?? pickOne(eligibleSMEs);
        if (imPartner) chosenIM.push(imPartner);
      }
      if (chosenIA.length < (reserveIaSmeForOverride ? 1 : 2)) {
        const iaPartner =
          pickOne(eligibleMidOrJunior) ?? pickOne(eligibleNonSME) ?? pickOne(eligibleSMEs);
        if (iaPartner) chosenIA.push(iaPartner);
      }
    }

    // Balance fresh weekend IM vs IA SME assignments so nobody ends the month with 0 Morning shifts
    if (
      chosenIM.length === 1 &&
      chosenIA.length === 1 &&
      chosenIM[0].role === 'SME' &&
      chosenIA[0].role === 'SME' &&
      !preservedSideCodes.has(chosenIM[0].id) &&
      !preservedSideCodes.has(chosenIA[0].id)
    ) {
      const mIm = chosenIM[0];
      const mIa = chosenIA[0];
      const biasIm =
        (monthCounters[mIm.id].imShifts === 0 && monthCounters[mIm.id].iaShifts >= 3 ? -100 : 0) +
        (monthCounters[mIm.id].imShifts - monthCounters[mIm.id].iaShifts) +
        0.35 * ((carryOver?.[mIm.id]?.imShifts ?? 0) - (carryOver?.[mIm.id]?.iaShifts ?? 0));
      const biasIa =
        (monthCounters[mIa.id].imShifts === 0 && monthCounters[mIa.id].iaShifts >= 3 ? -100 : 0) +
        (monthCounters[mIa.id].imShifts - monthCounters[mIa.id].iaShifts) +
        0.35 * ((carryOver?.[mIa.id]?.imShifts ?? 0) - (carryOver?.[mIa.id]?.iaShifts ?? 0));
      if (biasIa < biasIm) {
        chosenIM[0] = mIa;
        chosenIA[0] = mIm;
      }
    }

    // Propose explicit approval popup overrides ONLY when zero-weekday-off coverage could not fill slots
    const proposedWeekendIds = new Set<string>();
    const proposedWeekendRoles = new Set<string>();
    const proposeWeekdayOffWeekendSlot = (
      missingRole: 'IM' | 'IA' | 'Gen' | 'IML' | 'IAL',
      requireSME: boolean,
      desc: string
    ) => {
      if (proposedWeekendRoles.has(missingRole)) return;
      const pool = weekdayOffPool.filter(
        (m) =>
          !usedIds.has(m.id) &&
          !proposedWeekendIds.has(m.id) &&
          (!requireSME || m.role === 'SME')
      );
      // A non-SME cannot resolve a missing-SME warning. A later generic
      // slot proposal may still offer non-SME coverage when the slot is empty.
      const cand = pool.sort((a, b) => morningLoss(a) - morningLoss(b))[0];
      if (!cand) return;
      proposedWeekendIds.add(cand.id);
      proposedWeekendRoles.add(missingRole);
      const offDetails = getWeekdayOffDetailsInWeek(cand.id, wk.satDate).join(', ');
      extremeOverrides.push({
        id: `eo-wknd-${wk.satDate}-${missingRole}-${cand.id}`,
        kind: 'weekend-shift',
        dateIso: wk.satDate,
        satDate: wk.satDate,
        sunDate: wk.sunDate,
        dateLabel: wk.label,
        role: missingRole,
        memberId: cand.id,
        memberName: cand.name,
        memberLocation: cand.location,
        memberRole: cand.role,
        weekdayOffDetails: offDetails,
        reason: `${wk.label}: ${desc} without assigning a DBA who has a weekday off (${offDetails}).`,
      });
    };

    if (!chosenIM.some((m) => m.role === 'SME')) {
      proposeWeekdayOffWeekendSlot('IM', true, 'Missing SME for IM shift');
    }
    if (!chosenIA.some((m) => m.role === 'SME')) {
      proposeWeekdayOffWeekendSlot('IA', true, 'Missing SME for IA shift');
    }
    if (chosenIM.length === 0) {
      proposeWeekdayOffWeekendSlot('IM', false, 'Missing IM slot');
    }
    if (chosenIA.length === 0) {
      proposeWeekdayOffWeekendSlot('IA', false, 'Missing IA slot');
    }
    if (wk.mode === 'reduced' && chosenGen.length === 0) {
      proposeWeekdayOffWeekendSlot('Gen', false, 'Missing Gen slot (3-person mode)');
    }
    if (wk.mode === 'normal') {
      if (chosenIM.length < (reserveImSmeForOverride ? 1 : 2)) {
        proposeWeekdayOffWeekendSlot('IML', false, 'Missing 2nd IM/IML slot (4-person mode)');
      }
      if (chosenIA.length < (reserveIaSmeForOverride ? 1 : 2)) {
        proposeWeekdayOffWeekendSlot('IAL', false, 'Missing 2nd IA/IAL slot (4-person mode)');
      }
    }

    const activeWeekendMembers = [...chosenIM, ...chosenIA, ...chosenGen];
    const activeIds = new Set(activeWeekendMembers.map((m) => m.id));
    for (const m of weekendRoster) {
      if (carryOver?.[m.id]?.prevBoundaryWeekendWorked && wk.weekMonDate === getWeekMondayIso(days[0].iso)) activeIds.add(m.id);
    }
    weekendWorkersByWeekMon.set(wk.weekMonDate, activeIds);
    pendingWeekendWorkersByWeekMon.set(wk.weekMonDate, new Set(proposedWeekendIds));

    // Assign Sat & Sun shift codes (preserving any already-assigned boundary cells verbatim!)
    const assignWeekendSide = (members: TeamMember[], side: 'IM' | 'IA' | 'Gen') => {
      if (members.length === 0) return;

      const singleNormalReserved =
        wk.mode === 'normal' &&
        members.length === 1 &&
        ((side === 'IM' && reserveImSmeForOverride) || (side === 'IA' && reserveIaSmeForOverride));

      const alertCandidate =
        side === 'Gen' || (!singleNormalReserved && members.length < 2)
          ? null
          : [...members]
              .filter(
                (m) =>
                  m.role === 'Mid' || m.role === 'Junior' || m.role === 'SME'
              )
              .sort((a, b) => {
                const pa = a.role === 'SME' ? 1 : 0;
                const pb = b.role === 'SME' ? 1 : 0;
                if (pa !== pb) return pa - pb;
                return counters[a.id].imlIal - counters[b.id].imlIal;
              })[0] ?? null;

      for (const m of members) {
        const preserved = preservedSideCodes.get(m.id);
        let defaultCode: ShiftCode = side;
        if (side === 'IM' && alertCandidate && m.id === alertCandidate.id) {
          defaultCode = 'IML';
        } else if (side === 'IA' && alertCandidate && m.id === alertCandidate.id) {
          defaultCode = 'IAL';
        }

        const datesToSet: Array<{ dt: string; code: ShiftCode }> = [];
        if (satInMonth && (!boundaryLocked || (preserved?.sat && isActiveWorkingShift(preserved.sat)))) {
          const c = preserved?.sat && isActiveWorkingShift(preserved.sat) ? preserved.sat : defaultCode;
          datesToSet.push({ dt: wk.satDate, code: c });
        }
        if (sunInMonth && (!boundaryLocked || (preserved?.sun && isActiveWorkingShift(preserved.sun)))) {
          const c = preserved?.sun && isActiveWorkingShift(preserved.sun) ? preserved.sun : defaultCode;
          datesToSet.push({ dt: wk.sunDate, code: c });
        }

        for (const item of datesToSet) {
          grid[m.id][item.dt] = item.code;
          counters[m.id].weekendDays++;
          counters[m.id].totalShifts++;
          monthCounters[m.id].totalShifts++;
          if (item.code === 'IML' || item.code === 'IAL') {
            counters[m.id].imlIal++;
            monthCounters[m.id].imlIal++;
          }
          if (isMorningShift(item.code)) {
            counters[m.id].imShifts++;
            monthCounters[m.id].imShifts++;
          }
          if (isAfternoonShift(item.code)) {
            counters[m.id].iaShifts++;
            monthCounters[m.id].iaShifts++;
          }
          if (isHolidayForMember(item.dt, m, holidays)) {
            holidayWorkedCells[m.id][item.dt] = true;
            counters[m.id].holidayShifts++;
          }
        }
        counters[m.id].weekendBlocks++;
        counters[m.id].lastWorkedWeekendSatIso = wk.satDate;
      }
    };

    assignWeekendSide(chosenIM, 'IM');
    assignWeekendSide(chosenIA, 'IA');
    assignWeekendSide(chosenGen, 'Gen');

    if (!chosenIM.some((m) => m.role === 'SME')) {
      warnings.push({
        dateIso: wk.satDate,
        message: `${wk.label} weekend IM is missing an SME.`,
        severity: 'error',
      });
    }
    if (!chosenIA.some((m) => m.role === 'SME')) {
      warnings.push({
        dateIso: wk.satDate,
        message: `${wk.label} weekend IA is missing an SME.`,
        severity: 'error',
      });
    }
    if (wk.mode === 'normal') {
      if (chosenIM.length >= 2 && !chosenIM.some((m) => m.role === 'Mid' || m.role === 'Junior')) {
        warnings.push({
          dateIso: wk.satDate,
          message: `${wk.label} weekend IM has no Mid/Junior eligible for IML.`,
          severity: 'warning',
        });
      }
      if (chosenIA.length >= 2 && !chosenIA.some((m) => m.role === 'Mid' || m.role === 'Junior')) {
        warnings.push({
          dateIso: wk.satDate,
          message: `${wk.label} weekend IA has no Mid/Junior eligible for IAL.`,
          severity: 'warning',
        });
      }
    }

    // STANDBY backup on Sat/Sun (strictly excludes weekday-off DBAs unless approved)
    if (preservedStandbyMembers.length > 0) {
      for (const sm of preservedStandbyMembers) {
        if (satInMonth && (!boundaryLocked || grid[sm.id][wk.satDate] === 'STANDBY')) {
          grid[sm.id][wk.satDate] = 'STANDBY';
          counters[sm.id].standbyDays++;
        }
        if (sunInMonth && (!boundaryLocked || grid[sm.id][wk.sunDate] === 'STANDBY')) {
          grid[sm.id][wk.sunDate] = 'STANDBY';
          counters[sm.id].standbyDays++;
        }
        counters[sm.id].lastStandbyWeekendId = wk.id;
        counters[sm.id].lastStandbySatIso = wk.satDate;
      }
    } else if (wk.enableStandby) {
      const thuOfSameWeek = addDaysIso(wk.satDate, -2);
      const nextWkndRes = nextWkndSatIso ? reservedMixedBySat.get(nextWkndSatIso) : undefined;
      const standbyPool = strictEligible
        .filter((m) => !activeIds.has(m.id))
        .sort((a, b) => {
          const ca = counters[a.id];
          const cb = counters[b.id];
          const aConsecStd =
            ca.lastStandbyWeekendId === sortedWeekends[wi - 1]?.id ||
            weekendGapWeeks(ca.lastStandbySatIso, wk.satDate) === 0
              ? 1
              : 0;
          const bConsecStd =
            cb.lastStandbyWeekendId === sortedWeekends[wi - 1]?.id ||
            weekendGapWeeks(cb.lastStandbySatIso, wk.satDate) === 0
              ? 1
              : 0;
          if (aConsecStd !== bConsecStd) return aConsecStd - bConsecStd;

          const aWorkedPrev =
            prevWeekendWorkerIds.has(a.id) ||
            weekendGapWeeks(ca.lastWorkedWeekendSatIso, wk.satDate) === 0
              ? 1
              : 0;
          const bWorkedPrev =
            prevWeekendWorkerIds.has(b.id) ||
            weekendGapWeeks(cb.lastWorkedWeekendSatIso, wk.satDate) === 0
              ? 1
              : 0;
          if (aWorkedPrev !== bWorkedPrev) return aWorkedPrev - bWorkedPrev;

          if (nextWkndRes) {
            const aResNext = nextWkndRes.has(a.id) ? 1 : 0;
            const bResNext = nextWkndRes.has(b.id) ? 1 : 0;
            if (aResNext !== bResNext) return aResNext - bResNext;
          }

          const aHol =
            (isHolidayForMember(wk.satDate, a, holidays) ? 1 : 0) +
            (isHolidayForMember(wk.sunDate, a, holidays) ? 1 : 0) +
            (isHolidayForMember(thuOfSameWeek, a, holidays) ? 1 : 0);
          const bHol =
            (isHolidayForMember(wk.satDate, b, holidays) ? 1 : 0) +
            (isHolidayForMember(wk.sunDate, b, holidays) ? 1 : 0) +
            (isHolidayForMember(thuOfSameWeek, b, holidays) ? 1 : 0);
          if (aHol !== bHol) return aHol - bHol;

          if (ca.standbyDays !== cb.standbyDays) return ca.standbyDays - cb.standbyDays;

          const aDutyGap = Math.min(
            weekendGapWeeks(ca.lastWorkedWeekendSatIso, wk.satDate),
            weekendGapWeeks(ca.lastStandbySatIso, wk.satDate)
          );
          const bDutyGap = Math.min(
            weekendGapWeeks(cb.lastWorkedWeekendSatIso, wk.satDate),
            weekendGapWeeks(cb.lastStandbySatIso, wk.satDate)
          );
          if (aDutyGap !== bDutyGap) return bDutyGap - aDutyGap;

          if (ca.weekendBlocks !== cb.weekendBlocks) return ca.weekendBlocks - cb.weekendBlocks;
          const ra = a.role === 'SME' ? 0 : a.role === 'Mid' ? 1 : 2;
          const rb = b.role === 'SME' ? 0 : b.role === 'Mid' ? 1 : 2;
          if (ra !== rb) return ra - rb;
          if (ca.totalShifts !== cb.totalShifts) return ca.totalShifts - cb.totalShifts;
          return a.name.localeCompare(b.name);
        });

      const standbyPick = standbyPool[0];
      if (standbyPick) {
        if (satInMonth) {
          grid[standbyPick.id][wk.satDate] = 'STANDBY';
          counters[standbyPick.id].standbyDays++;
        }
        if (sunInMonth) {
          grid[standbyPick.id][wk.sunDate] = 'STANDBY';
          counters[standbyPick.id].standbyDays++;
        }
        counters[standbyPick.id].lastStandbyWeekendId = wk.id;
        counters[standbyPick.id].lastStandbySatIso = wk.satDate;
      } else {
        const stdFallback = weekdayOffPool.find(
          (m) => !activeIds.has(m.id) && !proposedWeekendIds.has(m.id)
        );
        if (stdFallback) {
          const offDetails = getWeekdayOffDetailsInWeek(stdFallback.id, wk.satDate).join(', ');
          extremeOverrides.push({
            id: `eo-wknd-${wk.satDate}-STANDBY-${stdFallback.id}`,
            kind: 'weekend-standby',
            dateIso: wk.satDate,
            satDate: wk.satDate,
            sunDate: wk.sunDate,
            dateLabel: wk.label,
            role: 'STANDBY',
            memberId: stdFallback.id,
            memberName: stdFallback.name,
            memberLocation: stdFallback.location,
            memberRole: stdFallback.role,
            weekdayOffDetails: offDetails,
            reason: `${wk.label}: No 5-day-available DBA free for STANDBY without using someone who has a weekday off (${offDetails}).`,
          });
        }
        warnings.push({
          dateIso: wk.satDate,
          message: `${wk.label}: No 5-day-available DBA free for STANDBY.`,
          severity: 'warning',
        });
      }
    }

    // Mark Mon–Fri of THIS same week as 'Weekend' for active weekend DBAs.
    // Weekend DBAs do NOT get holidays ('H') by default on weekdays during their weekend week.
    for (let offset = 0; offset < 5; offset++) {
      const wdIso = addDaysIso(wk.weekMonDate, offset);
      if (!dayIsoSet.has(wdIso)) continue;
      for (const m of activeWeekendMembers) {
        if (preservedBoundaryWeekdayIsos.has(wdIso)) {
          if (grid[m.id][wdIso] === 'Weekend') {
            counters[m.id].totalShifts++;
            monthCounters[m.id].totalShifts++;
            if (isHolidayForMember(wdIso, m, holidays)) {
              holidayWorkedCells[m.id][wdIso] = true;
              counters[m.id].holidayShifts++;
            }
          }
          continue;
        }
        if (isOnRequestedLeave(m.id, wdIso)) continue;
        if (requestedAnyDates.has(leaveKey(m.id, wdIso))) continue;
        if (coDaysByMember.get(m.id)?.has(wdIso)) continue;
        if (grid[m.id][wdIso] !== '' && grid[m.id][wdIso] !== 'H') continue;
        grid[m.id][wdIso] = 'Weekend';
        counters[m.id].totalShifts++;
        monthCounters[m.id].totalShifts++;
        if (isHolidayForMember(wdIso, m, holidays)) {
          holidayWorkedCells[m.id][wdIso] = true;
          counters[m.id].holidayShifts++;
        }
      }
    }

    // Assign 2 consecutive staggered CO days in the FOLLOWING week (Mon–Tue, Tue–Wed, Wed–Thu, or Thu–Fri)
    // Exclude workers whose split Sunday-start weekend was already covered by prevWeekendWorkerIds at Step 1 start
    const nextWeekMon = addDaysIso(wk.weekMonDate, 7);
    const coTargets = !satInMonth
      ? activeWeekendMembers.filter((m) => !prevWeekendWorkerIds.has(m.id))
      : activeWeekendMembers;
    assignStaggeredCO(coTargets, nextWeekMon);

    prevWeekendWorkerIds = activeIds;
  }

  // Re-apply any released Pending CO from Mixed (Auto) back onto remaining CL cells of that Mixed request!
  for (const [memberId, datesList] of mixedAutoOrderByMember.entries()) {
    let pcoLeft = availablePCO.get(memberId) ?? 0;
    if (pcoLeft <= 0) continue;
    for (const iso of datesList) {
      if (pcoLeft <= 0) break;
      if (preservedBoundaryWeekdayIsos.has(iso)) continue;
      if (grid[memberId]?.[iso] === 'CL') {
        grid[memberId][iso] = 'CO';
        redeemedCOCells[memberId][iso] = true;
        pcoLeft--;
      }
    }
    availablePCO.set(memberId, pcoLeft);
  }

  // Track weekend week Mondays chronologically for Step 4 holiday comp-off clubbing
  const sortedWeekendMonList = [...weekendWorkersByWeekMon.keys()].sort();

  // -------------------------------------------------------
  // STEP 2: Assign Lead strictly to IA on weekdays (never weekends); H on city holiday
  // -------------------------------------------------------
  for (const day of days) {
    if (day.isWeekend) continue;
    for (const lead of leadRoster) {
      if (preservedBoundaryWeekdayIsos.has(day.iso) && grid[lead.id][day.iso]) continue;
      if (isOnRequestedLeave(lead.id, day.iso)) continue;
      if (
        grid[lead.id][day.iso] === 'CO' ||
        grid[lead.id][day.iso] === 'CL' ||
        grid[lead.id][day.iso] === 'FL' ||
        grid[lead.id][day.iso] === 'SL'
      ) {
        continue;
      }
      if (isHolidayForMember(day.iso, lead, holidays)) {
        grid[lead.id][day.iso] = 'H';
        continue;
      }
      grid[lead.id][day.iso] = 'IA';
    }
  }

  // -------------------------------------------------------
  // STEP 3: Assign Weekday Shifts (Mon–Fri) for non-Lead members
  // Continuous weekly SLM, IML, SLA, IAL; strict role eligibility; Weekend DBAs excluded
  // -------------------------------------------------------
  const weeklyHolders = new Map<
    string,
    { SLM?: string; IML?: string; SLA?: string; IAL?: string }
  >();

  for (const day of days) {
    if (day.isWeekend) continue;

    if (!weeklyHolders.has(day.weekMonIso)) {
      weeklyHolders.set(day.weekMonIso, {});
    }
    const holders = weeklyHolders.get(day.weekMonIso)!;

    // If this weekday belongs to a boundary week preserved from the previous month (e.g. Fri 1-Jan from Dec 28–Jan 3),
    // count the preserved assignments directly without overwriting or breaking the week mid-way.
    if (preservedBoundaryWeekdayIsos.has(day.iso)) {
      for (const m of nonLeadRoster) {
        const c = grid[m.id][day.iso];
        if (!isActiveWorkingShift(c)) continue;
        counters[m.id].totalShifts++;
        monthCounters[m.id].totalShifts++;
        if (c === 'SLM' || c === 'SLA') {
          counters[m.id].slmSla++;
          monthCounters[m.id].slmSla++;
        }
        if (c === 'IML' || c === 'IAL') {
          counters[m.id].imlIal++;
          monthCounters[m.id].imlIal++;
        }
        if (isMorningShift(c)) {
          counters[m.id].imShifts++;
          monthCounters[m.id].imShifts++;
        }
        if (isAfternoonShift(c)) {
          counters[m.id].iaShifts++;
          monthCounters[m.id].iaShifts++;
        }
        if (c === 'SLM') holders.SLM = m.id;
        if (c === 'SLA') holders.SLA = m.id;
        if (c === 'IML') holders.IML = m.id;
        if (c === 'IAL') holders.IAL = m.id;
        if (isHolidayForMember(day.iso, m, holidays)) {
          holidayWorkedCells[m.id][day.iso] = true;
          counters[m.id].holidayShifts++;
        }
      }
      continue;
    }

    const thisWeekWeekendIds = new Set([
      ...(weekendWorkersByWeekMon.get(day.weekMonIso) ?? []),
      ...(pendingWeekendWorkersByWeekMon.get(day.weekMonIso) ?? []),
    ]);
    const available = nonLeadRoster.filter(
      (m) => grid[m.id][day.iso] === '' && !thisWeekWeekendIds.has(m.id)
    );
    if (available.length === 0) {
      warnings.push({
        dateIso: day.iso,
        message: `${day.shortLabel}: No non-Lead non-weekend staff available for weekday shifts.`,
        severity: 'error',
      });
      continue;
    }

    const nonHolidayAvailable = available.filter(
      (m) => !isHolidayForMember(day.iso, m, holidays)
    );
    const holidayAvailable = available.filter((m) =>
      isHolidayForMember(day.iso, m, holidays)
    );

    const assignedIds = new Set<string>();
    const imAssigned: TeamMember[] = [];
    const iaAssigned: TeamMember[] = [];

    const blendedBias = (m: TeamMember, side: 'IM' | 'IA') => {
      const mc = monthCounters[m.id];
      const cc = carryOver?.[m.id];
      const mDiff = side === 'IM' ? mc.imShifts - mc.iaShifts : mc.iaShifts - mc.imShifts;
      const cDiff =
        side === 'IM'
          ? (cc?.imShifts ?? 0) - (cc?.iaShifts ?? 0)
          : (cc?.iaShifts ?? 0) - (cc?.imShifts ?? 0);
      return mDiff + 0.35 * cDiff;
    };

    const sortForShift = (
      pool: TeamMember[],
      side: 'IM' | 'IA',
      extraSort?: (a: TeamMember, b: TeamMember) => number
    ) => {
      return [...pool]
        .filter((m) => !assignedIds.has(m.id))
        .sort((a, b) => {
          if (extraSort) {
            const diff = extraSort(a, b);
            if (diff !== 0) return diff;
          }
          const mca = monthCounters[a.id];
          const mcb = monthCounters[b.id];
          if (side === 'IM') {
            const aNeedIm = mca.imShifts === 0 && mca.iaShifts >= 3 ? 1 : 0;
            const bNeedIm = mcb.imShifts === 0 && mcb.iaShifts >= 3 ? 1 : 0;
            if (aNeedIm !== bNeedIm) return bNeedIm - aNeedIm;
          }
          const aFlip = priorWeekShiftSide(a.id) && priorWeekShiftSide(a.id) !== side ? 1 : 0;
          const bFlip = priorWeekShiftSide(b.id) && priorWeekShiftSide(b.id) !== side ? 1 : 0;
          if (aFlip !== bFlip) return aFlip - bFlip;
          const sideDiff = blendedBias(a, side) - blendedBias(b, side);
          if (Math.abs(sideDiff) > 0.001) return sideDiff;
          if (mca.totalShifts !== mcb.totalShifts) return mca.totalShifts - mcb.totalShifts;
          const ca = counters[a.id];
          const cb = counters[b.id];
          if (ca.totalShifts !== cb.totalShifts) return ca.totalShifts - cb.totalShifts;
          return a.name.localeCompare(b.name);
        });
    };

    const pickWithHolidayPriority = (
      predicate: (m: TeamMember) => boolean,
      side: 'IM' | 'IA',
      extraSort?: (a: TeamMember, b: TeamMember) => number
    ): TeamMember | null => {
      const nonHolPool = sortForShift(nonHolidayAvailable.filter(predicate), side, extraSort);
      if (nonHolPool.length > 0) {
        const picked = nonHolPool[0];
        assignedIds.add(picked.id);
        return picked;
      }
      const holPool = sortForShift(
        holidayAvailable.filter(predicate),
        side,
        (a, b) => {
          const hDiff = counters[a.id].holidayShifts - counters[b.id].holidayShifts;
          if (hDiff !== 0) return hDiff;
          return extraSort ? extraSort(a, b) : 0;
        }
      );
      if (holPool.length > 0) {
        const picked = holPool[0];
        assignedIds.add(picked.id);
        return picked;
      }
      return null;
    };

    const canHoldWeekdaySpecialRole = (m: TeamMember) => !thisWeekWeekendIds.has(m.id);

    const reuseHolderIfAvailable = (
      memberId: string | undefined,
      side: 'IM' | 'IA'
    ): TeamMember | null => {
      if (!memberId || assignedIds.has(memberId) || thisWeekWeekendIds.has(memberId)) return null;
      const foundNonHol = nonHolidayAvailable.find((m) => m.id === memberId);
      if (foundNonHol) {
        assignedIds.add(foundNonHol.id);
        if (side === 'IM') imAssigned.push(foundNonHol);
        else iaAssigned.push(foundNonHol);
        return foundNonHol;
      }
      // On All-Cities Holiday (no non-holiday staff free), keep same weekly holder instead of rotating
      if (nonHolidayAvailable.length === 0) {
        const foundHol = holidayAvailable.find((m) => m.id === memberId);
        if (foundHol) {
          assignedIds.add(foundHol.id);
          if (side === 'IM') imAssigned.push(foundHol);
          else iaAssigned.push(foundHol);
          return foundHol;
        }
      }
      return null;
    };

    // Count consecutive free weekdays (starting today) without a mid-week leave/holiday break
    // so multi-day unbroken availability (e.g. Mon-Wed) always outranks 1-day-before-leave availability.
    const consecutiveFreeDaysInWeek = (member: TeamMember): number => {
      let run = 0;
      for (let offset = 0; offset < 5; offset++) {
        const wdIso = addDaysIso(day.weekMonIso, offset);
        if (wdIso < day.iso) continue;
        const dObj = dayByIso.get(wdIso);
        if (!dObj || dObj.isWeekend) continue;
        if (grid[member.id]?.[wdIso] === '' && !isHolidayForMember(wdIso, member, holidays)) {
          run++;
        } else {
          break;
        }
      }
      return run;
    };

    const priorWeekShiftSide = (memberId: string): 'IM' | 'IA' | null => {
      let lastSide: 'IM' | 'IA' | null = null;
      for (let offset = 0; offset < 5; offset++) {
        const wdIso = addDaysIso(day.weekMonIso, offset);
        if (wdIso >= day.iso) break;
        const code = grid[memberId]?.[wdIso] ?? '';
        if (isMorningShift(code)) lastSide = 'IM';
        else if (isAfternoonShift(code)) lastSide = 'IA';
      }
      return lastSide;
    };

    // Availability tier keeps 3+ consecutive free days in top tier, then 2 consecutive, then 1
    const availTier = (member: TeamMember): number => {
      const free = consecutiveFreeDaysInWeek(member);
      if (free >= 3) return 2;
      if (free === 2) return 1;
      return 0;
    };

    const hasSmeFutureGapInWeek = () =>
      [1, 2, 3, 4].some((offset) => {
        const wdIso = addDaysIso(day.weekMonIso, offset);
        if (wdIso <= day.iso || !dayByIso.get(wdIso)) return false;
        const freeSmes = nonLeadRoster.filter(
          (s) =>
            s.role === 'SME' &&
            !thisWeekWeekendIds.has(s.id) &&
            grid[s.id]?.[wdIso] === '' &&
            !isHolidayForMember(wdIso, s, holidays)
        ).length;
        return freeSmes <= 1;
      });

    let preferContinuousMidForSla = false;

    const byFewestSL = (targetSide: 'IM' | 'IA') => (a: TeamMember, b: TeamMember) => {
      // Strictly prefer SME over Mid before carryover/continuity, except when only a 1-day SME exists today
      // and a continuous Mid must anchor weekly SLA through an upcoming SME shortage.
      const rankSL = (m: TeamMember) => {
        if (
          targetSide === 'IA' &&
          preferContinuousMidForSla &&
          m.role === 'Mid' &&
          consecutiveFreeDaysInWeek(m) >= 3
        ) {
          return 0;
        }
        if (m.role === 'SME') {
          return targetSide === 'IA' && preferContinuousMidForSla && consecutiveFreeDaysInWeek(m) < 2
            ? 1
            : 0;
        }
        return 2;
      };
      const ra = rankSL(a);
      const rb = rankSL(b);
      if (ra !== rb) return ra - rb;
      const tierDiff = availTier(b) - availTier(a);
      if (tierDiff !== 0) return tierDiff;
      const aFlip = priorWeekShiftSide(a.id) && priorWeekShiftSide(a.id) !== targetSide ? 1 : 0;
      const bFlip = priorWeekShiftSide(b.id) && priorWeekShiftSide(b.id) !== targetSide ? 1 : 0;
      if (aFlip !== bFlip) return aFlip - bFlip;
      const mca = monthCounters[a.id];
      const mcb = monthCounters[b.id];
      if (targetSide === 'IM') {
        const aNeedIm = mca.imShifts === 0 && mca.iaShifts >= 3 ? 1 : 0;
        const bNeedIm = mcb.imShifts === 0 && mcb.iaShifts >= 3 ? 1 : 0;
        if (aNeedIm !== bNeedIm) return bNeedIm - aNeedIm;
      }
      const aEffSL = mca.slmSla + (carryOver?.[a.id]?.slmSla ?? 0) * 0.35;
      const bEffSL = mcb.slmSla + (carryOver?.[b.id]?.slmSla ?? 0) * 0.35;
      if (Math.abs(aEffSL - bEffSL) > 0.001) return aEffSL - bEffSL;
      const sideBias = blendedBias(a, targetSide) - blendedBias(b, targetSide);
      if (Math.abs(sideBias) > 0.001) return sideBias;
      return consecutiveFreeDaysInWeek(b) - consecutiveFreeDaysInWeek(a);
    };
    const byFewestAlerts = (targetSide: 'IM' | 'IA') => (a: TeamMember, b: TeamMember) => {
      // Strictly prefer Mid / Junior / Sub Junior; SME is rare fallback only
      const aPrimaryRank = isPrimaryAlertRole(a.role) ? 0 : 1;
      const bPrimaryRank = isPrimaryAlertRole(b.role) ? 0 : 1;
      if (aPrimaryRank !== bPrimaryRank) return aPrimaryRank - bPrimaryRank;
      const tierDiff = availTier(b) - availTier(a);
      if (tierDiff !== 0) return tierDiff;
      const aFlip = priorWeekShiftSide(a.id) && priorWeekShiftSide(a.id) !== targetSide ? 1 : 0;
      const bFlip = priorWeekShiftSide(b.id) && priorWeekShiftSide(b.id) !== targetSide ? 1 : 0;
      if (aFlip !== bFlip) return aFlip - bFlip;
      const mca = monthCounters[a.id];
      const mcb = monthCounters[b.id];
      // Ensure nobody eligible ends the month with 0 Morning shifts while peers already hold Morning shifts
      if (targetSide === 'IM') {
        const aNeedIm = mca.imShifts === 0 && mca.iaShifts >= 3 ? 1 : 0;
        const bNeedIm = mcb.imShifts === 0 && mcb.iaShifts >= 3 ? 1 : 0;
        if (aNeedIm !== bNeedIm) {
          return bNeedIm - aNeedIm;
        }
      }
      const aEffAl = mca.imlIal + (carryOver?.[a.id]?.imlIal ?? 0) * 0.35;
      const bEffAl = mcb.imlIal + (carryOver?.[b.id]?.imlIal ?? 0) * 0.35;
      if (Math.abs(aEffAl - bEffAl) > 0.001) return aEffAl - bEffAl;
      const sideBias = blendedBias(a, targetSide) - blendedBias(b, targetSide);
      if (Math.abs(sideBias) > 0.001) return sideBias;
      return consecutiveFreeDaysInWeek(b) - consecutiveFreeDaysInWeek(a);
    };

    // Morning roles take priority over all afternoon assignments.
    let slmCandidate: TeamMember | undefined =
      holders.SLM && memberById.get(holders.SLM)?.role === 'SME'
        ? reuseHolderIfAvailable(holders.SLM, 'IM') ?? undefined
        : undefined;
    const reusedSlm = Boolean(slmCandidate);

    // Fill the mandatory SLM before assigning afternoon roles (STRICT: SME ONLY, never Mid/Junior/Lead)
    if (!slmCandidate) {
      const existing = [...imAssigned]
        .filter(
          (m) =>
            canHoldWeekdaySpecialRole(m) &&
            m.role === 'SME'
        )
        .sort(byFewestSL('IM'))[0];
      if (existing) {
        slmCandidate = existing;
      } else {
        const picked = pickWithHolidayPriority(
          (m) => canHoldWeekdaySpecialRole(m) && m.role === 'SME',
          'IM',
          byFewestSL('IM')
        );
        if (picked) {
          imAssigned.push(picked);
          slmCandidate = picked;
        }
      }
      if (slmCandidate) holders.SLM = slmCandidate.id;
    }

    const hasFreeNonWeekendSmeForIa = available.some(
      (m) => canHoldWeekdaySpecialRole(m) && !assignedIds.has(m.id) && m.role === 'SME'
    );
    const hasMultiDayFreeSmeForIa = available.some(
      (m) =>
        canHoldWeekdaySpecialRole(m) &&
        !assignedIds.has(m.id) &&
        m.role === 'SME' &&
        consecutiveFreeDaysInWeek(m) >= 2
    );
    const alertPoolForIml = (nonHolidayAvailable.length > 0 ? nonHolidayAvailable : holidayAvailable).filter(
      (m) =>
        canHoldWeekdaySpecialRole(m) &&
        !assignedIds.has(m.id) &&
        (m.role === 'Junior' || m.role === 'Sub Junior')
    );
    const weekHasAfternoonSmeGap = hasSmeFutureGapInWeek();
    preferContinuousMidForSla =
      !holders.SLA &&
      !hasMultiDayFreeSmeForIa &&
      weekHasAfternoonSmeGap &&
      alertPoolForIml.length >= 2 &&
      nonHolidayAvailable.some(
        (m) =>
          canHoldWeekdaySpecialRole(m) &&
          !assignedIds.has(m.id) &&
          m.role === 'Mid' &&
          consecutiveFreeDaysInWeek(m) >= 3
      );
    const preserveMidForSla =
      (!hasFreeNonWeekendSmeForIa || preferContinuousMidForSla) &&
      available.some((m) => canHoldWeekdaySpecialRole(m) && !assignedIds.has(m.id) && m.role === 'Mid') &&
      alertPoolForIml.length > 0;
    const sortForIml = (a: TeamMember, b: TeamMember) => {
      if (preserveMidForSla) {
        const rank = (m: TeamMember) => (m.role === 'Junior' || m.role === 'Sub Junior' ? 0 : m.role === 'Mid' ? 1 : 2);
        const rDiff = rank(a) - rank(b);
        if (rDiff !== 0) return rDiff;
        const aIsIal = a.id === holders.IAL ? 1 : 0;
        const bIsIal = b.id === holders.IAL ? 1 : 0;
        if (aIsIal !== bIsIal) return aIsIal - bIsIal;
      }
      return byFewestAlerts('IM')(a, b);
    };

    const prevImlRole = holders.IML ? memberById.get(holders.IML)?.role : undefined;
    const otherPrimaryAlertFree = nonHolidayAvailable.some(
      (x) => canHoldWeekdaySpecialRole(x) && !assignedIds.has(x.id) && isPrimaryAlertRole(x.role)
    );
    let imlCandidate: TeamMember | undefined =
      prevImlRole &&
      isPrimaryAlertRole(prevImlRole) &&
      !(prevImlRole === 'Mid' && preserveMidForSla)
        ? reuseHolderIfAvailable(holders.IML, 'IM') ?? undefined
        : undefined;
    if (!imlCandidate && prevImlRole === 'SME' && !otherPrimaryAlertFree) {
      imlCandidate = reuseHolderIfAvailable(holders.IML, 'IM') ?? undefined;
    }
    const reusedIml = Boolean(imlCandidate);

    // Fill the mandatory IML before assigning afternoon roles.
    if (!imlCandidate) {
      const existing = [...imAssigned]
        .filter(
          (m) =>
            canHoldWeekdaySpecialRole(m) &&
            isAlertEligibleRole(m.role) &&
            m.id !== slmCandidate?.id
        )
        .sort(sortForIml)[0];
      if (existing && (isPrimaryAlertRole(existing.role) || !nonHolidayAvailable.some((x) => canHoldWeekdaySpecialRole(x) && !assignedIds.has(x.id) && isPrimaryAlertRole(x.role)))) {
        imlCandidate = existing;
      } else {
        const picked = pickWithHolidayPriority(
          (m) => canHoldWeekdaySpecialRole(m) && isAlertEligibleRole(m.role),
          'IM',
          sortForIml
        );
        if (picked) {
          imAssigned.push(picked);
          imlCandidate = picked;
        } else if (existing) {
          imlCandidate = existing;
        }
      }
      if (imlCandidate) holders.IML = imlCandidate.id;
    }

    // Afternoon holders may use staff left after the mandatory Morning roles.
    const prevSlaRole = holders.SLA ? memberById.get(holders.SLA)?.role : undefined;
    const remainingWeekdaysInWeek = [0, 1, 2, 3, 4].filter((offset) => {
      const wdIso = addDaysIso(day.weekMonIso, offset);
      return wdIso >= day.iso && Boolean(dayByIso.get(wdIso));
    }).length;
    const minFreeForSlaTakeover = Math.max(1, Math.min(2, remainingWeekdaysInWeek));
    const anyFreeSmeForSla = nonHolidayAvailable.some(
      (x) => canHoldWeekdaySpecialRole(x) && !assignedIds.has(x.id) &&
        x.role === 'SME' &&
        (preferContinuousMidForSla
          ? consecutiveFreeDaysInWeek(x) >= 2
          : consecutiveFreeDaysInWeek(x) >= minFreeForSlaTakeover)
    );
    const otherAlertsIfReusingMid = nonHolidayAvailable.filter(
      (x) => canHoldWeekdaySpecialRole(x) && !assignedIds.has(x.id) &&
        x.id !== holders.SLA && x.role !== 'Mid' && isPrimaryAlertRole(x.role)
    ).length;
    const otherSmeIfReusingMid = nonHolidayAvailable.some(
      (x) => !assignedIds.has(x.id) && x.role === 'SME'
    );
    const allowReuseSlaMid =
      !anyFreeSmeForSla &&
      (!hasFreeNonWeekendSmeForIa || (otherSmeIfReusingMid && otherAlertsIfReusingMid >= 2));
    let slaCandidate: TeamMember | undefined =
      !(prevSlaRole === 'Mid' && !allowReuseSlaMid)
        ? reuseHolderIfAvailable(holders.SLA, 'IA') ?? undefined
        : undefined;
    const prevIalRole = holders.IAL ? memberById.get(holders.IAL)?.role : undefined;
    let ialCandidate: TeamMember | undefined =
      prevIalRole &&
      isPrimaryAlertRole(prevIalRole) &&
      !(prevIalRole === 'Mid' && !hasFreeNonWeekendSmeForIa)
        ? reuseHolderIfAvailable(holders.IAL, 'IA') ?? undefined
        : undefined;
    if (!ialCandidate && prevIalRole === 'SME' &&
      !nonHolidayAvailable.some((x) => canHoldWeekdaySpecialRole(x) && !assignedIds.has(x.id) && isPrimaryAlertRole(x.role))) {
      ialCandidate = reuseHolderIfAvailable(holders.IAL, 'IA') ?? undefined;
    }
    const reusedSla = Boolean(slaCandidate);
    const reusedIal = Boolean(ialCandidate);

    // Ensure IA has at least 1 SME first so we know if a Mid is allowed to take SLA
    if (!iaAssigned.some((m) => m.role === 'SME')) {
      const iaSme = pickWithHolidayPriority((m) => m.role === 'SME', 'IA', byFewestSL('IA'));
      if (iaSme) iaAssigned.push(iaSme);
    }

    // Fill missing SLA: SME, OR Mid when another SME is in IA with alert support OR when no non-weekend SME option exists
    const iaHasSMEOnShift = iaAssigned.some((m) => m.role === 'SME');
    if (slaCandidate && slaCandidate.role === 'Mid' && !iaHasSMEOnShift && hasFreeNonWeekendSmeForIa) {
      // Mid cannot hold SLA when an SME option is available without SME guidance
      slaCandidate = undefined;
      delete holders.SLA;
    }
    if (!slaCandidate) {
      const coveredAlertsNonMid =
        (imlCandidate && imlCandidate.role !== 'Mid' && isPrimaryAlertRole(imlCandidate.role)
          ? 1
          : 0) +
        (ialCandidate && ialCandidate.role !== 'Mid' && isPrimaryAlertRole(ialCandidate.role)
          ? 1
          : 0);
      const freeAlertsNonMid = nonHolidayAvailable.filter(
        (x) =>
          canHoldWeekdaySpecialRole(x) &&
          !assignedIds.has(x.id) &&
          x.role !== 'Mid' &&
          isPrimaryAlertRole(x.role)
      ).length;
      const noNonWeekendSmeOption = !iaHasSMEOnShift && !hasFreeNonWeekendSmeForIa;
      const canMidTakeSLA =
        noNonWeekendSmeOption ||
        (iaHasSMEOnShift &&
          nonHolidayAvailable.length > 0 &&
          coveredAlertsNonMid + freeAlertsNonMid >= 2);

      const inIaPool = [...iaAssigned].filter(
        (m) =>
          canHoldWeekdaySpecialRole(m) &&
          (m.role === 'SME' ||
            (m.role === 'Mid' && canMidTakeSLA && consecutiveFreeDaysInWeek(m) >= 3)) &&
          m.id !== ialCandidate?.id
      );
      const unassignedMidPool = canMidTakeSLA
        ? nonHolidayAvailable.filter(
            (m) =>
              canHoldWeekdaySpecialRole(m) &&
              !assignedIds.has(m.id) &&
              m.role === 'Mid' &&
              consecutiveFreeDaysInWeek(m) >= 3
          )
        : [];
      const combinedPool = [...inIaPool, ...unassignedMidPool].sort(byFewestSL('IA'));
      const winner = combinedPool[0];
      if (winner) {
        if (!assignedIds.has(winner.id)) {
          assignedIds.add(winner.id);
          iaAssigned.push(winner);
        }
        slaCandidate = winner;
      } else {
        const picked = pickWithHolidayPriority(
          (m) =>
            canHoldWeekdaySpecialRole(m) &&
            (m.role === 'SME' || (m.role === 'Mid' && canMidTakeSLA)),
          'IA',
          byFewestSL('IA')
        );
        if (picked) {
          iaAssigned.push(picked);
          slaCandidate = picked;
        } else if (noNonWeekendSmeOption && ialCandidate?.role === 'Mid') {
          slaCandidate = ialCandidate;
          ialCandidate = undefined;
          delete holders.IAL;
        }
      }
      if (slaCandidate) holders.SLA = slaCandidate.id;
    }

    if (afternoonHeadcount < 2) {
      ialCandidate = undefined;
    } else if (!ialCandidate) {
      const existing = [...iaAssigned]
        .filter(
          (m) =>
            canHoldWeekdaySpecialRole(m) &&
            isAlertEligibleRole(m.role) &&
            m.id !== slaCandidate?.id
        )
        .sort(byFewestAlerts('IA'))[0];
      if (existing && (isPrimaryAlertRole(existing.role) || !nonHolidayAvailable.some((x) => canHoldWeekdaySpecialRole(x) && !assignedIds.has(x.id) && isPrimaryAlertRole(x.role)))) {
        ialCandidate = existing;
      } else {
        const picked = pickWithHolidayPriority(
          (m) => canHoldWeekdaySpecialRole(m) && isAlertEligibleRole(m.role),
          'IA',
          byFewestAlerts('IA')
        );
        if (picked) {
          iaAssigned.push(picked);
          ialCandidate = picked;
        } else if (existing) {
          ialCandidate = existing;
        }
      }
      if (ialCandidate) holders.IAL = ialCandidate.id;
    }

    // Balance Morning (IM) vs Afternoon (IA) shift counts when both holders are freshly assigned today
    const swapShiftPair = (
      a: TeamMember,
      b: TeamMember,
      aSideArr: TeamMember[],
      bSideArr: TeamMember[]
    ) => {
      const idxA = aSideArr.findIndex((x) => x.id === a.id);
      const idxB = bSideArr.findIndex((x) => x.id === b.id);
      if (idxA !== -1 && idxB !== -1) {
        aSideArr[idxA] = b;
        bSideArr[idxB] = a;
        return true;
      }
      return false;
    };

    if (
      !reusedSlm &&
      !reusedSla &&
      slmCandidate &&
      slaCandidate &&
      slaCandidate.role === 'SME' &&
      availTier(slmCandidate) === availTier(slaCandidate) &&
      priorWeekShiftSide(slmCandidate.id) !== 'IA' &&
      priorWeekShiftSide(slaCandidate.id) !== 'IM' &&
      isHolidayForMember(day.iso, slmCandidate, holidays) ===
        isHolidayForMember(day.iso, slaCandidate, holidays)
    ) {
      const slmNeedIm =
        monthCounters[slmCandidate.id].imShifts === 0 &&
        monthCounters[slmCandidate.id].iaShifts >= 3
          ? -100
          : 0;
      const slaNeedIm =
        monthCounters[slaCandidate.id].imShifts === 0 &&
        monthCounters[slaCandidate.id].iaShifts >= 3
          ? -100
          : 0;
      const slmBias = slmNeedIm + blendedBias(slmCandidate, 'IM');
      const slaBias = slaNeedIm + blendedBias(slaCandidate, 'IM');
      if (slaBias < slmBias && swapShiftPair(slmCandidate, slaCandidate, imAssigned, iaAssigned)) {
        const tmp = slmCandidate;
        slmCandidate = slaCandidate;
        slaCandidate = tmp;
        holders.SLM = slmCandidate.id;
        holders.SLA = slaCandidate.id;
      }
    }

    if (
      !reusedIml &&
      !reusedIal &&
      imlCandidate &&
      ialCandidate &&
      availTier(imlCandidate) === availTier(ialCandidate) &&
      priorWeekShiftSide(imlCandidate.id) !== 'IA' &&
      priorWeekShiftSide(ialCandidate.id) !== 'IM' &&
      isHolidayForMember(day.iso, imlCandidate, holidays) ===
        isHolidayForMember(day.iso, ialCandidate, holidays)
    ) {
      const imlNeedIm =
        monthCounters[imlCandidate.id].imShifts === 0 &&
        monthCounters[imlCandidate.id].iaShifts >= 3
          ? -100
          : 0;
      const ialNeedIm =
        monthCounters[ialCandidate.id].imShifts === 0 &&
        monthCounters[ialCandidate.id].iaShifts >= 3
          ? -100
          : 0;
      const imlBias = imlNeedIm + blendedBias(imlCandidate, 'IM');
      const ialBias = ialNeedIm + blendedBias(ialCandidate, 'IM');
      if (ialBias < imlBias && swapShiftPair(imlCandidate, ialCandidate, imAssigned, iaAssigned)) {
        const tmp = imlCandidate;
        imlCandidate = ialCandidate;
        ialCandidate = tmp;
        holders.IML = imlCandidate.id;
        holders.IAL = ialCandidate.id;
      }
    }

    // 3d. Ensure at least 1 SME on IM (if room under morningHeadcount) and 1 SME on IA
    if (!imAssigned.some((m) => m.role === 'SME') && imAssigned.length < morningHeadcount) {
      const imSme = pickWithHolidayPriority((m) => m.role === 'SME', 'IM', byFewestSL('IM'));
      if (imSme) imAssigned.push(imSme);
    }
    if (!iaAssigned.some((m) => m.role === 'SME')) {
      const iaSme = pickWithHolidayPriority((m) => m.role === 'SME', 'IA', byFewestSL('IA'));
      if (iaSme) iaAssigned.push(iaSme);
    }

    if (!imAssigned.some((m) => m.role === 'SME')) {
      warnings.push({
        dateIso: day.iso,
        message: `${day.shortLabel}: No free SME available for IM.`,
        severity: 'warning',
      });
    }
    if (!iaAssigned.some((m) => m.role === 'SME')) {
      warnings.push({
        dateIso: day.iso,
        message: `${day.shortLabel}: No free SME available for IA.`,
        severity: 'warning',
      });
    }

    // 3e. Fill Morning shift up to `morningHeadcount` (default 2: SLM + IML; 3: SLM + IML + IM)
    while (imAssigned.length < morningHeadcount) {
      const picked = pickWithHolidayPriority(
        (m) => !isHolidayForMember(day.iso, m, holidays),
        'IM'
      );
      if (!picked) break;
      imAssigned.push(picked);
    }

    // Put remaining non-holiday workers on Afternoon shift (IA)
    const remainingNonHol = nonHolidayAvailable.filter((m) => !assignedIds.has(m.id));
    while (remainingNonHol.some((m) => !assignedIds.has(m.id))) {
      const picked = pickWithHolidayPriority(
        (m) => !isHolidayForMember(day.iso, m, holidays),
        'IA'
      );
      if (!picked) break;
      iaAssigned.push(picked);
    }

    // 3f. Pull from holiday-city staff only if IM < morningHeadcount or IA < afternoonHeadcount
    // Excess holiday-city staff receive 'H' ONLY after all mandatory shift roles & headcount are filled.
    const minAfternoonHeadcount = afternoonHeadcount;
    while (imAssigned.length < morningHeadcount) {
      const picked = pickWithHolidayPriority(() => true, 'IM');
      if (!picked) break;
      imAssigned.push(picked);
    }
    while (iaAssigned.length < minAfternoonHeadcount) {
      const picked = pickWithHolidayPriority(() => true, 'IA');
      if (!picked) break;
      iaAssigned.push(picked);
    }

    // EXTREME NO-GO FALLBACK (AFTERNOON IA / SLA / IAL ONLY, NEVER MORNING OR THURSDAY):
    // Weekend DBAs can NEVER be assigned Morning weekday roles (SLM, IML, IM) even in extreme cases.
    const usedOverrideIds = new Set<string>();
    const proposeWeekendOverride = (
      missingRole: 'SLA' | 'IAL',
      preferRoles: Array<'SME' | 'Mid' | 'Junior'>
    ): TeamMember | null => {
      if (day.dow === 4) {
        warnings.push({
          dateIso: day.iso,
          message: `${day.shortLabel} (Thu): ${missingRole} unfilled — Weekend DBA override is strictly blocked on Thursdays.`,
          severity: 'error',
        });
        return null;
      }
      const reservationKey = (id: string) => `${day.weekMonIso}|${id}`;
      const candidates = nonLeadRoster
        .filter(
          (m) =>
            thisWeekWeekendIds.has(m.id) &&
            grid[m.id][day.iso] === 'Weekend' &&
            !usedOverrideIds.has(m.id) &&
            canUseWeekendWeekdayRole(grid, m.id, day.weekMonIso, day.iso, missingRole,
              carryOver?.[m.id]?.prevBoundaryWeekdayRoles, [...(reservedWeekdayOverrides.get(reservationKey(m.id)) ?? [])]) &&
            preferRoles.includes(m.role as 'SME' | 'Mid' | 'Junior')
        )
        .sort((a, b) => {
          // Respect role eligibility priority (e.g. Mid/Junior for IAL before SME; SME before Mid for SLA)
          // while staying within the <= 2 weekly duty limit.
          const ra = preferRoles.indexOf(a.role as 'SME' | 'Mid' | 'Junior');
          const rb = preferRoles.indexOf(b.role as 'SME' | 'Mid' | 'Junior');
          if (ra !== rb) return ra - rb;
          const count = (m: TeamMember) => new Set([
            ...Object.keys(weekdayRoleAssignments(grid, m.id, day.weekMonIso, carryOver?.[m.id]?.prevBoundaryWeekdayRoles)),
            ...(reservedWeekdayOverrides.get(reservationKey(m.id)) ?? []),
          ]).size;
          const load = count(a) - count(b);
          if (load !== 0) return load;
          return a.name.localeCompare(b.name);
        });
      const pick = candidates[0];
      if (!pick) {
        warnings.push({
          dateIso: day.iso,
          message: `${day.shortLabel}: ${missingRole} unfilled (no eligible non-weekend or weekend candidate).`,
          severity: 'warning',
        });
        return null;
      }
      usedOverrideIds.add(pick.id);
      const reserved = reservedWeekdayOverrides.get(reservationKey(pick.id)) ?? new Set<string>();
      reserved.add(day.iso);
      reservedWeekdayOverrides.set(reservationKey(pick.id), reserved);
      extremeOverrides.push({
        id: `eo-${day.iso}-${missingRole}-${pick.id}`,
        kind: 'weekday-role',
        dateIso: day.iso,
        dateLabel: `${day.dowLabel} ${day.shortLabel}`,
        role: missingRole,
        memberId: pick.id,
        memberName: pick.name,
        memberLocation: pick.location,
        memberRole: pick.role,
        reason: `No eligible non-weekend DBA available for mandatory ${missingRole}.`,
      });
      return pick;
    };

    // Morning roles (SLM / IML) NEVER pull Weekend DBAs even in extreme cases — only warn
    if (!slmCandidate) {
      warnings.push({
        dateIso: day.iso,
        message: `${day.shortLabel}: SLM unfilled — Weekend DBAs cannot be assigned Morning roles.`,
        severity: 'error',
      });
    }
    if (morningHeadcount >= 2 && !imlCandidate) {
      warnings.push({
        dateIso: day.iso,
        message: `${day.shortLabel}: IML unfilled — Weekend DBAs cannot be assigned Morning roles.`,
        severity: 'error',
      });
    }

    if (!slaCandidate) {
      proposeWeekendOverride('SLA', iaHasSMEOnShift ? ['SME', 'Mid'] : ['SME']);
    }
    if (afternoonHeadcount >= 2 && !ialCandidate) {
      proposeWeekendOverride('IAL', ['Mid', 'Junior', 'SME']);
    }
    // Plain 'IA' is non-mandatory (least preference): when non-weekend staff are scarce, plain IA
    // may bargain down to 0 (keeping SLA + IAL) without pulling Weekend DBAs into plain IA.

    // Commit shift codes for this day
    const commitSide = (
      members: TeamMember[],
      side: 'IM' | 'IA',
      sl?: TeamMember,
      alert?: TeamMember
    ) => {
      for (const m of members) {
        let code: ShiftCode = side;
        if (sl && m.id === sl.id) {
          code = side === 'IM' ? 'SLM' : 'SLA';
          counters[m.id].slmSla++;
          monthCounters[m.id].slmSla++;
        } else if (alert && m.id === alert.id) {
          code = side === 'IM' ? 'IML' : 'IAL';
          counters[m.id].imlIal++;
          monthCounters[m.id].imlIal++;
        }

        grid[m.id][day.iso] = code;
        counters[m.id].totalShifts++;
        monthCounters[m.id].totalShifts++;
        if (side === 'IM') {
          counters[m.id].imShifts++;
          monthCounters[m.id].imShifts++;
        } else {
          counters[m.id].iaShifts++;
          monthCounters[m.id].iaShifts++;
        }

        if (isHolidayForMember(day.iso, m, holidays)) {
          holidayWorkedCells[m.id][day.iso] = true;
          counters[m.id].holidayShifts++;
        }
      }
    };

    commitSide(imAssigned, 'IM', slmCandidate, imlCandidate);
    commitSide(iaAssigned, 'IA', slaCandidate, ialCandidate);

    if (iaAssigned.length < minAfternoonHeadcount) {
      const gap = minAfternoonHeadcount - iaAssigned.length;
      const minCrit = Math.min(2, minAfternoonHeadcount);
      warnings.push({
        dateIso: day.iso,
        message:
          iaAssigned.length < minCrit
            ? `${day.shortLabel}: Afternoon IA critically low (${iaAssigned.length}/${minAfternoonHeadcount} — need SLA + IAL).`
            : `${day.shortLabel}: Afternoon IA at ${iaAssigned.length}/${minAfternoonHeadcount} (exception — ${gap} IA bargained due to staff availability/leaves).`,
        severity: iaAssigned.length < minCrit ? 'error' : 'info',
      });
    }
  }

  // -------------------------------------------------------
  // STEP 4: Auto Compensatory Holiday Offs ('H' with worked holiday ref tag)
  // For anyone who worked an in-month city holiday (weekday, Weekend role, or weekend),
  // place compensatory 'H' on a safe later weekday in the NEXT WEEK or SAME MONTH when possible:
  //   Priority 1: Clubbed adjacent to a later weekend's recovery CO
  //   Priority 2: Next calendar week (Mon–Fri after worked holiday week)
  //   Priority 3: Elsewhere later in the same month
  // Strictly skips Thursdays, never overwrites 'Weekend' or SLM/SLA/IML/IAL, and only downgrades
  // plain IM/IA when removing them preserves min headcount (IM>=morningHeadcount, IA>=4) & >=1 SME.
  // Any unplaced holiday comp-off cleanly remains +1 Pending CO.
  // -------------------------------------------------------
  const countTeamOffLoadOn = (iso: string, excludeMemberId: string): number => {
    let off = 0;
    for (const o of nonLeadRoster) {
      if (o.id === excludeMemberId) continue;
      const c = grid[o.id]?.[iso] ?? '';
      if (c === 'CO' || c === 'CL' || c === 'FL' || c === 'SL' || c === 'H') {
        off++;
      }
    }
    return off;
  };

  for (const m of nonLeadRoster) {
    const workedInMonthHols = days
      .filter((d) => !d.isOverflow && holidayWorkedCells[m.id]?.[d.iso])
      .map((d) => d.iso)
      .sort();
    if (workedInMonthHols.length === 0) continue;

    // Never redeem more than total earned + carry-over + deferred PCO balance
    const totalCreditCap =
      (carryOver?.[m.id]?.pendingCO ?? 0) - (carryOver?.[m.id]?.pendingCODeficit ?? 0) +
      workedInMonthHols.length +
      (deferredWeekendPendingCO[m.id] ?? 0);
    let currentRedeemed = days.filter(
      (d) =>
        !d.isOverflow &&
        (grid[m.id][d.iso] === 'CO' || grid[m.id][d.iso] === 'H') &&
        Boolean(redeemedCOCells[m.id]?.[d.iso])
    ).length;

    const alreadyReferencedHols = new Set(Object.values(holidayRefCells[m.id] ?? {}));

    for (const holIso of workedInMonthHols) {
      if (currentRedeemed >= totalCreditCap) break;
      if (alreadyReferencedHols.has(holIso)) continue;

      const holNextWeekMon = addDaysIso(getWeekMondayIso(holIso), 7);

      // Collect clubbing dates adjacent to any later weekend recovery CO for this member
      const adjacentCODates = new Set<string>();
      for (const wMon of sortedWeekendMonList) {
        const wSat = addDaysIso(wMon, 5);
        if (wSat <= holIso || !weekendWorkersByWeekMon.get(wMon)?.has(m.id)) continue;
        const coWeekMon = addDaysIso(wMon, 7);
        const coDays = nextWeekCOPairByMemberWeek.get(`${m.id}|${coWeekMon}`) ?? [];
        if (coDays.length === 0) continue;
        adjacentCODates.add(addDaysIso(coDays[coDays.length - 1], 1));
        adjacentCODates.add(addDaysIso(coDays[0], -1));
      }

      const candidates: Array<{
        iso: string;
        tier: number;
        spare: number;
        offLoad: number;
      }> = [];

      for (const d of days) {
        if (d.isOverflow || d.isWeekend || d.iso <= holIso) continue;
        if (preservedBoundaryWeekdayIsos.has(d.iso)) continue;
        if (d.dow === 4) continue; // Protect Thursday calls/releases
        if (isHolidayForMember(d.iso, m, holidays) || isOnRequestedLeave(m.id, d.iso)) continue;

        const cur = grid[m.id][d.iso];
        let spare = 99;

        if (cur === 'IM' || cur === 'IA') {
          const isIM = cur === 'IM';
          const sideCodes: ShiftCode[] = isIM ? ['IM', 'SLM', 'IML'] : ['IA', 'SLA', 'IAL'];
          const minNeeded = isIM ? morningHeadcount : afternoonHeadcount;
          const remainingOnSide = nonLeadRoster.filter(
            (other) => other.id !== m.id && sideCodes.includes(grid[other.id][d.iso])
          );
          const hasSME = remainingOnSide.some((other) => other.role === 'SME');
          if (remainingOnSide.length < minNeeded || !hasSME) continue;
          spare = remainingOnSide.length - minNeeded;
        } else if (cur !== '') {
          // Never overwrite SLM, SLA, IML, IAL, Weekend, CO, CL, FL, SL, H
          continue;
        }

        const isClubAdj = adjacentCODates.has(d.iso);
        const isNextWeek = d.weekMonIso === holNextWeekMon;
        const tier = isClubAdj ? 0 : isNextWeek ? 1 : 2;

        candidates.push({
          iso: d.iso,
          tier,
          spare,
          offLoad: countTeamOffLoadOn(d.iso, m.id),
        });
      }

      candidates.sort((a, b) => {
        if (a.tier !== b.tier) return a.tier - b.tier;
        if (a.offLoad !== b.offLoad) return a.offLoad - b.offLoad;
        if (a.spare !== b.spare) return b.spare - a.spare;
        return a.iso.localeCompare(b.iso);
      });

      const pick = candidates[0];
      if (pick) {
        grid[m.id][pick.iso] = 'H';
        holidayRefCells[m.id][pick.iso] = holIso;
        redeemedCOCells[m.id][pick.iso] = true;
        alreadyReferencedHols.add(holIso);
        currentRedeemed++;
      }
    }
  }

  // -------------------------------------------------------
  // STEP 5: Mark remaining blank cells on member's city holiday as 'H'
  // -------------------------------------------------------
  for (const day of days) {
    if (preservedBoundaryWeekdayIsos.has(day.iso)) continue;
    if (day.isWeekend && preservedBoundaryWeekendSats.has(day.isSaturday ? day.iso : addDaysIso(day.iso, -1))) continue;
    for (const m of roster) {
      if (grid[m.id][day.iso] === '' && isHolidayForMember(day.iso, m, holidays)) {
        grid[m.id][day.iso] = 'H';
      }
    }
  }

  // Flag any Weekend DBA who ended up with an off/leave/holiday on Mon–Fri of their weekend week
  for (const [weekMon, wkIds] of weekendWorkersByWeekMon.entries()) {
    for (const id of wkIds) {
      if (!canWorkWeekend(grid, id, weekMon, carryOver?.[id]?.prevBoundaryWeekdayRoles)) {
        const member = roster.find(m => m.id === id);
        warnings.push({ dateIso: weekMon, message: `Shared week conflicts with weekend duty for ${member?.name ?? id}. Review both months.`, severity: 'error' });
      }
    }
    for (let offset = 0; offset < 5; offset++) {
      const wdIso = addDaysIso(weekMon, offset);
      const wdObj = dayByIso.get(wdIso);
      if (!wdObj || wdObj.isWeekend) continue;
      for (const m of roster) {
        if (!wkIds.has(m.id)) continue;
        const code = grid[m.id]?.[wdIso] ?? '';
        if (
          code === '' ||
          code === 'CO' ||
          code === 'CL' ||
          code === 'FL' ||
          code === 'SL' ||
          code === 'H'
        ) {
          warnings.push({
            dateIso: wdIso,
            message: `${wdObj.shortLabel}: Weekend DBA ${m.name} has ${
              code || 'Blank'
            } (missing Weekend availability).`,
            severity: 'warning',
          });
        }
      }
    }
  }

  // Deduplicate warnings
  const uniqueWarnings: GenerationWarning[] = [];
  const seenW = new Set<string>();
  for (const w of warnings) {
    const k = `${w.dateIso}|${w.message}`;
    if (!seenW.has(k)) {
      seenW.add(k);
      uniqueWarnings.push(w);
    }
  }

  return {
    grid,
    metadata: {
      holidayWorkedCells,
      redeemedCOCells,
      holidayRefCells,
      deferredWeekendPendingCO,
      warnings: uniqueWarnings,
      generatedAt: new Date().toISOString(),
    },
    extremeOverrides,
  };
}
