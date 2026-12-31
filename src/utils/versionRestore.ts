/** A version fetched for one team must never be written to another. */
export function assertRestoreTeam(
  sourceTeamId: string, activeTeamId: string, selectedTeamKey: string, activeTeamSlug: string
): void {
  const selected = selectedTeamKey.toLowerCase();
  if (!sourceTeamId || sourceTeamId !== activeTeamId ||
      (selected !== activeTeamId.toLowerCase() && selected !== activeTeamSlug.toLowerCase())) {
    throw new Error('The active team changed while loading this version. Reopen Versions for the intended team.');
  }
}
