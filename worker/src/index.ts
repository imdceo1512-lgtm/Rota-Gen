import { env } from "cloudflare:workers";

type AdminRole = "admin" | "editor";

interface StoredUserRow {
	id: string;
	name: string;
	pin_hash: string;
	role: AdminRole;
	member_id: string | null;
	approved_by: string | null;
	approved_at: string | null;
	created_at: string;
}

interface StoredRequestRow {
	id: string;
	member_id: string | null;
	name: string;
	desired_pin_hash: string;
	reason: string | null;
	status: "pending" | "approved" | "rejected";
	requested_at: string;
	reviewed_by: string | null;
	reviewed_at: string | null;
}

interface StoredRosterRow {
	id: string;
	name: string;
	location: string;
	role: string;
	sort_order: number;
}

interface StoredMonthRow {
	month_key: string;
	year: number;
	month_index: number;
	is_published: number;
	first_published_at: string | null;
	first_published_by: string | null;
	published_at: string | null;
	published_by: string | null;
	updated_at: string;
	payload: string;
}

interface StoredAuditRow {
	id: string;
	timestamp: string;
	actor: string;
	actor_role: string | null;
	month_key: string;
	action: string;
	category: string | null;
	is_post_publish: number;
	details: string | null;
}

interface SessionPayload {
	sub: string;
	name: string;
	exp: number;
	jti: string;
}

interface AuditInput {
	action: string;
	monthKey: string;
	category?: string;
	isPostPublish?: boolean;
	details?: string[];
}

interface MonthPayload {
	monthKey: string;
	year: number;
	monthIndex: number;
	isPublished?: boolean;
	firstPublishedAt?: string;
	firstPublishedBy?: string;
	publishedAt?: string;
	publishedBy?: string;
	updatedAt?: string;
	[key: string]: unknown;
}

interface RosterMemberPayload {
	id: string;
	name: string;
	location: string;
	role: string;
}

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function isAllowedOrigin(origin: string | null, configuredAllowed: string): boolean {
	if (!origin) return false;
	if (origin === configuredAllowed) return true;
	if (origin.startsWith("https://imdceo1512-lgtm.github.io")) return true;
	if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
	return false;
}

function buildCorsHeaders(request: Request, allowedOrigin: string): HeadersInit {
	const origin = request.headers.get("Origin");
	const allowOrigin = isAllowedOrigin(origin, allowedOrigin) ? (origin as string) : allowedOrigin;
	return {
		"Access-Control-Allow-Origin": allowOrigin,
		"Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
		"Access-Control-Allow-Headers": "Content-Type, Authorization",
		"Access-Control-Max-Age": "86400",
		Vary: "Origin",
	};
}

function jsonResponse(
	request: Request,
	allowedOrigin: string,
	data: unknown,
	status = 200
): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "no-store",
			...buildCorsHeaders(request, allowedOrigin),
		},
	});
}

function errorResponse(
	request: Request,
	allowedOrigin: string,
	message: string,
	status = 400
): Response {
	return jsonResponse(request, allowedOrigin, { error: message }, status);
}

function bytesToHex(bytes: Uint8Array): string {
	return Array.from(bytes)
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}

function hexToBytes(hex: string): Uint8Array {
	const clean = hex.trim();
	const out = new Uint8Array(clean.length / 2);
	for (let i = 0; i < out.length; i++) {
		out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
	}
	return out;
}

function toBase64Url(str: string): string {
	const bytes = new TextEncoder().encode(str);
	let bin = "";
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(b64u: string): string {
	const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4);
	const bin = atob(b64);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
	return new TextDecoder().decode(bytes);
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
	return crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign", "verify"]
	);
}

async function hashPin(pin: string, secret: string): Promise<string> {
	const saltBytes = new Uint8Array(16);
	crypto.getRandomValues(saltBytes);
	const salt = bytesToHex(saltBytes);
	const key = await importHmacKey(secret);
	const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${salt}:${pin}`));
	return `${salt}:${bytesToHex(new Uint8Array(sig))}`;
}

async function verifyPin(pin: string, storedHash: string, secret: string): Promise<boolean> {
	const idx = storedHash.indexOf(":");
	if (idx <= 0) return false;
	const salt = storedHash.slice(0, idx);
	const expectedHex = storedHash.slice(idx + 1);
	if (!salt || expectedHex.length !== 64) return false;
	const key = await importHmacKey(secret);
	const actualSig = new Uint8Array(
		await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${salt}:${pin}`))
	);
	const expectedBytes = hexToBytes(expectedHex);
	if (actualSig.byteLength !== expectedBytes.byteLength) return false;
	return crypto.subtle.timingSafeEqual(actualSig, expectedBytes);
}

async function signSessionToken(payload: SessionPayload, secret: string): Promise<string> {
	const encoded = toBase64Url(JSON.stringify(payload));
	const key = await importHmacKey(secret);
	const sig = new Uint8Array(
		await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(encoded))
	);
	const sigB64 = btoa(String.fromCharCode(...sig))
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/g, "");
	return `${encoded}.${sigB64}`;
}

async function verifySessionToken(
	token: string,
	secret: string
): Promise<SessionPayload | null> {
	const dot = token.indexOf(".");
	if (dot <= 0) return null;
	const encoded = token.slice(0, dot);
	const sigB64u = token.slice(dot + 1);
	if (!encoded || !sigB64u) return null;

	const key = await importHmacKey(secret);
	const b64 = sigB64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((sigB64u.length + 3) % 4);
	let sigBytes: Uint8Array;
	try {
		const bin = atob(b64);
		sigBytes = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) sigBytes[i] = bin.charCodeAt(i);
	} catch {
		return null;
	}
	const validSig = await crypto.subtle.verify(
		"HMAC",
		key,
		sigBytes,
		new TextEncoder().encode(encoded)
	);
	if (!validSig) return null;
	try {
		const parsed = JSON.parse(fromBase64Url(encoded)) as SessionPayload;
		if (!parsed || typeof parsed.sub !== "string" || typeof parsed.exp !== "number") return null;
		if (Date.now() > parsed.exp) return null;
		return parsed;
	} catch {
		return null;
	}
}

async function ensureSchemaAndAdmin(db: D1Database, secret: string): Promise<void> {
	await db.batch([
		db.prepare(
			"CREATE TABLE IF NOT EXISTS rota_app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)"
		),
		db.prepare(
			"CREATE TABLE IF NOT EXISTS rota_roster (id TEXT PRIMARY KEY, name TEXT NOT NULL, location TEXT NOT NULL, role TEXT NOT NULL, sort_order INTEGER NOT NULL)"
		),
		db.prepare(
			"CREATE TABLE IF NOT EXISTS rota_months (month_key TEXT PRIMARY KEY, year INTEGER NOT NULL, month_index INTEGER NOT NULL, is_published INTEGER NOT NULL DEFAULT 0, first_published_at TEXT, first_published_by TEXT, published_at TEXT, published_by TEXT, updated_at TEXT NOT NULL, payload TEXT NOT NULL)"
		),
		db.prepare(
			"CREATE TABLE IF NOT EXISTS rota_users (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, pin_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin', 'editor')), member_id TEXT, approved_by TEXT, approved_at TEXT, created_at TEXT NOT NULL)"
		),
		db.prepare(
			"CREATE TABLE IF NOT EXISTS rota_access_requests (id TEXT PRIMARY KEY, member_id TEXT, name TEXT NOT NULL, desired_pin_hash TEXT NOT NULL, reason TEXT, status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')), requested_at TEXT NOT NULL, reviewed_by TEXT, reviewed_at TEXT)"
		),
		db.prepare(
			"CREATE TABLE IF NOT EXISTS rota_audit_log (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, actor TEXT NOT NULL, actor_role TEXT, month_key TEXT NOT NULL, action TEXT NOT NULL, category TEXT, is_post_publish INTEGER NOT NULL DEFAULT 0, details TEXT)"
		),
	]);

	const existingSandeep = await db
		.prepare("SELECT id FROM rota_users WHERE role = 'admin' OR lower(name) = 'sandeep' LIMIT 1")
		.first<{ id: string }>();

	if (!existingSandeep) {
		const defaultPinHash = await hashPin("2026", secret);
		const nowIso = new Date().toISOString();
		await db
			.prepare(
				"INSERT OR IGNORE INTO rota_users (id, name, pin_hash, role, member_id, approved_by, approved_at, created_at) VALUES (?, ?, ?, 'admin', 'm-3', 'System', ?, ?)"
			)
			.bind("admin-sandeep", "Sandeep", defaultPinHash, nowIso, nowIso)
			.run();
	}
}

async function getAuthenticatedUser(
	request: Request,
	db: D1Database,
	secret: string
): Promise<StoredUserRow | null> {
	const auth = request.headers.get("Authorization") ?? "";
	if (!auth.startsWith("Bearer ")) return null;
	const token = auth.slice(7).trim();
	if (!token) return null;
	const payload = await verifySessionToken(token, secret);
	if (!payload) return null;
	const row = await db
		.prepare(
			"SELECT id, name, pin_hash, role, member_id, approved_by, approved_at, created_at FROM rota_users WHERE id = ? LIMIT 1"
		)
		.bind(payload.sub)
		.first<StoredUserRow>();
	return row ?? null;
}

function buildAuditInsert(
	db: D1Database,
	opts: {
		actor: string;
		actorRole?: string | null;
		monthKey: string;
		action: string;
		category?: string;
		isPostPublish?: boolean;
		details?: string[];
	}
): D1PreparedStatement {
	return db
		.prepare(
			"INSERT INTO rota_audit_log (id, timestamp, actor, actor_role, month_key, action, category, is_post_publish, details) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
		)
		.bind(
			`au-${crypto.randomUUID()}`,
			new Date().toISOString(),
			opts.actor,
			opts.actorRole ?? null,
			opts.monthKey,
			opts.action,
			opts.category ?? "other",
			opts.isPostPublish ? 1 : 0,
			opts.details && opts.details.length > 0 ? JSON.stringify(opts.details) : null
		);
}

async function buildStatePayload(db: D1Database, sessionUser: StoredUserRow | null) {
	const isEditorOrAdmin = sessionUser !== null;
	const isAdmin = sessionUser?.role === "admin";

	const [rosterRes, monthsRes, usersRes, requestsRes, auditRes] = await Promise.all([
		db
			.prepare("SELECT id, name, location, role, sort_order FROM rota_roster ORDER BY sort_order ASC")
			.all<StoredRosterRow>(),
		isEditorOrAdmin
			? db.prepare("SELECT * FROM rota_months ORDER BY month_key ASC").all<StoredMonthRow>()
			: db
					.prepare("SELECT * FROM rota_months WHERE is_published = 1 ORDER BY month_key ASC")
					.all<StoredMonthRow>(),
		db
			.prepare(
				"SELECT id, name, role, member_id, approved_by, approved_at, created_at FROM rota_users ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END, name ASC"
			)
			.all<Omit<StoredUserRow, "pin_hash">>(),
		db
			.prepare(
				"SELECT id, member_id, name, reason, status, requested_at, reviewed_by, reviewed_at FROM rota_access_requests ORDER BY requested_at DESC LIMIT 50"
			)
			.all<Omit<StoredRequestRow, "desired_pin_hash">>(),
		isEditorOrAdmin
			? db
					.prepare("SELECT * FROM rota_audit_log ORDER BY timestamp DESC LIMIT 300")
					.all<StoredAuditRow>()
			: Promise.resolve({ results: [] as StoredAuditRow[] }),
	]);

	const roster = (rosterRes.results ?? []).map((r) => ({
		id: r.id,
		name: r.name,
		location: r.location,
		role: r.role,
	}));

	const months: Record<string, MonthPayload> = {};
	for (const row of monthsRes.results ?? []) {
		try {
			const parsed = JSON.parse(row.payload) as MonthPayload;
			months[row.month_key] = {
				...parsed,
				monthKey: row.month_key,
				year: row.year,
				monthIndex: row.month_index,
				isPublished: row.is_published === 1,
				firstPublishedAt: row.first_published_at ?? parsed.firstPublishedAt,
				firstPublishedBy: row.first_published_by ?? parsed.firstPublishedBy,
				publishedAt: row.published_at ?? parsed.publishedAt,
				publishedBy: row.published_by ?? parsed.publishedBy,
				updatedAt: row.updated_at,
			};
		} catch {
			// Skip malformed JSON rows gracefully
		}
	}

	const admins = (usersRes.results ?? []).map((u) => ({
		id: u.id,
		name: u.name,
		pin: "",
		role: u.role,
		memberId: u.member_id ?? undefined,
		approvedBy: u.approved_by ?? undefined,
		approvedAt: u.approved_at ?? undefined,
	}));

	const requests = (requestsRes.results ?? []).map((r) => ({
		id: r.id,
		memberId: isAdmin ? r.member_id ?? undefined : undefined,
		name: r.name,
		desiredPin: "",
		reason: isAdmin ? r.reason ?? undefined : undefined,
		status: r.status,
		requestedAt: r.requested_at,
		reviewedBy: isAdmin ? r.reviewed_by ?? undefined : undefined,
		reviewedAt: isAdmin ? r.reviewed_at ?? undefined : undefined,
	}));

	const auditLog = (auditRes.results ?? []).map((a) => ({
		id: a.id,
		timestamp: a.timestamp,
		actor: a.actor,
		actorRole: a.actor_role ?? undefined,
		monthKey: a.month_key,
		action: a.action,
		category: a.category ?? undefined,
		isPostPublish: a.is_post_publish === 1,
		details: a.details ? (JSON.parse(a.details) as string[]) : undefined,
	}));

	return {
		sessionUser: sessionUser
			? {
					id: sessionUser.id,
					name: sessionUser.name,
					pin: "",
					role: sessionUser.role,
					memberId: sessionUser.member_id ?? undefined,
					approvedBy: sessionUser.approved_by ?? undefined,
					approvedAt: sessionUser.approved_at ?? undefined,
				}
			: null,
		roster,
		months,
		accessConfig: { admins, requests },
		auditLog,
	};
}

export default {
	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const path = url.pathname;
		const allowedOrigin = env.ALLOWED_ORIGIN || "https://imdceo1512-lgtm.github.io";
		const secret = env.SESSION_SECRET;

		if (request.method === "OPTIONS") {
			return new Response(null, {
				status: 204,
				headers: buildCorsHeaders(request, allowedOrigin),
			});
		}

		try {
			if (!secret) {
				console.error(JSON.stringify({ message: "missing SESSION_SECRET binding" }));
				return errorResponse(request, allowedOrigin, "Server configuration incomplete.", 500);
			}

			if (path === "/api/health" && request.method === "GET") {
				return jsonResponse(request, allowedOrigin, {
					ok: true,
					time: new Date().toISOString(),
				});
			}

			await ensureSchemaAndAdmin(env.DB, secret);

			// GET /api/state
			if (path === "/api/state" && request.method === "GET") {
				const sessionUser = await getAuthenticatedUser(request, env.DB, secret);
				const payload = await buildStatePayload(env.DB, sessionUser);
				return jsonResponse(request, allowedOrigin, payload);
			}

			// POST /api/bootstrap — seeds initial roster + Dec 2026 + Jan 2027 only when DB has zero months
			if (path === "/api/bootstrap" && request.method === "POST") {
				const existingCountRow = await env.DB
					.prepare("SELECT COUNT(*) as cnt FROM rota_months")
					.first<{ cnt: number }>();
				const existingRosterRow = await env.DB
					.prepare("SELECT COUNT(*) as cnt FROM rota_roster")
					.first<{ cnt: number }>();
				if ((existingCountRow?.cnt ?? 0) > 0 && (existingRosterRow?.cnt ?? 0) > 0) {
					return jsonResponse(request, allowedOrigin, { ok: true, alreadyBootstrapped: true });
				}

				const body = (await request.json()) as {
					roster?: RosterMemberPayload[];
					months?: Record<string, MonthPayload>;
				};
				const stmts: D1PreparedStatement[] = [];
				const nowIso = new Date().toISOString();

				if ((existingRosterRow?.cnt ?? 0) === 0 && Array.isArray(body.roster)) {
					body.roster.forEach((m, idx) => {
						stmts.push(
							env.DB
								.prepare(
									"INSERT OR IGNORE INTO rota_roster (id, name, location, role, sort_order) VALUES (?, ?, ?, ?, ?)"
								)
								.bind(m.id, m.name, m.location, m.role, idx)
						);
					});
				}
				if ((existingCountRow?.cnt ?? 0) === 0 && body.months) {
					for (const [key, rec] of Object.entries(body.months)) {
						stmts.push(
							env.DB
								.prepare(
									"INSERT OR IGNORE INTO rota_months (month_key, year, month_index, is_published, first_published_at, first_published_by, published_at, published_by, updated_at, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
								)
								.bind(
									key,
									rec.year,
									rec.monthIndex,
									rec.isPublished ? 1 : 0,
									rec.firstPublishedAt ?? null,
									rec.firstPublishedBy ?? null,
									rec.publishedAt ?? null,
									rec.publishedBy ?? null,
									rec.updatedAt ?? nowIso,
									JSON.stringify(rec)
								)
						);
					}
				}
				stmts.push(
					env.DB
						.prepare(
							"INSERT OR REPLACE INTO rota_app_meta (key, value, updated_at) VALUES ('bootstrapped', '1', ?)"
						)
						.bind(nowIso)
				);
				if (stmts.length > 0) {
					await env.DB.batch(stmts);
				}
				console.log(JSON.stringify({ message: "bootstrapped initial D1 rota state", count: stmts.length }));
				return jsonResponse(request, allowedOrigin, { ok: true, seeded: true });
			}

			// POST /api/auth/login
			if (path === "/api/auth/login" && request.method === "POST") {
				const body = (await request.json()) as { userId?: string; name?: string; pin?: string };
				const pin = (body.pin ?? "").trim();
				if (!pin) return errorResponse(request, allowedOrigin, "Password / PIN is required.", 400);

				let user: StoredUserRow | null = null;
				if (body.userId) {
					user = await env.DB
						.prepare(
							"SELECT id, name, pin_hash, role, member_id, approved_by, approved_at, created_at FROM rota_users WHERE id = ? LIMIT 1"
						)
						.bind(body.userId)
						.first<StoredUserRow>();
				} else if (body.name) {
					user = await env.DB
						.prepare(
							"SELECT id, name, pin_hash, role, member_id, approved_by, approved_at, created_at FROM rota_users WHERE lower(name) = lower(?) LIMIT 1"
						)
						.bind(body.name.trim())
						.first<StoredUserRow>();
				}

				if (!user) {
					return errorResponse(request, allowedOrigin, "Incorrect password / PIN.", 401);
				}
				const valid = await verifyPin(pin, user.pin_hash, secret);
				if (!valid) {
					return errorResponse(request, allowedOrigin, "Incorrect password / PIN.", 401);
				}

				const token = await signSessionToken(
					{
						sub: user.id,
						name: user.name,
						exp: Date.now() + SESSION_TTL_MS,
						jti: crypto.randomUUID(),
					},
					secret
				);

				return jsonResponse(request, allowedOrigin, {
					token,
					user: {
						id: user.id,
						name: user.name,
						pin: "",
						role: user.role,
						memberId: user.member_id ?? undefined,
						approvedBy: user.approved_by ?? undefined,
						approvedAt: user.approved_at ?? undefined,
					},
				});
			}

			// POST /api/access/request (open for non-admin team members across all devices)
			if (path === "/api/access/request" && request.method === "POST") {
				const body = (await request.json()) as {
					memberId?: string;
					name?: string;
					desiredPin?: string;
					reason?: string;
					monthKey?: string;
				};
				const name = (body.name ?? "").trim();
				const desiredPin = (body.desiredPin ?? "").trim();
				const reason = (body.reason ?? "").trim() || null;
				const monthKey = (body.monthKey ?? "2026-12").trim();

				if (!name || name.length < 2) {
					return errorResponse(request, allowedOrigin, "Please enter a valid name.", 400);
				}
				if (desiredPin.length < 4) {
					return errorResponse(
						request,
						allowedOrigin,
						"Choose a password / PIN of at least 4 characters.",
						400
					);
				}

				const existingUser = await env.DB
					.prepare("SELECT id FROM rota_users WHERE lower(name) = lower(?) LIMIT 1")
					.bind(name)
					.first<{ id: string }>();
				if (existingUser) {
					return errorResponse(
						request,
						allowedOrigin,
						`${name} already has edit access. Please sign in on the Login tab.`,
						409
					);
				}

				const existingPending = await env.DB
					.prepare(
						"SELECT id FROM rota_access_requests WHERE lower(name) = lower(?) AND status = 'pending' LIMIT 1"
					)
					.bind(name)
					.first<{ id: string }>();
				if (existingPending) {
					return errorResponse(
						request,
						allowedOrigin,
						`An edit request for ${name} is already pending Sandeep's approval.`,
						409
					);
				}

				const reqId = `req-${crypto.randomUUID()}`;
				const pinHash = await hashPin(desiredPin, secret);
				const nowIso = new Date().toISOString();

				await env.DB.batch([
					env.DB
						.prepare(
							"INSERT INTO rota_access_requests (id, member_id, name, desired_pin_hash, reason, status, requested_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)"
						)
						.bind(reqId, body.memberId ?? null, name, pinHash, reason, nowIso),
					buildAuditInsert(env.DB, {
						actor: name,
						actorRole: "editor",
						monthKey,
						action: `Requested edit access${reason ? ` (${reason})` : ""}`,
						category: "access",
						isPostPublish: false,
					}),
				]);

				console.log(JSON.stringify({ message: "access request created", name }));
				return jsonResponse(request, allowedOrigin, { ok: true, id: reqId }, 201);
			}

			// All remaining endpoints require verified authentication
			const sessionUser = await getAuthenticatedUser(request, env.DB, secret);
			if (!sessionUser) {
				return errorResponse(request, allowedOrigin, "Authentication required.", 401);
			}

			// POST /api/access/password — current user updates ONLY their own password
			if (path === "/api/access/password" && request.method === "POST") {
				const body = (await request.json()) as {
					currentPin?: string;
					nextPin?: string;
					monthKey?: string;
				};
				const currentPin = (body.currentPin ?? "").trim();
				const nextPin = (body.nextPin ?? "").trim();
				if (nextPin.length < 4) {
					return errorResponse(
						request,
						allowedOrigin,
						"New password must be at least 4 characters.",
						400
					);
				}
				const ok = await verifyPin(currentPin, sessionUser.pin_hash, secret);
				if (!ok) {
					return errorResponse(request, allowedOrigin, "Current password / PIN is incorrect.", 400);
				}
				const newHash = await hashPin(nextPin, secret);
				await env.DB.batch([
					env.DB
						.prepare("UPDATE rota_users SET pin_hash = ? WHERE id = ?")
						.bind(newHash, sessionUser.id),
					buildAuditInsert(env.DB, {
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey: body.monthKey ?? "2026-12",
						action: "Updated own password",
						category: "access",
						isPostPublish: false,
					}),
				]);
				return jsonResponse(request, allowedOrigin, { ok: true });
			}

			// Admin-only (Sandeep) user & access request management
			if (path.startsWith("/api/access/") && sessionUser.role !== "admin") {
				return errorResponse(
					request,
					allowedOrigin,
					"Only Sandeep (Admin) can approve, grant, revoke, or reset other accounts.",
					403
				);
			}

			if (path === "/api/access/approve" && request.method === "POST") {
				const body = (await request.json()) as { requestId?: string; monthKey?: string };
				if (!body.requestId) return errorResponse(request, allowedOrigin, "requestId required.", 400);
				const req = await env.DB
					.prepare("SELECT * FROM rota_access_requests WHERE id = ? LIMIT 1")
					.bind(body.requestId)
					.first<StoredRequestRow>();
				if (!req) return errorResponse(request, allowedOrigin, "Request not found.", 404);

				const existingUser = await env.DB
					.prepare("SELECT id FROM rota_users WHERE lower(name) = lower(?) LIMIT 1")
					.bind(req.name)
					.first<{ id: string }>();

				const nowIso = new Date().toISOString();
				const stmts: D1PreparedStatement[] = [];
				if (!existingUser) {
					stmts.push(
						env.DB
							.prepare(
								"INSERT INTO rota_users (id, name, pin_hash, role, member_id, approved_by, approved_at, created_at) VALUES (?, ?, ?, 'editor', ?, ?, ?, ?)"
							)
							.bind(
								`editor-${crypto.randomUUID()}`,
								req.name,
								req.desired_pin_hash,
								req.member_id ?? null,
								sessionUser.name,
								nowIso,
								nowIso
							)
					);
				}
				stmts.push(
					env.DB
						.prepare(
							"UPDATE rota_access_requests SET status = 'approved', reviewed_by = ?, reviewed_at = ? WHERE id = ?"
						)
						.bind(sessionUser.name, nowIso, req.id),
					buildAuditInsert(env.DB, {
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey: body.monthKey ?? "2026-12",
						action: `Approved edit access for ${req.name}`,
						category: "access",
						isPostPublish: false,
					})
				);
				await env.DB.batch(stmts);
				return jsonResponse(request, allowedOrigin, { ok: true });
			}

			if (path === "/api/access/reject" && request.method === "POST") {
				const body = (await request.json()) as { requestId?: string; monthKey?: string };
				if (!body.requestId) return errorResponse(request, allowedOrigin, "requestId required.", 400);
				const req = await env.DB
					.prepare("SELECT * FROM rota_access_requests WHERE id = ? LIMIT 1")
					.bind(body.requestId)
					.first<StoredRequestRow>();
				if (!req) return errorResponse(request, allowedOrigin, "Request not found.", 404);
				const nowIso = new Date().toISOString();
				await env.DB.batch([
					env.DB
						.prepare(
							"UPDATE rota_access_requests SET status = 'rejected', reviewed_by = ?, reviewed_at = ? WHERE id = ?"
						)
						.bind(sessionUser.name, nowIso, req.id),
					buildAuditInsert(env.DB, {
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey: body.monthKey ?? "2026-12",
						action: `Declined edit access request for ${req.name}`,
						category: "access",
						isPostPublish: false,
					}),
				]);
				return jsonResponse(request, allowedOrigin, { ok: true });
			}

			if (path === "/api/access/grant" && request.method === "POST") {
				const body = (await request.json()) as {
					name?: string;
					pin?: string;
					memberId?: string;
					monthKey?: string;
				};
				const name = (body.name ?? "").trim();
				const pin = (body.pin ?? "").trim();
				if (!name || pin.length < 4) {
					return errorResponse(
						request,
						allowedOrigin,
						"Enter member name and password (min 4 characters).",
						400
					);
				}
				const existing = await env.DB
					.prepare("SELECT id FROM rota_users WHERE lower(name) = lower(?) LIMIT 1")
					.bind(name)
					.first<{ id: string }>();
				if (existing) {
					return errorResponse(request, allowedOrigin, "An editor with that name already exists.", 409);
				}
				const nowIso = new Date().toISOString();
				const pinHash = await hashPin(pin, secret);
				await env.DB.batch([
					env.DB
						.prepare(
							"INSERT INTO rota_users (id, name, pin_hash, role, member_id, approved_by, approved_at, created_at) VALUES (?, ?, ?, 'editor', ?, ?, ?, ?)"
						)
						.bind(
							`editor-${crypto.randomUUID()}`,
							name,
							pinHash,
							body.memberId ?? null,
							sessionUser.name,
							nowIso,
							nowIso
						),
					buildAuditInsert(env.DB, {
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey: body.monthKey ?? "2026-12",
						action: `Granted edit access to ${name}`,
						category: "access",
						isPostPublish: false,
					}),
				]);
				return jsonResponse(request, allowedOrigin, { ok: true }, 201);
			}

			if (path === "/api/access/reset-pin" && request.method === "POST") {
				const body = (await request.json()) as {
					userId?: string;
					newPin?: string;
					monthKey?: string;
				};
				const newPin = (body.newPin ?? "").trim();
				if (!body.userId || newPin.length < 4) {
					return errorResponse(
						request,
						allowedOrigin,
						"Target user and new password (min 4 chars) required.",
						400
					);
				}
				const target = await env.DB
					.prepare("SELECT id, name FROM rota_users WHERE id = ? LIMIT 1")
					.bind(body.userId)
					.first<{ id: string; name: string }>();
				if (!target) return errorResponse(request, allowedOrigin, "User not found.", 404);
				const hash = await hashPin(newPin, secret);
				await env.DB.batch([
					env.DB.prepare("UPDATE rota_users SET pin_hash = ? WHERE id = ?").bind(hash, target.id),
					buildAuditInsert(env.DB, {
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey: body.monthKey ?? "2026-12",
						action: `Reset password for ${target.name}`,
						category: "access",
						isPostPublish: false,
					}),
				]);
				return jsonResponse(request, allowedOrigin, { ok: true });
			}

			if (path === "/api/access/revoke" && request.method === "POST") {
				const body = (await request.json()) as { userId?: string; monthKey?: string };
				if (!body.userId) return errorResponse(request, allowedOrigin, "userId required.", 400);
				const target = await env.DB
					.prepare("SELECT id, name, role FROM rota_users WHERE id = ? LIMIT 1")
					.bind(body.userId)
					.first<{ id: string; name: string; role: string }>();
				if (!target) return errorResponse(request, allowedOrigin, "User not found.", 404);
				if (target.role === "admin") {
					return errorResponse(request, allowedOrigin, "Primary admin cannot be revoked.", 400);
				}
				await env.DB.batch([
					env.DB.prepare("DELETE FROM rota_users WHERE id = ?").bind(target.id),
					buildAuditInsert(env.DB, {
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey: body.monthKey ?? "2026-12",
						action: `Revoked edit access for ${target.name}`,
						category: "access",
						isPostPublish: false,
					}),
				]);
				return jsonResponse(request, allowedOrigin, { ok: true });
			}

			// PUT /api/roster — replace team roster
			if (path === "/api/roster" && request.method === "PUT") {
				const body = (await request.json()) as {
					roster?: RosterMemberPayload[];
					monthKey?: string;
				};
				if (!Array.isArray(body.roster) || body.roster.length === 0) {
					return errorResponse(request, allowedOrigin, "Non-empty roster array required.", 400);
				}
				const stmts: D1PreparedStatement[] = [env.DB.prepare("DELETE FROM rota_roster")];
				body.roster.forEach((m, idx) => {
					stmts.push(
						env.DB
							.prepare(
								"INSERT INTO rota_roster (id, name, location, role, sort_order) VALUES (?, ?, ?, ?, ?)"
							)
							.bind(m.id, m.name, m.location, m.role, idx)
					);
				});
				stmts.push(
					buildAuditInsert(env.DB, {
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey: body.monthKey ?? "2026-12",
						action: `Updated team roster (${body.roster.length} members)`,
						category: "team",
						isPostPublish: false,
					})
				);
				await env.DB.batch(stmts);
				return jsonResponse(request, allowedOrigin, { ok: true });
			}

			// PUT /api/months/:monthKey
			const monthMatch = /^\/api\/months\/(\d{4}-\d{2})$/.exec(path);
			if (monthMatch && request.method === "PUT") {
				const monthKey = monthMatch[1];
				const body = (await request.json()) as {
					record?: MonthPayload;
					audit?: AuditInput;
				};
				if (!body.record || typeof body.record !== "object") {
					return errorResponse(request, allowedOrigin, "Valid month record required.", 400);
				}
				const existing = await env.DB
					.prepare("SELECT first_published_at, first_published_by FROM rota_months WHERE month_key = ? LIMIT 1")
					.bind(monthKey)
					.first<{ first_published_at: string | null; first_published_by: string | null }>();

				const rec = body.record;
				const nowIso = new Date().toISOString();
				const firstPubAt =
					existing?.first_published_at ??
					rec.firstPublishedAt ??
					(rec.isPublished ? rec.publishedAt ?? nowIso : null);
				const firstPubBy =
					existing?.first_published_by ??
					rec.firstPublishedBy ??
					(rec.isPublished ? rec.publishedBy ?? sessionUser.name : null);

				const storedPayload: MonthPayload = {
					...rec,
					monthKey,
					firstPublishedAt: firstPubAt ?? undefined,
					firstPublishedBy: firstPubBy ?? undefined,
					updatedAt: nowIso,
				};

				const stmts: D1PreparedStatement[] = [
					env.DB
						.prepare(
							"INSERT OR REPLACE INTO rota_months (month_key, year, month_index, is_published, first_published_at, first_published_by, published_at, published_by, updated_at, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
						)
						.bind(
							monthKey,
							rec.year,
							rec.monthIndex,
							rec.isPublished ? 1 : 0,
							firstPubAt ?? null,
							firstPubBy ?? null,
							rec.publishedAt ?? null,
							rec.publishedBy ?? null,
							nowIso,
							JSON.stringify(storedPayload)
						),
				];

				if (body.audit?.action) {
					stmts.push(
						buildAuditInsert(env.DB, {
							actor: sessionUser.name,
							actorRole: sessionUser.role,
							monthKey: body.audit.monthKey || monthKey,
							action: body.audit.action,
							category: body.audit.category ?? "other",
							isPostPublish: body.audit.isPostPublish ?? Boolean(firstPubAt || rec.isPublished),
							details: body.audit.details,
						})
					);
				}

				await env.DB.batch(stmts);
				return jsonResponse(request, allowedOrigin, { ok: true, updatedAt: nowIso });
			}

			// DELETE /api/months/:monthKey
			if (monthMatch && request.method === "DELETE") {
				const monthKey = monthMatch[1];
				await env.DB.batch([
					env.DB.prepare("DELETE FROM rota_months WHERE month_key = ?").bind(monthKey),
					buildAuditInsert(env.DB, {
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey,
						action: `Deleted saved month ${monthKey}`,
						category: "other",
						isPostPublish: false,
					}),
				]);
				return jsonResponse(request, allowedOrigin, { ok: true });
			}

			// POST /api/backup/import — full restore (Admin only)
			if (path === "/api/backup/import" && request.method === "POST") {
				if (sessionUser.role !== "admin") {
					return errorResponse(request, allowedOrigin, "Only Sandeep (Admin) can import full JSON backups.", 403);
				}
				const body = (await request.json()) as {
					roster?: RosterMemberPayload[];
					months?: Record<string, MonthPayload>;
				};
				if (!Array.isArray(body.roster) || !body.months) {
					return errorResponse(request, allowedOrigin, "Invalid backup payload.", 400);
				}
				const nowIso = new Date().toISOString();
				const stmts: D1PreparedStatement[] = [
					env.DB.prepare("DELETE FROM rota_roster"),
					env.DB.prepare("DELETE FROM rota_months"),
				];
				body.roster.forEach((m, idx) => {
					stmts.push(
						env.DB
							.prepare(
								"INSERT INTO rota_roster (id, name, location, role, sort_order) VALUES (?, ?, ?, ?, ?)"
							)
							.bind(m.id, m.name, m.location, m.role, idx)
					);
				});
				for (const [key, rec] of Object.entries(body.months)) {
					stmts.push(
						env.DB
							.prepare(
								"INSERT INTO rota_months (month_key, year, month_index, is_published, first_published_at, first_published_by, published_at, published_by, updated_at, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
							)
							.bind(
								key,
								rec.year,
								rec.monthIndex,
								rec.isPublished ? 1 : 0,
								rec.firstPublishedAt ?? null,
								rec.firstPublishedBy ?? null,
								rec.publishedAt ?? null,
								rec.publishedBy ?? null,
								rec.updatedAt ?? nowIso,
								JSON.stringify(rec)
							)
					);
				}
				stmts.push(
					buildAuditInsert(env.DB, {
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey: "2026-12",
						action: `Imported JSON backup (${Object.keys(body.months).length} month(s))`,
						category: "other",
						isPostPublish: false,
					})
				);
				await env.DB.batch(stmts);
				return jsonResponse(request, allowedOrigin, { ok: true });
			}

			return errorResponse(request, allowedOrigin, "Not found.", 404);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			console.error(JSON.stringify({ message: "unhandled worker error", path, error: message }));
			return errorResponse(request, allowedOrigin, "Internal server error.", 500);
		}
	},
} satisfies ExportedHandler;
