import type { LeaveRequest, MonthRecord, TeamMember } from '../types';
import { buildWeekendsForMonth, getExtendedMonthDays, getMonthDays } from './dateUtils';
import { computeMemberStats } from '../engine/stats';

export class RotaValidationError extends Error {}
export class RotaCreditError extends RotaValidationError {}

function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new RotaValidationError(message);
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function name(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && !(value in Object.prototype);
}
function date(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}
function timestamp(value: unknown) {
  return typeof value === 'string' && date(value.slice(0,10)) && Number.isFinite(Date.parse(value));
}
const roles = new Set(['Lead','SME','Mid','Junior','Sub Junior','New Joinee']);
const codes = new Set(['','IM','IA','SLM','SLA','IML','IAL','Gen','Weekend','CO','CL','FL','SL','H','STANDBY']);
const leaveTypes = new Set(['CL','FL','SL','CO','Redeem Pending CO','Mixed (Auto)','Holiday Off (H)']);

function rosterIds(roster: TeamMember[]) {
  const ids = new Set<string>();
  ensure(Array.isArray(roster), 'A roster is required.');
  for (const m of roster) {
    ensure(m && name(m.id) && !ids.has(m.id) && name(m.name) && name(m.location) && roles.has(m.role),
      'A roster entry is invalid or has a duplicate ID.');
    ids.add(m.id);
  }
  return ids;
}

// Explicit requests reserve opening credits before Mixed (Auto) uses any remainder.
export function requestedCredits(requests: LeaveRequest[], member: TeamMember, holidays: Record<string,string[]>) {
  return requests.filter(r => r.memberId === member.id).flatMap(r => r.dates.filter(d => {
    const dow = new Date(d).getUTCDay();
    return dow !== 6 && dow !== 0 && !holidays[member.location]?.includes(d) &&
      (r.type === 'Redeem Pending CO' || (r.type === 'Holiday Off (H)' && r.holidayRefDate && r.holidayRefDate !== d));
  }));
}

export function validateMonth(key: string, r: MonthRecord, roster: TeamMember[]) {
  const bad = 'Invalid rota for ' + key + '. ';
  ensure(r && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(key) && r.monthKey === key &&
    r.year === Number(key.slice(0,4)) && r.monthIndex === Number(key.slice(5))-1, bad+'Check year and month.');
  ensure(object(r.grid) && object(r.holidays) && Array.isArray(r.weekends) && Array.isArray(r.leaveRequests)
    && typeof r.hasGenerated === 'boolean' && (r.isPublished === undefined || typeof r.isPublished === 'boolean')
    && (!r.isPublished || r.hasGenerated), bad+'Check the grid, inputs and publication state.');
  for (const n of [r.morningHeadcount,r.afternoonHeadcount]) {
    ensure(n === undefined || (Number.isInteger(n) && n > 0), bad+'Check headcounts.');
  }
  for (const t of [r.updatedAt,r.publishedAt,r.firstPublishedAt]) ensure(t === undefined || timestamp(t), bad+'Check timestamps.');
  for (const v of [r.publishedBy,r.firstPublishedBy,r.seedSource]) ensure(v === undefined || typeof v === 'string', bad+'Check attribution.');
  const override = r.manualSaveOverride;
  if (override !== undefined) ensure(object(override) && typeof override.reason === 'string' &&
    override.reason.trim().length >= 3 && override.reason.length <= 500 && timestamp(override.acknowledgedAt) &&
    name(override.acknowledgedBy) && Array.isArray(override.creditIssueKeys) && override.creditIssueKeys.length <= 1000 &&
    override.creditIssueKeys.every(k => typeof k === 'string' && k.length <= 2000) &&
    Array.isArray(override.coverageDates) && override.coverageDates.every(date), bad+'Invalid manual save acknowledgement.');
  const ids = rosterIds(r.rosterSnapshot ?? roster);
  const days = new Set(getExtendedMonthDays(r.year,r.monthIndex).map(d => d.iso));
  for (const [id,row] of Object.entries(r.grid)) {
    ensure(ids.has(id) && object(row), bad+'Unknown member or invalid grid row.');
    for (const [iso,cell] of Object.entries(row)) ensure(days.has(iso) && codes.has(cell), bad+'Invalid shift or date.');
  }
  for (const [city,dates] of Object.entries(r.holidays)) {
    ensure(name(city) && Array.isArray(dates) && dates.every(date), bad+'Invalid holidays.');
  }
  const seen = new Set<string>();
  const occupied = new Set<string>();
  for (const req of r.leaveRequests) {
    ensure(req && name(req.id) && !seen.has(req.id) && ids.has(req.memberId) && leaveTypes.has(req.type) &&
      Array.isArray(req.dates) && req.dates.length && (req.note === undefined || typeof req.note === 'string') &&
      (req.holidayRefDate === undefined || date(req.holidayRefDate)), bad+'Invalid leave request.');
    seen.add(req.id);
    for (const d of req.dates) {
      const cell = req.memberId+'|'+d;
      ensure(days.has(d) && !occupied.has(cell), bad+'Invalid or overlapping leave dates.');
      occupied.add(cell);
    }
  }
  const weekends = new Map(buildWeekendsForMonth(r.year,r.monthIndex).map(w => [w.id,w]));
  for (const w of r.weekends) {
    const src = weekends.get(w?.id);
    ensure(src && src.satDate === w.satDate && src.sunDate === w.sunDate && src.weekMonDate === w.weekMonDate &&
      ['minimal','normal','reduced'].includes(w.mode) && typeof w.enableStandby === 'boolean' && typeof w.label === 'string',
      bad+'Invalid weekend configuration.');
    weekends.delete(w.id);
  }
  const m = r.metadata;
  if (m === null) return;
  ensure(m && timestamp(m.generatedAt) && Array.isArray(m.warnings) && m.warnings.every(w =>
    w && typeof w.dateIso === 'string' && typeof w.message === 'string' && ['error','warning','info'].includes(w.severity)),
    bad+'Invalid generation metadata.');
  for (const [kind,cells] of Object.entries({worked:m.holidayWorkedCells, redeemed:m.redeemedCOCells, refs:m.holidayRefCells ?? {}})) {
    ensure(object(cells), bad+'Invalid credit metadata.');
    for (const [id,row] of Object.entries(cells)) {
      ensure(ids.has(id) && object(row), bad+'Invalid credit member.');
      for (const [d,val] of Object.entries(row)) {
        ensure(days.has(d) && (kind === 'refs' ? date(val) : typeof val === 'boolean'),bad+'Invalid credit date or value.');
        if (kind === 'redeemed' && val) ensure(['CO','H'].includes(r.grid[id]?.[d]),bad+'Redemption does not match grid.');
      }
    }
  }
  ensure(object(m.deferredWeekendPendingCO ?? {}),bad+'Invalid deferred credits.');
  for (const [id,n] of Object.entries(m.deferredWeekendPendingCO ?? {})) {
    ensure(ids.has(id) && Number.isInteger(n) && n >= 0 && n <= 12,bad+'Invalid deferred credit.');
  }
}

export interface CreditIssue { key: string; message: string }

/** Find new credit deficits, including effects on later saved months. */
export function findCreditIssues(
  roster: TeamMember[],
  months: Record<string, MonthRecord>,
  from = '',
  skipAckForKey = ''
): CreditIssue[] {
  const acknowledged = new Set(Object.values(months).flatMap(r => r.manualSaveOverride?.creditIssueKeys ?? []));
  const issues: CreditIssue[] = [];
  const add = (parts: unknown[], message: string) => {
    const key = JSON.stringify(parts);
    const ignoreAck = Boolean(skipAckForKey && parts[0] === skipAckForKey);
    if (ignoreAck || !acknowledged.has(key)) issues.push({ key, message });
  };
  const balances = new Map<string, number>();
  for (const key of Object.keys(months).sort()) {
    const r = months[key];
    const members = r.rosterSnapshot ?? roster;
    if (key >= from) for (const m of members) {
      const dates = requestedCredits(r.leaveRequests ?? [], m, r.holidays ?? {});
      const available = Math.max(0, balances.get(m.id) ?? 0);
      if (dates.length > available) add([key, m.id, 'requests', dates, available],
        m.name + ' has ' + available + ' opening CO credits for ' + dates.join(', ') + '.');
    }
    if (!r.hasGenerated) continue;
    const stats = computeMemberStats(members, getMonthDays(r.year, r.monthIndex), r.grid, r.holidays ?? {}, r.metadata);
    for (const stat of stats) {
      const opening = balances.get(stat.memberId) ?? 0;
      const balance = opening + stat.monthNetPendingCO;
      if (key >= from && balance < Math.min(0, opening)) add([key, stat.memberId, 'balance', balance],
        stat.name + ' has insufficient CO credit in ' + key + '.');
      balances.set(stat.memberId, balance);
    }
  }
  return issues;
}

export function validateCredits(roster: TeamMember[], months: Record<string, MonthRecord>, from = '') {
  const issue = findCreditIssues(roster, months, from)[0];
  if (issue) throw new RotaCreditError(issue.message);
}

type Schedule = { roster: TeamMember[]; months: Record<string,MonthRecord> };
export function validateBackup<T>(data: T): asserts data is T & Schedule {
  ensure(object(data) && Array.isArray(data.roster) && object(data.months), 'Expected a roster and months.');
  ensure(data.version === undefined || data.version === 2, 'Only version 2 or unversioned legacy rota backups are supported.');
  ensure(data.teamId === undefined || name(data.teamId), 'Invalid source team.');
  ensure(data.exportedAt === undefined || timestamp(data.exportedAt), 'Invalid export date.');
  const {roster,months} = data as unknown as Schedule;
  rosterIds(roster);
  for (const [key,r] of Object.entries(months)) validateMonth(key,r,roster);
  validateCredits(roster,months);
}
