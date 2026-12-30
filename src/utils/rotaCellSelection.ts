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
