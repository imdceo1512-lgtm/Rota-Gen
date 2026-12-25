import { DEC_2026_PHOTO_SEED_VERSION } from '../data/december2026Seed';
import { SEED_ROSTER } from '../constants';
import {
  AccessConfig,
  AuditEntry,
  MonthRecord,
  TeamMember,
} from '../types';
import { pad2 } from './dateUtils';

const KEYS = {
  roster: 'dba_rota_roster_v3',
  months: 'dba_rota_months_v9',
  access: 'dba_rota_access_v2',
  audit: 'dba_rota_audit_v2',
};

export function toMonthKey(year: number, monthIndex: number): string {
  return `${year}-${pad2(monthIndex + 1)}`;
}

export const DEFAULT_ACCESS_CONFIG: AccessConfig = {
  admins: [
    { id: 'admin-1', name: 'Hari', pin: '2026' },
    { id: 'admin-2', name: 'Niveththa', pin: '2026' },
  ],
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

export function isPhotoSeededDecRecord(rec: MonthRecord | undefined | null): boolean {
  if (!rec) return false;
  return (
    rec.seedSource === DEC_2026_PHOTO_SEED_VERSION ||
    Boolean(rec.publishedBy?.includes('Dec 2026 Seed')) ||
    Boolean(rec.publishedBy?.includes('Imported Dec 2026'))
  );
}

export function loadMonthRecords(): Record<string, MonthRecord> {
  const current = safeRead<Record<string, MonthRecord> | null>(KEYS.months, null);
  if (current && Object.keys(current).length > 0) return current;
  const prev =
    safeRead<Record<string, MonthRecord> | null>('dba_rota_months_v8', null) ??
    safeRead<Record<string, MonthRecord> | null>('dba_rota_months_v7', null) ??
    safeRead<Record<string, MonthRecord> | null>('dba_rota_months_v6', null) ??
    safeRead<Record<string, MonthRecord> | null>('dba_rota_months_v5', null) ??
    safeRead<Record<string, MonthRecord> | null>('dba_rota_months_v4', null) ??
    safeRead<Record<string, MonthRecord> | null>('dba_rota_months_v3', null);
  if (prev && Object.keys(prev).length > 0) {
    const hasPhotoDec = isPhotoSeededDecRecord(prev['2026-12']);
    const preserved: Record<string, MonthRecord> = {};
    for (const [k, rec] of Object.entries(prev)) {
      if (k === '2026-12' && !hasPhotoDec) continue;
      // Rebuild unpublished Jan 2027 automatically when upgrading Dec 2026 from generated -> photo seed
      if (k === '2027-01' && !hasPhotoDec && !rec.isPublished) continue;
      preserved[k] = rec;
    }
    return preserved;
  }
  return {};
}

export function saveMonthRecords(records: Record<string, MonthRecord>): void {
  safeWrite(KEYS.months, records);
}

export function loadAccessConfig(): AccessConfig {
  const data = safeRead<AccessConfig | null>(KEYS.access, null);
  if (data && Array.isArray(data.admins) && data.admins.length > 0) {
    return { admins: data.admins };
  }
  return DEFAULT_ACCESS_CONFIG;
}

export function saveAccessConfig(config: AccessConfig): void {
  safeWrite(KEYS.access, { admins: config.admins });
}

export function loadAuditLog(): AuditEntry[] {
  const data = safeRead<AuditEntry[]>(KEYS.audit, []);
  return Array.isArray(data) ? data : [];
}

export function saveAuditLog(entries: AuditEntry[]): void {
  // Keep latest 150 entries
  safeWrite(KEYS.audit, entries.slice(0, 150));
}
