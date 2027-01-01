export type Location = string;
export type Role = 'Lead' | 'SME' | 'Mid' | 'Junior' | 'Sub Junior' | 'New Joinee';
export type AdminRole = 'super_admin' | 'admin' | 'editor';

export interface TeamConfig {
  id: string;
  slug: string;
  name: string;
  locations: string[];
  isDefault: boolean;
  sortOrder?: number;
  defaultMorningHeadcount: number;
  defaultAfternoonHeadcount?: number;
  defaultWeekendMode: WeekendMode;
  defaultStandby: boolean;
  memberCount?: number;
  teamAdminName?: string;
  latestPublishedMonthKey?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type ShiftCode =
  | ''
  | 'IM'
  | 'IA'
  | 'SLM'
  | 'SLA'
  | 'IML'
  | 'IAL'
  | 'Gen'
  | 'Weekend'
  | 'CO'
  | 'CL'
  | 'FL'
  | 'SL'
  | 'H'
  | 'STANDBY';

export interface TeamMember {
  id: string;
  name: string;
  location: Location;
  role: Role;
}

export type LeaveRequestType =
  | 'CL'
  | 'FL'
  | 'SL'
  | 'CO'
  | 'Redeem Pending CO'
  | 'Mixed (Auto)'
  | 'Holiday Off (H)';

export interface LeaveRequest {
  id: string;
  memberId: string;
  dates: string[]; // ISO YYYY-MM-DD
  type: LeaveRequestType;
  /** When type is 'Holiday Off (H)', identifies the original holiday ISO date (e.g. 2027-01-12) */
  holidayRefDate?: string;
  note?: string;
}

export type WeekendMode = 'minimal' | 'normal' | 'reduced';

export interface WeekendConfig {
  id: string; // e.g. sat ISO date YYYY-MM-DD
  label: string; // e.g. "Dec 5–6"
  satDate: string; // ISO YYYY-MM-DD
  sunDate: string; // ISO YYYY-MM-DD
  weekMonDate: string; // ISO YYYY-MM-DD (Mon of the same week)
  mode: WeekendMode; // normal = 4+ people, reduced = 3 people (1 IM, 1 IA, 1 Gen)
  enableStandby: boolean;
}

export type HolidayMap = Record<string, string[]>;

export interface DayInfo {
  iso: string; // YYYY-MM-DD
  dayOfMonth: number;
  dow: number; // 0=Sun..6=Sat
  dowLabel: string; // Mon, Tue, ...
  shortLabel: string; // 1-Dec
  isWeekend: boolean;
  isSaturday: boolean;
  isSunday: boolean;
  weekMonIso: string; // Monday ISO of this week (Mon-Sun week)
  /** True when day is spilled over past month end to complete the final week through Sunday */
  isOverflow?: boolean;
}

/**
 * RotaGrid[memberId][dateIso] = ShiftCode
 */
export type RotaGrid = Record<string, Record<string, ShiftCode>>;

export interface MemberStats {
  memberId: string;
  name: string;
  location: Location;
  role: Role;
  totalShifts: number;
  weekdayShifts: number;
  weekendShifts: number;
  holidayShifts: number;
  /** Pending CO carried in from previous months */
  carryOverPendingCO: number;
  /** Pending CO earned minus redeemed in this month */
  monthNetPendingCO: number;
  /** Cumulative pending CO (carryOver + earned - redeemed) */
  pendingCO: number;
  coTaken: number;
  clTaken: number;
  flTaken: number;
  slTaken: number;
  holidaysMarked: number;
  slmSlaCount: number;
  imlIalCount: number;
  standbyCount: number;
  imCount: number;
  iaCount: number;
  genCount: number;
}

export interface DayCoverage {
  iso: string;
  imCount: number; // excludes Lead
  iaCount: number; // excludes Lead
  genCount: number;
  standbyCount: number;
  imHasSME: boolean;
  iaHasSME: boolean;
  hasSLM: boolean;
  hasSLA: boolean;
  hasIML: boolean;
  hasIAL: boolean;
  warnings: string[];
  isCritical: boolean;
}

export interface GenerationWarning {
  dateIso: string;
  message: string;
  severity: 'warning' | 'error' | 'info';
}

export type FlagCategory =
  | 'missing_role'
  | 'bargained_headcount'
  | 'rare_role'
  | 'weekend_weekday_work'
  | 'weekend_weekday_off'
  | 'co_credit'
  | 'schedule_exception';

export interface FlagSummaryItem {
  id: string;
  category: FlagCategory;
  dateIso: string;
  dateLabel: string;
  message: string;
  severity: 'error' | 'warning' | 'info';
}

export interface ExtremeOverrideProposal {
  id: string;
  kind?: 'weekday-role' | 'weekend-shift' | 'weekend-standby';
  dateIso: string;
  satDate?: string;
  sunDate?: string;
  dateLabel: string;
  role: 'SLA' | 'IAL' | 'IA' | 'IM' | 'Gen' | 'IML' | 'STANDBY';
  memberId: string;
  memberName: string;
  memberLocation: Location;
  memberRole: Role;
  weekdayOffDetails?: string;
  reason: string;
}

export interface RotaMetadata {
  /** Tracks which cells earned +1 Pending CO because member worked on their city's holiday */
  holidayWorkedCells: Record<string, Record<string, boolean>>;
  /** Tracks redeemed Pending CO dates */
  redeemedCOCells: Record<string, Record<string, boolean>>;
  /** When H is given on another date (e.g. 20-Jan for 12-Jan holiday), maps [memberId][dateIso] -> original holiday ISO */
  holidayRefCells?: Record<string, Record<string, string>>;
  /** Weekend recovery CO days deferred to Pending CO because the following week was packed */
  deferredWeekendPendingCO?: Record<string, number>;
  /** Messages/warnings produced by the engine */
  warnings: GenerationWarning[];
  generatedAt: string;
}

/** Key format: "YYYY-MM" e.g. "2026-12" */
export interface ManualSaveOverride {
  reason: string;
  acknowledgedAt: string;
  acknowledgedBy: string;
  creditIssueKeys: string[];
  coverageDates: string[];
}

export interface MonthRecord {
  manualSaveOverride?: ManualSaveOverride;
  monthKey: string;
  year: number;
  monthIndex: number;
  morningHeadcount?: number;
  afternoonHeadcount?: number;
  isPublished?: boolean;
  firstPublishedAt?: string;
  firstPublishedBy?: string;
  publishedAt?: string;
  publishedBy?: string;
  /** Identifies curated seeded months so old auto-generated caches upgrade cleanly */
  seedSource?: string;
  /** Snapshot of team roster at generation/publish time so later edits don't alter historical stats */
  rosterSnapshot?: TeamMember[];
  holidays: HolidayMap;
  leaveRequests: LeaveRequest[];
  weekends: WeekendConfig[];
  grid: RotaGrid;
  metadata: RotaMetadata | null;
  hasGenerated: boolean;
  updatedAt: string;
}

export interface MemberCarryOver {
  pendingCO: number;
  /** Unrepaid CO from earlier months. Only positive credits are spendable. */
  pendingCODeficit?: number;
  weekendBlocks: number;
  weekendShifts?: number;
  holidayShifts: number;
  slmSla: number;
  imlIal: number;
  standbyDays: number;
  imShifts: number;
  iaShifts: number;
  genShifts?: number;
  totalShifts: number;
  coTaken?: number;
  clTaken?: number;
  flTaken?: number;
  slTaken?: number;
  holidaysMarked?: number;
  workedFinalWeekendOfPrevMonth: boolean;
  /** Member was marked 'Weekend' during prev month's final Mon–Thu before an overflow Sat/Sun */
  workedPrevOverflowWeekdays?: boolean;
  /** Latest Saturday ISO in prior months where member worked an active weekend shift */
  lastWeekendSatIso?: string | null;
  /** Latest Saturday ISO in prior months where member held STANDBY */
  lastStandbySatIso?: string | null;
  /** Specific dates in Week 1 of the new month where prev month already placed recovery CO */
  prevSpilloverCODates?: string[];
  /** Preserved boundary-week shift cells spilling from prev month's extended week (e.g. Jan 1–3 from Dec 28–Jan 3) */
  prevBoundaryCells?: Record<string, ShiftCode>;
  /** Preserved Pending CO redemption flags on boundary-week dates */
  prevBoundaryRedeemed?: Record<string, boolean>;
  /** Preserved holiday reference date tags on boundary-week dates */
  prevBoundaryHolidayRef?: Record<string, string>;
  /** Weekday shift roles already worked in the previous month of a shared week. */
  prevBoundaryWeekdayRoles?: Record<string, ShiftCode>;
  /** The member worked the Saturday before a month beginning on Sunday. */
  prevBoundaryWeekendWorked?: boolean;
}

export type CarryOverMap = Record<string, MemberCarryOver>;

export type AuditCategory =
  | 'publish'
  | 'unpublish'
  | 'manual_edit'
  | 'generate'
  | 'access'
  | 'team'
  | 'other';

export interface AuditEntry {
  id: string;
  teamId?: string;
  timestamp: string;
  actor: string;
  actorRole?: AdminRole;
  monthKey: string;
  action: string;
  category?: AuditCategory;
  isPostPublish?: boolean;
  details?: string[];
}

export interface AdminUser {
  inactive?: boolean;
  id: string;
  teamId?: string;
  name: string;
  pin: string;
  role?: AdminRole;
  memberId?: string;
  approvedBy?: string;
  approvedAt?: string;
}

export interface EditAccessRequest {
  id: string;
  teamId?: string;
  memberId?: string;
  name: string;
  desiredPin: string;
  reason?: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedAt: string;
  reviewedBy?: string;
  reviewedAt?: string;
}

export interface AccessConfig {
  /** Super Admin + Team Admin + approved Team Editors for the active team */
  admins: AdminUser[];
  requests?: EditAccessRequest[];
}

export interface FairnessAlert {
  id: string;
  category: string;
  message: string;
  severity: 'warning' | 'info';
}
