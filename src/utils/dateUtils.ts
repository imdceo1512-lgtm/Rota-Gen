import { DOW_SHORT, MONTH_SHORT } from '../constants';
import type { DayInfo, WeekendConfig } from '../types';

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function toIso(year: number, monthIndex: number, day: number): string {
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

export function getTodayLocalIso(): string {
  const dt = new Date();
  return toIso(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

export function parseIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDaysIso(iso: string, delta: number): string {
  const dt = parseIso(iso);
  dt.setDate(dt.getDate() + delta);
  return toIso(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

/** Returns ISO of the Monday of the week containing `iso` (Mon=start, Sun=end) */
export function getWeekMondayIso(iso: string): string {
  const dt = parseIso(iso);
  const dow = dt.getDay(); // 0=Sun..6=Sat
  const diff = dow === 0 ? -6 : 1 - dow;
  dt.setDate(dt.getDate() + diff);
  return toIso(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

export function getMonthDays(year: number, monthIndex: number): DayInfo[] {
  const total = new Date(year, monthIndex + 1, 0).getDate();
  const days: DayInfo[] = [];
  for (let d = 1; d <= total; d++) {
    const dt = new Date(year, monthIndex, d);
    const dow = dt.getDay();
    const iso = toIso(year, monthIndex, d);
    days.push({
      iso,
      dayOfMonth: d,
      dow,
      dowLabel: DOW_SHORT[dow],
      shortLabel: `${d}-${MONTH_SHORT[monthIndex]}`,
      isWeekend: dow === 0 || dow === 6,
      isSaturday: dow === 6,
      isSunday: dow === 0,
      weekMonIso: getWeekMondayIso(iso),
    });
  }
  return days;
}

/**
 * Returns the days of the month, and if the month ends mid-week (not Sunday),
 * extends through the coming Sunday so the final week is complete for continuity.
 */
export function getExtendedMonthDays(year: number, monthIndex: number): DayInfo[] {
  const days = getMonthDays(year, monthIndex);
  if (days.length === 0) return days;
  let last = days[days.length - 1];
  let guard = 0;
  while (last.dow !== 0 && guard < 6) {
    const nextIso = addDaysIso(last.iso, 1);
    const dt = parseIso(nextIso);
    const dow = dt.getDay();
    const nextDay: DayInfo = {
      iso: nextIso,
      dayOfMonth: dt.getDate(),
      dow,
      dowLabel: DOW_SHORT[dow],
      shortLabel: `${dt.getDate()}-${MONTH_SHORT[dt.getMonth()]}`,
      isWeekend: dow === 0 || dow === 6,
      isSaturday: dow === 6,
      isSunday: dow === 0,
      weekMonIso: getWeekMondayIso(nextIso),
      isOverflow: true,
    };
    days.push(nextDay);
    last = nextDay;
    guard++;
  }
  return days;
}

export function buildWeekendsForMonth(year: number, monthIndex: number): WeekendConfig[] {
  const days = getExtendedMonthDays(year, monthIndex);
  const weekends: WeekendConfig[] = [];
  const seen = new Set<string>();

  const pushWeekend = (satIso: string, sunIso: string) => {
    if (seen.has(satIso)) return;
    seen.add(satIso);
    const satDt = parseIso(satIso);
    const sunDt = parseIso(sunIso);
    const label =
      satDt.getMonth() === sunDt.getMonth()
        ? `${MONTH_SHORT[satDt.getMonth()]} ${satDt.getDate()}–${sunDt.getDate()}`
        : `${MONTH_SHORT[satDt.getMonth()]} ${satDt.getDate()}–${MONTH_SHORT[sunDt.getMonth()]} ${sunDt.getDate()}`;
    weekends.push({
      id: satIso,
      label,
      satDate: satIso,
      sunDate: sunIso,
      weekMonDate: getWeekMondayIso(satIso),
      mode: 'reduced', // Default: 3 people (IM, IA, Gen)
      enableStandby: true, // Default standby ON for 3-person weekend
    });
  };

  if (days[0]?.isSunday) {
    pushWeekend(addDaysIso(days[0].iso, -1), days[0].iso);
  }

  for (const day of days) {
    if (day.isSaturday) {
      pushWeekend(day.iso, addDaysIso(day.iso, 1));
    }
  }
  return weekends;
}

export function formatShortDate(iso: string): string {
  const dt = parseIso(iso);
  return `${dt.getDate()}-${MONTH_SHORT[dt.getMonth()]}`;
}

export function expandDateRange(startIso: string, endIso: string): string[] {
  if (!startIso) return [];
  if (!endIso || endIso < startIso) return [startIso];
  const result: string[] = [];
  let cur = startIso;
  let guard = 0;
  while (cur <= endIso && guard < 62) {
    result.push(cur);
    cur = addDaysIso(cur, 1);
    guard++;
  }
  return result;
}
