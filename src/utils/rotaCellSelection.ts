import type { RotaGrid, ShiftCode } from '../types';

export interface RotaCellAddress { memberId: string; dateIso: string }

export function rotaCellKey(memberId: string, dateIso: string): string {
  return JSON.stringify([memberId, dateIso]);
}

export function toggleRotaCell(
  cells: ReadonlyMap<string, RotaCellAddress>, memberId: string, dateIso: string
): Map<string, RotaCellAddress> {
  const next = new Map(cells);
  const key = rotaCellKey(memberId, dateIso);
  if (next.has(key)) next.delete(key);
  else next.set(key, { memberId, dateIso });
  return next;
}

/** A bulk change copies each touched row once. Unselected rows retain their identity. */
export function editRotaCells(
  grid: RotaGrid, redeemed: Record<string, Record<string, boolean>>,
  references: Record<string, Record<string, string>>, cells: Iterable<RotaCellAddress>,
  code: ShiftCode, redeem = false, holidayRef?: string
) {
  const nextGrid = { ...grid }, nextRedeemed = { ...redeemed }, nextReferences = { ...references };
  const touched = new Set<string>();
  const credit = (code === 'CO' || code === 'H') && redeem;
  let count = 0;
  for (const { memberId: id, dateIso: day } of cells) {
    const ref = code === 'H' && holidayRef && holidayRef !== day ? holidayRef : undefined;
    if ((nextGrid[id]?.[day] ?? '') === code && Boolean(nextRedeemed[id]?.[day]) === credit &&
        nextReferences[id]?.[day] === ref) continue;
    if (!touched.has(id)) {
      nextGrid[id] = { ...grid[id] };
      nextRedeemed[id] = { ...redeemed[id] };
      nextReferences[id] = { ...references[id] };
      touched.add(id);
    }
    nextGrid[id][day] = code;
    nextRedeemed[id][day] = credit;
    if (ref) nextReferences[id][day] = ref;
    else delete nextReferences[id][day];
    count++;
  }
  return { grid: nextGrid, redeemed: nextRedeemed, references: nextReferences, count };
}
