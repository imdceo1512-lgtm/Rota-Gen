/** Saved snapshots are separate from the authoritative rota and audit log. */
export const VERSION_TABLE_SQL = "CREATE TABLE IF NOT EXISTS rota_month_versions (team_id TEXT NOT NULL, month_key TEXT NOT NULL, updated_at TEXT NOT NULL, saved_by TEXT, payload TEXT NOT NULL, PRIMARY KEY (team_id, month_key, updated_at))";
export function retentionMonths(now = new Date()) {
  const y = now.getUTCFullYear(), m = now.getUTCMonth();
  const key = (offset: number) => new Date(Date.UTC(y, m + offset, 1)).toISOString().slice(0, 7);
  return { previous: key(-1), current: key(0), next: key(1) };
}
export function snapshotMonth(db: D1Database, teamId: string, monthKey: string, revision: string, actor: string | null) {
  return db.prepare("INSERT OR IGNORE INTO rota_month_versions (team_id, month_key, updated_at, saved_by, payload) SELECT team_id, month_key, updated_at, ?, payload FROM rota_months WHERE team_id = ? AND month_key = ? AND updated_at = ?")
    .bind(actor, teamId, monthKey, revision);
}
export function pruneVersions(db: D1Database, now = new Date(), teamId: string | null = null, revision: { monthKey: string; updatedAt: string } | null = null) {
  const { previous, current, next } = retentionMonths(now);
  // A failed compare-and-swap must not trigger retention.
  return db.prepare(`DELETE FROM rota_month_versions
    WHERE (team_id, month_key, updated_at) IN (
      SELECT team_id, month_key, updated_at FROM (
        SELECT team_id, month_key, updated_at,
          ROW_NUMBER() OVER (PARTITION BY team_id, month_key ORDER BY updated_at DESC) AS rn
        FROM rota_month_versions WHERE (? IS NULL OR team_id = ?)
      ) WHERE rn > CASE WHEN month_key = ? THEN 5 WHEN month_key IN (?, ?) THEN 3 ELSE 1 END
    ) AND (? IS NULL OR EXISTS (
      SELECT 1 FROM rota_months WHERE team_id = ? AND month_key = ? AND updated_at = ?
    ))`).bind(teamId, teamId, current, previous, next, revision?.updatedAt ?? null, teamId, revision?.monthKey ?? null, revision?.updatedAt ?? null);
}
