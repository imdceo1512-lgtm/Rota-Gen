import { DEFAULT_TEAM_CONFIG, DEFAULT_TEAM_ID, SEED_ROSTER } from '../constants';
import {
  AccessConfig,
  AdminUser,
  AuditEntry,
  MonthRecord,
  TeamConfig,
  TeamMember,
} from '../types';
import { pad2 } from './dateUtils';

const KEYS = {
  teams: 'dba_rota_teams_v1',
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
      pin: '',
      role: 'super_admin',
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

function teamStorageKey(base: string, teamId: string): string {
  return teamId === DEFAULT_TEAM_ID ? base : `${base}__${teamId}`;
}

export function loadTeamsConfig(): TeamConfig[] {
  const saved = safeRead<TeamConfig[] | null>(KEYS.teams, null);
  if (Array.isArray(saved) && saved.length > 0) {
    return saved.map((t) => ({
      ...t,
      defaultMorningHeadcount:
        typeof t.defaultMorningHeadcount === 'number' && t.defaultMorningHeadcount >= 1
          ? t.defaultMorningHeadcount
          : 2,
      defaultAfternoonHeadcount:
        typeof t.defaultAfternoonHeadcount === 'number' && t.defaultAfternoonHeadcount >= 1
          ? t.defaultAfternoonHeadcount
          : 4,
    }));
  }
  return [{ ...DEFAULT_TEAM_CONFIG }];
}

export function saveTeamsConfig(teams: TeamConfig[]): void {
  if (teams.length > 0) {
    safeWrite(KEYS.teams, teams);
  }
}

export function loadRoster(teamId: string = DEFAULT_TEAM_ID): TeamMember[] {
  const key = teamStorageKey(KEYS.roster, teamId);
  const data = safeRead<TeamMember[] | null>(key, null);
  if (Array.isArray(data) && data.length > 0) return data;
  if (teamId === DEFAULT_TEAM_ID) {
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
  return [];
}

export function saveRoster(roster: TeamMember[], teamId: string = DEFAULT_TEAM_ID): void {
  safeWrite(teamStorageKey(KEYS.roster, teamId), roster);
}

export function loadMonthRecords(teamId: string = DEFAULT_TEAM_ID): Record<string, MonthRecord> {
  const key = teamStorageKey(KEYS.months, teamId);
  const current = safeRead<Record<string, MonthRecord> | null>(key, null);
  if (current && Object.keys(current).length > 0) return current;
  if (teamId === DEFAULT_TEAM_ID) {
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
  }
  return {};
}

export function saveMonthRecords(
  records: Record<string, MonthRecord>,
  teamId: string = DEFAULT_TEAM_ID
): void {
  safeWrite(teamStorageKey(KEYS.months, teamId), records);
}

export function normalizeAccessConfig(raw: Partial<AccessConfig> | null | undefined): AccessConfig {
  const adminsRaw = Array.isArray(raw?.admins) ? raw.admins : [];
  const defaultSandeep = DEFAULT_ACCESS_CONFIG.admins[0];
  let hasSuper = false;
  const normalizedAdmins: AdminUser[] = adminsRaw
    .filter((a) => a && typeof a.id === 'string' && typeof a.name === 'string')
    .map((a) => {
      const isSuper =
        a.role === 'super_admin' ||
        a.id === defaultSandeep.id ||
        a.name.trim().toLowerCase() === 'sandeep';
      if (isSuper) hasSuper = true;
      const normalizedRole: AdminUser['role'] = isSuper
        ? 'super_admin'
        : a.role === 'admin'
        ? 'admin'
        : 'editor';
      return {
        ...a,
        role: normalizedRole,
        teamId: isSuper ? undefined : a.teamId,
        memberId: isSuper ? 'm-3' : a.memberId,
      };
    });
  if (!hasSuper) {
    normalizedAdmins.unshift({ ...defaultSandeep });
  }
  const roleRank = (role?: AdminUser['role']) =>
    role === 'super_admin' ? 0 : role === 'admin' ? 1 : 2;
  normalizedAdmins.sort((a, b) => roleRank(a.role) - roleRank(b.role));
  const requests = Array.isArray(raw?.requests) ? raw.requests : [];
  return { admins: normalizedAdmins, requests };
}

export function loadAccessConfig(teamId: string = DEFAULT_TEAM_ID): AccessConfig {
  const key = teamStorageKey(KEYS.access, teamId);
  const data = safeRead<AccessConfig | null>(key, null);
  if (data && Array.isArray(data.admins) && data.admins.length > 0) {
    return normalizeAccessConfig(data);
  }
  return {
    admins: DEFAULT_ACCESS_CONFIG.admins.map((a) => ({ ...a })),
    requests: [],
  };
}

export function saveAccessConfig(
  config: AccessConfig,
  teamId: string = DEFAULT_TEAM_ID
): void {
  safeWrite(teamStorageKey(KEYS.access, teamId), normalizeAccessConfig(config));
}

export function loadAuditLog(teamId: string = DEFAULT_TEAM_ID): AuditEntry[] {
  const key = teamStorageKey(KEYS.audit, teamId);
  const data = safeRead<AuditEntry[]>(key, []);
  return Array.isArray(data) ? data : [];
}

export function saveAuditLog(entries: AuditEntry[], teamId: string = DEFAULT_TEAM_ID): void {
  safeWrite(teamStorageKey(KEYS.audit, teamId), entries.slice(0, 300));
}
