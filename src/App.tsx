import { lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Building2,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  Cloud,
  CloudOff,
  Database,
  Eye,
  History,
  LayoutGrid,
  List,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { AccessModal } from './components/AccessModal';
import { DeferredSection } from './components/DeferredSection';
import { DayCardView } from './components/DayCardView';
import { CellSelectionToolbar } from './components/CellSelectionToolbar';
import { editRotaCells, toggleRotaCell, type RotaCellAddress } from './utils/rotaCellSelection';
import { assertRestoreTeam } from './utils/versionRestore';
import { applyWeekendSideOverride, reconcileOverrideCredits } from './utils/weekendOverride';
import { EmergencyUnpublishModal } from './components/EmergencyUnpublishModal';
import { ManualSaveWarningModal } from './components/ManualSaveWarningModal';
import { ExtremeOverrideModal } from './components/ExtremeOverrideModal';
import { RotaGridTable } from './components/RotaGridTable';
import { RotaRulesPanel } from './components/RotaRulesPanel';
import { ShiftLegend } from './components/ShiftLegend';
import { ViewerDashboard } from './components/ViewerDashboard';
import {
  DEFAULT_LOCATIONS,
  DEFAULT_TEAM_CONFIG,
  DEFAULT_TEAM_ID,
  MONTH_NAMES,
  createEmptyHolidayMap,
} from './constants';
import { validateCredits, validateMonth, requestedCredits, findCreditIssues } from './utils/validateBackup';
import { computeCarryOver } from './engine/carryOver';
import { generateRota } from './engine/scheduler';
import { planMonthSave, reviewMonthSave } from './engine/monthSave';
import {
  applyBoundaryCells,
  boundaryRangeLabel,
  hasBoundaryDifference,
  sharedBoundaryDates,
} from './engine/boundarySync';
import {
  canUseWeekendWeekdayRole,
  canWorkWeekend,
  adjacentMonth,
  isPreservedBoundaryWeekConflict,
  protectedEndBoundary,
  weekendWeekViolations,
} from './engine/weekendWeekRules';
import {
  computeDayCoverage,
  computeFairnessAlerts,
  computeFlagSummary,
  computeMemberStats,
  findUnbackedCOCells,
  reconcileWarningsWithGrid,
} from './engine/stats';
import {
  AccessConfig,
  AdminRole,
  AdminUser,
  AuditCategory,
  AuditEntry,
  EditAccessRequest,
  ExtremeOverrideProposal,
  FlagCategory,
  LeaveRequest,
  Location,
  MonthRecord,
  RotaGrid,
  RotaMetadata,
  ShiftCode,
  TeamConfig,
  TeamMember,
  WeekendConfig,
  WeekendMode,
} from './types';
import {
  addDaysIso,
  getWeekMondayIso,
  buildWeekendsForMonth,
  formatShortDate,
  getExtendedMonthDays,
  toIso,
} from './utils/dateUtils';
import {
  exportBackupJson,
  exportToCsv,
  exportToExcel,
  parseBackupJson,
} from './utils/exportUtils';
import {
  cloudApproveAccessRequest,
  cloudAssignTeamAdmin,
  cloudChangeOwnPassword,
  cloudCreateTeam,
  cloudDeleteMonth,
  cloudDeleteTeam,
  cloudForceUnpublish,
  cloudGrantEditor,
  cloudImportBackup,
  cloudLogin,
  cloudLogout,
  cloudRejectAccessRequest,
  cloudRequestEditAccess,
  cloudResetEditorPin,
  cloudRevokeEditor,
  cloudSaveMonth,
  cloudSaveRoster,
  cloudUpdateTeam,
  fetchCloudState,
  loadSessionToken,
  saveSessionToken,
  type CloudAuditInput,
} from './utils/cloudApi';
import {
  loadAccessConfig,
  loadAuditLog,
  loadMonthRecords,
  loadRoster,
  loadTeamsConfig,
  normalizeAccessConfig,
  saveAccessConfig,
  saveAuditLog,
  saveMonthRecords,
  saveRoster,
  saveTeamsConfig,
  toMonthKey,
} from './utils/storage';

const ControlPanel = lazy(() => import('./components/ControlPanel').then(m => ({ default: m.ControlPanel })));
const FairnessSummaryTable = lazy(() => import('./components/FairnessSummaryTable').then(m => ({ default: m.FairnessSummaryTable })));
const HistoryView = lazy(() => import('./components/HistoryView').then(m => ({ default: m.HistoryView })));
const ManageTeamsModal = lazy(() => import('./components/ManageTeamsModal').then(m => ({ default: m.ManageTeamsModal })));
const TeamManagerModal = lazy(() => import('./components/TeamManagerModal').then(m => ({ default: m.TeamManagerModal })));

function buildEmptyGrid(roster: TeamMember[], year: number, monthIndex: number): RotaGrid {
  const days = getExtendedMonthDays(year, monthIndex);
  const grid: RotaGrid = {};
  for (const m of roster) {
    grid[m.id] = {};
    for (const d of days) {
      grid[m.id][d.iso] = '';
    }
  }
  return grid;
}

function getInitialTeamParam(): string {
  try {
    return new URLSearchParams(window.location.search).get('team')?.trim() ?? '';
  } catch {
    return '';
  }
}

function setTeamUrlParam(slug: string): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('team', slug);
    window.history.replaceState(null, '', url.toString());
  } catch {
    // Ignore history restrictions gracefully
  }
}

function createInitialRecord(
  year: number,
  monthIndex: number,
  roster: TeamMember[],
  preGenerate = false,
  prevMonthRecord?: MonthRecord | null,
  teamConfig?: TeamConfig
): MonthRecord {
  const days = getExtendedMonthDays(year, monthIndex);
  const teamLocations = teamConfig?.locations ?? DEFAULT_LOCATIONS;
  const holidays = createEmptyHolidayMap(teamLocations);
  const leaveRequests: LeaveRequest[] = [];
  const defaultMorning = teamConfig?.defaultMorningHeadcount ?? 2;
  const defaultAfternoon = teamConfig?.defaultAfternoonHeadcount ?? 4;
  const defaultMode = teamConfig?.defaultWeekendMode ?? 'reduced';
  const defaultStandby = teamConfig?.defaultStandby ?? true;
  let weekends = buildWeekendsForMonth(year, monthIndex).map((wk) => ({
    ...wk,
    mode: defaultMode,
    enableStandby: defaultStandby,
  }));

  if (preGenerate) {
    const out = generateRota({
      roster,
      days,
      holidays,
      leaveRequests,
      weekends,
      morningHeadcount: defaultMorning,
      afternoonHeadcount: defaultAfternoon,
    });
    return {
      monthKey: toMonthKey(year, monthIndex),
      year,
      monthIndex,
      morningHeadcount: defaultMorning,
      afternoonHeadcount: defaultAfternoon,
      rosterSnapshot: roster.map((m) => ({ ...m })),
      holidays,
      leaveRequests,
      weekends,
      grid: out.grid,
      metadata: out.metadata,
      hasGenerated: true,
      updatedAt: new Date().toISOString(),
    };
  }

  // Copy spillover week cells & matching weekend config from previous month's saved record (if any).
  // This spillover week will be cleanly overridden when Generate Rota is clicked for the new month.
  const grid = buildEmptyGrid(roster, year, monthIndex);
  let copiedMetadata: RotaMetadata | null = null;
  if (prevMonthRecord?.grid) {
    const copiedRedeemed: Record<string, Record<string, boolean>> = {};
    const copiedHolRef: Record<string, Record<string, string>> = {};
    let hasMetaCopy = false;
    for (const m of roster) {
      const prevRow = prevMonthRecord.grid[m.id];
      if (!prevRow) continue;
      copiedRedeemed[m.id] = {};
      copiedHolRef[m.id] = {};
      for (const d of days) {
        if (prevRow[d.iso]) {
          grid[m.id][d.iso] = prevRow[d.iso];
          if (prevMonthRecord.metadata?.redeemedCOCells?.[m.id]?.[d.iso]) {
            copiedRedeemed[m.id][d.iso] = true;
            hasMetaCopy = true;
          }
          const ref = prevMonthRecord.metadata?.holidayRefCells?.[m.id]?.[d.iso];
          if (ref) {
            copiedHolRef[m.id][d.iso] = ref;
            hasMetaCopy = true;
          }
        }
      }
    }
    if (hasMetaCopy) {
      copiedMetadata = {
        holidayWorkedCells: {},
        redeemedCOCells: copiedRedeemed,
        holidayRefCells: copiedHolRef,
        warnings: [],
        generatedAt: prevMonthRecord.metadata?.generatedAt ?? new Date().toISOString(),
      };
    }
    if (prevMonthRecord.weekends?.length) {
      const prevBySat = new Map(prevMonthRecord.weekends.map((w) => [w.satDate, w]));
      weekends = weekends.map((wk) => {
        const match = prevBySat.get(wk.satDate);
        return match ? { ...wk, mode: match.mode, enableStandby: match.enableStandby } : wk;
      });
    }
  }

  return {
    monthKey: toMonthKey(year, monthIndex),
    year,
    monthIndex,
    morningHeadcount: defaultMorning,
    afternoonHeadcount: defaultAfternoon,
    holidays,
    leaveRequests,
    weekends,
    grid,
    metadata: copiedMetadata,
    hasGenerated: false,
    updatedAt: new Date().toISOString(),
  };
}

export function App() {
  const [teams, setTeams] = useState<TeamConfig[]>(() => loadTeamsConfig());
  const [selectedTeamKey, setSelectedTeamKey] = useState<string>(() => getInitialTeamParam());
  const activeTeam = useMemo(() => {
    if (selectedTeamKey) {
      const match = teams.find(
        (t) =>
          t.slug.toLowerCase() === selectedTeamKey.toLowerCase() || t.id === selectedTeamKey
      );
      if (match) return match;
    }
    return teams.find((t) => t.isDefault) ?? teams[0] ?? DEFAULT_TEAM_CONFIG;
  }, [teams, selectedTeamKey]);

  const initialCacheTeamId = activeTeam.id;
  const [roster, setRoster] = useState<TeamMember[]>(() => loadRoster(initialCacheTeamId));
  const [accessConfig, setAccessConfig] = useState<AccessConfig>(() =>
    loadAccessConfig(initialCacheTeamId)
  );
  const [auditLog, setAuditLog] = useState<AuditEntry[]>(() => loadAuditLog(initialCacheTeamId));

  // Default to Viewer mode
  const [currentAdmin, setCurrentAdmin] = useState<AdminUser | null>(null);
  const [isViewerPreview, setIsViewerPreview] = useState(false);
  const [isAccessModalOpen, setIsAccessModalOpen] = useState(false);
  const [isTeamModalOpen, setIsTeamModalOpen] = useState(false);
  const [isManageTeamsModalOpen, setIsManageTeamsModalOpen] = useState(false);
  const [isTeamMenuOpen, setIsTeamMenuOpen] = useState(false);
  const [isForceUnpublishOpen, setIsForceUnpublishOpen] = useState(false);
  const [editLockedNotice, setEditLockedNotice] = useState(false);
  const [gridViewMode, setGridViewMode] = useState<'grid' | 'cards'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'cards' : 'grid'
  );

  const [year, setYear] = useState<number>(() => new Date().getFullYear());
  const [monthIndex, setMonthIndex] = useState<number>(() => new Date().getMonth());
  const currentMonthKey = toMonthKey(year, monthIndex);

  const [syncState, setSyncState] = useState<'connecting' | 'synced' | 'syncing' | 'offline'>(
    'connecting'
  );
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [cacheErrors, setCacheErrors] = useState<Record<string,boolean>>({});
  const [lastSync, setLastSync] = useState('');
  const [unsaved, setUnsaved] = useState('');
  const unsavedRef = useRef(false);
  const [canRetrySync, setCanRetrySync] = useState(false);
  const pendingRetryRef = useRef<{
    monthKey: string;
    record: MonthRecord;
    audit?: CloudAuditInput;
    manualSaveReason?: string;
  } | null>(null);
  const retainChanges = (reason: string) => {
    unsavedRef.current = true;
    setUnsaved(reason);
    setSyncState('offline');
  };
  const inFlightWritesRef = useRef(0);
  const syncSeqRef = useRef(0);
  const refreshingRef = useRef(false);
  const isEditModeRef = useRef(false);
  const headerRef = useRef<HTMLElement | null>(null);
  const [headerHeight, setHeaderHeight] = useState(64);
  const serverUpdatedAtRef = useRef<Record<string, string>>({});
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const teamMenuRef = useRef<HTMLDivElement | null>(null);
  const activeTeamRef = useRef(activeTeam);
  activeTeamRef.current = activeTeam;
  const selectedTeamKeyRef = useRef(selectedTeamKey);
  selectedTeamKeyRef.current = selectedTeamKey;

  const [allRecords, setAllRecords] = useState<Record<string, MonthRecord>>(() =>
    loadMonthRecords(initialCacheTeamId)
  );

  const [activeTab, setActiveTab] = useState<'grid' | 'fairness' | 'history' | 'rules'>('grid');

  // Pending extreme no-go Weekend DBA role override proposals awaiting admin approval
  const [pendingOverrides, setPendingOverrides] = useState<ExtremeOverrideProposal[]>([]);
  const [flagCategoryFilter, setFlagCategoryFilter] = useState<'all' | FlagCategory>('all');
  const [showAllFlags, setShowAllFlags] = useState(false);

  // Explicit Manual Edit mode buffer (works on both Draft and Published rotas)
  const [isEditMode, setIsEditMode] = useState<boolean>(false);
  const [draftGrid, setDraftGrid] = useState<RotaGrid | null>(null);
  const [draftRedeemedCO, setDraftRedeemedCO] = useState<Record<string, Record<string, boolean>>>({});
  const [draftHolidayRef, setDraftHolidayRef] = useState<Record<string, Record<string, string>>>({});
  const [editCount, setEditCount] = useState(0);
  const [manualSaveWarning, setManualSaveWarning] = useState<{ issues: string[]; blocked: boolean } | null>(null);
  const [cellSelectionMode, setCellSelectionMode] = useState(false);
  const [selectedCells, setSelectedCells] = useState<Map<string, RotaCellAddress>>(() => new Map());
  useEffect(() => {
    setCellSelectionMode(false);
    setSelectedCells(new Map());
  }, [isEditMode, currentMonthKey, activeTeam.id]);

  const allRecordsRef = useRef(allRecords);
  allRecordsRef.current = allRecords;
  const rosterRef = useRef(roster);
  rosterRef.current = roster;
  useEffect(() => {
    isEditModeRef.current = isEditMode;
  }, [isEditMode]);

  useEffect(() => {
    document.title = `Rota Gen · ${activeTeam.name} Shift Rota`;
  }, [activeTeam.name]);

  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const measure = () => setHeaderHeight(Math.round(el.getBoundingClientRect().height));
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  useEffect(() => {
    if (!isTeamMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (teamMenuRef.current && !teamMenuRef.current.contains(e.target as Node)) {
        setIsTeamMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsTeamMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [isTeamMenuOpen]);

  const handleAuthRevoked = useCallback(() => {
    saveSessionToken(null);
    unsavedRef.current = false;
    pendingRetryRef.current = null;
    setUnsaved('');
    setCanRetrySync(false);
    setCurrentAdmin(null);
    setIsViewerPreview(false);
    setActiveTab('grid');
    setIsEditMode(false);
    setDraftGrid(null);
    setEditCount(0);
    setIsForceUnpublishOpen(false);
    setIsManageTeamsModalOpen(false);
    setEditLockedNotice(false);
    setSyncNotice('Session expired or revoked — returned to Viewer mode.');
  }, []);

  const syncFromCloud = useCallback(
    async (quiet = true, teamOverride?: string) => {
      if (inFlightWritesRef.current > 0 || unsavedRef.current) return;
      if (!quiet) setSyncState('syncing');
      const targetTeamParam =
        teamOverride ?? (selectedTeamKeyRef.current || activeTeamRef.current.slug);
      const seq = ++syncSeqRef.current;
      refreshingRef.current = true;
      try {
        const state = await fetchCloudState(targetTeamParam || undefined);
        if (seq !== syncSeqRef.current) return;

        if (inFlightWritesRef.current > 0) return;

        if (Array.isArray(state.teams) && state.teams.length > 0) {
          setTeams(state.teams);
          saveTeamsConfig(state.teams);
        }
        if (state.activeTeam) {
          setSelectedTeamKey(state.activeTeam.slug);
          selectedTeamKeyRef.current = state.activeTeam.slug;
          activeTeamRef.current = state.activeTeam;
        }
        setRoster(state.roster);
        setAccessConfig(normalizeAccessConfig(state.accessConfig));
        setAuditLog(state.auditLog);
        for (const key of Object.keys(serverUpdatedAtRef.current)) {
          if (key.startsWith(state.activeTeam.id + '|')) delete serverUpdatedAtRef.current[key];
        }
        for (const [mKey, mRec] of Object.entries(state.months)) {
          if (mRec?.updatedAt) {
            serverUpdatedAtRef.current[`${state.activeTeam.id}|${mKey}`] = mRec.updatedAt;
          }
        }
        setAllRecords(previous => {
          // Preserve unchanged records across background polls. Compare the actual
          // contents too, because viewer redaction can change without a new revision.
          const keys = Object.keys(state.months);
          let same = keys.length === Object.keys(previous).length;
          const next = { ...state.months };
          for (const key of keys) {
            const old = previous[key], incoming = state.months[key];
            if (old && old.updatedAt === incoming.updatedAt && JSON.stringify(old) === JSON.stringify(incoming)) {
              next[key] = old;
            } else {
              same = false;
            }
          }
          return same ? previous : next;
        });

        if (state.sessionUser) {
          setCurrentAdmin(state.sessionUser);
        } else if (loadSessionToken()) {
          handleAuthRevoked();
        } else {
          setCurrentAdmin(null);
        }

        setSyncState('synced');
        setLastSync(new Date().toLocaleTimeString());
        setSyncNotice(null);
      } catch (error) {
        if ((error as {status?:number}).status === 404) setSyncNotice('Team not found. Check the team link.');
        if (seq === syncSeqRef.current) {
          setSyncState('offline');
        }
      } finally {
        if (seq === syncSeqRef.current) refreshingRef.current = false;
      }
    },
    [handleAuthRevoked]
  );

  // Initial sync + automatic background & tab-focus sync across devices
  useEffect(() => {
    void syncFromCloud(false);

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible' && !isEditModeRef.current && !refreshingRef.current) {
        void syncFromCloud(true);
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    const interval = window.setInterval(onFocusOrVisible, 15000);

    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.clearInterval(interval);
    };
  }, [syncFromCloud]);

  const isSuperAdmin = currentAdmin?.role === 'super_admin';
  const canEditCurrentTeam = Boolean(
    currentAdmin &&
      (isSuperAdmin || !currentAdmin.teamId || currentAdmin.teamId === activeTeam.id)
  );
  const isInEditView = canEditCurrentTeam && !isViewerPreview;
  const isTeamAdminForCurrent = Boolean(
    currentAdmin &&
      (isSuperAdmin ||
        (currentAdmin.role === 'admin' &&
          (!currentAdmin.teamId || currentAdmin.teamId === activeTeam.id)))
  );

  // Debounced localStorage writes scoped per team (viewers / cross-team views cache published only)
  useEffect(() => {
    const t = window.setTimeout(() => {
      const ok = saveRoster(roster, activeTeam.id);
      setCacheErrors(prev => Boolean(prev.roster) === !ok ? prev : { ...prev, roster: !ok });
    }, 200);
    return () => window.clearTimeout(t);
  }, [roster, activeTeam.id]);

  useEffect(() => {
    const toPersist = canEditCurrentTeam
      ? allRecords
      : Object.fromEntries(Object.entries(allRecords).filter(([, rec]) => Boolean(rec.isPublished)));
    const t = window.setTimeout(() => {
      const ok = saveMonthRecords(toPersist, activeTeam.id);
      setCacheErrors(prev => Boolean(prev.months) === !ok ? prev : { ...prev, months: !ok });
    }, 250);
    return () => window.clearTimeout(t);
  }, [allRecords, canEditCurrentTeam, activeTeam.id]);

  useEffect(() => {
    const t = window.setTimeout(() => saveAccessConfig(accessConfig, activeTeam.id), 200);
    return () => window.clearTimeout(t);
  }, [accessConfig, activeTeam.id]);

  useEffect(() => {
    const t = window.setTimeout(() => saveAuditLog(auditLog, activeTeam.id), 200);
    return () => window.clearTimeout(t);
  }, [auditLog, activeTeam.id]);

  useEffect(() => {
    if (!editLockedNotice) return;
    const t = window.setTimeout(() => setEditLockedNotice(false), 5000);
    return () => window.clearTimeout(t);
  }, [editLockedNotice]);

  useEffect(() => {
    if (!syncNotice) return;
    const t = window.setTimeout(() => setSyncNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [syncNotice]);

  useEffect(() => {
    if (!unsaved && (!isEditMode || editCount === 0) && syncState !== 'syncing') return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isEditMode, editCount, unsaved, syncState]);

  const appendAudit = (
    action: string,
    targetMonthKey = currentMonthKey,
    opts?: {
      category?: AuditCategory;
      isPostPublish?: boolean;
      details?: string[];
      actorOverride?: string;
      actorRoleOverride?: AdminRole;
    }
  ) => {
    const rec = allRecords[targetMonthKey];
    const postPublish = Boolean(rec?.firstPublishedAt || rec?.isPublished);
    const actor = opts?.actorOverride ?? currentAdmin?.name ?? 'Editor';
    const actorRole = opts?.actorRoleOverride ?? currentAdmin?.role;
    setAuditLog((prev) => [
      {
        id: `au-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        teamId: activeTeam.id,
        timestamp: new Date().toISOString(),
        actor,
        actorRole,
        monthKey: targetMonthKey,
        action,
        category: opts?.category ?? 'other',
        isPostPublish: opts?.isPostPublish ?? postPublish,
        details: opts?.details,
      },
      ...prev,
    ]);
  };

  const prevMonthKey = useMemo(() => {
    const dt = new Date(year, monthIndex - 1, 1);
    return toMonthKey(dt.getFullYear(), dt.getMonth());
  }, [year, monthIndex]);

  const activeRecord: MonthRecord = useMemo(() => {
    return (
      allRecords[currentMonthKey] ??
      createInitialRecord(
        year,
        monthIndex,
        roster,
        false,
        allRecords[prevMonthKey] ?? null,
        activeTeam
      )
    );
  }, [allRecords, currentMonthKey, prevMonthKey, year, monthIndex, roster, activeTeam]);

  const adjacentRevisions = (teamId: string, monthKey: string) =>
    Object.fromEntries([-1, 1].map(offset => {
      const key = adjacentMonth(monthKey, offset);
      return [key, serverUpdatedAtRef.current[teamId + '|' + key] ?? null];
    }));

  const persistMonthToCloud = (
    targetMonthKey: string,
    record: MonthRecord,
    audit?: CloudAuditInput,
    manualSaveReason?: string
  ) => {
    if (!loadSessionToken()) {
      handleAuthRevoked();
      return;
    }
    if (unsavedRef.current) return;
    const teamId = activeTeamRef.current.id;
    inFlightWritesRef.current += 1;
    setSyncState('syncing');

    writeQueueRef.current = writeQueueRef.current
      .catch(() => {})
      .then(async () => {
        const key = `${teamId}|${targetMonthKey}`;
        const expectedUpdatedAt = serverUpdatedAtRef.current[key];
        try {
          if (unsavedRef.current) return;
          const res = await cloudSaveMonth(
            targetMonthKey,
            record,
            audit,
            teamId,
            expectedUpdatedAt,
            audit?.category === 'publish' && criticalDaysCount > 0,
            manualSaveReason,
            adjacentRevisions(teamId, targetMonthKey)
          );
          if (res?.updatedAt) {
            serverUpdatedAtRef.current[key] = res.updatedAt;
            for (const [adjKey, info] of Object.entries(res.syncedMonths ?? {})) {
              serverUpdatedAtRef.current[teamId + '|' + adjKey] = info.updatedAt;
            }
            setAllRecords((prev) => {
              const nextMap = { ...prev };
              const cur = nextMap[targetMonthKey];
              if (cur && cur.updatedAt !== res.updatedAt) {
                nextMap[targetMonthKey] = { ...cur, updatedAt: res.updatedAt };
              }
              if (res.syncedMonths) {
                for (const [adjKey, adjInfo] of Object.entries(res.syncedMonths)) {
                  const adjCur = nextMap[adjKey];
                  if (adjCur) {
                    nextMap[adjKey] = { ...adjCur, updatedAt: adjInfo.updatedAt };
                  }
                }
              }
              return nextMap;
            });
          }
          pendingRetryRef.current = null;
          setCanRetrySync(false);
          setSyncState('synced');
          setLastSync(new Date().toLocaleTimeString());
          if (audit || res?.syncedMonths) {
            const refreshed = await fetchCloudState(teamId).catch(() => null);
            if (refreshed && refreshed.activeTeam.id === activeTeamRef.current.id) {
              setAuditLog(refreshed.auditLog);
            }
          }
        } catch (err) {
          const status = (err as {status?:number}).status;
          if (status === 401) {
            handleAuthRevoked();
            return;
          }
          pendingRetryRef.current = status === 409 ? null : { monthKey: targetMonthKey, record, audit, manualSaveReason };
          setCanRetrySync(status !== 409);
          retainChanges(status === 409 ? 'Another session changed this rota.' :
            err instanceof Error ? err.message : 'Cloud save failed.');
        } finally {
          inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
        }
      });
  };

  const handleRetryPendingSave = () => {
    const pending = pendingRetryRef.current;
    unsavedRef.current = false;
    setUnsaved('');
    setCanRetrySync(false);
    pendingRetryRef.current = null;
    if (pending) {
      void persistMonthToCloud(pending.monthKey, pending.record, pending.audit, pending.manualSaveReason);
    } else {
      void syncFromCloud(false);
    }
  };

  const updateActiveRecord = (
    updater: (rec: MonthRecord) => MonthRecord,
    auditOpts?: {
      action: string;
      category?: AuditCategory;
      isPostPublish?: boolean;
      details?: string[];
    },
    manualSaveReason?: string
  ) => {
    const prevMap = allRecordsRef.current;
    const prevMonthDt = new Date(year, monthIndex - 1, 1);
    const prevKey = toMonthKey(prevMonthDt.getFullYear(), prevMonthDt.getMonth());
    const existing =
      prevMap[currentMonthKey] ??
      createInitialRecord(
        year,
        monthIndex,
        rosterRef.current,
        false,
        prevMap[prevKey] ?? null,
        activeTeamRef.current
      );
    const updatedRec: MonthRecord = {
      ...updater(existing),
      updatedAt: new Date().toISOString(),
    };
    setAllRecords(prev => planMonthSave(updatedRec, prev, rosterRef.current).history);
    const cloudAudit: CloudAuditInput | undefined = auditOpts
      ? {
          action: auditOpts.action,
          monthKey: currentMonthKey,
          category: auditOpts.category ?? 'other',
          isPostPublish:
            auditOpts.isPostPublish ??
            Boolean(updatedRec.firstPublishedAt || updatedRec.isPublished),
          details: auditOpts.details,
        }
      : undefined;
    if (auditOpts) {
      appendAudit(auditOpts.action, currentMonthKey, {
        category: auditOpts.category,
        isPostPublish: cloudAudit?.isPostPublish,
        details: auditOpts.details,
      });
    }
    void persistMonthToCloud(currentMonthKey, updatedRec, cloudAudit, manualSaveReason);
  };

  const days = useMemo(() => getExtendedMonthDays(year, monthIndex), [year, monthIndex]);
  const maxDateIso = days[days.length - 1]?.iso ?? `${currentMonthKey}-28`;

  // Signature of ONLY strictly earlier months so editing the active month doesn't recompute carryOver
  const priorRecordsSignature = useMemo(() => {
    return Object.keys(allRecords)
      .filter((k) => k < currentMonthKey)
      .sort()
      .map((k) => `${k}:${allRecords[k].updatedAt}`)
      .join('|');
  }, [allRecords, currentMonthKey]);

  const carryOver = useMemo(
    () => computeCarryOver(roster, allRecords, year, monthIndex),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roster, year, monthIndex, priorRecordsSignature]
  );

  // Preserve snapshot roster on historical Published months so former members remain visible
  const displayedRoster = useMemo(() => {
    if (activeRecord.isPublished && activeRecord.rosterSnapshot?.length) {
      if (!isEditMode) return activeRecord.rosterSnapshot;
      const snapIds = new Set(activeRecord.rosterSnapshot.map((m) => m.id));
      return [...activeRecord.rosterSnapshot, ...roster.filter((m) => !snapIds.has(m.id))];
    }
    return roster;
  }, [activeRecord.isPublished, activeRecord.rosterSnapshot, isEditMode, roster]);

  const prevBoundaryState = useMemo(() => {
    const prevRec = allRecords[prevMonthKey];
    if (!prevRec?.hasGenerated || !activeRecord.hasGenerated) return null;
    const sharedIsos = sharedBoundaryDates(prevRec.year, prevRec.monthIndex);
    if (sharedIsos.length === 0) return null;
    if (!hasBoundaryDifference(prevRec, activeRecord, sharedIsos, roster)) return null;
    return {
      prevRec,
      sharedIsos,
      rangeLabel: boundaryRangeLabel(sharedIsos),
    };
  }, [allRecords, prevMonthKey, activeRecord, roster]);

  // Only an explicit pull may replace existing differences across an entire date.
  // A newer revision on a different date is never permission to replace a shift.
  // Displayed grid & metadata (uses draft buffers during Manual Edit mode)
  const displayedGrid = isEditMode && draftGrid ? draftGrid : activeRecord.grid;
  const displayedMetadata = useMemo(() => {
    if (!isEditMode) return activeRecord.metadata;
    return {
      holidayWorkedCells: activeRecord.metadata?.holidayWorkedCells ?? {},
      redeemedCOCells: draftRedeemedCO,
      holidayRefCells: draftHolidayRef,
      deferredWeekendPendingCO: activeRecord.metadata?.deferredWeekendPendingCO,
      warnings: activeRecord.metadata?.warnings ?? [],
      generatedAt: activeRecord.metadata?.generatedAt ?? new Date().toISOString(),
    };
  }, [isEditMode, activeRecord.metadata, draftRedeemedCO, draftHolidayRef]);

  const stats = useMemo(
    () =>
      computeMemberStats(
        displayedRoster,
        days,
        displayedGrid,
        activeRecord.holidays,
        displayedMetadata,
        carryOver
      ),
    [displayedRoster, days, displayedGrid, activeRecord.holidays, displayedMetadata, carryOver]
  );

  const activeMorningHeadcount =
    Math.max(2, activeRecord.morningHeadcount ?? activeTeam.defaultMorningHeadcount ?? 2);
  const activeAfternoonHeadcount =
    activeRecord.afternoonHeadcount ?? activeTeam.defaultAfternoonHeadcount ?? 4;

  const prevRecordForMonth = allRecords[prevMonthKey];
  const prevMonthGrid = prevRecordForMonth?.hasGenerated ? prevRecordForMonth.grid : null;
  const prevMonthRedeemed = prevRecordForMonth?.hasGenerated
    ? prevRecordForMonth.metadata?.redeemedCOCells ?? null
    : null;

  const coverage = useMemo(
    () =>
      computeDayCoverage(
        displayedRoster,
        days,
        displayedGrid,
        activeMorningHeadcount,
        activeAfternoonHeadcount,
        carryOver
      ),
    [displayedRoster, days, displayedGrid, activeMorningHeadcount, activeAfternoonHeadcount, carryOver]
  );

  const unbackedCOCells = useMemo(
    () =>
      findUnbackedCOCells({
        roster: displayedRoster,
        days,
        grid: displayedGrid,
        holidays: activeRecord.holidays,
        metadata: displayedMetadata,
        carryOver,
        previousMonthGrid: prevMonthGrid,
        previousMonthRedeemed: prevMonthRedeemed,
      }),
    [
      displayedRoster,
      days,
      displayedGrid,
      activeRecord.holidays,
      displayedMetadata,
      carryOver,
      prevMonthGrid,
      prevMonthRedeemed,
    ]
  );

  const flagSummary = useMemo(
    () =>
      computeFlagSummary({
        roster: displayedRoster,
        days,
        grid: displayedGrid,
        weekends: activeRecord.weekends,
        morningHeadcount: activeMorningHeadcount,
        afternoonHeadcount: activeAfternoonHeadcount,
        generationWarnings: displayedMetadata?.warnings ?? [],
        coverage,
        carryOver,
        holidays: activeRecord.holidays,
        metadata: displayedMetadata,
        previousMonthGrid: prevMonthGrid,
        previousMonthRedeemed: prevMonthRedeemed,
        unbackedCOCells,
      }),
    [
      displayedRoster,
      days,
      displayedGrid,
      activeRecord.weekends,
      activeMorningHeadcount,
      activeAfternoonHeadcount,
      displayedMetadata?.warnings,
      coverage,
      carryOver,
      activeRecord.holidays,
      displayedMetadata,
      prevMonthGrid,
      prevMonthRedeemed,
      unbackedCOCells,
    ]
  );

  const criticalDaysCount = useMemo(
    () => coverage.filter((c) => c.isCritical).length,
    [coverage]
  );

  const warningDaysCount = useMemo(
    () => new Set(flagSummary.map((f) => f.dateIso)).size,
    [flagSummary]
  );

  const fairnessAlerts = useMemo(
    () =>
      computeFairnessAlerts(stats, {
        morningHeadcount: activeMorningHeadcount,
        unbackedCOCells,
      }),
    [stats, activeMorningHeadcount, unbackedCOCells]
  );
  const fairnessWarnCount = useMemo(
    () => fairnessAlerts.filter((a) => a.severity === 'warning').length,
    [fairnessAlerts]
  );

  const handleChangeMonthYear = (nextYear: number, nextMonth: number) => {
    setManualSaveWarning(null);
    if (isEditMode && editCount > 0) {
      const ok = window.confirm(
        `You have ${editCount} unsaved manual edit(s). Discard them and switch months?`
      );
      if (!ok) return;
    }
    setIsEditMode(false);
    setDraftGrid(null);
    setEditCount(0);
    setIsForceUnpublishOpen(false);
    setEditLockedNotice(false);
    setYear(nextYear);
    setMonthIndex(nextMonth);
  };

  const canChangeScheduleInputs = canEditCurrentTeam && (!activeRecord.isPublished || isEditMode);
  const inputEditCategory: AuditCategory = isEditMode ? 'manual_edit' : 'other';

  const updateValidatedInputRecord = (
    updater: (rec: MonthRecord) => MonthRecord,
    auditOpts: { action: string; category?: AuditCategory }
  ) => {
    const prevMap = allRecordsRef.current;
    const prevMonthDt = new Date(year, monthIndex - 1, 1);
    const prevKey = toMonthKey(prevMonthDt.getFullYear(), prevMonthDt.getMonth());
    const existing =
      prevMap[currentMonthKey] ??
      createInitialRecord(
        year,
        monthIndex,
        rosterRef.current,
        false,
        prevMap[prevKey] ?? null,
        activeTeamRef.current
      );
    const candidate = updater(existing);
    if (candidate.hasGenerated) {
      try {
        validateCredits(
          rosterRef.current,
          { ...prevMap, [currentMonthKey]: candidate },
          currentMonthKey
        );
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Check CO credits before changing schedule inputs.';
        window.alert(
          isEditMode && editCount > 0
            ? `${msg} Save pending shift-cell edits first if those cell changes balance credits.`
            : msg
        );
        return;
      }
    }
    updateActiveRecord(() => candidate, auditOpts);
  };

  const handleAddHoliday = (location: Location, dateIso: string) => {
    if (!canChangeScheduleInputs) return;
    updateValidatedInputRecord(
      (rec) => {
        const existingLoc = rec.holidays[location] ?? [];
        if (existingLoc.includes(dateIso)) return rec;
        return {
          ...rec,
          holidays: {
            ...rec.holidays,
            [location]: [...existingLoc, dateIso].sort(),
          },
        };
      },
      { action: `Added ${location} holiday on ${dateIso}`, category: inputEditCategory }
    );
  };

  const handleAddHolidayAll = (dateIso: string) => {
    if (!canChangeScheduleInputs) return;
    updateValidatedInputRecord(
      (rec) => {
        const nextHolidays: Record<string, string[]> = { ...rec.holidays };
        for (const loc of activeTeam.locations) {
          const prevList = rec.holidays[loc] ?? [];
          nextHolidays[loc] = prevList.includes(dateIso)
            ? prevList
            : [...prevList, dateIso].sort();
        }
        return {
          ...rec,
          holidays: nextHolidays,
        };
      },
      { action: `Added ALL-location holiday on ${dateIso}`, category: inputEditCategory }
    );
  };

  const handleRemoveHoliday = (location: Location, dateIso: string) => {
    if (!canChangeScheduleInputs) return;
    updateValidatedInputRecord(
      (rec) => ({
        ...rec,
        holidays: {
          ...rec.holidays,
          [location]: (rec.holidays[location] ?? []).filter((d) => d !== dateIso),
        },
      }),
      { action: `Removed ${location} holiday on ${dateIso}`, category: inputEditCategory }
    );
  };

  const handleAddLeaveRequest = (req: Omit<LeaveRequest, 'id'>) => {
    if (!canChangeScheduleInputs) return;
    const memberName = roster.find((m) => m.id === req.memberId)?.name ?? 'Member';
    updateValidatedInputRecord(
      (rec) => ({
        ...rec,
        leaveRequests: [
          ...rec.leaveRequests,
          {
            ...req,
            id: `lr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          },
        ],
      }),
      { action: `Added ${req.type} for ${memberName} (${req.dates.length}d)`, category: inputEditCategory }
    );
  };

  const handleRemoveLeaveRequest = (id: string) => {
    if (!canChangeScheduleInputs) return;
    updateValidatedInputRecord(
      (rec) => ({
        ...rec,
        leaveRequests: rec.leaveRequests.filter((r) => r.id !== id),
      }),
      { action: 'Removed a leave request', category: inputEditCategory }
    );
  };

  const handleUpdateLeaveRequest = (id: string, patch: Omit<LeaveRequest, 'id'>) => {
    if (!canChangeScheduleInputs) return;
    const memberName = roster.find((m) => m.id === patch.memberId)?.name ?? 'Member';
    updateValidatedInputRecord(
      (rec) => ({
        ...rec,
        leaveRequests: rec.leaveRequests.map((r) => (r.id === id ? { ...patch, id } : r)),
      }),
      { action: `Updated ${patch.type} for ${memberName} (${patch.dates.length}d)`, category: inputEditCategory }
    );
  };

  const handleUpdateWeekend = (id: string, patch: Partial<WeekendConfig>) => {
    if (!canChangeScheduleInputs) return;
    const weekend = activeRecord.weekends.find((wk) => wk.id === id);
    updateActiveRecord((rec) => ({
      ...rec,
      weekends: rec.weekends.map((wk) => (wk.id === id ? { ...wk, ...patch } : wk)),
    }), {
      action: `Updated weekend ${weekend?.label ?? id} settings`,
      category: inputEditCategory,
    });
  };

  const handleGenerate = () => {
    if (activeRecord.isPublished || !canEditCurrentTeam) return;
    for (const m of roster) {
      const dates = requestedCredits(activeRecord.leaveRequests,m,activeRecord.holidays);
      const available = carryOver[m.id]?.pendingCO ?? 0;
      if (dates.length > available) {
        window.alert(m.name + ' has ' + available + ' opening CO credits. Review ' + dates.join(', ')+'.');
        return;
      }
    }
    if (activeRecord.hasGenerated && !window.confirm('Regenerate the selected month? Shared weeks with generated adjacent months and carried recovery days remain protected.')) return;
    const nextDate = new Date(year, monthIndex + 1, 1);
    const nextRecord = allRecords[toMonthKey(nextDate.getFullYear(), nextDate.getMonth())];
    const prevRecord = allRecords[prevMonthKey];
    const out = generateRota({
      roster,
      days,
      holidays: activeRecord.holidays,
      leaveRequests: activeRecord.leaveRequests,
      weekends: activeRecord.weekends,
      carryOver,
      preserveBoundaryCells: true,
      protectedEndBoundary: protectedEndBoundary(days, activeRecord, nextRecord),
      morningHeadcount: activeMorningHeadcount,
      afternoonHeadcount: activeAfternoonHeadcount,
    });
    const allConflicts = weekendWeekViolations(out.grid, days, carryOver);
    const blockingConflicts = allConflicts.filter(
      (c) => !isPreservedBoundaryWeekConflict(c, out.grid, days, prevRecord, nextRecord)
    );
    if (blockingConflicts.length) {
      window.alert('Generation was stopped because a protected shared week conflicts with weekend duty. Review the adjacent months before generating.');
      return;
    }
    const unbackedCO = findUnbackedCOCells({
      roster,
      days,
      grid: out.grid,
      holidays: activeRecord.holidays,
      metadata: out.metadata,
      carryOver,
      previousMonthGrid: prevRecord?.hasGenerated ? prevRecord.grid : null,
      previousMonthRedeemed: prevRecord?.hasGenerated
        ? prevRecord.metadata?.redeemedCOCells ?? null
        : null,
    });
    if (unbackedCO.length > 0) {
      const preview = unbackedCO
        .slice(0, 5)
        .map((u) => `${u.memberName} (${u.dateLabel})`)
        .join(', ');
      window.alert(
        `Generation stopped: CO cannot be assigned without an earned weekend comp-off or Pending CO — ${preview}${
          unbackedCO.length > 5 ? ` (+${unbackedCO.length - 5} more)` : ''
        }. Remove those CO leave requests or switch them to Redeem Pending CO / CL / FL / SL.`
      );
      return;
    }
    if (allConflicts.length > blockingConflicts.length) {
      setSyncNotice(
        `Generated rota. Shared boundary week retains an existing weekend conflict from adjacent month — review Notices / Flag Summary.`
      );
    }
    updateActiveRecord(
      (rec) => ({
        ...rec,
        rosterSnapshot: roster.map((m) => ({ ...m })),
        grid: out.grid,
        metadata: {
          ...out.metadata,
          generatedAt: new Date().toISOString(),
        },
        hasGenerated: true,
      }),
      {
        action: `Generated rota for ${MONTH_NAMES[monthIndex]} ${year} (Mrng=${activeMorningHeadcount}, Aftn=${activeAfternoonHeadcount})`,
        category: 'generate',
      }
    );
    if (out.extremeOverrides.length > 0) {
      setPendingOverrides(out.extremeOverrides);
    }
  };

  const handleAcceptExtremeOverrides = (requested: ExtremeOverrideProposal[]) => {
    const selected: ExtremeOverrideProposal[] = [];
    let previewGrid = activeRecord.grid;
    for (const proposal of requested) {
      if (proposal.kind === 'weekend-shift') {
        const sat = proposal.satDate ?? proposal.dateIso;
        const sun = proposal.sunDate ?? addDaysIso(sat, 1);
        if (!canWorkWeekend(previewGrid, proposal.memberId, getWeekMondayIso(sat),
          carryOver?.[proposal.memberId]?.prevBoundaryWeekdayRoles)) continue;
        if (proposal.role === 'IM' || proposal.role === 'IA') {
          const mode = activeRecord.weekends.find(w => w.satDate === sat)?.mode ?? 'reduced';
          const adjusted = applyWeekendSideOverride(previewGrid, roster, proposal.memberId, [sat, sun], proposal.role, mode);
          if (!adjusted) continue;
          previewGrid = adjusted;
        }
      } else if (proposal.kind === 'weekday-role') {
        const weekMon = getWeekMondayIso(proposal.dateIso);
        if (!canUseWeekendWeekdayRole(previewGrid, proposal.memberId, weekMon, proposal.dateIso, proposal.role,
          carryOver?.[proposal.memberId]?.prevBoundaryWeekdayRoles)) continue;
        previewGrid = { ...previewGrid, [proposal.memberId]: {
          ...previewGrid[proposal.memberId], [proposal.dateIso]: proposal.role,
        } };
      }
      selected.push(proposal);
    }
    const selectedIds = new Set(selected.map((s) => s.id));
    const rejected = pendingOverrides.filter((p) => !selectedIds.has(p.id));

    const overrideAudit =
      selected.length > 0
        ? {
            action: `Approved ${selected.length} override(s): ${selected
              .map((p) => `${p.dateLabel} ${p.role}→${p.memberName}`)
              .join(', ')}`,
          }
        : undefined;

    updateActiveRecord(
      (rec) => {
        let nextGrid: RotaGrid = { ...rec.grid };
        const nextDeferred = { ...(rec.metadata?.deferredWeekendPendingCO ?? {}) };
        const resolvedKeys = new Set<string>();
        const resolvedSmeSides = new Set<string>();

        const lastMonthDayIso = toIso(
          year,
          monthIndex,
          new Date(year, monthIndex + 1, 0).getDate()
        );
        for (const p of selected) {
          if (p.kind === 'weekend-shift' || p.kind === 'weekend-standby') {
            const sat = p.satDate ?? p.dateIso;
            const sun = p.sunDate ?? addDaysIso(sat, 1);
            if (p.kind === 'weekend-shift' && (p.role === 'IM' || p.role === 'IA')) {
              const mode = rec.weekends.find(w => w.satDate === sat)?.mode ?? 'reduced';
              const adjusted = applyWeekendSideOverride(nextGrid, roster, p.memberId, [sat, sun], p.role, mode);
              if (!adjusted) {
                rejected.push(p);
                continue;
              }
              nextGrid = adjusted;
            }
            const row = { ...(nextGrid[p.memberId] ?? {}) };
            if (sat in row) row[sat] = p.role;
            if (sun in row) row[sun] = p.role;
            if (p.kind === 'weekend-shift') {
              const monIso = addDaysIso(sat, -5);
              for (let offset = 0; offset < 5; offset++) {
                const wdIso = addDaysIso(monIso, offset);
                const curC = row[wdIso];
                if (
                  wdIso in row &&
                  (curC === '' || curC === 'H')
                ) {
                  row[wdIso] = 'Weekend';
                }
              }
              // Grant 2 Pending CO only when recovery falls inside this month (next week's Monday <= month end)
              const recoveryWeekInMonth = addDaysIso(sat, 2) <= lastMonthDayIso;
              if (recoveryWeekInMonth) {
                nextDeferred[p.memberId] = (nextDeferred[p.memberId] ?? 0) + 2;
              }
            }
            nextGrid[p.memberId] = row;
            resolvedKeys.add(`${sat}|${p.role}`);
          } else {
            nextGrid[p.memberId] = {
              ...(nextGrid[p.memberId] ?? {}),
              [p.dateIso]: p.role,
            };
            resolvedKeys.add(`${p.dateIso}|${p.role}`);
            if (p.memberRole === 'SME' && (p.role === 'SLA' || p.role === 'IA')) {
              resolvedSmeSides.add(`${p.dateIso}|IA`);
            }
          }
        }

        let nextWarnings = (rec.metadata?.warnings ?? []).filter((w) => {
          for (const rk of resolvedKeys) {
            const [dIso, role] = rk.split('|');
            if (w.dateIso === dIso && w.message.includes('missing an SME') &&
                !roster.some(m => m.role === 'SME' && nextGrid[m.id]?.[dIso] === role)) continue;
            if (w.dateIso === dIso && w.message.includes(role)) return false;
            if (w.dateIso === dIso && role === 'STANDBY' && w.message.includes('STANDBY')) return false;
          }
          for (const sk of resolvedSmeSides) {
            const [dIso, side] = sk.split('|');
            if (w.dateIso === dIso && w.message.includes(`No free SME available for ${side}`)) {
              return false;
            }
          }
          return true;
        });

        // Convert any rejected overrides into visible warnings so nothing silently stays unfilled
        for (const r of rejected) {
          nextWarnings = [
            ...nextWarnings,
            {
              dateIso: r.dateIso,
              message: `${r.dateLabel}: ${r.role} left unfilled (exception cancelled).`,
              severity: 'warning',
            },
          ];
        }

        return {
          ...rec,
          grid: nextGrid,
          metadata: rec.metadata
            ? {
                ...reconcileOverrideCredits(rec.grid, nextGrid, roster, rec.holidays, rec.metadata),
                deferredWeekendPendingCO: nextDeferred,
                warnings: nextWarnings,
              }
            : null,
        };
      },
      overrideAudit
    );
    setPendingOverrides([]);
  };

  const handleRejectExtremeOverrides = () => {
    if (pendingOverrides.length > 0) {
      handleAcceptExtremeOverrides([]);
    } else {
      setPendingOverrides([]);
    }
  };

  const handlePublish = () => {
    if (!activeRecord.hasGenerated || activeRecord.isPublished) return;
    const prevRec = allRecords[prevMonthKey];
    const unbackedCO = findUnbackedCOCells({
      roster: displayedRoster,
      days,
      grid: activeRecord.grid,
      holidays: activeRecord.holidays,
      metadata: activeRecord.metadata,
      carryOver,
      previousMonthGrid: prevRec?.hasGenerated ? prevRec.grid : null,
      previousMonthRedeemed: prevRec?.hasGenerated
        ? prevRec.metadata?.redeemedCOCells ?? null
        : null,
    });
    const creditDeficits = findCreditIssues(roster, allRecords, currentMonthKey, currentMonthKey);
    if (unbackedCO.length > 0 || creditDeficits.length > 0) {
      const msgs = [
        ...unbackedCO.map((u) => u.message),
        ...creditDeficits.map((c) => c.message),
      ];
      window.alert(
        `Cannot publish ${MONTH_NAMES[monthIndex]} ${year}: resolve unbacked CO / Pending CO deficits first:\n\n` +
          msgs.slice(0, 6).join('\n') +
          (msgs.length > 6 ? `\n(+${msgs.length - 6} more)` : '')
      );
      return;
    }
    if (criticalDaysCount > 0) {
      const dates = coverage.filter(d => d.isCritical).map(d => d.iso).join(', ');
      if (!window.confirm('Critical coverage gaps on ' + dates + '. Publish with these exceptions? Your acknowledgement will be recorded.')) return;
    }
    const ok = window.confirm(
      `Publish final rota for ${MONTH_NAMES[monthIndex]} ${year}?\n\nSchedule inputs and rota cells can be changed in Manual Edit mode and logged. Regeneration and reset require returning the month to Draft.`
    );
    if (!ok) return;
    const nowIso = new Date().toISOString();
    const actor = currentAdmin?.name ?? 'Editor';
    const firstPubBy = activeRecord.firstPublishedBy ?? actor;
    const isFirstPublish = !activeRecord.firstPublishedAt;
    updateActiveRecord(
      (rec) => {
        return {
          ...rec,
          isPublished: true,
          firstPublishedAt: rec.firstPublishedAt ?? nowIso,
          firstPublishedBy: rec.firstPublishedBy ?? actor,
          rosterSnapshot: roster.map((m) => ({ ...m })),
          publishedAt: nowIso,
          publishedBy: actor,
        };
      },
      {
        action: isFirstPublish
          ? `FIRST PUBLISH: Published ${MONTH_NAMES[monthIndex]} ${year} rota (locked)`
          : `RE-PUBLISHED: Published ${MONTH_NAMES[monthIndex]} ${year} rota (first published by ${firstPubBy})`,
        category: 'publish',
        isPostPublish: !isFirstPublish,
      }
    );
  };

  const handleForceUnpublish = async (reason: string, pin: string): Promise<string | null> => {
    if (!currentAdmin || !activeRecord.hasGenerated || !activeRecord.isPublished) {
      return 'Only an authorized Editor can unpublish a published month.';
    }
    const cleanReason = reason.trim();
    if (cleanReason.length < 3) {
      return 'Please enter an emergency reason (at least 3 characters).';
    }
    if (!pin.trim()) {
      return 'Please enter your Password / PIN.';
    }
    const teamId = activeTeam.id;
    inFlightWritesRef.current += 1;
    setSyncState('syncing');
    try {
      const res = await cloudForceUnpublish(currentMonthKey, pin.trim(), cleanReason, teamId, serverUpdatedAtRef.current[teamId + '|' + currentMonthKey]);
      if (res?.updatedAt) {
        serverUpdatedAtRef.current[`${teamId}|${currentMonthKey}`] = res.updatedAt;
      }
      setAllRecords((prev) => {
        const cur = prev[currentMonthKey];
        if (!cur) return prev;
        return {
          ...prev,
          [currentMonthKey]: {
            ...cur,
            isPublished: false,
            publishedAt: undefined,
            publishedBy: undefined,
            updatedAt: res?.updatedAt ?? new Date().toISOString(),
          },
        };
      });
      setSyncState('synced');
    } catch (err) {
      const status = (err as { status?: number })?.status;
      setSyncState(!status || status >= 500 ? 'offline' : 'synced');
      return err instanceof Error ? err.message : 'Incorrect password / PIN.';
    } finally {
      inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
    }
    void syncFromCloud(true);
    return null;
  };

  const handleChangeMorningHeadcount = (count: number) => {
    if (!canChangeScheduleInputs) return;
    updateActiveRecord(
      (rec) => ({
        ...rec,
        morningHeadcount: Math.max(2, count),
      }),
      {
        action: `Set weekday morning size to ${count}`,
        category: inputEditCategory,
      }
    );
  };

  const handleChangeAfternoonHeadcount = (count: number) => {
    if (!canChangeScheduleInputs) return;
    updateActiveRecord(
      (rec) => ({
        ...rec,
        afternoonHeadcount: count,
      }),
      {
        action: `Set weekday afternoon size to ${count}`,
        category: inputEditCategory,
      }
    );
  };

  const handleReset = () => {
    if (activeRecord.isPublished || !canEditCurrentTeam) return;
    updateActiveRecord(
      () =>
        createInitialRecord(
          year,
          monthIndex,
          roster,
          false,
          allRecords[prevMonthKey] ?? null,
          activeTeam
        ),
      { action: `Reset draft for ${MONTH_NAMES[monthIndex]} ${year} (spillover preserved)` }
    );
  };

  const handleSyncBoundaryFromPrev = () => {
    if (!canEditCurrentTeam || activeRecord.isPublished || !prevBoundaryState) return;
    const { prevRec, sharedIsos, rangeLabel } = prevBoundaryState;
    if (!window.confirm('Copy all available shifts for ' + rangeLabel + ' from the previous month? This replaces differences in this draft.')) return;
    updateActiveRecord(
      (rec) => applyBoundaryCells(prevRec, rec, sharedIsos, displayedRoster),
      {
        action: `Synced shared boundary (${rangeLabel}) from ${MONTH_NAMES[prevRec.monthIndex]} ${prevRec.year}`,
        category: 'other',
      }
    );
    setSyncNotice(`Synced shared dates (${rangeLabel}) into ${MONTH_NAMES[monthIndex]} ${year}.`);
  };

  const handleToggleEditMode = () => {
    if (!canEditCurrentTeam || !activeRecord.hasGenerated) return;
    const clonedGrid: RotaGrid = {};
    const clonedRedeemed: Record<string, Record<string, boolean>> = {};
    const clonedHolRef: Record<string, Record<string, string>> = {};
    for (const m of displayedRoster) {
      clonedGrid[m.id] = { ...(activeRecord.grid[m.id] ?? {}) };
      clonedRedeemed[m.id] = { ...(activeRecord.metadata?.redeemedCOCells?.[m.id] ?? {}) };
      clonedHolRef[m.id] = { ...(activeRecord.metadata?.holidayRefCells?.[m.id] ?? {}) };
    }
    setDraftGrid(clonedGrid);
    setDraftRedeemedCO(clonedRedeemed);
    setDraftHolidayRef(clonedHolRef);
    setEditCount(0);
    setEditLockedNotice(false);
    setIsEditMode(true);
  };

  const handleSaveManualEdits = (reason?: string) => {
    if (!canEditCurrentTeam || !draftGrid) return;
    const candidate: MonthRecord = {
      ...activeRecord, grid: draftGrid, metadata: displayedMetadata,
      rosterSnapshot: displayedRoster, hasGenerated: true,
    };
    const plan = planMonthSave(candidate, allRecords, roster);
    const { invalidMorningRoles, weekendConflicts, gaps } = reviewMonthSave(plan, allRecords, roster, true);
    const morningRoleIssues = invalidMorningRoles.map(v => {
      const member = displayedRoster.find(m => m.id === v.memberId);
      const memberLabel = member ? `${member.name} (${member.role})` : v.memberId;
      return v.code === 'SLM'
        ? `${memberLabel} · ${v.date} — SLM requires an SME role.`
        : `${memberLabel} · ${v.date} — ${v.code} is normally restricted for ${member?.role ?? 'this role'} (requires SME, Mid, Junior, or Sub Junior).`;
    });
    const blocked = weekendConflicts.some(c => c.hasMorning);
    const seenConflictWeeks = new Set<string>();
    const weekendConflictIssues: string[] = [];
    for (const c of weekendConflicts) {
      const pairKey = `${c.memberId}|${c.weekMon}|${c.detail}`;
      if (seenConflictWeeks.has(pairKey)) continue;
      seenConflictWeeks.add(pairKey);
      const name = displayedRoster.find(m => m.id === c.memberId)?.name ?? c.memberId;
      weekendConflictIssues.push(
        `${name} · week of ${c.weekMon} — ${c.detail}`
      );
    }
    const creditIssues = findCreditIssues(roster, plan.history, plan.keys[0]);
    const acknowledgedKeys = new Set(
      Object.values(plan.history).flatMap((r) => r.manualSaveOverride?.creditIssueKeys ?? [])
    );
    const unbackedCO = plan.keys.flatMap((k) => {
      const monthItem = plan.history[k];
      if (!monthItem?.hasGenerated) return [];
      const prevK = adjacentMonth(k, -1);
      const prevM = plan.history[prevK]?.hasGenerated ? plan.history[prevK] : null;
      const mRoster = monthItem.rosterSnapshot ?? roster;
      const mCarry = computeCarryOver(mRoster, plan.history, monthItem.year, monthItem.monthIndex);
      return findUnbackedCOCells({
        roster: mRoster,
        days: getExtendedMonthDays(monthItem.year, monthItem.monthIndex),
        grid: monthItem.grid,
        holidays: monthItem.holidays,
        metadata: monthItem.metadata,
        carryOver: mCarry,
        previousMonthGrid: prevM?.grid ?? null,
        previousMonthRedeemed: prevM?.metadata?.redeemedCOCells ?? null,
      })
        .map((u) => ({
          ...u,
          key: JSON.stringify([k, u.memberId, 'co', u.dateIso, u.reason]),
        }))
        .filter((u) => !acknowledgedKeys.has(u.key));
    });
    const creditIssueMemberIds = new Set<string>(
      creditIssues.map((i) => {
        try {
          return String(JSON.parse(i.key)[1] ?? '');
        } catch {
          return '';
        }
      })
    );
    const extraCOIssues = unbackedCO.filter(
      (u) => !(u.reason === 'insufficient_pco' && creditIssueMemberIds.has(u.memberId))
    );
    const coverageDates = [...new Set(gaps.map(d => d.iso))];
    const issues = [
      ...morningRoleIssues,
      ...weekendConflictIssues,
      ...creditIssues.map(i => i.message),
      ...extraCOIssues.map(u => u.message),
      ...new Set(gaps.map(day => day.iso + ' — ' + day.warnings.join(', '))),
    ];
    if (blocked || (issues.length && !reason)) {
      setManualSaveWarning({ issues, blocked });
      return;
    }
    const manualReason = issues.length && reason ? reason : undefined;
    const manualSaveOverride = manualReason ? {
      reason: manualReason, acknowledgedAt: new Date().toISOString(),
      acknowledgedBy: currentAdmin?.name ?? 'Editor',
      creditIssueKeys: [
        ...new Set([
          ...(activeRecord.manualSaveOverride?.creditIssueKeys ?? []),
          ...creditIssues.map((i) => i.key),
          ...unbackedCO.map((u) => u.key),
        ]),
      ],
      coverageDates,
    } : activeRecord.manualSaveOverride;
    setManualSaveWarning(null);
    const memberById = new Map(displayedRoster.map(m => [m.id, m.name]));
    const origGrid = activeRecord.grid;
    const origRedeemed = activeRecord.metadata?.redeemedCOCells ?? {};
    const origHolRef = activeRecord.metadata?.holidayRefCells ?? {};

    const netDetails: string[] = [];
    const seenMemberDate = new Set<string>();
    for (const m of displayedRoster) {
      for (const d of days) {
        const key = `${m.id}|${d.iso}`;
        if (seenMemberDate.has(key)) continue;
        seenMemberDate.add(key);
        const beforeCode = origGrid[m.id]?.[d.iso] ?? '';
        const afterCode = draftGrid[m.id]?.[d.iso] ?? '';
        const beforeRedeem = Boolean(origRedeemed[m.id]?.[d.iso]);
        const afterRedeem = Boolean(draftRedeemedCO[m.id]?.[d.iso]);
        const beforeHolRef = origHolRef[m.id]?.[d.iso] ?? '';
        const afterHolRef = draftHolidayRef[m.id]?.[d.iso] ?? '';
        if (
          beforeCode !== afterCode ||
          beforeRedeem !== afterRedeem ||
          beforeHolRef !== afterHolRef
        ) {
          const fromLabel = beforeCode
            ? `${beforeCode}${beforeHolRef ? `(${formatShortDate(beforeHolRef)})` : ''}${
                beforeRedeem ? '[PCO]' : ''
              }`
            : 'Blank';
          const toLabel = afterCode
            ? `${afterCode}${afterHolRef ? `(${formatShortDate(afterHolRef)})` : ''}${
                afterRedeem ? '[PCO]' : ''
              }`
            : 'Blank';
          netDetails.push(`${memberById.get(m.id) ?? m.id} ${formatShortDate(d.iso)}: ${fromLabel} → ${toLabel}`);
        }
      }
    }

    const postPublish = Boolean(activeRecord.firstPublishedAt || activeRecord.isPublished);
    const preview = netDetails.slice(0, 4).join('; ');
    const extra = netDetails.length > 4 ? ` (+${netDetails.length - 4} more)` : '';
    updateActiveRecord(
      (rec) => ({
        ...rec,
        grid: draftGrid,
        manualSaveOverride,
        hasGenerated: true,
        metadata: rec.metadata
          ? {
              ...rec.metadata,
              redeemedCOCells: draftRedeemedCO,
              holidayRefCells: draftHolidayRef,
              warnings: reconcileWarningsWithGrid(
                rec.metadata.warnings ?? [],
                roster,
                days,
                draftGrid,
                rec.morningHeadcount ?? activeTeam.defaultMorningHeadcount ?? 2,
                undefined,
                rec.afternoonHeadcount ?? activeTeam.defaultAfternoonHeadcount ?? 4
              ),
            }
          : {
              holidayWorkedCells: {},
              redeemedCOCells: draftRedeemedCO,
              holidayRefCells: draftHolidayRef,
              warnings: [],
              generatedAt: new Date().toISOString(),
            },
      }),
      netDetails.length > 0 || manualReason
        ? {
            action: `Manual edits (${
              activeRecord.isPublished
                ? 'Published'
                : postPublish
                ? 'After 1st Publish'
                : 'Draft'
            }): ${preview}${extra}`,
            category: 'manual_edit',
            isPostPublish: postPublish,
            details: manualReason ? [...netDetails, `Override approved: ${manualReason}`, ...issues] : netDetails,
          }
        : undefined,
      manualReason
    );
    setIsEditMode(false);
    setDraftGrid(null);
    setEditCount(0);
  };

  const handleCancelManualEdits = () => {
    setManualSaveWarning(null);
    setIsEditMode(false);
    setDraftGrid(null);
    setEditCount(0);
  };

  const handleSelection = useCallback((memberId: string, dateIso: string) => {
    setSelectedCells(prev => toggleRotaCell(prev, memberId, dateIso));
  }, []);
  const handleLockedCell = useCallback(() => {
    if (activeRecord.hasGenerated) setEditLockedNotice(true);
  }, [activeRecord.hasGenerated]);

  const applyCellChanges = (
    cells: Iterable<RotaCellAddress>, code: ShiftCode, redeem = false, holidayRef?: string
  ) => {
    if (!canEditCurrentTeam || !isEditMode || !draftGrid) return;
    const edit = editRotaCells(draftGrid, draftRedeemedCO, draftHolidayRef, cells, code, redeem, holidayRef);
    if (!edit.count) return;
    setDraftGrid(edit.grid);
    setDraftRedeemedCO(edit.redeemed);
    setDraftHolidayRef(edit.references);
    setEditCount(prev => prev + edit.count);
  };

  const handleCellChange = (
    memberId: string, dateIso: string, nextCode: ShiftCode, redeemPCO = false, holidayRefDate?: string
  ) => applyCellChanges([{ memberId, dateIso }], nextCode, redeemPCO, holidayRefDate);

  const handleDeleteMonth = async (monthKey: string) => {
    if (!canEditCurrentTeam || !loadSessionToken() || inFlightWritesRef.current || unsavedRef.current) return;
    if (!window.confirm('Delete the saved draft for ' + monthKey + '?')) return;
    const teamId = activeTeam.id;
    inFlightWritesRef.current += 1;
    try {
      await cloudDeleteMonth(monthKey, teamId, serverUpdatedAtRef.current[teamId+'|'+monthKey]);
      delete serverUpdatedAtRef.current[teamId+'|'+monthKey];
      setAllRecords(prev => {
        const next = {...prev};
        delete next[monthKey];
        return next;
      });
    } catch (error) {
      setSyncNotice(error instanceof Error ? error.message : 'Delete failed. Refresh and try again.');
      return;
    } finally {
      inFlightWritesRef.current -= 1;
    }
    void syncFromCloud(true);
  };

  const handleExportExcel = async () => {
    try {
      await exportToExcel({
      teamName: activeTeam.name,
      locations: activeTeam.locations,
      year,
      monthIndex,
      roster: displayedRoster,
      days,
      grid: activeRecord.grid,
      holidays: activeRecord.holidays,
      holidayRefCells: activeRecord.metadata?.holidayRefCells,
      stats,
      coverage,
      });
      appendAudit(`Exported Excel (.xlsx) for ${MONTH_NAMES[monthIndex]} ${year}`);
    } catch {
      setSyncNotice('Workbook download failed. Check your connection and try again.');
    }
  };

  const handleExportCsv = () => {
    exportToCsv({
      teamName: activeTeam.name,
      locations: activeTeam.locations,
      year,
      monthIndex,
      roster: displayedRoster,
      days,
      grid: activeRecord.grid,
      holidays: activeRecord.holidays,
      holidayRefCells: activeRecord.metadata?.holidayRefCells,
      stats,
      coverage,
    });
    appendAudit(`Exported CSV for ${MONTH_NAMES[monthIndex]} ${year}`);
  };

  const handleExportBackup = () => {
    exportBackupJson({ teamId:activeTeam.id, roster, months: allRecords, accessConfig:{admins:[],requests:[]}, auditLog:[] });
    appendAudit('Exported JSON backup');
  };

  const handleRestoreVersion = async (
    targetMonthKey: string,
    versionRecord: MonthRecord,
    revisionLabel: string,
    sourceTeamId: string
  ): Promise<boolean> => {
    try {
      assertRestoreTeam(sourceTeamId, activeTeamRef.current.id, selectedTeamKeyRef.current, activeTeamRef.current.slug);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'The active team changed.');
      return false;
    }
    if (!canEditCurrentTeam || !loadSessionToken()) {
      window.alert('Sign in with edit permission to restore a saved version.');
      return false;
    }
    if (unsavedRef.current || inFlightWritesRef.current > 0) {
      window.alert('Wait for pending cloud sync to finish before restoring a version.');
      return false;
    }
    if (isEditMode && targetMonthKey === currentMonthKey && editCount > 0) {
      window.alert('Save or cancel your pending Manual Edits before restoring a version.');
      return false;
    }
    const keyMatch = /^([1-9]\d{3})-(0[1-9]|1[0-2])$/.exec(targetMonthKey);
    if (!keyMatch) {
      window.alert('Invalid month key for version restore.');
      return false;
    }
    const rYear = Number(keyMatch[1]);
    const rMonthIndex = Number(keyMatch[2]) - 1;
    const existing = allRecordsRef.current[targetMonthKey];
    const keepPublished = Boolean(existing?.isPublished);

    const restoredRec: MonthRecord = {
      ...versionRecord,
      monthKey: targetMonthKey,
      year: rYear,
      monthIndex: rMonthIndex,
      isPublished: keepPublished,
      firstPublishedAt: keepPublished
        ? existing?.firstPublishedAt ?? versionRecord.firstPublishedAt
        : existing?.firstPublishedAt,
      firstPublishedBy: keepPublished
        ? existing?.firstPublishedBy ?? versionRecord.firstPublishedBy
        : existing?.firstPublishedBy,
      publishedAt: keepPublished ? existing?.publishedAt ?? versionRecord.publishedAt : undefined,
      publishedBy: keepPublished ? existing?.publishedBy ?? versionRecord.publishedBy : undefined,
      updatedAt: new Date().toISOString(),
    };

    try {
      validateMonth(targetMonthKey, restoredRec, rosterRef.current);
      validateCredits(
        rosterRef.current,
        { ...allRecordsRef.current, [targetMonthKey]: restoredRec },
        targetMonthKey
      );
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Saved version is not valid for current roster/credits.');
      return false;
    }

    const displayDate = Number.isFinite(Date.parse(revisionLabel))
      ? new Date(revisionLabel).toLocaleString()
      : revisionLabel;
    const promptMsg = keepPublished
      ? `${targetMonthKey} is currently Published.\n\nRestore schedule & inputs from ${displayDate} onto the published rota (staying Published)?`
      : `Restore ${targetMonthKey} draft to saved version from ${displayDate}?`;
    if (!window.confirm(promptMsg)) return false;

    const teamId = sourceTeamId;
    const key = `${teamId}|${targetMonthKey}`;
    const audit: CloudAuditInput = {
      action: `Restored ${targetMonthKey} from saved version (${displayDate})`,
      monthKey: targetMonthKey,
      category: keepPublished ? 'manual_edit' : 'other',
      isPostPublish: Boolean(existing?.firstPublishedAt || keepPublished),
    };

    let restoredOk = false;
    inFlightWritesRef.current += 1;
    setSyncState('syncing');
    writeQueueRef.current = writeQueueRef.current
      .catch(() => {})
      .then(async () => {
        try {
          const expectedUpdatedAt = serverUpdatedAtRef.current[key];
          const res = await cloudSaveMonth(
            targetMonthKey,
            restoredRec,
            audit,
            teamId,
            expectedUpdatedAt,
            false,
            undefined,
            adjacentRevisions(teamId, targetMonthKey)
          );
          const nextUpdatedAt = res?.updatedAt ?? restoredRec.updatedAt;
          if (res?.updatedAt) {
            serverUpdatedAtRef.current[key] = res.updatedAt;
            setAllRecords((prev) => {
              const cur = prev[targetMonthKey];
              if (!cur || cur.updatedAt === res.updatedAt) return prev;
              return {
                ...prev,
                [targetMonthKey]: { ...cur, updatedAt: res.updatedAt },
              };
            });
          }
          const finalRec: MonthRecord = { ...restoredRec, updatedAt: nextUpdatedAt };
          setAllRecords((prev) => ({
            ...prev,
            [targetMonthKey]: finalRec,
          }));
          if (targetMonthKey === currentMonthKey) {
            setIsEditMode(false);
            setDraftGrid(null);
            setEditCount(0);
            setPendingOverrides([]);
          }
          pendingRetryRef.current = null;
          setCanRetrySync(false);
          setSyncState('synced');
          setLastSync(new Date().toLocaleTimeString());
          setSyncNotice(`Restored ${targetMonthKey} from saved version (${displayDate}).`);
          restoredOk = true;
          await syncFromCloud(true);
        } catch (err) {
          const status = (err as { status?: number })?.status;
          if (status === 401) {
            handleAuthRevoked();
            return;
          }
          setSyncState(!status || status >= 500 ? 'offline' : 'synced');
          if (status === 409) {
            void syncFromCloud(false);
            window.alert('Another session changed this rota. Latest version synced — please try restoring again.');
          } else {
            window.alert(err instanceof Error ? err.message : 'Failed to restore saved version.');
          }
        } finally {
          inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
        }
      });

    await writeQueueRef.current;
    return restoredOk;
  };

  const handleImportBackup = async (file: File) => {
    const importTeamId = activeTeamRef.current.id;
    try {
      const text = await file.text();
      assertRestoreTeam(importTeamId, activeTeamRef.current.id, selectedTeamKeyRef.current, activeTeamRef.current.slug);
      let parsed: { roster: TeamMember[]; months: Record<string, MonthRecord>; teamId?: string };
      try {
        parsed = parseBackupJson(text);
      } catch (fullErr) {
        let singleRaw: unknown = null;
        try {
          singleRaw = JSON.parse(text);
        } catch {
          throw fullErr;
        }
        const maybeMonth = singleRaw as Partial<MonthRecord> | null;
        if (
          maybeMonth &&
          typeof maybeMonth === 'object' &&
          !Array.isArray(maybeMonth) &&
          typeof maybeMonth.monthKey === 'string' &&
          maybeMonth.grid &&
          Array.isArray(maybeMonth.weekends)
        ) {
          await handleRestoreVersion(
            maybeMonth.monthKey,
            maybeMonth as MonthRecord,
            file.name,
            importTeamId
          );
          return;
        }
        throw fullErr;
      }
      if (!loadSessionToken()) throw new Error('Sign in as a team administrator to restore a backup.');
      if (unsavedRef.current || inFlightWritesRef.current) throw new Error('Resolve outstanding changes before restoring.');
      if (parsed.teamId && parsed.teamId !== activeTeam.id) throw new Error('This backup belongs to another team.');
      const summary = [
        'Restore ' + activeTeam.name + ' (' + activeTeam.id + ')?',
        'Source team ' + (parsed.teamId || 'unknown, legacy file') + ' · ' + (JSON.parse(text).exportedAt || 'unknown export date'),
        'Members ' + roster.length + ' → ' + parsed.roster.length,
        'Months ' + Object.keys(allRecords).length + ' → ' + Object.keys(parsed.months).length,
        'This replaces all roster and schedule records. Accounts and existing audit history stay unchanged.',
      ].join('\n');
      if (!window.confirm(summary)) return;
      if (window.confirm('Download a snapshot of the current roster and rotas before replacing them?')) handleExportBackup();
      await cloudImportBackup(parsed.roster, parsed.months, activeTeam.id);
      await syncFromCloud(false);
      setSyncNotice('Restored the roster and rotas for ' + activeTeam.name + '.');
    } catch (err) {
      window.alert(
        err instanceof Error ? err.message : 'Could not import backup: invalid JSON file.'
      );
    }
  };

  const handleRosterChange = (nextRoster: TeamMember[]) => {
    if (!canEditCurrentTeam) return;
    setRoster(nextRoster);
    if (currentAdmin) {
      appendAudit(`Updated team roster (${nextRoster.length} members)`, currentMonthKey, {
        category: 'team',
      });
      if (loadSessionToken()) {
        const teamId = activeTeam.id;
        inFlightWritesRef.current += 1;
        setSyncState('syncing');
        void (async () => {
          let ok = false;
          try {
            await cloudSaveRoster(nextRoster, currentMonthKey, teamId);
            ok = true;
          } catch (err) {
            if ((err as { status?: number })?.status === 401) {
              handleAuthRevoked();
            } else {
              setCanRetrySync(false);
              pendingRetryRef.current = null;
              retainChanges(err instanceof Error ? err.message : 'Roster save failed.');
            }
          } finally {
            inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
          }
          if (ok) void syncFromCloud(true);
        })();
      }
    }
  };

  const handleSwitchTeam = (slugOrId: string) => {
    if (unsavedRef.current || inFlightWritesRef.current) {
      window.alert('Resolve pending changes before switching teams.');
      return;
    }
    if (isEditMode && editCount > 0) {
      const ok = window.confirm(
        `You have ${editCount} unsaved manual edit(s). Discard them and switch teams?`
      );
      if (!ok) return;
    }
    const target = teams.find(
      (t) => t.slug.toLowerCase() === slugOrId.toLowerCase() || t.id === slugOrId
    );
    const targetSlug = target?.slug ?? slugOrId;
    const targetId = target?.id ?? slugOrId;

    setIsTeamMenuOpen(false);
    setIsViewerPreview(false);
    setIsEditMode(false);
    setDraftGrid(null);
    setEditCount(0);
    setIsForceUnpublishOpen(false);
    setEditLockedNotice(false);
    setPendingOverrides([]);
    setActiveTab('grid');

    setSelectedTeamKey(targetSlug);
    selectedTeamKeyRef.current = targetSlug;
    setTeamUrlParam(targetSlug);

    setRoster(loadRoster(targetId));
    setAllRecords(loadMonthRecords(targetId));
    setAccessConfig(loadAccessConfig(targetId));
    setAuditLog(loadAuditLog(targetId));

    void syncFromCloud(false, targetSlug);
  };

  const handleLoginAttempt = async (userId: string, pin: string, nextPin?: string): Promise<string | null> => {
    try {
      const res = await cloudLogin({ userId, teamId: activeTeam.id }, pin, nextPin);
      saveSessionToken(res.token);
      unsavedRef.current = false;
      pendingRetryRef.current = null;
      setUnsaved('');
      setCanRetrySync(false);
      setCurrentAdmin(res.user);
      await syncFromCloud(false);
      return null;
    } catch (err) {
      if ((err as { status?: number })?.status === 428) return 'PASSWORD_SETUP_REQUIRED';
      return err instanceof Error ? err.message : 'Incorrect password / PIN.';
    }
  };

  const handleSubmitAccessRequest = async (
    req: Omit<EditAccessRequest, 'id' | 'status' | 'requestedAt'>
  ): Promise<string | null> => {
    try {
      await cloudRequestEditAccess({
        ...req,
        teamId: activeTeam.id,
        monthKey: currentMonthKey,
      });
      await syncFromCloud(true);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Could not submit access request.';
    }
  };

  const handleApproveAccessRequest = async (requestId: string): Promise<string | null> => {
    if (!isTeamAdminForCurrent) return 'Team Admin or Super Admin access required.';
    try {
      await cloudApproveAccessRequest(requestId, currentMonthKey, activeTeam.id);
      await syncFromCloud(true);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Could not approve request.';
    }
  };

  const handleRejectAccessRequest = async (requestId: string): Promise<string | null> => {
    if (!isTeamAdminForCurrent) return 'Team Admin or Super Admin access required.';
    try {
      await cloudRejectAccessRequest(requestId, currentMonthKey, activeTeam.id);
      await syncFromCloud(true);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Could not decline request.';
    }
  };

  const handleGrantEditor = async (
    name: string,
    pin: string,
    memberId?: string
  ): Promise<string | null> => {
    if (!isTeamAdminForCurrent) return 'Team Admin or Super Admin access required.';
    try {
      await cloudGrantEditor(name, pin, memberId, currentMonthKey, activeTeam.id);
      await syncFromCloud(true);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Could not add editor.';
    }
  };

  const handleRevokeEditor = async (userId: string): Promise<string | null> => {
    if (!isTeamAdminForCurrent) return 'Team Admin or Super Admin access required.';
    try {
      await cloudRevokeEditor(userId, currentMonthKey, activeTeam.id);
      await syncFromCloud(true);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Could not revoke access.';
    }
  };

  const handleResetEditorPin = async (
    userId: string,
    newPin: string
  ): Promise<string | null> => {
    if (!isTeamAdminForCurrent) return 'Team Admin or Super Admin access required.';
    try {
      await cloudResetEditorPin(userId, newPin, currentMonthKey, activeTeam.id);
      await syncFromCloud(true);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Could not reset password.';
    }
  };

  const handleChangeOwnPassword = async (
    adminId: string,
    currentPin: string,
    nextPin: string
  ): Promise<string | null> => {
    if (!currentAdmin || currentAdmin.id !== adminId) {
      return 'You can change only your own password.';
    }
    try {
      await cloudChangeOwnPassword(currentPin, nextPin, currentMonthKey, activeTeam.id);
      await syncFromCloud(true);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Could not update password.';
    }
  };

  const handleCreateTeam = async (input: {
    name: string;
    slug?: string;
    locations: string[];
    defaultMorningHeadcount: number;
    defaultAfternoonHeadcount: number;
    defaultWeekendMode: WeekendMode;
    defaultStandby: boolean;
    adminName?: string;
    adminPin?: string;
    makeDefault?: boolean;
  }): Promise<string | null> => {
    if (!isSuperAdmin) return 'Super Admin access required.';
    try {
      const res = await cloudCreateTeam(input);
      if (res.team) {
        handleSwitchTeam(res.team.slug);
      } else {
        await syncFromCloud(false);
      }
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Could not create team.';
    }
  };

  const handleUpdateTeam = async (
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
  ): Promise<string | null> => {
    if (!isSuperAdmin) return 'Super Admin access required.';
    try {
      await cloudUpdateTeam(teamId, patch);
      await syncFromCloud(true);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Could not update team.';
    }
  };

  const handleAssignTeamAdmin = async (
    teamId: string,
    input: { userId?: string; name?: string; pin?: string; memberId?: string }
  ): Promise<string | null> => {
    if (!isSuperAdmin) return 'Super Admin access required.';
    try {
      await cloudAssignTeamAdmin(teamId, input);
      await syncFromCloud(true);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Could not assign Team Admin.';
    }
  };

  const handleDeleteTeam = async (teamId: string): Promise<string | null> => {
    if (!isSuperAdmin) return 'Super Admin access required.';
    try {
      await cloudDeleteTeam(teamId);
      const fallback = teams.find((t) => t.id !== teamId && t.isDefault) ?? teams.find((t) => t.id !== teamId);
      if (fallback) {
        handleSwitchTeam(fallback.slug);
      } else {
        await syncFromCloud(false);
      }
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Could not delete team.';
    }
  };

  const pendingAccessCount = (accessConfig.requests ?? []).filter(
    (r) => r.status === 'pending'
  ).length;
  const publishedMonths = useMemo(
    () =>
      Object.values(allRecords)
        .filter((r) => Boolean(r.isPublished))
        .sort((a, b) => b.monthKey.localeCompare(a.monthKey))
        .map((r) => ({ year: r.year, monthIndex: r.monthIndex, monthKey: r.monthKey })),
    [allRecords]
  );

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      {/* Top Navbar */}
      <header ref={headerRef} className="rota-header sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2.5 px-3 py-2.5 sm:px-6 sm:py-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-lg bg-emerald-800 text-white shadow-xs shrink-0">
              <Database className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>

            {/* Direct Default Team + Header Team Switcher Dropdown */}
            <div ref={teamMenuRef} className="relative min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsTeamMenuOpen((v) => !v)}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-left text-sm font-bold tracking-tight text-slate-900 hover:bg-slate-100 sm:text-base"
                  title="Switch Team Rota"
                  aria-expanded={isTeamMenuOpen}
                >
                  <span className="truncate">{activeTeam.name}</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" />
                </button>
              </div>
              <p className="text-[11px] sm:text-xs text-slate-500 truncate">
                {MONTH_NAMES[monthIndex]} {year} ·{' '}
                {isInEditView && currentAdmin
                  ? `${
                      isSuperAdmin
                        ? 'Super Admin'
                        : isTeamAdminForCurrent
                        ? 'Team Admin'
                        : 'Editor'
                    } (${currentAdmin.name})`
                  : isViewerPreview && currentAdmin
                  ? `Viewer Mode (${currentAdmin.name}) · Published rotas only`
                  : 'Team View · Published rotas only'}
              </p>

              {isTeamMenuOpen && (
                <div className="absolute left-0 top-full z-50 mt-2 w-72 sm:w-80 rounded-xl border border-slate-200 bg-white p-2 shadow-xl space-y-1">
                  <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Teams ({teams.length})
                  </div>
                  <div className="max-h-64 overflow-y-auto space-y-1">
                    {teams.map((t) => {
                      const isSel = t.id === activeTeam.id;
                      const latestPubMonth = isSel
                        ? publishedMonths[0]?.monthKey
                        : t.latestPublishedMonthKey;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => handleSwitchTeam(t.slug)}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition ${
                            isSel
                              ? 'border-emerald-300 bg-emerald-50/70 font-semibold text-emerald-950'
                              : 'border-transparent hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-slate-900">{t.name}</div>
                            <div className="truncate text-[10px] text-slate-500">
                              {t.locations.join(', ')}
                              {t.teamAdminName ? ` · Admin: ${t.teamAdminName}` : ''}
                            </div>
                          </div>
                          {latestPubMonth ? (
                            <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                              {latestPubMonth}
                            </span>
                          ) : (
                            <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">
                              Unpublished
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {isSuperAdmin && !isViewerPreview && (
                    <div className="border-t border-slate-200 pt-1.5 mt-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setIsTeamMenuOpen(false);
                          setIsManageTeamsModalOpen(true);
                        }}
                        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Create / Manage Teams
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void syncFromCloud(false)}
              title={
                syncState === 'offline'
                  ? 'Cloud connection unreachable — tap to retry sync'
                  : 'Synced across all devices via Cloudflare D1 — tap to refresh'
              }
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                syncState === 'offline'
                  ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                  : syncState === 'syncing' || syncState === 'connecting'
                  ? 'border-sky-200 bg-sky-50 text-sky-800'
                  : 'border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100'
              }`}
            >
              {syncState === 'offline' ? (
                <CloudOff className="h-3.5 w-3.5" />
              ) : syncState === 'syncing' || syncState === 'connecting' ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Cloud className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {syncState === 'offline'
                  ? 'Offline'
                  : syncState === 'syncing' || syncState === 'connecting'
                  ? 'Syncing'
                  : lastSync ? 'Last synced at ' + lastSync : 'Connected'}
              </span>
            </button>

            {isInEditView && activeRecord.hasGenerated && (
              <div className="hidden sm:flex items-center gap-1.5">
                <div
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
                    criticalDaysCount > 0
                      ? 'border-red-200 bg-red-50 text-red-700'
                      : warningDaysCount > 0
                      ? 'border-amber-200 bg-amber-50 text-amber-800'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  }`}
                >
                  {criticalDaysCount > 0 || warningDaysCount > 0 ? (
                    <>
                      <AlertTriangle className="h-3.5 w-3.5" />
                      <span>
                        {warningDaysCount} day{warningDaysCount === 1 ? '' : 's'} with alerts
                      </span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Full coverage OK</span>
                    </>
                  )}
                </div>
                {fairnessWarnCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('fairness')}
                    className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                    title="View flagged fairness misses"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                    <span>
                      {fairnessAlerts.length} fairness flag{fairnessAlerts.length === 1 ? '' : 's'}
                    </span>
                  </button>
                )}
              </div>
            )}

            {canEditCurrentTeam && (
              <button
                type="button"
                onClick={() => setIsViewerPreview((v) => !v)}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 py-1.5 text-xs font-semibold shadow-xs transition ${
                  isViewerPreview
                    ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
                title={
                  isViewerPreview
                    ? 'Return to Edit Mode with scheduling controls and Flag Summary'
                    : 'Preview read-only Viewer Mode (no audit/flags/controls)'
                }
              >
                {isViewerPreview ? (
                  <>
                    <Pencil className="h-3.5 w-3.5 text-amber-700" />
                    <span>Edit Mode</span>
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5 text-slate-600" />
                    <span>Viewer Mode</span>
                  </>
                )}
              </button>
            )}

            {isSuperAdmin && !isViewerPreview && (
              <button
                id="manage-teams-trigger"
                type="button"
                onClick={() => setIsManageTeamsModalOpen(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-indigo-800 shadow-xs hover:bg-indigo-100"
              >
                <Building2 className="h-4 w-4 text-indigo-700" />
                <span className="hidden sm:inline">Manage Teams</span>
                <span className="sm:hidden">Teams</span> ({teams.length})
              </button>
            )}

            {isInEditView && (
              <button
                type="button"
                onClick={() => setIsTeamModalOpen(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50"
              >
                <Users className="h-4 w-4 text-slate-600" />
                <span className="hidden sm:inline">Team Manager</span>
                <span className="sm:hidden">Members</span> ({roster.length})
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsAccessModalOpen(true)}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-semibold shadow-xs transition ${
                currentAdmin
                  ? 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'bg-slate-900 text-white hover:bg-slate-800'
              }`}
            >
              {currentAdmin ? (
                <>
                  <ShieldCheck className="h-4 w-4 text-emerald-700" />
                  <span>
                    {isSuperAdmin
                      ? 'Super Admin'
                      : isTeamAdminForCurrent
                      ? 'Team Admin'
                      : currentAdmin.teamId && currentAdmin.teamId !== activeTeam.id
                      ? 'Signed In (Read-Only)'
                      : 'Editor'}
                    : {currentAdmin.name}
                  </span>
                  {isTeamAdminForCurrent && pendingAccessCount > 0 && (
                    <span className="rounded-full bg-amber-500 px-1.5 py-0.2 text-[10px] font-bold text-white">
                      {pendingAccessCount} req
                    </span>
                  )}
                </>
              ) : (
                <>
                  <Lock className="h-3.5 w-3.5" />
                  <span>Login / Request Access</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1600px] space-y-4 px-2.5 py-3 sm:px-6 sm:py-4">
        {currentAdmin && !canEditCurrentTeam && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs text-indigo-950">
            <span>
              Viewing <strong>{activeTeam.name}</strong> in <strong>Read-Only</strong> mode — your
              account edits another team.
            </span>
            {currentAdmin.teamId && (
              <button
                type="button"
                onClick={() => handleSwitchTeam(currentAdmin.teamId!)}
                className="font-semibold text-indigo-800 hover:underline"
              >
                Switch to My Team
              </button>
            )}
          </div>
        )}
        {Object.values(cacheErrors).some(Boolean) && (
          <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
            Local storage is unavailable or full. Check cloud sync before closing this tab.
          </p>
        )}
        {unsaved && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-red-50 p-3 text-sm text-red-950">
            <span>{unsaved} Changes in this tab are not synced. Download a copy before reloading.</span>
            {canRetrySync && (
              <button type="button" className="font-semibold underline" onClick={handleRetryPendingSave}>
                Retry sync
              </button>
            )}
            <button type="button" className="font-semibold underline" onClick={handleExportBackup}>Download recovery copy</button>
            <button type="button" className="underline" onClick={() => {
              if (!window.confirm('Discard unsynced changes in this tab and reload the server version?')) return;
              unsavedRef.current = false;
              pendingRetryRef.current = null;
              setCanRetrySync(false);
              setUnsaved('');
              void syncFromCloud(false);
            }}>Reload from cloud</button>
          </div>
        )}
        {syncNotice && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-amber-950">
            <span>{syncNotice}</span>
            <button
              type="button"
              onClick={() => setSyncNotice(null)}
              className="font-semibold text-amber-900 hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}
        {isViewerPreview && canEditCurrentTeam && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-950">
            <span>
              Viewing <strong>{activeTeam.name}</strong> in <strong>Viewer Mode preview</strong> —
              edit controls, Flag Summary, and audit tables are hidden.
            </span>
            <button
              type="button"
              onClick={() => setIsViewerPreview(false)}
              className="rounded-md bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Switch to Edit Mode
            </button>
          </div>
        )}
        {!isInEditView ? (
          <ViewerDashboard
            locations={activeTeam.locations}
            year={year}
            monthIndex={monthIndex}
            onChangeMonthYear={handleChangeMonthYear}
            roster={displayedRoster}
            days={days}
            grid={activeRecord.grid}
            holidays={activeRecord.holidays}
            holidayRefCells={activeRecord.metadata?.holidayRefCells}
            leaveRequests={activeRecord.leaveRequests}
            stats={stats}
            unbackedCOCells={unbackedCOCells}
            hasGenerated={activeRecord.hasGenerated}
            isPublished={Boolean(activeRecord.isPublished)}
            publishedBy={activeRecord.publishedBy}
            publishedMonths={publishedMonths}
            onOpenLogin={() => setIsAccessModalOpen(true)}
          />
        ) : (
          <>
            <DeferredSection>
            <ControlPanel
              key={JSON.stringify([activeTeam.id, currentMonthKey])}
              locations={activeTeam.locations}
              year={year}
              monthIndex={monthIndex}
              maxDateIso={maxDateIso}
              onChangeMonthYear={handleChangeMonthYear}
              morningHeadcount={activeMorningHeadcount}
              onChangeMorningHeadcount={handleChangeMorningHeadcount}
              afternoonHeadcount={activeAfternoonHeadcount}
              onChangeAfternoonHeadcount={handleChangeAfternoonHeadcount}
              teamDefaults={{
                morning: activeTeam.defaultMorningHeadcount ?? 2,
                afternoon: activeTeam.defaultAfternoonHeadcount ?? 4,
                weekendMode: activeTeam.defaultWeekendMode ?? 'reduced',
                enableStandby: activeTeam.defaultStandby ?? true,
              }}
              roster={displayedRoster}
              stats={stats}
              holidays={activeRecord.holidays}
              grid={displayedGrid}
              days={days}
              metadata={displayedMetadata}
              carryOver={carryOver}
              previousMonthGrid={prevMonthGrid}
              previousMonthRedeemed={prevMonthRedeemed}
              onAddHoliday={handleAddHoliday}
              onAddHolidayAll={handleAddHolidayAll}
              onRemoveHoliday={handleRemoveHoliday}
              leaveRequests={activeRecord.leaveRequests}
              onAddLeaveRequest={handleAddLeaveRequest}
              onUpdateLeaveRequest={handleUpdateLeaveRequest}
              onRemoveLeaveRequest={handleRemoveLeaveRequest}
              weekends={activeRecord.weekends}
              onUpdateWeekend={handleUpdateWeekend}
              onGenerate={handleGenerate}
              onReset={handleReset}
              onExportExcel={handleExportExcel}
              onExportCsv={handleExportCsv}
              hasGenerated={activeRecord.hasGenerated}
              generatedAt={activeRecord.metadata?.generatedAt}
              isPublished={Boolean(activeRecord.isPublished)}
              publishedAt={activeRecord.publishedAt}
              publishedBy={activeRecord.publishedBy}
              onPublish={handlePublish}
              onRequestForceUnpublish={() => setIsForceUnpublishOpen(true)}
              isEditMode={isEditMode}
              unsavedEditCount={editCount}
              onToggleEditMode={handleToggleEditMode}
              onSaveManualEdits={() => handleSaveManualEdits()}
              onCancelManualEdits={handleCancelManualEdits}
            />
            </DeferredSection>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-[240px] flex-1">
                <ShiftLegend />
              </div>
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                {activeTab === 'grid' && (
                  <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 shadow-xs">
                    <button
                      type="button"
                      onClick={() => setGridViewMode('grid')}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                        gridViewMode === 'grid'
                          ? 'bg-emerald-700 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <LayoutGrid className="h-3.5 w-3.5" />
                      Grid
                    </button>
                    <button
                      type="button"
                      onClick={() => setGridViewMode('cards')}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                        gridViewMode === 'cards'
                          ? 'bg-emerald-700 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <List className="h-3.5 w-3.5" />
                      Day Cards
                    </button>
                  </div>
                )}
                <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-white p-1 shadow-xs overflow-x-auto max-w-full">
                  <button
                    type="button"
                    onClick={() => setActiveTab('grid')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                      activeTab === 'grid'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <CalendarRange className="h-3.5 w-3.5" />
                    Rota View
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('fairness')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                      activeTab === 'fairness'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Users className="h-3.5 w-3.5" />
                    Fairness
                    {fairnessAlerts.length > 0 && (
                      <span
                        className={`ml-0.5 rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                          activeTab === 'fairness'
                            ? 'bg-amber-400 text-slate-900'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {fairnessAlerts.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('history')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                      activeTab === 'history'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <History className="h-3.5 w-3.5" />
                    History &amp; Audit
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('rules')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                      activeTab === 'rules'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    Rota Rules
                  </button>
                </div>
              </div>
            </div>

            {activeTab === 'grid' && (
              <>
                {prevBoundaryState && (
                  <div
                    role="status"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 text-xs text-sky-950"
                  >
                    <span>
                      <strong>Shared dates differ.</strong> Compare{' '}
                      <code>{prevBoundaryState.rangeLabel}</code> with{' '}
                      {MONTH_NAMES[prevBoundaryState.prevRec.monthIndex]} {prevBoundaryState.prevRec.year}.
                    </span>
                    {canEditCurrentTeam && !activeRecord.isPublished && (
                      <button
                        type="button"
                        onClick={handleSyncBoundaryFromPrev}
                        className="rounded-md bg-sky-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-sky-800"
                      >
                        {`Pull from ${MONTH_NAMES[prevBoundaryState.prevRec.monthIndex]}`}
                      </button>
                    )}
                  </div>
                )}
                {canEditCurrentTeam && activeRecord.manualSaveOverride && (
                  <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                    Manual save exception acknowledged by {activeRecord.manualSaveOverride.acknowledgedBy}. Review History &amp; Audit for details.
                  </div>
                )}
                {isEditMode && (
                  <div
                    style={{ top: `calc(var(--rota-sticky-height, ${headerHeight}px) + 4px)` }}
                    className="sticky z-30 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-xs shadow-sm"
                  >
                    <span className="font-medium text-amber-950">
                      <strong>Manual Edit Mode Active</strong> ·{' '}
                      {editCount === 0
                        ? 'Inputs save immediately and are logged. Shift-cell edits below are buffered.'
                        : `Inputs save immediately and are logged. ${editCount} unsaved shift-cell change(s) pending.`}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSaveManualEdits()}
                        className="rounded-md bg-emerald-700 px-3 py-1 font-semibold text-white hover:bg-emerald-800"
                      >
                        Save Changes
                      </button>
                      <button
                        type="button"
                        onClick={handleCancelManualEdits}
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
                {isEditMode && draftGrid && <CellSelectionToolbar active={cellSelectionMode} count={selectedCells.size}
                  onStart={() => { setSelectedCells(new Map()); setCellSelectionMode(true); }}
                  onExit={() => { setSelectedCells(new Map()); setCellSelectionMode(false); }}
                  onClear={() => setSelectedCells(new Map())}
                  onApply={(code, redeemPCO) => {
                    applyCellChanges(selectedCells.values(), code, redeemPCO);
                    setSelectedCells(new Map());
                  }} />}
                {!isEditMode && editLockedNotice && activeRecord.hasGenerated && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2 text-xs text-sky-950">
                    <span>
                      Grid cells are locked to prevent accidental edits. Click{' '}
                      <strong>Enable Manual Edit</strong> to modify individual cells.
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleToggleEditMode}
                        className="rounded-md bg-slate-900 px-2.5 py-1 font-semibold text-white hover:bg-slate-800"
                      >
                        Enable Manual Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditLockedNotice(false)}
                        className="text-slate-500 hover:text-slate-800"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}
                {gridViewMode === 'cards' ? (
                  <DayCardView
                    locations={activeTeam.locations}
                    roster={displayedRoster}
                    days={days}
                    grid={displayedGrid}
                    holidays={activeRecord.holidays}
                    coverage={coverage}
                    redeemedCOCells={displayedMetadata?.redeemedCOCells}
                    holidayRefCells={displayedMetadata?.holidayRefCells}
                    metadata={displayedMetadata}
                    carryOver={carryOver}
                    previousMonthGrid={prevMonthGrid}
                    previousMonthRedeemed={prevMonthRedeemed}
                    readOnly={!isEditMode}
                    selectionMode={isEditMode && cellSelectionMode}
                    selectedCells={selectedCells}
                    onSelectCell={handleSelection}
                    onCellChange={handleCellChange}
                    onLockedCellClick={handleLockedCell}
                  />
                ) : (
                  <RotaGridTable
                    locations={activeTeam.locations}
                    roster={displayedRoster}
                    days={days}
                    grid={displayedGrid}
                    holidays={activeRecord.holidays}
                    stats={stats}
                    coverage={coverage}
                    redeemedCOCells={displayedMetadata?.redeemedCOCells}
                    holidayRefCells={displayedMetadata?.holidayRefCells}
                    metadata={displayedMetadata}
                    carryOver={carryOver}
                    previousMonthGrid={prevMonthGrid}
                    previousMonthRedeemed={prevMonthRedeemed}
                    unbackedCOCells={unbackedCOCells}
                    onCellChange={handleCellChange}
                    readOnly={!isEditMode}
                    selectionMode={isEditMode && cellSelectionMode}
                    selectedCells={selectedCells}
                    onSelectCell={handleSelection}
                    onLockedCellClick={handleLockedCell}
                  />
                )}
                {activeRecord.hasGenerated && isInEditView && (() => {
                  const flagMeta: Array<{ key: FlagCategory; label: string }> = [
                    { key: 'missing_role', label: 'Missed Roles / SME' },
                    { key: 'bargained_headcount', label: 'Bargained IA / Low HC' },
                    { key: 'rare_role', label: 'Mid SLA / SME Alerts / Lead' },
                    { key: 'weekend_weekday_work', label: 'Wknd DBA Weekday Work' },
                    { key: 'weekend_weekday_off', label: 'Wknd DBA Off' },
                    { key: 'co_credit', label: 'CO / Pending CO Issues' },
                    { key: 'schedule_exception', label: 'Schedule Exceptions' },
                  ];
                  const counts = new Map<FlagCategory, number>();
                  for (const item of flagSummary) {
                    counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
                  }
                  const activeFilter =
                    flagCategoryFilter !== 'all' && (counts.get(flagCategoryFilter) ?? 0) > 0
                      ? flagCategoryFilter
                      : 'all';
                  const filteredFlags =
                    activeFilter === 'all'
                      ? flagSummary
                      : flagSummary.filter((f) => f.category === activeFilter);
                  const visibleFlags = showAllFlags ? filteredFlags : filteredFlags.slice(0, 8);

                  if (flagSummary.length === 0 && fairnessAlerts.length === 0) {
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-2 text-xs text-emerald-900">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          Flag Summary: 0 flags — SLM/SLA/IML/IAL, bargained IA, CO credits, Weekend DBA weekdays, and fairness checks OK
                        </span>
                      </div>
                    );
                  }

                  return (
                    <div className="rounded-lg border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-950 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                          <span className="font-semibold">
                            Flag Summary ({flagSummary.length} notice
                            {flagSummary.length === 1 ? '' : 's'}
                            {fairnessAlerts.length > 0
                              ? ` · ${fairnessAlerts.length} fairness flag${fairnessAlerts.length === 1 ? '' : 's'}`
                              : ''}
                            )
                          </span>
                          {flagSummary.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setFlagCategoryFilter('all')}
                              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
                                activeFilter === 'all'
                                  ? 'bg-slate-900 text-white'
                                  : 'border border-amber-300 bg-white text-slate-700 hover:bg-amber-100'
                              }`}
                            >
                              All ({flagSummary.length})
                            </button>
                          )}
                          {flagMeta.map((cat) => {
                            const cnt = counts.get(cat.key) ?? 0;
                            if (cnt === 0) return null;
                            const isSel = activeFilter === cat.key;
                            return (
                              <button
                                key={cat.key}
                                type="button"
                                onClick={() => setFlagCategoryFilter(isSel ? 'all' : cat.key)}
                                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
                                  isSel
                                    ? 'bg-slate-900 text-white'
                                    : 'border border-amber-300 bg-white text-amber-900 hover:bg-amber-100'
                                }`}
                              >
                                {cat.label}: {cnt}
                              </button>
                            );
                          })}
                          {fairnessAlerts.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setActiveTab('fairness')}
                              className="rounded-full border border-rose-300 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800 hover:bg-rose-100"
                            >
                              Fairness: {fairnessAlerts.length} →
                            </button>
                          )}
                        </div>
                        {filteredFlags.length > 8 && (
                          <button
                            type="button"
                            onClick={() => setShowAllFlags((v) => !v)}
                            className="text-[11px] font-semibold text-amber-900 underline hover:text-slate-900"
                          >
                            {showAllFlags ? 'Show fewer' : `Show all ${filteredFlags.length}`}
                          </button>
                        )}
                      </div>
                      {visibleFlags.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {visibleFlags.map((w) => (
                            <span
                              key={w.id}
                              className={`inline-flex rounded px-2 py-0.5 text-[11px] font-medium ${
                                w.severity === 'error'
                                  ? 'bg-red-100 text-red-800 border border-red-200'
                                  : w.severity === 'info'
                                  ? 'bg-sky-100 text-sky-900 border border-sky-200'
                                  : 'bg-amber-100 text-amber-900 border border-amber-300/70'
                              }`}
                            >
                              {w.message}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}
                <DeferredSection>
                <FairnessSummaryTable
                  locations={activeTeam.locations}
                  stats={stats}
                  carryOver={carryOver}
                  morningHeadcount={activeMorningHeadcount}
                  unbackedCOCells={unbackedCOCells}
                />
                </DeferredSection>
              </>
            )}

            {activeTab === 'fairness' && (
              <DeferredSection>
              <FairnessSummaryTable
                locations={activeTeam.locations}
                stats={stats}
                carryOver={carryOver}
                morningHeadcount={activeMorningHeadcount}
                unbackedCOCells={unbackedCOCells}
              />
              </DeferredSection>
            )}

            {activeTab === 'rules' && <RotaRulesPanel />}

            {activeTab === 'history' && (
              <DeferredSection>
              <HistoryView
                locations={activeTeam.locations}
                versionTeamId={canEditCurrentTeam ? activeTeam.id : undefined}
                roster={roster}
                allRecords={allRecords}
                currentMonthKey={currentMonthKey}
                carryOver={carryOver}
                auditLog={auditLog}
                onSelectMonth={(y, m) => {
                  handleChangeMonthYear(y, m);
                  setActiveTab('grid');
                }}
                onDeleteMonth={handleDeleteMonth}
                onRestoreVersion={handleRestoreVersion}
                onExportBackup={handleExportBackup}
                onImportBackup={handleImportBackup}
              />
              </DeferredSection>
            )}
          </>
        )}
      </main>

      {isTeamModalOpen && canEditCurrentTeam && (
      <DeferredSection onDismiss={() => setIsTeamModalOpen(false)}>
      <TeamManagerModal
        isOpen={isTeamModalOpen && canEditCurrentTeam}
        onClose={() => setIsTeamModalOpen(false)}
        teamName={activeTeam.name}
        locations={activeTeam.locations}
        showDefaultSeedButton={activeTeam.id === DEFAULT_TEAM_ID}
        roster={roster}
        onChangeRoster={handleRosterChange}
      />
      </DeferredSection>
      )}

      <AccessModal
        isOpen={isAccessModalOpen}
        onClose={() => setIsAccessModalOpen(false)}
        teamId={activeTeam.id}
        teamName={activeTeam.name}
        teamAdminName={activeTeam.teamAdminName}
        roster={roster}
        accessConfig={accessConfig}
        currentAdmin={currentAdmin}
        onLoginAttempt={handleLoginAttempt}
        onLogout={() => {
          void cloudLogout().catch(() => {});
          saveSessionToken(null);
          setCurrentAdmin(null);
          setIsViewerPreview(false);
          setActiveTab('grid');
          setIsEditMode(false);
          setDraftGrid(null);
          setEditCount(0);
          setIsForceUnpublishOpen(false);
          setIsManageTeamsModalOpen(false);
          setEditLockedNotice(false);
          void syncFromCloud(false);
        }}
        onGrantEditor={handleGrantEditor}
        onRevokeEditor={handleRevokeEditor}
        onResetEditorPin={handleResetEditorPin}
        onSubmitAccessRequest={handleSubmitAccessRequest}
        onApproveRequest={handleApproveAccessRequest}
        onRejectRequest={handleRejectAccessRequest}
        onChangeOwnPassword={handleChangeOwnPassword}
      />

      {isManageTeamsModalOpen && isSuperAdmin && (
      <DeferredSection onDismiss={() => setIsManageTeamsModalOpen(false)}>
      <ManageTeamsModal
        isOpen={isManageTeamsModalOpen && isSuperAdmin}
        onClose={() => setIsManageTeamsModalOpen(false)}
        teams={teams}
        activeTeamId={activeTeam.id}
        activeTeamRoster={roster}
        activeTeamUsers={accessConfig.admins}
        onSwitchTeam={handleSwitchTeam}
        onCreateTeam={handleCreateTeam}
        onUpdateTeam={handleUpdateTeam}
        onAssignTeamAdmin={handleAssignTeamAdmin}
        onDeleteTeam={handleDeleteTeam}
      />
      </DeferredSection>
      )}

      <ExtremeOverrideModal
        proposals={pendingOverrides}
        onAcceptSelected={handleAcceptExtremeOverrides}
        onReject={handleRejectExtremeOverrides}
      />

      {manualSaveWarning && <ManualSaveWarningModal issues={manualSaveWarning.issues} blocked={manualSaveWarning.blocked}
        onReview={() => setManualSaveWarning(null)} onForceSave={(reason) => handleSaveManualEdits(reason)} />}

      <EmergencyUnpublishModal
        isOpen={isForceUnpublishOpen && canEditCurrentTeam && Boolean(activeRecord.isPublished)}
        monthLabel={`${MONTH_NAMES[monthIndex]} ${year}`}
        publishedAt={activeRecord.publishedAt}
        publishedBy={activeRecord.publishedBy}
        currentAdmin={currentAdmin}
        onClose={() => setIsForceUnpublishOpen(false)}
        onConfirmUnpublish={handleForceUnpublish}
      />
    </div>
  );
}

export default App;
