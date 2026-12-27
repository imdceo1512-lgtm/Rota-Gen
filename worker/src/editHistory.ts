import type { MonthRecord, TeamMember } from "../../src/types";

type Member = { id: string; name: string; location: string; role: string };

// Produce the history from the two revisions on the server. Never copy free-form client
// audit strings, credentials or private leave notes into the history.
export function changes(before: Map<string, string>, after: Map<string, string>): string[] {
	const lines: string[] = [];
	for (const key of new Set([...before.keys(), ...after.keys()])) {
		const old = before.get(key);
		const next = after.get(key);
		if (old !== next) lines.push(key + " · " + (old ?? "none") + " → " + (next ?? "none"));
	}
	return lines;
}

export function rosterChanges(before: Member[], after: Member[]): string[] {
	const describe = (rows: Member[]) => new Map(rows.map((m, i) =>
		["Member " + m.id, [m.name, m.role, m.location, "position " + (i + 1)].join(", ")] as const));
	return changes(describe(before), describe(after));
}

function inputs(r?: MonthRecord) {
	const values = new Map<string, string>();
	if (!r) return values;
	if (r.morningHeadcount !== undefined) values.set("Morning staffing", String(r.morningHeadcount));
	if (r.afternoonHeadcount !== undefined) values.set("Afternoon staffing", String(r.afternoonHeadcount));
	for (const [city, dates] of Object.entries(r.holidays ?? {})) {
		if (dates.length) values.set("Holidays in " + city, [...dates].sort().join(", "));
	}
	for (const w of r.weekends ?? []) {
		values.set("Weekend " + w.satDate, w.mode + (w.enableStandby ? " with standby" : " without standby"));
	}
	for (const req of r.leaveRequests ?? []) {
		values.set("Leave " + req.id, [req.memberId, req.type, ...[...req.dates].sort(),req.holidayRefDate].filter(Boolean).join(" "));
	}
	return values;
}

export function monthChanges(old: MonthRecord | undefined, next: MonthRecord, team: TeamMember[]) {
	const details = changes(inputs(old), inputs(next));
	const names = new Map([...(old?.rosterSnapshot ?? []), ...(next.rosterSnapshot ?? []), ...team].map(m => [m.id, m.name]));
	const notes = new Map(old?.leaveRequests?.map(r => [r.id, r.note]));
	for (const req of next.leaveRequests ?? []) {
		if (notes.get(req.id) !== req.note) details.push("Leave note updated for " + req.memberId + " (" + req.id + ")");
	}
	if (old?.rosterSnapshot || next.rosterSnapshot) {
		details.push(...rosterChanges(old?.rosterSnapshot ?? team, next.rosterSnapshot ?? team));
	}
	const members = new Set([...Object.keys(old?.grid ?? {}), ...Object.keys(next.grid)]);
	for (const id of members) {
		const before = old?.grid?.[id] ?? {};
		const after = next.grid[id] ?? {};
		const cells: string[] = [];
		for (const day of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
			const describe = (r: MonthRecord | undefined) => {
				const meta = r?.metadata;
				const holiday = meta?.holidayRefCells?.[id]?.[day];
				return [r?.grid?.[id]?.[day] || "off", holiday && "holiday " + holiday,
					meta?.redeemedCOCells?.[id]?.[day] && "credit used",
					meta?.holidayWorkedCells?.[id]?.[day] && "holiday worked"].filter(Boolean).join(", ");
			};
			const from = describe(old);
			const to = describe(next);
			if (from !== to) cells.push(day + " " + from + " → " + to);
		}
		const prevCredit = old?.metadata?.deferredWeekendPendingCO?.[id] ?? 0;
		const nextCredit = next.metadata?.deferredWeekendPendingCO?.[id] ?? 0;
		if (prevCredit !== nextCredit) cells.push("Pending weekend credit " + prevCredit + " → " + nextCredit);
		if (cells.length) details.push((names.get(id) ?? "Member") + " (" + id + ") · " + cells.join(" | "));
	}
	return details;
}
