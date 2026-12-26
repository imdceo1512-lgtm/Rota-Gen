import { HolidayMap, Location, Role, ShiftCode, TeamConfig, TeamMember } from './types';

export const DEFAULT_TEAM_ID = 'db2-oracle';
export const DEFAULT_LOCATIONS: Location[] = ['Chennai', 'Pune', 'Bangalore'];
export const LOCATIONS: Location[] = DEFAULT_LOCATIONS;

export const DEFAULT_TEAM_CONFIG: TeamConfig = {
  id: DEFAULT_TEAM_ID,
  slug: DEFAULT_TEAM_ID,
  name: 'DB2 / Oracle DBA',
  locations: [...DEFAULT_LOCATIONS],
  isDefault: true,
  sortOrder: 0,
  defaultMorningHeadcount: 2,
  defaultAfternoonHeadcount: 4,
  defaultWeekendMode: 'reduced',
  defaultStandby: true,
};

export function createEmptyHolidayMap(locations: string[] = DEFAULT_LOCATIONS): HolidayMap {
  const map: HolidayMap = {};
  for (const loc of locations) {
    map[loc] = [];
  }
  return map;
}
export const ROLES: Role[] = ['Lead', 'SME', 'Mid', 'Junior', 'Sub Junior', 'New Joinee'];

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export const MONTH_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const SEED_ROSTER: TeamMember[] = [
  { id: 'm-5', name: 'Vinay', location: 'Bangalore', role: 'SME' },
  { id: 'm-9', name: 'Kiran', location: 'Bangalore', role: 'SME' },
  { id: 'm-6', name: 'Hari', location: 'Chennai', role: 'Lead' },
  { id: 'm-2', name: 'Alisha', location: 'Pune', role: 'SME' },
  { id: 'm-4', name: 'Sudhakar', location: 'Bangalore', role: 'SME' },
  { id: 'm-1', name: 'Niveththa', location: 'Chennai', role: 'SME' },
  { id: 'm-3', name: 'Sandeep', location: 'Chennai', role: 'SME' },
  { id: 'm-7', name: 'Sriram', location: 'Chennai', role: 'Junior' },
  { id: 'm-10', name: 'Lavanth', location: 'Chennai', role: 'Junior' },
  { id: 'm-8', name: 'Surekha', location: 'Bangalore', role: 'Junior' },
  { id: 'm-11', name: 'Vaibhav', location: 'Pune', role: 'Mid' },
  { id: 'm-12', name: 'Dnyandip', location: 'Pune', role: 'Junior' },
];

export const ALL_SHIFT_CODES: ShiftCode[] = [
  '',
  'IM',
  'IA',
  'SLM',
  'SLA',
  'IML',
  'IAL',
  'Gen',
  'Weekend',
  'CO',
  'CL',
  'FL',
  'SL',
  'H',
  'STANDBY',
];

export interface ShiftStyle {
  label: string;
  description: string;
  cellClass: string;
  badgeClass: string;
  excelBg: string; // Hex without #
  excelFg: string; // Hex without #
}

export const SHIFT_STYLES: Record<ShiftCode, ShiftStyle> = {
  '': {
    label: 'Blank',
    description: 'Off / Blank',
    cellClass: 'bg-white text-slate-400',
    badgeClass: 'bg-slate-50 text-slate-400 border border-dashed border-slate-200',
    excelBg: 'FFFFFF',
    excelFg: '94A3B8',
  },
  IM: {
    label: 'IM',
    description: 'India Morning',
    cellClass: 'bg-sky-100 text-sky-900',
    badgeClass: 'bg-sky-100 text-sky-900 border border-sky-200',
    excelBg: 'E0F2FE',
    excelFg: '0C4A6E',
  },
  IA: {
    label: 'IA',
    description: 'India Afternoon',
    cellClass: 'bg-slate-200 text-slate-800',
    badgeClass: 'bg-slate-200 text-slate-800 border border-slate-300',
    excelBg: 'E2E8F0',
    excelFg: '1E293B',
  },
  SLM: {
    label: 'SLM',
    description: 'Shift Lead Morning',
    cellClass: 'bg-emerald-800 text-white font-semibold',
    badgeClass: 'bg-emerald-800 text-white border border-emerald-900 font-semibold',
    excelBg: '065F46',
    excelFg: 'FFFFFF',
  },
  SLA: {
    label: 'SLA',
    description: 'Shift Lead Afternoon',
    cellClass: 'bg-amber-300 text-amber-950 font-semibold',
    badgeClass: 'bg-amber-300 text-amber-950 border border-amber-400 font-semibold',
    excelBg: 'FCD34D',
    excelFg: '451A03',
  },
  IML: {
    label: 'IML',
    description: 'Morning Alerts',
    cellClass: 'bg-teal-100 text-teal-900 font-semibold',
    badgeClass: 'bg-teal-100 text-teal-900 border border-teal-300 font-semibold',
    excelBg: 'CCFBF1',
    excelFg: '134E4A',
  },
  IAL: {
    label: 'IAL',
    description: 'Afternoon Alerts',
    cellClass: 'bg-amber-100 text-amber-900 font-semibold',
    badgeClass: 'bg-amber-100 text-amber-900 border border-amber-300 font-semibold',
    excelBg: 'FEF3C7',
    excelFg: '78350F',
  },
  Gen: {
    label: 'Gen',
    description: 'General Shift',
    cellClass: 'bg-indigo-50 text-indigo-700 font-semibold',
    badgeClass: 'bg-indigo-50 text-indigo-700 border border-indigo-200 font-semibold',
    excelBg: 'EEF2FF',
    excelFg: '4338CA',
  },
  Weekend: {
    label: 'Weekend',
    description: 'Weekday marker (Weekend worker)',
    cellClass: 'bg-blue-200/80 text-blue-950 font-medium',
    badgeClass: 'bg-blue-200/80 text-blue-950 border border-blue-300 font-medium',
    excelBg: 'BFDBFE',
    excelFg: '172554',
  },
  CO: {
    label: 'CO',
    description: 'Comp Off',
    cellClass: 'bg-rose-100 text-rose-700 font-semibold',
    badgeClass: 'bg-rose-100 text-rose-700 border border-rose-300 font-semibold',
    excelBg: 'FFE4E6',
    excelFg: 'BE123C',
  },
  CL: {
    label: 'CL',
    description: 'Casual Leave',
    cellClass: 'bg-red-800 text-white font-semibold',
    badgeClass: 'bg-red-800 text-white border border-red-900 font-semibold',
    excelBg: '991B1B',
    excelFg: 'FFFFFF',
  },
  FL: {
    label: 'FL',
    description: 'Flexi Leave',
    cellClass: 'bg-fuchsia-100 text-fuchsia-800 font-semibold',
    badgeClass: 'bg-fuchsia-100 text-fuchsia-800 border border-fuchsia-300 font-semibold',
    excelBg: 'FAE8FF',
    excelFg: '86198F',
  },
  SL: {
    label: 'SL',
    description: 'Sick Leave',
    cellClass: 'bg-orange-200 text-orange-900 font-semibold',
    badgeClass: 'bg-orange-200 text-orange-900 border border-orange-300 font-semibold',
    excelBg: 'FED7AA',
    excelFg: '7C2D12',
  },
  H: {
    label: 'H',
    description: 'Holiday',
    cellClass: 'bg-purple-600 text-white font-bold',
    badgeClass: 'bg-purple-600 text-white border border-purple-700 font-bold',
    excelBg: '7C3AED',
    excelFg: 'FFFFFF',
  },
  STANDBY: {
    label: 'STANDBY',
    description: 'Weekend Standby Backup',
    cellClass: 'bg-white text-red-600 font-bold ring-1 ring-inset ring-red-500',
    badgeClass: 'bg-white text-red-600 font-bold border border-red-500',
    excelBg: 'FEF2F2',
    excelFg: 'DC2626',
  },
};

export const WEEKEND_SHIFT_STYLE_OVERRIDES: Partial<Record<ShiftCode, ShiftStyle>> = {
  IM: {
    label: 'Wknd IM',
    description: 'Weekend India Morning (Sat/Sun)',
    cellClass: 'bg-cyan-300/80 text-cyan-950 font-semibold',
    badgeClass: 'bg-cyan-300/80 text-cyan-950 border border-cyan-400 font-semibold',
    excelBg: '67E8F9',
    excelFg: '083344',
  },
  IA: {
    label: 'Wknd IA',
    description: 'Weekend India Afternoon (Sat/Sun)',
    cellClass: 'bg-stone-300 text-stone-900 font-semibold',
    badgeClass: 'bg-stone-300 text-stone-900 border border-stone-400 font-semibold',
    excelBg: 'D6D3D1',
    excelFg: '1C1917',
  },
  Gen: {
    label: 'Wknd Gen',
    description: 'Weekend General Shift (Sat/Sun)',
    cellClass: 'bg-violet-200 text-violet-950 font-semibold',
    badgeClass: 'bg-violet-200 text-violet-950 border border-violet-300 font-semibold',
    excelBg: 'DDD6FE',
    excelFg: '4C1D95',
  },
};

export function getShiftStyle(code: ShiftCode, isWeekend: boolean): ShiftStyle {
  if (isWeekend && WEEKEND_SHIFT_STYLE_OVERRIDES[code]) {
    return WEEKEND_SHIFT_STYLE_OVERRIDES[code]!;
  }
  return SHIFT_STYLES[code] ?? SHIFT_STYLES[''];
}

export const ROLE_BADGE_STYLES: Record<Role, string> = {
  Lead: 'bg-purple-100 text-purple-800 border-purple-200',
  SME: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  Mid: 'bg-blue-100 text-blue-800 border-blue-200',
  Junior: 'bg-amber-100 text-amber-800 border-amber-200',
  'Sub Junior': 'bg-orange-100 text-orange-800 border-orange-200',
  'New Joinee': 'bg-slate-100 text-slate-700 border-slate-300',
};

const FIXED_LOCATION_BADGE: Record<string, string> = {
  Chennai: 'bg-orange-50 text-orange-700 border-orange-200',
  Pune: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  Bangalore: 'bg-cyan-50 text-cyan-700 border-cyan-200',
};

const LOCATION_BADGE_PALETTE = [
  'bg-orange-50 text-orange-700 border-orange-200',
  'bg-indigo-50 text-indigo-700 border-indigo-200',
  'bg-cyan-50 text-cyan-700 border-cyan-200',
  'bg-emerald-50 text-emerald-700 border-emerald-200',
  'bg-rose-50 text-rose-700 border-rose-200',
  'bg-amber-50 text-amber-700 border-amber-200',
  'bg-violet-50 text-violet-700 border-violet-200',
  'bg-teal-50 text-teal-700 border-teal-200',
];

const FIXED_LOCATION_DOT: Record<string, string> = {
  Chennai: 'bg-orange-500',
  Pune: 'bg-indigo-500',
  Bangalore: 'bg-cyan-500',
};

const LOCATION_DOT_PALETTE = [
  'bg-orange-500',
  'bg-indigo-500',
  'bg-cyan-500',
  'bg-emerald-500',
  'bg-rose-500',
  'bg-amber-500',
  'bg-violet-500',
  'bg-teal-500',
];

function hashLocationIndex(loc: string, length: number): number {
  let h = 0;
  for (let i = 0; i < loc.length; i++) {
    h = (h * 31 + loc.charCodeAt(i)) >>> 0;
  }
  return h % length;
}

export function getLocationBadgeStyle(location: string, teamLocations?: string[]): string {
  if (FIXED_LOCATION_BADGE[location]) return FIXED_LOCATION_BADGE[location];
  if (teamLocations && teamLocations.length > 0) {
    const idx = teamLocations.indexOf(location);
    if (idx >= 0) return LOCATION_BADGE_PALETTE[idx % LOCATION_BADGE_PALETTE.length];
  }
  return LOCATION_BADGE_PALETTE[hashLocationIndex(location, LOCATION_BADGE_PALETTE.length)];
}

export function getLocationDotClass(location: string, teamLocations?: string[]): string {
  if (FIXED_LOCATION_DOT[location]) return FIXED_LOCATION_DOT[location];
  if (teamLocations && teamLocations.length > 0) {
    const idx = teamLocations.indexOf(location);
    if (idx >= 0) return LOCATION_DOT_PALETTE[idx % LOCATION_DOT_PALETTE.length];
  }
  return LOCATION_DOT_PALETTE[hashLocationIndex(location, LOCATION_DOT_PALETTE.length)];
}

export const LOCATION_BADGE_STYLES: Record<string, string> = FIXED_LOCATION_BADGE;
