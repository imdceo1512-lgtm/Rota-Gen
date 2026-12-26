import {
  AccessConfig,
  AdminUser,
  AuditCategory,
  AuditEntry,
  EditAccessRequest,
  MonthRecord,
  TeamMember,
} from '../types';

export const CLOUD_API_BASE =
  (import.meta.env.VITE_ROTA_API_URL as string | undefined)?.replace(/\/$/, '') ||
  'https://rota-gen-api.imdceo1512.workers.dev';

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
  roster: TeamMember[];
  months: Record<string, MonthRecord>;
  accessConfig: AccessConfig;
  auditLog: AuditEntry[];
}

export function loadSessionToken(): string | null {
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
  } catch {
    // Ignore storage errors gracefully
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
  const res = await fetch(`${CLOUD_API_BASE}${path}`, {
    method: opts?.method ?? 'GET',
    headers,
    body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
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

export async function fetchCloudState(): Promise<CloudStateResponse> {
  return apiRequest<CloudStateResponse>('/api/state');
}

export async function bootstrapCloudState(
  roster: TeamMember[],
  months: Record<string, MonthRecord>
): Promise<void> {
  await apiRequest('/api/bootstrap', {
    method: 'POST',
    body: { roster, months },
    skipAuth: true,
  });
}

export async function cloudLogin(
  userIdOrName: { userId?: string; name?: string },
  pin: string
): Promise<{ token: string; user: AdminUser }> {
  return apiRequest<{ token: string; user: AdminUser }>('/api/auth/login', {
    method: 'POST',
    body: { ...userIdOrName, pin },
    skipAuth: true,
  });
}

export async function cloudRequestEditAccess(
  req: Omit<EditAccessRequest, 'id' | 'status' | 'requestedAt'> & { monthKey?: string }
): Promise<{ ok: boolean; id: string }> {
  return apiRequest('/api/access/request', {
    method: 'POST',
    body: req,
    skipAuth: true,
  });
}

export async function cloudApproveAccessRequest(
  requestId: string,
  monthKey: string
): Promise<void> {
  await apiRequest('/api/access/approve', {
    method: 'POST',
    body: { requestId, monthKey },
  });
}

export async function cloudRejectAccessRequest(
  requestId: string,
  monthKey: string
): Promise<void> {
  await apiRequest('/api/access/reject', {
    method: 'POST',
    body: { requestId, monthKey },
  });
}

export async function cloudGrantEditor(
  name: string,
  pin: string,
  memberId: string | undefined,
  monthKey: string
): Promise<void> {
  await apiRequest('/api/access/grant', {
    method: 'POST',
    body: { name, pin, memberId, monthKey },
  });
}

export async function cloudRevokeEditor(userId: string, monthKey: string): Promise<void> {
  await apiRequest('/api/access/revoke', {
    method: 'POST',
    body: { userId, monthKey },
  });
}

export async function cloudResetEditorPin(
  userId: string,
  newPin: string,
  monthKey: string
): Promise<void> {
  await apiRequest('/api/access/reset-pin', {
    method: 'POST',
    body: { userId, newPin, monthKey },
  });
}

export async function cloudChangeOwnPassword(
  currentPin: string,
  nextPin: string,
  monthKey: string
): Promise<void> {
  await apiRequest('/api/access/password', {
    method: 'POST',
    body: { currentPin, nextPin, monthKey },
  });
}

export async function cloudSaveRoster(roster: TeamMember[], monthKey: string): Promise<void> {
  await apiRequest('/api/roster', {
    method: 'PUT',
    body: { roster, monthKey },
  });
}

export async function cloudSaveMonth(
  monthKey: string,
  record: MonthRecord,
  audit?: CloudAuditInput
): Promise<void> {
  await apiRequest(`/api/months/${encodeURIComponent(monthKey)}`, {
    method: 'PUT',
    body: { record, audit },
  });
}

export async function cloudDeleteMonth(monthKey: string): Promise<void> {
  await apiRequest(`/api/months/${encodeURIComponent(monthKey)}`, {
    method: 'DELETE',
  });
}

export async function cloudImportBackup(
  roster: TeamMember[],
  months: Record<string, MonthRecord>
): Promise<void> {
  await apiRequest('/api/backup/import', {
    method: 'POST',
    body: { roster, months },
  });
}
