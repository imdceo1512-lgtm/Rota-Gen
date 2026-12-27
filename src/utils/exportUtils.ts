import type XLSX from 'xlsx-js-style';
import { validateBackup } from './validateBackup';
import { LOCATIONS, MONTH_NAMES, getShiftStyle } from '../constants';
import {
  AccessConfig,
  AuditEntry,
  DayCoverage,
  DayInfo,
  HolidayMap,
  MemberStats,
  MonthRecord,
  RotaGrid,
  ShiftCode,
  TeamMember,
} from '../types';
import { formatShortDate } from './dateUtils';

interface ExportArgs {
  teamName?: string;
  locations?: string[];
  year: number;
  monthIndex: number;
  roster: TeamMember[];
  days: DayInfo[];
  grid: RotaGrid;
  holidays: HolidayMap;
  holidayRefCells?: Record<string, Record<string, string>>;
  stats: MemberStats[];
  coverage: DayCoverage[];
}

function buildExportPrefix(teamName?: string): string {
  const clean = (teamName ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || 'DBA_Shift_Rota';
}

const THIN_BORDER = {
  top: { style: 'thin', color: { rgb: 'CBD5E1' } },
  bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
  left: { style: 'thin', color: { rgb: 'CBD5E1' } },
  right: { style: 'thin', color: { rgb: 'CBD5E1' } },
};

const STANDBY_BORDER = {
  top: { style: 'medium', color: { rgb: 'DC2626' } },
  bottom: { style: 'medium', color: { rgb: 'DC2626' } },
  left: { style: 'medium', color: { rgb: 'DC2626' } },
  right: { style: 'medium', color: { rgb: 'DC2626' } },
};

const BOLD_SHIFT_CODES = new Set<ShiftCode>([
  'SLM',
  'SLA',
  'IML',
  'IAL',
  'Gen',
  'CO',
  'CL',
  'FL',
  'SL',
  'H',
  'STANDBY',
]);

function buildRows(args: ExportArgs): (string | number)[][] {
  const { roster, days, grid, holidayRefCells, stats, coverage } = args;
  const statsById = new Map(stats.map((s) => [s.memberId, s]));

  const dowRow: (string | number)[] = [
    'Member',
    'Location',
    'Role',
    ...days.map((d) => d.dowLabel),
    'Total Shifts',
    'Weekend Shifts',
    'Holiday Shifts',
    'Pending CO',
    'SLM/SLA Count',
    'IML/IAL Count',
  ];

  const dateRow: (string | number)[] = [
    '',
    '',
    '',
    ...days.map((d) => (d.isOverflow ? `${d.shortLabel}*` : d.shortLabel)),
    '',
    '',
    '',
    '',
    '',
    '',
  ];

  const memberRows = roster.map((member) => {
    const s = statsById.get(member.id);
    const cells = days.map((d) => {
      const code = grid[member.id]?.[d.iso] ?? '';
      if (code === 'H') {
        const refIso = holidayRefCells?.[member.id]?.[d.iso];
        if (refIso && refIso !== d.iso) {
          return `H\n(${formatShortDate(refIso)})`;
        }
      }
      return code;
    });
    return [
      member.name,
      member.location,
      member.role,
      ...cells,
      s?.totalShifts ?? 0,
      s?.weekendShifts ?? 0,
      s?.holidayShifts ?? 0,
      s?.pendingCO ?? 0,
      s?.slmSlaCount ?? 0,
      s?.imlIalCount ?? 0,
    ];
  });

  const imRow: (string | number)[] = [
    'IM Count (excl. Lead/NJ)',
    '',
    '',
    ...coverage.map((c) => c.imCount),
    '',
    '',
    '',
    '',
    '',
    '',
  ];
  const iaRow: (string | number)[] = [
    'IA Count (excl. Lead/NJ)',
    '',
    '',
    ...coverage.map((c) => c.iaCount),
    '',
    '',
    '',
    '',
    '',
    '',
  ];
  const genRow: (string | number)[] = [
    'Gen Count',
    '',
    '',
    ...coverage.map((c) => c.genCount),
    '',
    '',
    '',
    '',
    '',
    '',
  ];

  return [dowRow, dateRow, ...memberRows, [], imRow, iaRow, genRow];
}

function styleTableHeader(XLSX: typeof import("xlsx-js-style"), ws: XLSX.WorkSheet, colCount: number, headerRowIndex = 0) {
  for (let c = 0; c < colCount; c++) {
    const addr = XLSX.utils.encode_cell({ r: headerRowIndex, c });
    const cell = ws[addr];
    if (!cell) continue;
    cell.s = {
      fill: { fgColor: { rgb: '1E293B' } },
      font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 10 },
      alignment: { horizontal: 'center', vertical: 'center' },
      border: THIN_BORDER,
    };
  }
}

export async function exportToExcel(args: ExportArgs): Promise<void> {
  const XLSX = (await import('xlsx-js-style')).default;
  const { teamName, locations, year, monthIndex, roster, days, grid, holidays, stats, coverage } = args;
  const activeLocations = locations && locations.length > 0 ? locations : LOCATIONS;
  const monthName = MONTH_NAMES[monthIndex];
  const wb = XLSX.utils.book_new();

  // Sheet 1: Monthly Rota (color-coded)
  const rotaRows = buildRows(args);
  const wsRota = XLSX.utils.aoa_to_sheet(rotaRows);
  const dateStartCol = 3;
  const dateEndCol = 3 + days.length - 1;
  const totalCols = dateEndCol + 7;

  // Apply Excel cell styling
  for (let r = 0; r < rotaRows.length; r++) {
    for (let c = 0; c < totalCols; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = wsRota[addr];
      if (!cell) continue;

      if (r === 0 || r === 1) {
        const dayObj = c >= dateStartCol && c <= dateEndCol ? days[c - dateStartCol] : null;
        const isWknd = Boolean(dayObj?.isWeekend);
        const isOv = Boolean(dayObj?.isOverflow);
        cell.s = {
          fill: {
            fgColor: {
              rgb: isWknd ? '0F172A' : isOv ? '475569' : r === 0 ? '1E293B' : '334155',
            },
          },
          font: {
            bold: true,
            italic: isOv,
            color: { rgb: isWknd ? 'FCD34D' : isOv ? 'BAE6FD' : 'FFFFFF' },
            sz: 10,
          },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
          border: THIN_BORDER,
        };
        continue;
      }

      const memberIdx = r - 2;
      if (memberIdx >= 0 && memberIdx < roster.length) {
        if (c < dateStartCol) {
          const isLead = roster[memberIdx].role === 'Lead';
          cell.s = {
            fill: { fgColor: { rgb: isLead ? 'FAF5FF' : 'F8FAFC' } },
            font: { bold: c === 0, color: { rgb: '1E293B' }, sz: 10 },
            alignment: { horizontal: 'left', vertical: 'center' },
            border: THIN_BORDER,
          };
        } else if (c <= dateEndCol) {
          const member = roster[memberIdx];
          const dayObj = days[c - dateStartCol];
          const code = (grid[member.id]?.[dayObj.iso] ?? '') as ShiftCode;
          const styleDef = getShiftStyle(code, Boolean(dayObj?.isWeekend));
          const bg = code ? styleDef.excelBg : dayObj?.isWeekend ? 'F1F5F9' : 'FFFFFF';
          cell.s = {
            fill: { fgColor: { rgb: bg } },
            font: {
              bold: BOLD_SHIFT_CODES.has(code),
              color: { rgb: styleDef.excelFg },
              sz: String(cell.v ?? '').includes('\n') ? 9 : 10,
            },
            alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
            border: code === 'STANDBY' ? STANDBY_BORDER : THIN_BORDER,
          };
        } else {
          // Summary columns
          const isPco = c === dateEndCol + 4 && Number(cell.v) > 0;
          cell.s = {
            fill: { fgColor: { rgb: isPco ? 'FFE4E6' : 'FFFFFF' } },
            font: {
              bold: c === dateEndCol + 1 || isPco,
              color: { rgb: isPco ? 'BE123C' : '0F172A' },
              sz: 10,
            },
            alignment: { horizontal: 'center', vertical: 'center' },
            border: THIN_BORDER,
          };
        }
        continue;
      }

      // Coverage summary rows at bottom
      const imRowIdx = 2 + roster.length + 1;
      const iaRowIdx = imRowIdx + 1;
      const genRowIdx = imRowIdx + 2;
      if (r === imRowIdx || r === iaRowIdx || r === genRowIdx) {
        const dayCov = c >= dateStartCol && c <= dateEndCol ? coverage[c - dateStartCol] : null;
        const isAlert =
          dayCov &&
          ((r === imRowIdx && (dayCov.imCount === 0 || !dayCov.imHasSME)) ||
            (r === iaRowIdx && (dayCov.iaCount === 0 || !dayCov.iaHasSME)));
        cell.s = {
          fill: {
            fgColor: {
              rgb: isAlert
                ? 'FEE2E2'
                : r === imRowIdx
                ? 'F0F9FF'
                : r === iaRowIdx
                ? 'F1F5F9'
                : 'EEF2FF',
            },
          },
          font: {
            bold: c === 0 || isAlert,
            color: { rgb: isAlert ? 'B91C1C' : '1E293B' },
            sz: 10,
          },
          alignment: { horizontal: c === 0 ? 'left' : 'center', vertical: 'center' },
          border: THIN_BORDER,
        };
      }
    }
  }

  wsRota['!cols'] = [
    { wch: 16 },
    { wch: 12 },
    { wch: 9 },
    ...days.map(() => ({ wch: 9.5 })),
    { wch: 11 },
    { wch: 13 },
    { wch: 13 },
    { wch: 11 },
    { wch: 13 },
    { wch: 13 },
  ];
  wsRota['!rows'] = rotaRows.map((row) =>
    row.some((v) => typeof v === 'string' && v.includes('\n')) ? { hpt: 26 } : {}
  );
  wsRota['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 1, c: 0 } },
    { s: { r: 0, c: 1 }, e: { r: 1, c: 1 } },
    { s: { r: 0, c: 2 }, e: { r: 1, c: 2 } },
    ...Array.from({ length: 6 }, (_, i) => ({
      s: { r: 0, c: dateEndCol + 1 + i },
      e: { r: 1, c: dateEndCol + 1 + i },
    })),
  ];
  XLSX.utils.book_append_sheet(wb, wsRota, `${monthName.slice(0, 3)} ${year} Rota`);

  // Sheet 2: Fairness Summary (incl. Mrng/Aftn/Gen/FL/SL/H counts)
  const summaryRows: (string | number)[][] = [
    [
      'Member',
      'Location',
      'Role',
      'Total Shifts',
      'Mrng (IM)',
      'Aftn (IA)',
      'Gen',
      'Weekday Shifts',
      'Weekend Shifts',
      'Holiday Shifts Worked',
      'Pending CO (Total)',
      'Carry-Over PCO',
      'CO Taken',
      'CL Taken',
      'FL Taken',
      'SL Taken',
      'Holidays (H)',
      'SLM/SLA Count',
      'IML/IAL Count',
      'Standby Days',
    ],
    ...stats.map((s) => [
      s.name,
      s.location,
      s.role,
      s.totalShifts,
      s.imCount,
      s.iaCount,
      s.genCount,
      s.weekdayShifts,
      s.weekendShifts,
      s.holidayShifts,
      s.pendingCO,
      s.carryOverPendingCO,
      s.coTaken,
      s.clTaken,
      s.flTaken,
      s.slTaken,
      s.holidaysMarked,
      s.slmSlaCount,
      s.imlIalCount,
      s.standbyCount,
    ]),
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  styleTableHeader(XLSX, wsSummary, summaryRows[0].length, 0);
  wsSummary['!cols'] = summaryRows[0].map((h) => ({ wch: Math.max(12, String(h).length + 2) }));
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Fairness Summary');

  // Sheet 3: Pending CO List
  const pcoRows: (string | number)[][] = [
    ['Member', 'Location', 'Role', 'Carry-Over PCO', 'This Month Net', 'Total Pending CO'],
    ...stats
      .filter((s) => s.pendingCO > 0 || s.carryOverPendingCO > 0)
      .map((s) => [
        s.name,
        s.location,
        s.role,
        s.carryOverPendingCO,
        s.monthNetPendingCO,
        s.pendingCO,
      ]),
  ];
  const wsPco = XLSX.utils.aoa_to_sheet(pcoRows);
  styleTableHeader(XLSX, wsPco, pcoRows[0].length, 0);
  wsPco['!cols'] = pcoRows[0].map((h) => ({ wch: Math.max(14, String(h).length + 2) }));
  XLSX.utils.book_append_sheet(wb, wsPco, 'Pending CO');

  // Sheet 4: Holidays & Leave List (CL / FL / SL)
  const infoRows: (string | number)[][] = [
    ['Section', 'Location / Member', 'Type / Role', 'Dates'],
    ...activeLocations.map((loc) => [
      'Holiday',
      loc,
      'City Holiday',
      (holidays[loc] ?? []).length > 0 ? (holidays[loc] ?? []).map(formatShortDate).join(', ') : 'None',
    ]),
    [],
    ...roster.flatMap((m) => {
      const items = days
        .filter((d) => {
          const c = grid[m.id]?.[d.iso];
          return c === 'CL' || c === 'FL' || c === 'SL';
        })
        .map((d) => `${d.shortLabel} (${grid[m.id]?.[d.iso]})`);
      return items.length > 0 ? [['Leave', m.name, m.role, items.join(', ')]] : [];
    }),
  ];
  const wsInfo = XLSX.utils.aoa_to_sheet(infoRows);
  styleTableHeader(XLSX, wsInfo, infoRows[0].length, 0);
  wsInfo['!cols'] = [{ wch: 12 }, { wch: 20 }, { wch: 14 }, { wch: 50 }];
  XLSX.utils.book_append_sheet(wb, wsInfo, 'Holidays & Leaves');

  const prefix = buildExportPrefix(teamName);
  // The writer has no page-setup option. Adjust only our freshly generated worksheet XML.
  // Fit columns on one landscape page and allow as many rows as needed for larger rosters.
  const raw = new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
  const archive = XLSX.CFB.read(raw, { type: 'array' });
  for (const entry of archive.FileIndex) {
    if (!/^sheet\d+\.xml$/.test(entry.name)) continue;
    const sheet = new TextDecoder().decode(entry.content);
    const paper = ['sheet1.xml', 'sheet2.xml'].includes(entry.name) ? '8' : '9';
    const layout = '<pageMargins left="0.25" right="0.25" top="0.4" bottom="0.4" header="0.2" footer="0.2"/>' +
      `<pageSetup paperSize="${paper}" orientation="landscape" fitToWidth="1" fitToHeight="0"/>`;
    const xml = sheet
      .replace('<dimension ', '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ')
      .replace(/(?=<ignoredErrors>|<\/worksheet>)/, layout);
    entry.content = new TextEncoder().encode(xml);
    entry.size = entry.content.length;
  }
  const bytes = new Uint8Array(XLSX.CFB.write(archive, { fileType: 'zip', type: 'buffer', compression: true }));
  const url = URL.createObjectURL(new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${prefix}_${monthName}_${year}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportToCsv(args: ExportArgs): void {
  const { teamName, year, monthIndex } = args;
  const monthName = MONTH_NAMES[monthIndex];
  const rows = buildRows(args);
  const csv = rows
    .map((row) =>
      row
        .map((cell) => {
          const raw = String(cell ?? '');
          const str = typeof cell === 'string' && /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/.test(raw) ? "'" + raw : raw;
          if (/[,"\r\n]/.test(str)) {
            return `"${str.replace(/"/g, '""')}"`;
          }
          return str;
        })
        .join(',')
    )
    .join('\r\n');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const prefix = buildExportPrefix(teamName);
  a.download = `${prefix}_${monthName}_${year}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export interface BackupPayload {
  teamId?: string;
  version: number;
  exportedAt: string;
  roster: TeamMember[];
  months: Record<string, MonthRecord>;
  accessConfig: AccessConfig;
  auditLog: AuditEntry[];
}

export function exportBackupJson(payload: Omit<BackupPayload, 'version' | 'exportedAt'>): void {
  const full: BackupPayload = {
    version: 2,
    exportedAt: new Date().toISOString(),
    ...payload,
  };
  const blob = new Blob([JSON.stringify(full, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `DBA_Rota_Backup_${(payload.teamId || 'team').replace(/[^a-z0-9_-]/gi,'_')}_${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function parseBackupJson(raw: string): BackupPayload {
  const data = JSON.parse(raw) as Partial<BackupPayload>;
  validateBackup(data);
  return {
    teamId: data.teamId,
    version: typeof data.version === 'number' ? data.version : 2,
    exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : new Date().toISOString(),
    roster: data.roster,
    months: data.months as Record<string, MonthRecord>,
    accessConfig: data.accessConfig ?? { admins: [] },
    auditLog: Array.isArray(data.auditLog) ? data.auditLog : [],
  };
}
