import {
  GenerationWarning,
  HolidayMap,
  MonthRecord,
  RotaGrid,
  ShiftCode,
  TeamMember,
  WeekendConfig,
} from '../types';
import { buildWeekendsForMonth } from '../utils/dateUtils';

export const DEC_2026_PHOTO_SEED_VERSION = 'dec-2026-photos-v1';

export interface FlaggedDecCell {
  memberId: string;
  memberName: string;
  dateIso: string;
  dateLabel: string;
  note: string;
}

/**
 * Cells in the attached December 2026 photos (512x288) that are genuinely blurry or ambiguous.
 * Left intentionally blank ('') in the default transcribed seed instead of guessing,
 * and editable via "Edit Seed / Import December JSON" or Manual Edit.
 */
export const DECEMBER_2026_FLAGGED_CELLS: FlaggedDecCell[] = [
  { memberId: 'm-5', memberName: 'Vinay', dateIso: '2026-12-12', dateLabel: 'Sat 12-Dec', note: 'Red-on-blue blurry: IA vs IM' },
  { memberId: 'm-5', memberName: 'Vinay', dateIso: '2026-12-13', dateLabel: 'Sun 13-Dec', note: 'Red-on-blue blurry: IAL vs IML' },
  { memberId: 'm-1', memberName: 'Niveththa', dateIso: '2026-12-12', dateLabel: 'Sat 12-Dec', note: 'Red-on-blue blurry: IM vs IA' },
  { memberId: 'm-1', memberName: 'Niveththa', dateIso: '2026-12-13', dateLabel: 'Sun 13-Dec', note: 'Red-on-blue blurry: IML vs IAL' },
  { memberId: 'm-2', memberName: 'Alisha', dateIso: '2026-12-19', dateLabel: 'Sat 19-Dec', note: 'Red-on-blue blurry: IA vs IM' },
  { memberId: 'm-2', memberName: 'Alisha', dateIso: '2026-12-20', dateLabel: 'Sun 20-Dec', note: 'Red-on-blue blurry: IAL vs IML' },
  { memberId: 'm-4', memberName: 'Sudhakar', dateIso: '2026-12-19', dateLabel: 'Sat 19-Dec', note: 'Red-on-blue blurry: IM vs IA' },
  { memberId: 'm-4', memberName: 'Sudhakar', dateIso: '2026-12-20', dateLabel: 'Sun 20-Dec', note: 'Red-on-blue blurry: IML vs IAL' },
  { memberId: 'm-7', memberName: 'Sriram', dateIso: '2026-12-22', dateLabel: 'Tue 22-Dec', note: 'Single blurry char on red cell: H vs CL' },
  { memberId: 'm-2', memberName: 'Alisha', dateIso: '2026-12-23', dateLabel: 'Wed 23-Dec', note: 'Single blurry char on red cell: H vs CL' },
  { memberId: 'm-11', memberName: 'Vaibhav', dateIso: '2026-12-24', dateLabel: 'Thu 24-Dec', note: '2 blurry chars on dark-red cell: CO vs CL' },
  { memberId: 'm-11', memberName: 'Vaibhav', dateIso: '2026-12-25', dateLabel: 'Fri 25-Dec', note: '2 blurry chars on dark-red cell: CO vs CL (Christmas)' },
  { memberId: 'm-9', memberName: 'Kiran', dateIso: '2026-12-25', dateLabel: 'Fri 25-Dec', note: 'Single blurry char on red cell (Christmas): likely H' },
  { memberId: 'm-6', memberName: 'Hari', dateIso: '2026-12-25', dateLabel: 'Fri 25-Dec', note: 'Single blurry char on red cell (Christmas): likely H' },
  { memberId: 'm-10', memberName: 'Lavanth', dateIso: '2026-12-25', dateLabel: 'Fri 25-Dec', note: 'Single blurry char on red cell (Christmas): likely H' },
  { memberId: 'm-5', memberName: 'Vinay', dateIso: '2026-12-26', dateLabel: 'Sat 26-Dec', note: 'Red-on-blue blurry: IA vs IM' },
  { memberId: 'm-5', memberName: 'Vinay', dateIso: '2026-12-27', dateLabel: 'Sun 27-Dec', note: 'Red-on-blue blurry: IAL vs IML' },
  { memberId: 'm-3', memberName: 'Sandeep', dateIso: '2026-12-26', dateLabel: 'Sat 26-Dec', note: 'Red-on-blue blurry: IM vs IA' },
  { memberId: 'm-3', memberName: 'Sandeep', dateIso: '2026-12-27', dateLabel: 'Sun 27-Dec', note: 'Red-on-blue blurry: IML vs IAL' },
  { memberId: 'm-4', memberName: 'Sudhakar', dateIso: '2026-12-29', dateLabel: 'Tue 29-Dec', note: 'Single blurry char on red cell: H vs CL' },
  { memberId: 'm-3', memberName: 'Sandeep', dateIso: '2026-12-30', dateLabel: 'Wed 30-Dec', note: 'Long blurry text (~14px) on red cell — unreadable' },
  { memberId: 'm-8', memberName: 'Surekha', dateIso: '2026-12-30', dateLabel: 'Wed 30-Dec', note: 'Long blurry text (~14px) on red cell — unreadable' },
  { memberId: 'm-9', memberName: 'Kiran', dateIso: '2027-01-02', dateLabel: 'Sat 2-Jan', note: 'Red-on-blue blurry: IM vs IA' },
  { memberId: 'm-9', memberName: 'Kiran', dateIso: '2027-01-03', dateLabel: 'Sun 3-Jan', note: 'Red-on-blue blurry: IML vs IAL' },
  { memberId: 'm-1', memberName: 'Niveththa', dateIso: '2027-01-02', dateLabel: 'Sat 2-Jan', note: 'Red-on-blue blurry: IA vs IM' },
  { memberId: 'm-1', memberName: 'Niveththa', dateIso: '2027-01-03', dateLabel: 'Sun 3-Jan', note: 'Red-on-blue blurry: IAL vs IML' },
];

const FLAGGED_CELL_MAP = new Map<string, FlaggedDecCell>(
  DECEMBER_2026_FLAGGED_CELLS.map((f) => [`${f.memberId}|${f.dateIso}`, f])
);

export function getFlaggedDecCell(
  memberId: string,
  dateIso: string
): FlaggedDecCell | undefined {
  return FLAGGED_CELL_MAP.get(`${memberId}|${dateIso}`);
}

export const DECEMBER_2026_HOLIDAYS: HolidayMap = {
  Chennai: ['2026-12-25'],
  Pune: ['2026-12-25'],
  Bangalore: ['2026-12-25'],
};

const DEC_DATES = [
  '2026-11-30',
  '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06',
  '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13',
  '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20',
  '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27',
  '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03',
];

function rowFromMap(map: Record<string, ShiftCode>): Record<string, ShiftCode> {
  const row: Record<string, ShiftCode> = {};
  for (const iso of DEC_DATES) {
    if (iso.startsWith('2026-12-') || iso.startsWith('2027-01-')) {
      row[iso] = map[iso] ?? '';
    }
  }
  return row;
}

const RAW_TRANSCRIBED_ROWS: Record<string, Record<string, ShiftCode>> = {
  // Vinay (Row 3)
  'm-5': {
    '2026-12-01': 'IA', '2026-12-02': 'IA', '2026-12-03': 'IA', '2026-12-04': 'IA',
    '2026-12-07': 'Weekend', '2026-12-08': 'Weekend', '2026-12-09': 'Weekend', '2026-12-10': 'Weekend', '2026-12-11': 'Weekend',
    // 2026-12-12, 2026-12-13 flagged blurry
    '2026-12-14': 'CO', '2026-12-15': 'CO', '2026-12-16': 'SLA', '2026-12-17': 'SLA', '2026-12-18': 'SLA',
    '2026-12-21': 'Weekend', '2026-12-22': 'Weekend', '2026-12-23': 'Weekend', '2026-12-24': 'Weekend', '2026-12-25': 'Weekend',
    // 2026-12-26, 2026-12-27 flagged blurry
    '2026-12-28': 'SLA', '2026-12-29': 'SLA', '2026-12-30': 'SLA', '2026-12-31': 'CO', '2027-01-01': 'CO',
  },
  // Kiran (Row 4)
  'm-9': {
    '2026-12-01': 'Weekend', '2026-12-02': 'Weekend', '2026-12-03': 'Weekend', '2026-12-04': 'Weekend',
    '2026-12-05': 'IM', '2026-12-06': 'IML',
    '2026-12-07': 'CO', '2026-12-08': 'CO', '2026-12-09': 'IA', '2026-12-10': 'SLA', '2026-12-11': 'SLA',
    '2026-12-14': 'SLM', '2026-12-15': 'SLM', '2026-12-16': 'SLM', '2026-12-17': 'SLM', '2026-12-18': 'SLM',
    '2026-12-19': 'STANDBY', '2026-12-20': 'STANDBY',
    '2026-12-21': 'IA', '2026-12-22': 'IA', '2026-12-23': 'IA', '2026-12-24': 'IA',
    // 2026-12-25 flagged blurry (likely H)
    '2026-12-28': 'Weekend', '2026-12-29': 'Weekend', '2026-12-30': 'Weekend', '2026-12-31': 'Weekend', '2027-01-01': 'Weekend',
    // 2027-01-02, 2027-01-03 flagged blurry
  },
  // Hari (Row 5 - Lead)
  'm-6': {
    '2026-12-01': 'IA', '2026-12-02': 'IA', '2026-12-03': 'IA', '2026-12-04': 'IA',
    '2026-12-07': 'IA', '2026-12-08': 'IA', '2026-12-09': 'IA', '2026-12-10': 'IA', '2026-12-11': 'IA',
    '2026-12-14': 'IA', '2026-12-15': 'IA', '2026-12-16': 'IA', '2026-12-17': 'IA', '2026-12-18': 'IA',
    '2026-12-21': 'IA', '2026-12-22': 'IA', '2026-12-23': 'IA', '2026-12-24': 'IA',
    // 2026-12-25 flagged blurry (likely H)
    '2026-12-28': 'IA', '2026-12-29': 'IA', '2026-12-30': 'IA', '2026-12-31': 'IA', '2027-01-01': 'IA',
  },
  // Alisha (Row 6)
  'm-2': {
    '2026-12-01': 'SLA', '2026-12-02': 'SLA', '2026-12-03': 'CO', '2026-12-04': 'CO',
    '2026-12-07': 'SLM', '2026-12-08': 'SLM', '2026-12-09': 'SLM', '2026-12-10': 'SLM', '2026-12-11': 'SLM',
    '2026-12-12': 'STANDBY', '2026-12-13': 'STANDBY',
    '2026-12-14': 'Weekend', '2026-12-15': 'Weekend', '2026-12-16': 'Weekend', '2026-12-17': 'Weekend', '2026-12-18': 'Weekend',
    // 2026-12-19, 2026-12-20 flagged blurry
    '2026-12-21': 'SLA', '2026-12-22': 'SLA', /* 2026-12-23 flagged blurry */ '2026-12-24': 'CO', '2026-12-25': 'CO',
    '2026-12-28': 'SLM', '2026-12-29': 'SLM', '2026-12-30': 'SLM', '2026-12-31': 'SLM', '2027-01-01': 'SLM',
  },
  // Sudhakar (Row 7)
  'm-4': {
    '2026-12-01': 'IA', '2026-12-02': 'IA', '2026-12-03': 'SLA', '2026-12-04': 'SLA',
    '2026-12-05': 'STANDBY', '2026-12-06': 'STANDBY',
    '2026-12-07': 'IA', '2026-12-08': 'IA', '2026-12-09': 'IA', '2026-12-10': 'IA', '2026-12-11': 'IA',
    '2026-12-14': 'Weekend', '2026-12-15': 'Weekend', '2026-12-16': 'Weekend', '2026-12-17': 'Weekend', '2026-12-18': 'Weekend',
    // 2026-12-19, 2026-12-20 flagged blurry
    '2026-12-21': 'CO', '2026-12-22': 'CO', '2026-12-23': 'SLM', '2026-12-24': 'SLM', '2026-12-25': 'SLM',
    '2026-12-28': 'IA', /* 2026-12-29 flagged blurry */ '2026-12-30': 'IAL', '2026-12-31': 'SLA', '2027-01-01': 'SLA',
  },
  // Niveththa (Row 8)
  'm-1': {
    '2026-12-01': 'SLM', '2026-12-02': 'SLM', '2026-12-03': 'SLM', '2026-12-04': 'SLM',
    '2026-12-07': 'Weekend', '2026-12-08': 'Weekend', '2026-12-09': 'Weekend', '2026-12-10': 'Weekend', '2026-12-11': 'Weekend',
    // 2026-12-12, 2026-12-13 flagged blurry
    '2026-12-14': 'SLA', '2026-12-15': 'SLA', '2026-12-16': 'IA', '2026-12-17': 'CO', '2026-12-18': 'CO',
    '2026-12-21': 'SLM', '2026-12-22': 'SLM', '2026-12-23': 'SLA', '2026-12-24': 'SLA', '2026-12-25': 'SLA',
    '2026-12-28': 'Weekend', '2026-12-29': 'Weekend', '2026-12-30': 'Weekend', '2026-12-31': 'Weekend', '2027-01-01': 'Weekend',
    // 2027-01-02, 2027-01-03 flagged blurry
  },
  // Sandeep (Row 9)
  'm-3': {
    '2026-12-01': 'Weekend', '2026-12-02': 'Weekend', '2026-12-03': 'Weekend', '2026-12-04': 'Weekend',
    '2026-12-05': 'IA', '2026-12-06': 'IAL',
    '2026-12-07': 'SLA', '2026-12-08': 'SLA', '2026-12-09': 'SLA', '2026-12-10': 'CO', '2026-12-11': 'CO',
    '2026-12-14': 'IA', '2026-12-15': 'IA', '2026-12-16': 'IA', '2026-12-17': 'IAL', '2026-12-18': 'IAL',
    '2026-12-21': 'Weekend', '2026-12-22': 'Weekend', '2026-12-23': 'Weekend', '2026-12-24': 'Weekend', '2026-12-25': 'Weekend',
    // 2026-12-26, 2026-12-27 flagged blurry
    '2026-12-28': 'CO', '2026-12-29': 'CO', /* 2026-12-30 flagged unreadable */ '2026-12-31': 'IAL', '2027-01-01': 'IAL',
  },
  // Sriram (Row 10)
  'm-7': {
    '2026-12-01': 'IML', '2026-12-02': 'IML', '2026-12-03': 'CO', '2026-12-04': 'CO',
    '2026-12-07': 'Weekend', '2026-12-08': 'Weekend', '2026-12-09': 'Weekend', '2026-12-10': 'Weekend', '2026-12-11': 'Weekend',
    '2026-12-12': 'Gen', '2026-12-13': 'Gen',
    '2026-12-14': 'IML', '2026-12-15': 'IML', '2026-12-16': 'IML', '2026-12-17': 'CO', '2026-12-18': 'CO',
    '2026-12-21': 'IA', /* 2026-12-22 flagged blurry */ '2026-12-23': 'IA', '2026-12-24': 'IAL', '2026-12-25': 'IML',
    '2026-12-26': 'STANDBY', '2026-12-27': 'STANDBY',
    '2026-12-28': 'IML', '2026-12-29': 'IML', '2026-12-30': 'IML', '2026-12-31': 'IML', '2027-01-01': 'IML',
  },
  // Lavanth (Row 11)
  'm-10': {
    '2026-12-01': 'Weekend', '2026-12-02': 'Weekend', '2026-12-03': 'Weekend', '2026-12-04': 'Weekend',
    '2026-12-05': 'Gen', '2026-12-06': 'Gen',
    '2026-12-07': 'IA', '2026-12-08': 'IA', '2026-12-09': 'IA', '2026-12-10': 'CO', '2026-12-11': 'CO',
    '2026-12-14': 'Weekend', '2026-12-15': 'Weekend', '2026-12-16': 'Weekend', '2026-12-17': 'Weekend', '2026-12-18': 'Weekend',
    '2026-12-19': 'Gen', '2026-12-20': 'Gen',
    '2026-12-21': 'IML', '2026-12-22': 'IML', '2026-12-23': 'IML', '2026-12-24': 'IML',
    // 2026-12-25 flagged blurry (likely H)
    '2026-12-28': 'Weekend', '2026-12-29': 'Weekend', '2026-12-30': 'Weekend', '2026-12-31': 'Weekend', '2027-01-01': 'Weekend',
    '2027-01-02': 'Gen', '2027-01-03': 'Gen',
  },
  // Surekha (Row 12)
  'm-8': {
    '2026-12-01': 'IAL', '2026-12-02': 'IAL', '2026-12-03': 'IAL', '2026-12-04': 'IAL',
    '2026-12-07': 'IA', '2026-12-08': 'IA', '2026-12-09': 'IA', '2026-12-10': 'IA', '2026-12-11': 'IA',
    '2026-12-14': 'IAL', '2026-12-15': 'IAL', '2026-12-16': 'IAL', '2026-12-17': 'IML', '2026-12-18': 'IML',
    '2026-12-21': 'Weekend', '2026-12-22': 'Weekend', '2026-12-23': 'Weekend', '2026-12-24': 'Weekend', '2026-12-25': 'IAL',
    '2026-12-26': 'Gen', '2026-12-27': 'Gen',
    '2026-12-28': 'IAL', '2026-12-29': 'IAL', /* 2026-12-30 flagged unreadable */ '2026-12-31': 'CO', '2027-01-01': 'CO',
  },
  // Vaibhav (Row 13)
  'm-11': {
    '2026-12-01': 'CO', '2026-12-02': 'IA', '2026-12-03': 'IML', '2026-12-04': 'IML',
    '2026-12-07': 'IA', '2026-12-08': 'IA', '2026-12-09': 'IA', '2026-12-10': 'IA', '2026-12-11': 'IA',
    '2026-12-14': 'IA', '2026-12-15': 'IA', '2026-12-16': 'IA', '2026-12-17': 'IA', '2026-12-18': 'IA',
    '2026-12-21': 'IAL', '2026-12-22': 'IAL', '2026-12-23': 'IAL',
    // 2026-12-24, 2026-12-25 flagged blurry (CO vs CL)
    '2026-12-28': 'IA', '2026-12-29': 'IA', '2026-12-30': 'IA', '2026-12-31': 'IA', '2027-01-01': 'IA',
  },
  // Dnyandip (Row 14)
  'm-12': {
    '2026-12-01': 'IA', '2026-12-02': 'IA', '2026-12-03': 'IA', '2026-12-04': 'IA',
    '2026-12-07': 'IML', '2026-12-08': 'IML', '2026-12-09': 'IML', '2026-12-10': 'IML', '2026-12-11': 'IML',
    '2026-12-14': 'IA', '2026-12-15': 'IA', '2026-12-16': 'IA', '2026-12-17': 'IA', '2026-12-18': 'IA',
    '2026-12-21': 'IA', '2026-12-22': 'IA', '2026-12-23': 'IA', '2026-12-24': 'IA', '2026-12-25': 'IA',
    '2026-12-28': 'IA', '2026-12-29': 'IA', '2026-12-30': 'IA', '2026-12-31': 'IA', '2027-01-01': 'IA',
  },
};

export function buildDecember2026SeedRecord(roster: TeamMember[]): MonthRecord {
  const grid: RotaGrid = {};
  for (const m of roster) {
    grid[m.id] = rowFromMap(RAW_TRANSCRIBED_ROWS[m.id] ?? {});
  }

  const weekends: WeekendConfig[] = buildWeekendsForMonth(2026, 11).map((wk) => ({
    ...wk,
    mode: 'reduced', // Dec Excel weekends all have 3 active workers + STANDBY
    enableStandby: wk.satDate !== '2027-01-02', // Dec 5-6, 12-13, 19-20, 26-27 have STANDBY; Jan 2-3 shows no STANDBY
  }));

  const warnings: GenerationWarning[] = [
    {
      dateIso: '2026-12-30',
      severity: 'info',
      message: `${DECEMBER_2026_FLAGGED_CELLS.length} cell(s) in the attached December 2026 photos were blurry/unreadable and left blank — click "Edit Seed / Import Dec JSON" to confirm them.`,
    },
  ];

  const holidayWorkedCells: Record<string, Record<string, boolean>> = {};
  for (const m of roster) {
    holidayWorkedCells[m.id] = {};
    const c = grid[m.id]['2026-12-25'];
    if (
      m.role !== 'Lead' &&
      m.role !== 'New Joinee' &&
      c &&
      c !== 'CO' &&
      c !== 'CL' &&
      c !== 'FL' &&
      c !== 'SL' &&
      c !== 'H'
    ) {
      holidayWorkedCells[m.id]['2026-12-25'] = true;
    }
  }

  return {
    monthKey: '2026-12',
    year: 2026,
    monthIndex: 11,
    morningHeadcount: 2,
    isPublished: true,
    publishedBy: 'Transcribed Dec 2026 Seed',
    publishedAt: '2026-12-26T00:00:00.000Z',
    seedSource: DEC_2026_PHOTO_SEED_VERSION,
    rosterSnapshot: roster.map((m) => ({ ...m })),
    holidays: {
      Chennai: [...DECEMBER_2026_HOLIDAYS.Chennai],
      Pune: [...DECEMBER_2026_HOLIDAYS.Pune],
      Bangalore: [...DECEMBER_2026_HOLIDAYS.Bangalore],
    },
    leaveRequests: [],
    weekends,
    grid,
    metadata: {
      holidayWorkedCells,
      redeemedCOCells: {},
      holidayRefCells: {},
      warnings,
      generatedAt: '2026-12-26T00:00:00.000Z',
    },
    hasGenerated: true,
    updatedAt: '2026-12-26T00:00:00.000Z',
  };
}
