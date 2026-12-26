import { SEED_ROSTER } from '../constants';
import {
  AccessConfig,
  AdminUser,
  AuditEntry,
  MonthRecord,
  TeamMember,
} from '../types';
import { pad2 } from './dateUtils';

const KEYS = {
  roster: 'dba_rota_roster_v3',
  months: 'dba_rota_months_v10',
  access: 'dba_rota_access_v3',
  audit: 'dba_rota_audit_v2',
};

export function toMonthKey(year: number, monthIndex: number): string {
  return `${year}-${pad2(monthIndex + 1)}`;
}

export const DEFAULT_ACCESS_CONFIG: AccessConfig = {
  admins: [
    {
      id: 'admin-sandeep',
      name: 'Sandeep',
      pin: '2026',
      role: 'admin',
      memberId: 'm-3',
    },
  ],
  requests: [],
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadRoster(): TeamMember[] {
  const data = safeRead<TeamMember[] | null>(KEYS.roster, null);
  if (Array.isArray(data) && data.length > 0) return data;
  // Migrate from v2 while applying the updated default DBA display order
  const prevV2 = safeRead<TeamMember[] | null>('dba_rota_roster_v2', null);
  if (Array.isArray(prevV2) && prevV2.length > 0) {
    const byId = new Map(prevV2.map((m) => [m.id, m]));
    const seedOrderSet = new Set(SEED_ROSTER.map((m) => m.id));
    const orderedSeed = SEED_ROSTER.map((s) => byId.get(s.id) ?? { ...s });
    const extras = prevV2.filter((m) => !seedOrderSet.has(m.id));
    return [...orderedSeed, ...extras];
  }
  return SEED_ROSTER.map((m) => ({ ...m }));
}

export function saveRoster(roster: TeamMember[]): void {
  safeWrite(KEYS.roster, roster);
}

export function loadMonthRecords(): Record<string, MonthRecord> {
  const current = safeRead<Record<string, MonthRecord> | null>(KEYS.months, null);
  if (current && Object.keys(current).length > 0) return current;
  const prev =
    safeRead<Record<string, MonthRecord> | null>('dba_rota_months_v9', null) ??
    safeRead<Record<string, MonthRecord> | null>('dba_rota_months_v8', null) ??
    safeRead<Record<string, MonthRecord> | null>('dba_rota_months_v7', null) ??
    safeRead<Record<string, MonthRecord> | null>('dba_rota_months_v6', null) ??
    safeRead<Record<string, MonthRecord> | null>('dba_rota_months_v5', null) ??
    safeRead<Record<string, MonthRecord> | null>('dba_rota_months_v4', null) ??
    safeRead<Record<string, MonthRecord> | null>('dba_rota_months_v3', null);
  if (prev && Object.keys(prev).length > 0) {
    return prev;
  }
  return {};
}

export function saveMonthRecords(records: Record<string, MonthRecord>): void {
  safeWrite(KEYS.months, records);
}

export function normalizeAccessConfig(raw: Partial<AccessConfig> | null | undefined): AccessConfig {
  const adminsRaw = Array.isArray(raw?.admins) ? raw.admins : [];
  const defaultSandeep = DEFAULT_ACCESS_CONFIG.admins[0];
  let hasSandeep = false;
  const normalizedAdmins: AdminUser[] = adminsRaw
    .filter((a) => a && typeof a.id === 'string' && typeof a.name === 'string')
    .map((a) => {
      const isSandeep = a.id === defaultSandeep.id || a.name.trim().toLowerCase() === 'sandeep';
      if (isSandeep) hasSandeep = true;
      return {
        ...a,
        role: (isSandeep ? 'admin' : 'editor') as 'admin' | 'editor',
        memberId: isSandeep ? 'm-3' : a.memberId,
      };
    });
  if (!hasSandeep) {
    normalizedAdmins.unshift({ ...defaultSandeep });
  }
  normalizedAdmins.sort((a, b) => (a.role === 'admin' ? -1 : b.role === 'admin' ? 1 : 0));
  const requests = Array.isArray(raw?.requests) ? raw.requests : [];
  return { admins: normalizedAdmins, requests };
}

export function loadAccessConfig(): AccessConfig {
  const data = safeRead<AccessConfig | null>(KEYS.access, null);
  if (data && Array.isArray(data.admins) && data.admins.length > 0) {
    return normalizeAccessConfig(data);
  }
  return {
    admins: DEFAULT_ACCESS_CONFIG.admins.map((a) => ({ ...a })),
    requests: [],
  };
}

export function saveAccessConfig(config: AccessConfig): void {
  safeWrite(KEYS.access, normalizeAccessConfig(config));
}

export function loadAuditLog(): AuditEntry[] {
  const data = safeRead<AuditEntry[]>(KEYS.audit, []);
  return Array.isArray(data) ? data : [];
}

export function saveAuditLog(entries: AuditEntry[]): void {
  // Keep latest 300 entries for comprehensive publish & post-publish audit history
  safeWrite(KEYS.audit, entries.slice(0, 300));
}
