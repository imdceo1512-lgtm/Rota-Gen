import {
  AccessConfig,
  AdminUser,
  AuditCategory,
  AuditEntry,
  EditAccessRequest,
  MonthRecord,
  TeamConfig,
  TeamMember,
  WeekendMode,
} from '../types';

// Both development and a built preview on this PC must stay off the live Worker.
const configuredApi = (import.meta.env.VITE_ROTA_API_URL as string | undefined)?.replace(/\/$/, '');
const localQA = import.meta.env.DEV || ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
export const CLOUD_API_BASE = localQA
  ? (configuredApi && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(configuredApi) ? configuredApi : '')
  : configuredApi || 'https://rota-gen-api.imdceo1512.workers.dev';

const SESSION_TOKEN_KEY = 'dba_rota_session_token_v1';

export interface CloudAuditInput {
  action: string;
  monthKey: string;
  category?: AuditCategory;
  isPostPublish?: boolean;
  details?: string[];
}

export interface CloudStateResponse {
  sessionUser: AdminUser | null;
  teams: TeamConfig[];
  activeTeam: TeamConfig;
  roster: TeamMember[];
  months: Record<string, MonthRecord>;
  accessConfig: AccessConfig;
  auditLog: AuditEntry[];
}

let volatileToken: string | null | undefined;
export function loadSessionToken(): string | null {
  if (volatileToken !== undefined) return volatileToken;
  try {
    return localStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function saveSessionToken(token: string | null): void {
  try {
    if (!token) {
      localStorage.removeItem(SESSION_TOKEN_KEY);
    } else {
      localStorage.setItem(SESSION_TOKEN_KEY, token);
    }
    volatileToken = undefined;
  } catch {
    volatileToken = token;
    return;
  }
}

async function apiRequest<T>(
  path: string,
  opts?: { method?: string; body?: unknown; skipAuth?: boolean }
): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (!opts?.skipAuth) {
    const token = loadSessionToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }
  // Bound both the connection and the response body so a stalled request cannot
  // indefinitely block the save queue. A timed-out write is never replayed here.
  const controller = new AbortController();
  const readOnly = !opts?.method || opts.method === 'GET';
  const timer = setTimeout(() => controller.abort(), readOnly ? 20_000 : 45_000);
  let res: Response;
  let payload: unknown = null;
  try {
    res = await fetch(`${CLOUD_API_BASE}${path}`, {
      method: opts?.method ?? 'GET',
      headers,
      body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });
    if (res.status !== 204) {
      try {
        payload = await res.json();
      } catch (error) {
        if (controller.signal.aborted || res.ok) throw error;
      }
    }
  } catch (error) {
    if (!controller.signal.aborted) throw error;
    throw new Error(readOnly
      ? 'The server took too long to respond. Check your connection and sync again.'
      : 'The server has not confirmed this change. Check the saved rota before retrying.');
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const errMsg =
      (payload && typeof payload === 'object' && 'error' in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed (${res.status})`) || `Request failed (${res.status})`;
    const err = new Error(errMsg) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return payload as T;
}

function teamQuery(teamSlugOrId?: string): string {
  return teamSlugOrId ? `?team=${encodeURIComponent(teamSlugOrId)}` : '';
}

export async function fetchCloudState(teamSlugOrId?: string): Promise<CloudStateResponse> {
  return apiRequest<CloudStateResponse>(`/api/state${teamQuery(teamSlugOrId)}`);
}


export async function cloudLogin(
  userIdOrName: { userId?: string; name?: string; teamId?: string },
  pin: string,
  nextPin?: string
): Promise<{ token: string; user: AdminUser }> {
  return apiRequest<{ token: string; user: AdminUser }>('/api/auth/login', {
    method: 'POST',
    body: { ...userIdOrName, pin, nextPin },
    skipAuth: true,
  });
}

export async function cloudLogout(): Promise<void> {
  if (!loadSessionToken()) return;
  await apiRequest('/api/auth/logout', { method: 'POST' });
}

export async function cloudRequestEditAccess(
  req: Omit<EditAccessRequest, 'id' | 'status' | 'requestedAt'> & { monthKey?: string; teamId?: string }
): Promise<{ ok: boolean; id: string }> {
  return apiRequest(`/api/access/request${teamQuery(req.teamId)}`, {
    method: 'POST',
    body: req,
    skipAuth: true,
  });
}

export async function cloudApproveAccessRequest(
  requestId: string,
  monthKey: string,
  teamId?: string
): Promise<void> {
  await apiRequest(`/api/access/approve${teamQuery(teamId)}`, {
    method: 'POST',
    body: { teamId, requestId, monthKey },
  });
}

export async function cloudRejectAccessRequest(
  requestId: string,
  monthKey: string,
  teamId?: string
): Promise<void> {
  await apiRequest(`/api/access/reject${teamQuery(teamId)}`, {
    method: 'POST',
    body: { teamId, requestId, monthKey },
  });
}

export async function cloudGrantEditor(
  name: string,
  pin: string,
  memberId: string | undefined,
  monthKey: string,
  teamId?: string
): Promise<void> {
  await apiRequest(`/api/access/grant${teamQuery(teamId)}`, {
    method: 'POST',
    body: { teamId, name, pin, memberId, monthKey },
  });
}

export async function cloudRevokeEditor(
  userId: string,
  monthKey: string,
  teamId?: string
): Promise<void> {
  await apiRequest(`/api/access/revoke${teamQuery(teamId)}`, {
    method: 'POST',
    body: { teamId, userId, monthKey },
  });
}

export async function cloudResetEditorPin(
  userId: string,
  newPin: string,
  monthKey: string,
  teamId?: string
): Promise<void> {
  await apiRequest(`/api/access/reset-pin${teamQuery(teamId)}`, {
    method: 'POST',
    body: { teamId, userId, newPin, monthKey },
  });
}

export async function cloudChangeOwnPassword(
  currentPin: string,
  nextPin: string,
  monthKey: string,
  teamId?: string
): Promise<void> {
  const res = await apiRequest<{ ok: boolean; token?: string }>(`/api/access/password${teamQuery(teamId)}`, {
    method: 'POST',
    body: { teamId, currentPin, nextPin, monthKey },
  });
  if (res.token) {
    saveSessionToken(res.token);
  }
}

export async function cloudSaveRoster(
  roster: TeamMember[],
  monthKey: string,
  teamId?: string
): Promise<void> {
  await apiRequest(`/api/roster${teamQuery(teamId)}`, {
    method: 'PUT',
    body: { teamId, roster, monthKey },
  });
}

export async function cloudSaveMonth(
  monthKey: string,
  record: MonthRecord,
  audit?: CloudAuditInput,
  teamId?: string,
  expectedUpdatedAt?: string,
  acknowledgeCoverage = false,
  manualSaveReason?: string,
  expectedAdjacent?: Record<string, string | null>
): Promise<{ ok: boolean; updatedAt: string; syncedMonths?: Record<string, { updatedAt: string }> }> {
  return apiRequest<{ ok: boolean; updatedAt: string; syncedMonths?: Record<string, { updatedAt: string }> }>(`/api/months/${encodeURIComponent(monthKey)}${teamQuery(teamId)}`, {
    method: 'PUT',
    body: { teamId, record, audit, expectedUpdatedAt, acknowledgeCoverage, manualSaveReason, expectedAdjacent },
  });
}

export async function cloudForceUnpublish(
  monthKey: string,
  pin: string,
  reason: string,
  teamId: string,
  expectedUpdatedAt: string
): Promise<{ ok: boolean; updatedAt: string }> {
  return apiRequest<{ ok: boolean; updatedAt: string }>(
    `/api/months/${encodeURIComponent(monthKey)}/unpublish${teamQuery(teamId)}`,
    {
      method: 'POST',
      body: { teamId, pin, reason, expectedUpdatedAt },
    }
  );
}

export async function cloudDeleteMonth(monthKey: string, teamId: string, revision: string): Promise<void> {
  await apiRequest(`/api/months/${encodeURIComponent(monthKey)}${teamQuery(teamId)}&revision=${encodeURIComponent(revision)}`, {
    method: 'DELETE',
  });
}

export async function cloudImportBackup(
  roster: TeamMember[],
  months: Record<string, MonthRecord>,
  teamId?: string
): Promise<void> {
  await apiRequest(`/api/backup/import${teamQuery(teamId)}`, {
    method: 'POST',
    body: { version: 2, teamId, roster, months },
  });
}

export async function cloudCreateTeam(input: {
  name: string;
  slug?: string;
  locations: string[];
  defaultMorningHeadcount?: number;
  defaultAfternoonHeadcount?: number;
  defaultWeekendMode?: WeekendMode;
  defaultStandby?: boolean;
  adminName?: string;
  adminPin?: string;
  makeDefault?: boolean;
}): Promise<{ ok: boolean; team: TeamConfig | null }> {
  return apiRequest('/api/teams', {
    method: 'POST',
    body: input,
  });
}

export async function cloudUpdateTeam(
  teamId: string,
  patch: {
    name?: string;
    locations?: string[];
    defaultMorningHeadcount?: number;
    defaultAfternoonHeadcount?: number;
    defaultWeekendMode?: WeekendMode;
    defaultStandby?: boolean;
    makeDefault?: boolean;
  }
): Promise<void> {
  await apiRequest(`/api/teams/${encodeURIComponent(teamId)}`, {
    method: 'PUT',
    body: patch,
  });
}

export async function cloudAssignTeamAdmin(
  teamId: string,
  input: { userId?: string; name?: string; pin?: string; memberId?: string }
): Promise<void> {
  await apiRequest(`/api/teams/${encodeURIComponent(teamId)}/assign-admin`, {
    method: 'POST',
    body: input,
  });
}

export async function cloudDeleteTeam(teamId: string): Promise<void> {
  await apiRequest(`/api/teams/${encodeURIComponent(teamId)}`, {
    method: 'DELETE',
  });
}

export interface CloudVersion { updated_at: string; saved_by: string | null }
export async function cloudListVersions(monthKey: string, teamId: string): Promise<CloudVersion[]> {
  const result = await apiRequest<{ versions: CloudVersion[] }>(`/api/months/${encodeURIComponent(monthKey)}/versions${teamQuery(teamId)}`);
  return result.versions;
}
export async function cloudDownloadVersion(monthKey: string, teamId: string, revision: string): Promise<MonthRecord> {
  const result = await apiRequest<{ record: MonthRecord }>(`/api/months/${encodeURIComponent(monthKey)}/versions/${encodeURIComponent(revision)}${teamQuery(teamId)}`);
  return result.record;
}
