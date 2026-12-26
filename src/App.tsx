import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CalendarRange,
  CheckCircle2,
  Cloud,
  CloudOff,
  Database,
  History,
  LayoutGrid,
  List,
  Lock,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { AccessModal } from './components/AccessModal';
import { ControlPanel } from './components/ControlPanel';
import { DayCardView } from './components/DayCardView';
import { DecSeedImportModal } from './components/DecSeedImportModal';
import { EmergencyUnpublishModal } from './components/EmergencyUnpublishModal';
import { ExtremeOverrideModal } from './components/ExtremeOverrideModal';
import { FairnessSummaryTable } from './components/FairnessSummaryTable';
import { HistoryView } from './components/HistoryView';
import { RotaGridTable } from './components/RotaGridTable';
import { RotaRulesPanel } from './components/RotaRulesPanel';
import { ShiftLegend } from './components/ShiftLegend';
import { TeamManagerModal } from './components/TeamManagerModal';
import { ViewerDashboard } from './components/ViewerDashboard';
import { MONTH_NAMES } from './constants';
import { buildDecember2026SeedRecord } from './data/december2026Seed';
import { computeCarryOver } from './engine/carryOver';
import { generateRota } from './engine/scheduler';
import {
  computeDayCoverage,
  computeFairnessAlerts,
  computeMemberStats,
  reconcileWarningsWithGrid,
} from './engine/stats';
import {
  AccessConfig,
  AdminUser,
  AuditCategory,
  AuditEntry,
  EditAccessRequest,
  ExtremeOverrideProposal,
  HolidayMap,
  LeaveRequest,
  Location,
  MonthRecord,
  RotaGrid,
  RotaMetadata,
  ShiftCode,
  TeamMember,
  WeekendConfig,
} from './types';
import {
  addDaysIso,
  buildWeekendsForMonth,
  formatShortDate,
  getExtendedMonthDays,
} from './utils/dateUtils';
import {
  exportBackupJson,
  exportToCsv,
  exportToExcel,
  parseBackupJson,
} from './utils/exportUtils';
import {
  bootstrapCloudState,
  cloudApproveAccessRequest,
  cloudChangeOwnPassword,
  cloudDeleteMonth,
  cloudGrantEditor,
  cloudImportBackup,
  cloudLogin,
  cloudRejectAccessRequest,
  cloudRequestEditAccess,
  cloudResetEditorPin,
  cloudRevokeEditor,
  cloudSaveMonth,
  cloudSaveRoster,
  fetchCloudState,
  loadSessionToken,
  saveSessionToken,
  type CloudAuditInput,
} from './utils/cloudApi';
import {
  isPhotoSeededDecRecord,
  loadAccessConfig,
  loadAuditLog,
  loadMonthRecords,
  loadRoster,
  normalizeAccessConfig,
  saveAccessConfig,
  saveAuditLog,
  saveMonthRecords,
  saveRoster,
  toMonthKey,
} from './utils/storage';

const JAN_2027_SEED_HOLIDAYS: HolidayMap = {
  Chennai: ['2027-01-12', '2027-01-26'],
  Pune: ['2027-01-12', '2027-01-26'],
  Bangalore: ['2027-01-12', '2027-01-26'],
};

const JAN_2027_SEED_LEAVES: LeaveRequest[] = [
  {
    id: 'jan-l1',
    memberId: 'm-3', // Sandeep
    dates: ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15', '2027-01-18'],
    type: 'Mixed (Auto)',
  },
  {
    id: 'jan-l2',
    memberId: 'm-2', // Alisha
    dates: ['2027-01-11', '2027-01-12', '2027-01-13'],
    type: 'CL',
  },
  {
    id: 'jan-l3',
    memberId: 'm-1', // Niveththa
    dates: ['2027-01-15', '2027-01-16', '2027-01-17', '2027-01-20'],
    type: 'CL',
  },
  {
    id: 'jan-l4',
    memberId: 'm-7', // Sriram
    dates: ['2027-01-19', '2027-01-20'],
    type: 'CL',
  },
  {
    id: 'jan-l5',
    memberId: 'm-7', // Sriram weekend CO
    dates: ['2027-01-14', '2027-01-15'],
    type: 'CO',
  },
  {
    id: 'jan-l6',
    memberId: 'm-10', // Lavanth weekend CO
    dates: ['2027-01-12', '2027-01-13'],
    type: 'CO',
  },
  {
    id: 'jan-l7',
    memberId: 'm-8', // Surekha
    dates: ['2027-01-13', '2027-01-14', '2027-01-15', '2027-01-16', '2027-01-17'],
    type: 'CL',
  },
];

function createSeedRecords(roster: TeamMember[]): Record<string, MonthRecord> {
  // 1. Pre-seed December 2026 published rota
  const decRecord = buildDecember2026SeedRecord(roster);

  // 2. Seed Jan 2027 using Dec 2026 carry-over + Jan leave & holiday inputs
  const janDays = getExtendedMonthDays(2027, 0);
  const janWeekends = buildWeekendsForMonth(2027, 0);
  const carryOver = computeCarryOver(roster, { '2026-12': decRecord }, 2027, 0);
  const janOut = generateRota({
    roster,
    days: janDays,
    holidays: JAN_2027_SEED_HOLIDAYS,
    leaveRequests: JAN_2027_SEED_LEAVES,
    weekends: janWeekends,
    carryOver,
    morningHeadcount: 2,
  });
  const janRecord: MonthRecord = {
    monthKey: '2027-01',
    year: 2027,
    monthIndex: 0,
    morningHeadcount: 2,
    rosterSnapshot: roster.map((m) => ({ ...m })),
    holidays: JAN_2027_SEED_HOLIDAYS,
    leaveRequests: JAN_2027_SEED_LEAVES,
    weekends: janWeekends,
    grid: janOut.grid,
    metadata: janOut.metadata,
    hasGenerated: true,
    updatedAt: new Date().toISOString(),
  };

  return {
    '2026-12': decRecord,
    '2027-01': janRecord,
  };
}

interface BufferedEdit {
  memberId: string;
  dateIso: string;
  prevCode: ShiftCode;
  nextCode: ShiftCode;
  redeemPCO: boolean;
  holidayRefDate?: string;
}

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

function createInitialRecord(
  year: number,
  monthIndex: number,
  roster: TeamMember[],
  preGenerate = false,
  prevMonthRecord?: MonthRecord | null
): MonthRecord {
  const days = getExtendedMonthDays(year, monthIndex);
  const holidays: HolidayMap = { Chennai: [], Pune: [], Bangalore: [] };
  const leaveRequests: LeaveRequest[] = [];
  let weekends = buildWeekendsForMonth(year, monthIndex);

  if (preGenerate) {
    const out = generateRota({
      roster,
      days,
      holidays,
      leaveRequests,
      weekends,
      morningHeadcount: 2,
    });
    return {
      monthKey: toMonthKey(year, monthIndex),
      year,
      monthIndex,
      morningHeadcount: 2,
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
    morningHeadcount: 2,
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
  const [roster, setRoster] = useState<TeamMember[]>(() => loadRoster());
  const [accessConfig, setAccessConfig] = useState<AccessConfig>(() => loadAccessConfig());
  const [auditLog, setAuditLog] = useState<AuditEntry[]>(() => loadAuditLog());

  // Default to Viewer mode
  const [currentAdmin, setCurrentAdmin] = useState<AdminUser | null>(null);
  const [isAccessModalOpen, setIsAccessModalOpen] = useState(false);
  const [isTeamModalOpen, setIsTeamModalOpen] = useState(false);
  const [isForceUnpublishOpen, setIsForceUnpublishOpen] = useState(false);
  const [isDecSeedModalOpen, setIsDecSeedModalOpen] = useState(false);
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
  const inFlightWritesRef = useRef(0);
  const isEditModeRef = useRef(false);

  const [allRecords, setAllRecords] = useState<Record<string, MonthRecord>>(() => {
    const loaded = loadMonthRecords();
    const initialRoster = loadRoster();
    const seeded = createSeedRecords(initialRoster);
    const merged: Record<string, MonthRecord> = {
      ...seeded,
      ...loaded,
    };
    // Always upgrade any non-photo-seeded (auto-generated) Dec 2026 cache to the photo-transcribed Dec 2026 seed
    if (!isPhotoSeededDecRecord(loaded['2026-12'])) {
      merged['2026-12'] = seeded['2026-12'];
      if (!loaded['2027-01']?.isPublished) {
        merged['2027-01'] = seeded['2027-01'];
      }
    } else if (merged['2027-01'] && !merged['2027-01'].isPublished) {
      // Also rebuild stale unpublished Jan 2027 drafts whose boundary week (Jan 1-3)
      // still reflects the pre-photo generated Dec 2026 schedule rather than Dec 2026 spillover
      const decGrid = merged['2026-12']?.grid ?? {};
      const janGrid = merged['2027-01']?.grid ?? {};
      const hasBoundaryMismatch = initialRoster.some((m) =>
        (['2027-01-01', '2027-01-02', '2027-01-03'] as const).some((iso) => {
          const decVal = decGrid[m.id]?.[iso] ?? '';
          const janVal = janGrid[m.id]?.[iso] ?? '';
          return decVal !== '' && decVal !== janVal;
        })
      );
      if (hasBoundaryMismatch) {
        merged['2027-01'] = seeded['2027-01'];
      }
    }
    return merged;
  });

  const [activeTab, setActiveTab] = useState<'grid' | 'fairness' | 'history' | 'rules'>('grid');

  // Pending extreme no-go Weekend DBA role override proposals awaiting admin approval
  const [pendingOverrides, setPendingOverrides] = useState<ExtremeOverrideProposal[]>([]);

  // Explicit Manual Edit mode buffer (works on both Draft and Published rotas)
  const [isEditMode, setIsEditMode] = useState<boolean>(false);
  const [draftGrid, setDraftGrid] = useState<RotaGrid | null>(null);
  const [draftRedeemedCO, setDraftRedeemedCO] = useState<Record<string, Record<string, boolean>>>({});
  const [draftHolidayRef, setDraftHolidayRef] = useState<Record<string, Record<string, string>>>({});
  const [bufferedEdits, setBufferedEdits] = useState<BufferedEdit[]>([]);

  const allRecordsRef = useRef(allRecords);
  allRecordsRef.current = allRecords;
  const rosterRef = useRef(roster);
  rosterRef.current = roster;
  useEffect(() => {
    isEditModeRef.current = isEditMode;
  }, [isEditMode]);

  const handleAuthRevoked = useCallback(() => {
    saveSessionToken(null);
    setCurrentAdmin(null);
    setActiveTab('grid');
    setIsEditMode(false);
    setDraftGrid(null);
    setBufferedEdits([]);
    setIsForceUnpublishOpen(false);
    setIsDecSeedModalOpen(false);
    setEditLockedNotice(false);
    setSyncNotice('Session expired or revoked — returned to Viewer mode.');
  }, []);

  const syncFromCloud = useCallback(
    async (quiet = true) => {
      if (inFlightWritesRef.current > 0) return;
      if (!quiet) setSyncState('syncing');
      try {
        let state = await fetchCloudState();
        if (state.roster.length === 0 || Object.keys(state.months).length === 0) {
          const fallbackRoster = loadRoster();
          const fallbackSeeded = createSeedRecords(fallbackRoster);
          await bootstrapCloudState(fallbackRoster, fallbackSeeded);
          state = await fetchCloudState();
        }
        if (inFlightWritesRef.current > 0) return;

        if (state.roster.length > 0) {
          setRoster(state.roster);
        }
        setAccessConfig(normalizeAccessConfig(state.accessConfig));
        setAuditLog(state.auditLog);
        setAllRecords(state.months);

        if (state.sessionUser) {
          setCurrentAdmin(state.sessionUser);
        } else if (loadSessionToken()) {
          handleAuthRevoked();
        } else {
          setCurrentAdmin(null);
        }

        setSyncState('synced');
        setSyncNotice(null);
      } catch {
        setSyncState('offline');
      }
    },
    [handleAuthRevoked]
  );

  // Initial sync + automatic background & tab-focus sync across devices
  useEffect(() => {
    void syncFromCloud(false);

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible' && !isEditModeRef.current) {
        void syncFromCloud(true);
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !isEditModeRef.current) {
        void syncFromCloud(true);
      }
    }, 15000);

    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.clearInterval(interval);
    };
  }, [syncFromCloud]);

  // Debounced localStorage writes to eliminate typing/clicking lag (viewers cache published only)
  useEffect(() => {
    const t = window.setTimeout(() => saveRoster(roster), 200);
    return () => window.clearTimeout(t);
  }, [roster]);

  useEffect(() => {
    const toPersist = currentAdmin
      ? allRecords
      : Object.fromEntries(Object.entries(allRecords).filter(([, rec]) => Boolean(rec.isPublished)));
    const t = window.setTimeout(() => saveMonthRecords(toPersist), 250);
    return () => window.clearTimeout(t);
  }, [allRecords, currentAdmin]);

  useEffect(() => {
    const t = window.setTimeout(() => saveAccessConfig(accessConfig), 200);
    return () => window.clearTimeout(t);
  }, [accessConfig]);

  useEffect(() => {
    const t = window.setTimeout(() => saveAuditLog(auditLog), 200);
    return () => window.clearTimeout(t);
  }, [auditLog]);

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
    if (!isEditMode || bufferedEdits.length === 0) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isEditMode, bufferedEdits.length]);

  const appendAudit = (
    action: string,
    targetMonthKey = currentMonthKey,
    opts?: {
      category?: AuditCategory;
      isPostPublish?: boolean;
      details?: string[];
      actorOverride?: string;
      actorRoleOverride?: 'admin' | 'editor';
    }
  ) => {
    const rec = allRecords[targetMonthKey];
    const postPublish = Boolean(rec?.firstPublishedAt || rec?.isPublished);
    const actor = opts?.actorOverride ?? currentAdmin?.name ?? 'Editor';
    const actorRole =
      opts?.actorRoleOverride ??
      (currentAdmin ? (currentAdmin.role === 'admin' ? 'admin' : 'editor') : undefined);
    setAuditLog((prev) => [
      {
        id: `au-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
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
      createInitialRecord(year, monthIndex, roster, false, allRecords[prevMonthKey] ?? null)
    );
  }, [allRecords, currentMonthKey, prevMonthKey, year, monthIndex, roster]);

  const persistMonthToCloud = async (
    targetMonthKey: string,
    record: MonthRecord,
    audit?: CloudAuditInput
  ) => {
    if (!loadSessionToken()) return;
    inFlightWritesRef.current += 1;
    setSyncState('syncing');
    try {
      await cloudSaveMonth(targetMonthKey, record, audit);
      setSyncState('synced');
      if (audit) {
        const refreshed = await fetchCloudState();
        setAuditLog(refreshed.auditLog);
      }
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 401) {
        handleAuthRevoked();
      } else {
        setSyncState('offline');
        setSyncNotice(
          `Saved locally; cloud sync error: ${err instanceof Error ? err.message : 'network error'}`
        );
      }
    } finally {
      inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
    }
  };

  const updateActiveRecord = (
    updater: (rec: MonthRecord) => MonthRecord,
    auditOpts?: {
      action: string;
      category?: AuditCategory;
      isPostPublish?: boolean;
      details?: string[];
    }
  ) => {
    const prevMap = allRecordsRef.current;
    const prevMonthDt = new Date(year, monthIndex - 1, 1);
    const prevKey = toMonthKey(prevMonthDt.getFullYear(), prevMonthDt.getMonth());
    const existing =
      prevMap[currentMonthKey] ??
      createInitialRecord(year, monthIndex, rosterRef.current, false, prevMap[prevKey] ?? null);
    const updatedRec: MonthRecord = {
      ...updater(existing),
      updatedAt: new Date().toISOString(),
    };
    setAllRecords((prev) => ({
      ...prev,
      [currentMonthKey]: updatedRec,
    }));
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
    void persistMonthToCloud(currentMonthKey, updatedRec, cloudAudit);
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
        roster,
        days,
        displayedGrid,
        activeRecord.holidays,
        displayedMetadata,
        carryOver
      ),
    [roster, days, displayedGrid, activeRecord.holidays, displayedMetadata, carryOver]
  );

  const coverage = useMemo(
    () =>
      computeDayCoverage(
        roster,
        days,
        displayedGrid,
        activeRecord.morningHeadcount ?? 2
      ),
    [roster, days, displayedGrid, activeRecord.morningHeadcount]
  );

  const displayedWarnings = useMemo(
    () =>
      reconcileWarningsWithGrid(
        displayedMetadata?.warnings ?? [],
        roster,
        days,
        displayedGrid,
        activeRecord.morningHeadcount ?? 2,
        coverage
      ),
    [
      displayedMetadata?.warnings,
      roster,
      days,
      displayedGrid,
      activeRecord.morningHeadcount,
      coverage,
    ]
  );

  const criticalDaysCount = useMemo(
    () => coverage.filter((c) => c.isCritical).length,
    [coverage]
  );

  const warningDaysCount = useMemo(
    () => coverage.filter((c) => c.warnings.length > 0).length,
    [coverage]
  );

  const fairnessAlerts = useMemo(() => computeFairnessAlerts(stats), [stats]);
  const fairnessWarnCount = useMemo(
    () => fairnessAlerts.filter((a) => a.severity === 'warning').length,
    [fairnessAlerts]
  );

  const handleChangeMonthYear = (nextYear: number, nextMonth: number) => {
    if (isEditMode && bufferedEdits.length > 0) {
      const ok = window.confirm(
        `You have ${bufferedEdits.length} unsaved manual edit(s). Discard them and switch months?`
      );
      if (!ok) return;
    }
    setIsEditMode(false);
    setDraftGrid(null);
    setBufferedEdits([]);
    setIsForceUnpublishOpen(false);
    setEditLockedNotice(false);
    setYear(nextYear);
    setMonthIndex(nextMonth);
  };

  const handleAddHoliday = (location: Location, dateIso: string) => {
    if (activeRecord.isPublished) return;
    updateActiveRecord(
      (rec) => {
        if (rec.holidays[location].includes(dateIso)) return rec;
        return {
          ...rec,
          holidays: {
            ...rec.holidays,
            [location]: [...rec.holidays[location], dateIso].sort(),
          },
        };
      },
      { action: `Added ${location} holiday on ${dateIso}` }
    );
  };

  const handleAddHolidayAll = (dateIso: string) => {
    if (activeRecord.isPublished) return;
    updateActiveRecord(
      (rec) => {
        const addUnique = (arr: string[]) =>
          arr.includes(dateIso) ? arr : [...arr, dateIso].sort();
        return {
          ...rec,
          holidays: {
            Chennai: addUnique(rec.holidays.Chennai),
            Pune: addUnique(rec.holidays.Pune),
            Bangalore: addUnique(rec.holidays.Bangalore),
          },
        };
      },
      { action: `Added ALL-location holiday on ${dateIso}` }
    );
  };

  const handleRemoveHoliday = (location: Location, dateIso: string) => {
    if (activeRecord.isPublished) return;
    updateActiveRecord(
      (rec) => ({
        ...rec,
        holidays: {
          ...rec.holidays,
          [location]: rec.holidays[location].filter((d) => d !== dateIso),
        },
      }),
      { action: `Removed ${location} holiday on ${dateIso}` }
    );
  };

  const handleAddLeaveRequest = (req: Omit<LeaveRequest, 'id'>) => {
    if (activeRecord.isPublished) return;
    const memberName = roster.find((m) => m.id === req.memberId)?.name ?? 'Member';
    updateActiveRecord(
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
      { action: `Added ${req.type} for ${memberName} (${req.dates.length}d)` }
    );
  };

  const handleRemoveLeaveRequest = (id: string) => {
    if (activeRecord.isPublished) return;
    updateActiveRecord(
      (rec) => ({
        ...rec,
        leaveRequests: rec.leaveRequests.filter((r) => r.id !== id),
      }),
      { action: 'Removed a leave request' }
    );
  };

  const handleUpdateLeaveRequest = (id: string, patch: Omit<LeaveRequest, 'id'>) => {
    if (activeRecord.isPublished) return;
    const memberName = roster.find((m) => m.id === patch.memberId)?.name ?? 'Member';
    updateActiveRecord(
      (rec) => ({
        ...rec,
        leaveRequests: rec.leaveRequests.map((r) => (r.id === id ? { ...patch, id } : r)),
      }),
      { action: `Updated ${patch.type} for ${memberName} (${patch.dates.length}d)` }
    );
  };

  const handleUpdateWeekend = (id: string, patch: Partial<WeekendConfig>) => {
    if (activeRecord.isPublished) return;
    updateActiveRecord((rec) => ({
      ...rec,
      weekends: rec.weekends.map((wk) => (wk.id === id ? { ...wk, ...patch } : wk)),
    }));
  };

  const handleGenerate = () => {
    if (activeRecord.isPublished) return;
    const out = generateRota({
      roster,
      days,
      holidays: activeRecord.holidays,
      leaveRequests: activeRecord.leaveRequests,
      weekends: activeRecord.weekends,
      carryOver,
      morningHeadcount: activeRecord.morningHeadcount ?? 2,
    });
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
        action: `Generated rota for ${MONTH_NAMES[monthIndex]} ${year} (Morning=${
          activeRecord.morningHeadcount ?? 2
        })`,
        category: 'generate',
      }
    );
    if (out.extremeOverrides.length > 0) {
      setPendingOverrides(out.extremeOverrides);
    }
  };

  const handleAcceptExtremeOverrides = (selected: ExtremeOverrideProposal[]) => {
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
        const nextGrid: RotaGrid = { ...rec.grid };
        const nextDeferred = { ...(rec.metadata?.deferredWeekendPendingCO ?? {}) };
        const resolvedKeys = new Set<string>();
        const resolvedSmeSides = new Set<string>();

        for (const p of selected) {
          if (p.kind === 'weekend-shift' || p.kind === 'weekend-standby') {
            const sat = p.satDate ?? p.dateIso;
            const sun = p.sunDate ?? addDaysIso(sat, 1);
            const row = { ...(nextGrid[p.memberId] ?? {}) };
            if (sat in row) row[sat] = p.role;
            if (sun in row) row[sun] = p.role;
            if (p.kind === 'weekend-shift') {
              const monIso = addDaysIso(sat, -5);
              for (let offset = 0; offset < 5; offset++) {
                const wdIso = addDaysIso(monIso, offset);
                if (wdIso in row && (row[wdIso] === '' || row[wdIso] === 'H')) {
                  row[wdIso] = 'Weekend';
                }
              }
              // Grant 2 Pending CO recovery days cleanly without silently forcing weekday offs
              nextDeferred[p.memberId] = (nextDeferred[p.memberId] ?? 0) + 2;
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
                ...rec.metadata,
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

  const handleApplyDecSeedRecord = (nextDecRecord: MonthRecord, auditSummary: string) => {
    setAllRecords((prev) => ({
      ...prev,
      '2026-12': nextDecRecord,
    }));
    appendAudit(auditSummary, '2026-12');
    void persistMonthToCloud('2026-12', nextDecRecord, {
      action: auditSummary,
      monthKey: '2026-12',
      category: 'manual_edit',
      isPostPublish: true,
    });
  };

  const handlePublish = () => {
    if (!activeRecord.hasGenerated || activeRecord.isPublished) return;
    const ok = window.confirm(
      `Publish final rota for ${MONTH_NAMES[monthIndex]} ${year}?\n\nOnce published, inputs, regeneration, and reset are locked. Only Manual Edit mode (adhoc / emergency / SL / FL) will be allowed.`
    );
    if (!ok) return;
    const nowIso = new Date().toISOString();
    const actor = currentAdmin?.name ?? 'Editor';
    const firstPubBy = activeRecord.firstPublishedBy ?? actor;
    const isFirstPublish = !activeRecord.firstPublishedAt;
    updateActiveRecord(
      (rec) => ({
        ...rec,
        isPublished: true,
        firstPublishedAt: rec.firstPublishedAt ?? nowIso,
        firstPublishedBy: rec.firstPublishedBy ?? actor,
        rosterSnapshot: roster.map((m) => ({ ...m })),
        publishedAt: nowIso,
        publishedBy: actor,
      }),
      {
        action: isFirstPublish
          ? `FIRST PUBLISH: Published ${MONTH_NAMES[monthIndex]} ${year} rota (locked)`
          : `RE-PUBLISHED: Published ${MONTH_NAMES[monthIndex]} ${year} rota (first published by ${firstPubBy})`,
        category: 'publish',
        isPostPublish: true,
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
    try {
      await cloudLogin({ userId: currentAdmin.id }, pin.trim());
    } catch (err) {
      return err instanceof Error ? err.message : 'Incorrect password / PIN.';
    }

    const prevPubNote =
      activeRecord.publishedBy || activeRecord.publishedAt
        ? ` [prev publish: ${activeRecord.publishedBy ?? 'Editor'}${
            activeRecord.publishedAt ? ` @ ${activeRecord.publishedAt}` : ''
          }]`
        : '';
    updateActiveRecord(
      (rec) => ({
        ...rec,
        isPublished: false,
        publishedAt: undefined,
        publishedBy: undefined,
      }),
      {
        action: `FORCE UNPUBLISHED (Emergency) ${MONTH_NAMES[monthIndex]} ${year} — Reason: ${cleanReason}${prevPubNote}`,
        category: 'unpublish',
        isPostPublish: true,
      }
    );
    return null;
  };

  const handleChangeMorningHeadcount = (count: 2 | 3) => {
    if (activeRecord.isPublished) return;
    updateActiveRecord(
      (rec) => ({
        ...rec,
        morningHeadcount: count,
      }),
      {
        action: `Set morning shift size to ${count} (${count === 2 ? 'SLM+IML' : 'SLM+IML+IM'})`,
      }
    );
  };

  const handleReset = () => {
    if (activeRecord.isPublished) return;
    updateActiveRecord(
      () => createInitialRecord(year, monthIndex, roster, false, allRecords[prevMonthKey] ?? null),
      { action: `Reset draft for ${MONTH_NAMES[monthIndex]} ${year} (spillover preserved)` }
    );
  };

  const handleToggleEditMode = () => {
    if (!isAdmin || !activeRecord.hasGenerated) return;
    const clonedGrid: RotaGrid = {};
    const clonedRedeemed: Record<string, Record<string, boolean>> = {};
    const clonedHolRef: Record<string, Record<string, string>> = {};
    for (const m of roster) {
      clonedGrid[m.id] = { ...(activeRecord.grid[m.id] ?? {}) };
      clonedRedeemed[m.id] = { ...(activeRecord.metadata?.redeemedCOCells?.[m.id] ?? {}) };
      clonedHolRef[m.id] = { ...(activeRecord.metadata?.holidayRefCells?.[m.id] ?? {}) };
    }
    setDraftGrid(clonedGrid);
    setDraftRedeemedCO(clonedRedeemed);
    setDraftHolidayRef(clonedHolRef);
    setBufferedEdits([]);
    setEditLockedNotice(false);
    setIsEditMode(true);
  };

  const handleSaveManualEdits = () => {
    if (!isAdmin || !draftGrid) return;
    const memberById = new Map(roster.map((m) => [m.id, m.name]));
    const origGrid = activeRecord.grid;
    const origRedeemed = activeRecord.metadata?.redeemedCOCells ?? {};
    const origHolRef = activeRecord.metadata?.holidayRefCells ?? {};

    const netDetails: string[] = [];
    const seenMemberDate = new Set<string>();
    for (const m of roster) {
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
                rec.morningHeadcount ?? 2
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
      netDetails.length > 0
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
            details: netDetails,
          }
        : undefined
    );
    setIsEditMode(false);
    setDraftGrid(null);
    setBufferedEdits([]);
  };

  const handleCancelManualEdits = () => {
    setIsEditMode(false);
    setDraftGrid(null);
    setBufferedEdits([]);
  };

  const handleCellChange = (
    memberId: string,
    dateIso: string,
    nextCode: ShiftCode,
    redeemPCO = false,
    holidayRefDate?: string
  ) => {
    if (!currentAdmin || !isEditMode || !draftGrid) return;
    const prevCode = draftGrid[memberId]?.[dateIso] ?? '';
    const prevRedeemed = Boolean(draftRedeemedCO[memberId]?.[dateIso]);
    const prevHolRef = draftHolidayRef[memberId]?.[dateIso];
    if (
      prevCode === nextCode &&
      prevRedeemed === redeemPCO &&
      prevHolRef === (nextCode === 'H' ? holidayRefDate : undefined)
    ) {
      return;
    }

    setDraftGrid((prev) => ({
      ...(prev ?? {}),
      [memberId]: {
        ...(prev?.[memberId] ?? {}),
        [dateIso]: nextCode,
      },
    }));
    setDraftRedeemedCO((prev) => ({
      ...prev,
      [memberId]: {
        ...(prev[memberId] ?? {}),
        [dateIso]: (nextCode === 'CO' || nextCode === 'H') && redeemPCO,
      },
    }));
    setDraftHolidayRef((prev) => {
      const memberMap = { ...(prev[memberId] ?? {}) };
      if (nextCode === 'H' && holidayRefDate && holidayRefDate !== dateIso) {
        memberMap[dateIso] = holidayRefDate;
      } else {
        delete memberMap[dateIso];
      }
      return {
        ...prev,
        [memberId]: memberMap,
      };
    });
    setBufferedEdits((prev) => [
      ...prev,
      { memberId, dateIso, prevCode, nextCode, redeemPCO, holidayRefDate },
    ]);
  };

  const handleDeleteMonth = (monthKey: string) => {
    setAllRecords((prev) => {
      const next = { ...prev };
      delete next[monthKey];
      return next;
    });
    appendAudit(`Deleted saved month ${monthKey}`, monthKey);
    if (loadSessionToken()) {
      inFlightWritesRef.current += 1;
      void cloudDeleteMonth(monthKey)
        .then(() => syncFromCloud(true))
        .catch(() => {})
        .finally(() => {
          inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
        });
    }
  };

  const handleExportExcel = () => {
    exportToExcel({
      year,
      monthIndex,
      roster,
      days,
      grid: activeRecord.grid,
      holidays: activeRecord.holidays,
      holidayRefCells: activeRecord.metadata?.holidayRefCells,
      stats,
      coverage,
    });
    appendAudit(`Exported Excel (.xlsx) for ${MONTH_NAMES[monthIndex]} ${year}`);
  };

  const handleExportCsv = () => {
    exportToCsv({
      year,
      monthIndex,
      roster,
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
    exportBackupJson({ roster, months: allRecords, accessConfig, auditLog });
    appendAudit('Exported JSON backup');
  };

  const handleImportBackup = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseBackupJson(text);
      if (loadSessionToken()) {
        await cloudImportBackup(parsed.roster, parsed.months);
        await syncFromCloud(false);
        return;
      }
      setRoster(parsed.roster);
      setAllRecords(parsed.months);
      if (parsed.accessConfig.admins.length > 0) {
        setAccessConfig(normalizeAccessConfig(parsed.accessConfig));
      }
      setAuditLog(parsed.auditLog);
      appendAudit(`Imported JSON backup (${Object.keys(parsed.months).length} month(s))`);
    } catch (err) {
      window.alert(
        err instanceof Error ? err.message : 'Could not import backup: invalid JSON file.'
      );
    }
  };

  const handleRosterChange = (nextRoster: TeamMember[]) => {
    setRoster(nextRoster);
    if (currentAdmin) {
      appendAudit(`Updated team roster (${nextRoster.length} members)`, currentMonthKey, {
        category: 'team',
      });
      if (loadSessionToken()) {
        inFlightWritesRef.current += 1;
        setSyncState('syncing');
        void cloudSaveRoster(nextRoster, currentMonthKey)
          .then(() => syncFromCloud(true))
          .catch((err) => {
            if ((err as { status?: number })?.status === 401) handleAuthRevoked();
            else setSyncState('offline');
          })
          .finally(() => {
            inFlightWritesRef.current = Math.max(0, inFlightWritesRef.current - 1);
          });
      }
    }
  };

  const handleLoginAttempt = async (userId: string, pin: string): Promise<string | null> => {
    try {
      const res = await cloudLogin({ userId }, pin);
      saveSessionToken(res.token);
      setCurrentAdmin(res.user);
      await syncFromCloud(false);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Incorrect password / PIN.';
    }
  };

  const handleSubmitAccessRequest = async (
    req: Omit<EditAccessRequest, 'id' | 'status' | 'requestedAt'>
  ): Promise<string | null> => {
    try {
      await cloudRequestEditAccess({ ...req, monthKey: currentMonthKey });
      await syncFromCloud(true);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Could not submit access request.';
    }
  };

  const handleApproveAccessRequest = async (requestId: string): Promise<string | null> => {
    if (!currentAdmin || currentAdmin.role !== 'admin') return 'Admin access required.';
    try {
      await cloudApproveAccessRequest(requestId, currentMonthKey);
      await syncFromCloud(true);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Could not approve request.';
    }
  };

  const handleRejectAccessRequest = async (requestId: string): Promise<string | null> => {
    if (!currentAdmin || currentAdmin.role !== 'admin') return 'Admin access required.';
    try {
      await cloudRejectAccessRequest(requestId, currentMonthKey);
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
    if (!currentAdmin || currentAdmin.role !== 'admin') return 'Admin access required.';
    try {
      await cloudGrantEditor(name, pin, memberId, currentMonthKey);
      await syncFromCloud(true);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Could not add editor.';
    }
  };

  const handleRevokeEditor = async (userId: string): Promise<string | null> => {
    if (!currentAdmin || currentAdmin.role !== 'admin') return 'Admin access required.';
    try {
      await cloudRevokeEditor(userId, currentMonthKey);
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
    if (!currentAdmin || currentAdmin.role !== 'admin') return 'Admin access required.';
    try {
      await cloudResetEditorPin(userId, newPin, currentMonthKey);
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
      await cloudChangeOwnPassword(currentPin, nextPin, currentMonthKey);
      await syncFromCloud(true);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Could not update password.';
    }
  };

  const isAdmin = currentAdmin !== null;
  const isPrimaryAdmin =
    Boolean(currentAdmin) &&
    (currentAdmin?.role === 'admin' || currentAdmin?.name.trim().toLowerCase() === 'sandeep');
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
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2.5 px-3 py-2.5 sm:px-6 sm:py-3">
          <div className="flex items-center gap-2.5 sm:gap-3">
            <div className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-lg bg-emerald-800 text-white shadow-xs shrink-0">
              <Database className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-slate-900 sm:text-lg">
                DB2 / Oracle DBA Shift Rota
              </h1>
              <p className="text-[11px] sm:text-xs text-slate-500">
                {MONTH_NAMES[monthIndex]} {year} ·{' '}
                {isAdmin
                  ? `${isPrimaryAdmin ? 'Admin' : 'Editor'} (${currentAdmin.name})`
                  : 'Team View · Published rotas only'}
              </p>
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
                  : 'Live Sync'}
              </span>
            </button>

            {isAdmin && activeRecord.hasGenerated && (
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

            {isAdmin && (
              <button
                type="button"
                onClick={() => setIsTeamModalOpen(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50"
              >
                <Users className="h-4 w-4 text-slate-600" />
                <span className="hidden sm:inline">Team Manager</span>
                <span className="sm:hidden">Team</span> ({roster.length})
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsAccessModalOpen(true)}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-semibold shadow-xs transition ${
                isAdmin
                  ? 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'bg-slate-900 text-white hover:bg-slate-800'
              }`}
            >
              {isAdmin ? (
                <>
                  <ShieldCheck className="h-4 w-4 text-emerald-700" />
                  <span>
                    {isPrimaryAdmin ? 'Admin' : 'Editor'}: {currentAdmin.name}
                  </span>
                  {isPrimaryAdmin && pendingAccessCount > 0 && (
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
        {!isAdmin ? (
          <ViewerDashboard
            year={year}
            monthIndex={monthIndex}
            onChangeMonthYear={handleChangeMonthYear}
            roster={roster}
            days={days}
            grid={activeRecord.grid}
            holidays={activeRecord.holidays}
            holidayRefCells={activeRecord.metadata?.holidayRefCells}
            leaveRequests={activeRecord.leaveRequests}
            stats={stats}
            hasGenerated={activeRecord.hasGenerated}
            isPublished={Boolean(activeRecord.isPublished)}
            publishedBy={activeRecord.publishedBy}
            publishedMonths={publishedMonths}
            onOpenLogin={() => setIsAccessModalOpen(true)}
          />
        ) : (
          <>
            <ControlPanel
              year={year}
              monthIndex={monthIndex}
              maxDateIso={maxDateIso}
              onChangeMonthYear={handleChangeMonthYear}
              morningHeadcount={activeRecord.morningHeadcount ?? 2}
              onChangeMorningHeadcount={handleChangeMorningHeadcount}
              roster={roster}
              stats={stats}
              holidays={activeRecord.holidays}
              grid={displayedGrid}
              redeemedCOCells={displayedMetadata?.redeemedCOCells}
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
              unsavedEditCount={bufferedEdits.length}
              onToggleEditMode={handleToggleEditMode}
              onSaveManualEdits={handleSaveManualEdits}
              onCancelManualEdits={handleCancelManualEdits}
            />

            {activeRecord.hasGenerated &&
              displayedWarnings.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <div className="space-y-1">
                      <p className="font-semibold">
                        Scheduling Notices ({displayedWarnings.length}):
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {displayedWarnings.slice(0, 8).map((w, idx) => (
                          <span
                            key={idx}
                            className={`inline-flex rounded px-2 py-0.5 text-[11px] font-medium ${
                              w.severity === 'error'
                                ? 'bg-red-100 text-red-800'
                                : w.severity === 'info'
                                ? 'bg-sky-100 text-sky-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {w.message}
                          </span>
                        ))}
                        {displayedWarnings.length > 8 && (
                          <span className="self-center text-[11px] text-amber-700">
                            +{displayedWarnings.length - 8} more (hover red cells in
                            Coverage Check row)
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-[240px] flex-1">
                <ShiftLegend />
              </div>
              <div className="flex flex-wrap items-center gap-2">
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
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 shadow-xs overflow-x-auto max-w-full">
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
                {isEditMode && (
                  <div className="sticky top-[62px] z-30 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-xs shadow-sm">
                    <span className="font-medium text-amber-950">
                      <strong>Manual Edit Mode Active</strong> ·{' '}
                      {bufferedEdits.length === 0
                        ? 'Click any date cell below to adjust shifts or mark H / CO.'
                        : `${bufferedEdits.length} unsaved cell change(s) pending.`}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleSaveManualEdits}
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
                    roster={roster}
                    days={days}
                    grid={displayedGrid}
                    holidays={activeRecord.holidays}
                    coverage={coverage}
                    redeemedCOCells={displayedMetadata?.redeemedCOCells}
                    holidayRefCells={displayedMetadata?.holidayRefCells}
                    readOnly={!isEditMode}
                    onCellChange={handleCellChange}
                    onLockedCellClick={() => {
                      if (activeRecord.hasGenerated) setEditLockedNotice(true);
                    }}
                  />
                ) : (
                  <RotaGridTable
                    roster={roster}
                    days={days}
                    grid={displayedGrid}
                    holidays={activeRecord.holidays}
                    stats={stats}
                    coverage={coverage}
                    redeemedCOCells={displayedMetadata?.redeemedCOCells}
                    holidayRefCells={displayedMetadata?.holidayRefCells}
                    onCellChange={handleCellChange}
                    readOnly={!isEditMode}
                    onLockedCellClick={() => {
                      if (activeRecord.hasGenerated) setEditLockedNotice(true);
                    }}
                  />
                )}
                <FairnessSummaryTable stats={stats} carryOver={carryOver} />
              </>
            )}

            {activeTab === 'fairness' && (
              <FairnessSummaryTable stats={stats} carryOver={carryOver} />
            )}

            {activeTab === 'rules' && <RotaRulesPanel />}

            {activeTab === 'history' && (
              <HistoryView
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
                onExportBackup={handleExportBackup}
                onImportBackup={handleImportBackup}
                onOpenDecSeedModal={() => setIsDecSeedModalOpen(true)}
              />
            )}
          </>
        )}
      </main>

      <TeamManagerModal
        isOpen={isTeamModalOpen && isAdmin}
        onClose={() => setIsTeamModalOpen(false)}
        roster={roster}
        onChangeRoster={handleRosterChange}
      />

      <AccessModal
        isOpen={isAccessModalOpen}
        onClose={() => setIsAccessModalOpen(false)}
        roster={roster}
        accessConfig={accessConfig}
        currentAdmin={currentAdmin}
        onLoginAttempt={handleLoginAttempt}
        onLogout={() => {
          saveSessionToken(null);
          setCurrentAdmin(null);
          setActiveTab('grid');
          setIsEditMode(false);
          setDraftGrid(null);
          setBufferedEdits([]);
          setIsForceUnpublishOpen(false);
          setIsDecSeedModalOpen(false);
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

      <ExtremeOverrideModal
        proposals={pendingOverrides}
        onAcceptSelected={handleAcceptExtremeOverrides}
        onReject={handleRejectExtremeOverrides}
      />

      <EmergencyUnpublishModal
        isOpen={isForceUnpublishOpen && isAdmin && Boolean(activeRecord.isPublished)}
        monthLabel={`${MONTH_NAMES[monthIndex]} ${year}`}
        publishedAt={activeRecord.publishedAt}
        publishedBy={activeRecord.publishedBy}
        currentAdmin={currentAdmin}
        onClose={() => setIsForceUnpublishOpen(false)}
        onConfirmUnpublish={handleForceUnpublish}
      />

      <DecSeedImportModal
        isOpen={isDecSeedModalOpen && isAdmin}
        onClose={() => setIsDecSeedModalOpen(false)}
        roster={roster}
        decRecord={allRecords['2026-12'] ?? buildDecember2026SeedRecord(roster)}
        onApplyDecRecord={handleApplyDecSeedRecord}
      />
    </div>
  );
}

export default App;
