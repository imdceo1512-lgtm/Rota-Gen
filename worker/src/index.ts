import { changes, monthChanges, rosterChanges } from "./editHistory";
import { VERSION_TABLE_SQL, snapshotMonth, pruneVersions } from "./versions";
import { meetsPasswordMinimum } from '../../src/utils/passwordPolicy';
import { env } from "cloudflare:workers";
import { scryptSync } from "node:crypto";
import { validateMonth, validateCredits, findCreditIssues, validateBackup, RotaValidationError } from "../../src/utils/validateBackup";
import type { MonthRecord, TeamMember } from "../../src/types";
import { planMonthSave, reviewMonthSave } from "../../src/engine/monthSave";
import { computeCarryOver } from "../../src/engine/carryOver";
import { computeDayCoverage, findUnbackedCOCells } from "../../src/engine/stats";
import { getExtendedMonthDays } from "../../src/utils/dateUtils";
import { boundaryRangeLabel } from "../../src/engine/boundarySync";
import { adjacentMonth, weekendWriteConflict, weekendWriteConflicts } from './weekendValidation';

type AdminRole = "super_admin" | "admin" | "editor";

const DEFAULT_TEAM_ID = "db2-oracle";
const DEFAULT_TEAM_NAME = "DB2 / Oracle DBA";
const DEFAULT_LOCATIONS = ["Chennai", "Pune", "Bangalore"];
const DEFAULT_SETTINGS: TeamSettings = {
	defaultMorningHeadcount: 2,
	defaultAfternoonHeadcount: 4,
	defaultWeekendMode: "reduced",
	defaultStandby: true,
};

type WeekendMode = "minimal" | "reduced" | "normal";

interface TeamSettings {
	defaultMorningHeadcount: number;
	defaultAfternoonHeadcount: number;
	defaultWeekendMode: WeekendMode;
	defaultStandby: boolean;
}

interface StoredTeamRow {
	id: string;
	slug: string;
	name: string;
	locations: string;
	is_default: number;
	sort_order: number;
	settings: string;
	created_at: string;
	updated_at: string;
}

interface StoredUserRow {
	id: string;
	team_id: string | null;
	name: string;
	pin_hash: string;
	role: AdminRole;
	member_id: string | null;
	approved_by: string | null;
	approved_at: string | null;
	created_at: string;
	token_version?: number;
}

interface StoredRequestRow {
	id: string;
	team_id: string;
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
	team_id: string;
	id: string;
	name: string;
	location: string;
	role: string;
	sort_order: number;
}

interface StoredMonthRow {
	team_id: string;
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
	team_id: string;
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
	ver?: number;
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
const ALLOWED_ROSTER_ROLES = new Set(["Lead", "SME", "Mid", "Junior", "Sub Junior", "New Joinee"]);
const initializedDbs = new WeakSet<object>();
const rateBuckets = new Map<string, { count: number; expiresAt: number }>();
let lastRateCleanupMs = 0;

// Enforce rate limits in memory on repeat bursts before falling back to D1 across isolates.
async function checkRateLimit(bucketKey: string, maxCount: number, windowMs: number): Promise<boolean> {
	const now = Date.now();
	const bucketId = `${bucketKey}:${Math.floor(now / windowMs)}`;
	const expiresAt = (Math.floor(now / windowMs) + 1) * windowMs;
	const cached = rateBuckets.get(bucketId);
	if (cached) {
		if (now < cached.expiresAt) {
			if (cached.count >= maxCount) return false;
		} else {
			rateBuckets.delete(bucketId);
		}
	}
	if (rateBuckets.size > 500) {
		for (const [k, v] of rateBuckets) {
			if (now >= v.expiresAt) rateBuckets.delete(k);
		}
	}
	const key = "limit:" + bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256",
		new TextEncoder().encode(bucketId))));
	const upsert = env.DB
		.prepare("INSERT INTO rota_app_meta (key, value, updated_at) VALUES (?, '1', ?) ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1 RETURNING value")
		.bind(key, new Date(now).toISOString());
	let count = 1;
	if (now - lastRateCleanupMs > 2 * 60 * 1000) {
		lastRateCleanupMs = now;
		const [, result] = await env.DB.batch([
			env.DB.prepare("DELETE FROM rota_app_meta WHERE key LIKE 'limit:%' AND updated_at < ?")
				.bind(new Date(now - 10 * 60 * 1000).toISOString()),
			upsert,
		]);
		count = Number((result.results[0] as { value: string })?.value) || 1;
	} else {
		const row = await upsert.first<{ value: string }>();
		count = Number(row?.value) || 1;
	}
	rateBuckets.set(bucketId, { count, expiresAt });
	return count <= maxCount;
}

function getClientIp(request: Request): string {
	return request.headers.get("CF-Connecting-IP") || "unknown";
}

class ClientError extends Error {
	constructor(message: string, readonly status = 400) { super(message); }
}

async function readBody(request: Request) {
	const input: unknown = await request.json().catch(() => { throw new ClientError("Invalid JSON body."); });
	if (!input || typeof input !== "object" || Array.isArray(input)) throw new ClientError("Expected a JSON object.");
	return input;
}

function currentMonthIso(): string {
	return new Date().toISOString().slice(0, 7);
}

function isAllowedOrigin(origin: string | null, configuredAllowed: string): boolean {
	if (!origin) return false;
	if (origin === configuredAllowed) return true;
	if (origin === "https://imdceo1512-lgtm.github.io") return true;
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
			"X-Content-Type-Options": "nosniff",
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

// Keep the established scrypt work factor and verify older p=1 hashes for upgrade.
// A separate server HMAC pepper and per-credential salt remain in use.
const SCRYPT_OPTIONS = { N: 16_384, r: 8, p: 5 } as const;
const LEGACY_SCRYPT_OPTIONS = { N: 16_384, r: 8, p: 1 } as const;
const PASSWORD_FORMAT = `scrypt:${SCRYPT_OPTIONS.N}:${SCRYPT_OPTIONS.r}:${SCRYPT_OPTIONS.p}:`;
const LEGACY_SCRYPT_FORMAT = `scrypt:${LEGACY_SCRYPT_OPTIONS.N}:${LEGACY_SCRYPT_OPTIONS.r}:${LEGACY_SCRYPT_OPTIONS.p}:`;
const TEMPORARY = "enroll:";

function isStrongPasswordHash(hash: string): boolean {
	return hash.startsWith(PASSWORD_FORMAT) || hash.startsWith(LEGACY_SCRYPT_FORMAT);
}

async function derivePassword(
	pin: string,
	secret: string,
	salt: Uint8Array,
	options: { N: number; r: number; p: number } = SCRYPT_OPTIONS
): Promise<Uint8Array> {
	const peppered = await crypto.subtle.sign("HMAC", await importHmacKey(secret), new TextEncoder().encode(pin));
	return new Uint8Array(scryptSync(new Uint8Array(peppered), salt, 32, options));
}

async function hashPin(pin: string, secret: string): Promise<string> {
	const salt = crypto.getRandomValues(new Uint8Array(16));
	return PASSWORD_FORMAT + bytesToHex(salt) + ":" + bytesToHex(await derivePassword(pin, secret, salt));
}

async function verifyPin(pin: string, storedHash: string, secret: string): Promise<boolean> {
	const scryptMatch = storedHash.startsWith(PASSWORD_FORMAT)
		? { prefix: PASSWORD_FORMAT, options: SCRYPT_OPTIONS }
		: storedHash.startsWith(LEGACY_SCRYPT_FORMAT)
		? { prefix: LEGACY_SCRYPT_FORMAT, options: LEGACY_SCRYPT_OPTIONS }
		: null;
	if (scryptMatch) {
		const [salt, digest] = storedHash.slice(scryptMatch.prefix.length).split(":");
		if (salt?.length !== 32 || digest?.length !== 64) return false;
		return crypto.subtle.timingSafeEqual(
			await derivePassword(pin, secret, hexToBytes(salt), scryptMatch.options),
			hexToBytes(digest)
		);
	}
	// Legacy records are upgraded on successful authentication.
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

function normalizeTeamSlug(raw: string): string {
	return raw
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 48);
}

function sanitizeLocations(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [...DEFAULT_LOCATIONS];
	const clean = Array.from(
		new Set(
			raw
				.map((x) => (typeof x === "string" ? x.trim() : ""))
				.filter((s) => s.length > 0 && s.length <= 40)
		)
	);
	return clean.length > 0 ? clean : [...DEFAULT_LOCATIONS];
}

function parseTeamLocations(raw: string): string[] {
	try {
		return sanitizeLocations(JSON.parse(raw));
	} catch {
		return [...DEFAULT_LOCATIONS];
	}
}

function clampHeadcount(raw: unknown, min: number, max: number, fallback: number): number {
	const num = Number(raw);
	if (!Number.isFinite(num)) return fallback;
	const rounded = Math.round(num);
	return Math.max(min, Math.min(max, rounded));
}

function normalizeWeekendMode(raw: unknown, fallback: WeekendMode = "reduced"): WeekendMode {
	if (raw === "minimal" || raw === "reduced" || raw === "normal") return raw;
	return fallback;
}

function parseTeamSettings(raw: string): TeamSettings {
	try {
		const parsed = JSON.parse(raw) as Partial<TeamSettings>;
		return {
			defaultMorningHeadcount: clampHeadcount(
				parsed.defaultMorningHeadcount,
				2,
				6,
				DEFAULT_SETTINGS.defaultMorningHeadcount
			),
			defaultAfternoonHeadcount: clampHeadcount(
				parsed.defaultAfternoonHeadcount,
				1,
				8,
				DEFAULT_SETTINGS.defaultAfternoonHeadcount
			),
			defaultWeekendMode: normalizeWeekendMode(
				parsed.defaultWeekendMode,
				DEFAULT_SETTINGS.defaultWeekendMode
			),
			defaultStandby:
				typeof parsed.defaultStandby === "boolean"
					? parsed.defaultStandby
					: DEFAULT_SETTINGS.defaultStandby,
		};
	} catch {
		return { ...DEFAULT_SETTINGS };
	}
}

function serializeTeamRow(
	row: StoredTeamRow,
	meta?: { memberCount?: number; teamAdminName?: string; latestPublishedMonthKey?: string }
) {
	const settings = parseTeamSettings(row.settings);
	return {
		id: row.id,
		slug: row.slug,
		name: row.name,
		locations: parseTeamLocations(row.locations),
		isDefault: row.is_default === 1,
		sortOrder: row.sort_order,
		defaultMorningHeadcount: settings.defaultMorningHeadcount,
		defaultAfternoonHeadcount: settings.defaultAfternoonHeadcount,
		defaultWeekendMode: settings.defaultWeekendMode,
		defaultStandby: settings.defaultStandby,
		memberCount: meta?.memberCount ?? 0,
		teamAdminName: meta?.teamAdminName,
		latestPublishedMonthKey: meta?.latestPublishedMonthKey,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

async function ensureSchemaAndAdmin(db: D1Database, secret: string): Promise<void> {
	if (initializedDbs.has(db)) return;
	const nowIso = new Date().toISOString();
	await db.batch([
		db.prepare(
			"CREATE TABLE IF NOT EXISTS rota_app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)"
		),
		db.prepare(
			"CREATE TABLE IF NOT EXISTS rota_teams (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, locations TEXT NOT NULL, is_default INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0, settings TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"
		),
	]);

	const rosterTable = await db
		.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'rota_roster'")
		.first<{ name: string }>();

	if (!rosterTable) {
		await db.batch([
			db.prepare(
				"CREATE TABLE IF NOT EXISTS rota_roster (team_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, location TEXT NOT NULL, role TEXT NOT NULL, sort_order INTEGER NOT NULL, PRIMARY KEY (team_id, id))"
			),
			db.prepare(
				"CREATE TABLE IF NOT EXISTS rota_months (team_id TEXT NOT NULL, month_key TEXT NOT NULL, year INTEGER NOT NULL, month_index INTEGER NOT NULL, is_published INTEGER NOT NULL DEFAULT 0, first_published_at TEXT, first_published_by TEXT, published_at TEXT, published_by TEXT, updated_at TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (team_id, month_key))"
			),
			db.prepare(
				"CREATE TABLE IF NOT EXISTS rota_users (id TEXT PRIMARY KEY, team_id TEXT, name TEXT NOT NULL COLLATE NOCASE, pin_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('super_admin', 'admin', 'editor')), member_id TEXT, approved_by TEXT, approved_at TEXT, created_at TEXT NOT NULL, token_version INTEGER NOT NULL DEFAULT 1, UNIQUE (team_id, name))"
			),
			db.prepare(
				"CREATE TABLE IF NOT EXISTS rota_access_requests (id TEXT PRIMARY KEY, team_id TEXT NOT NULL, member_id TEXT, name TEXT NOT NULL, desired_pin_hash TEXT NOT NULL, reason TEXT, status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')), requested_at TEXT NOT NULL, reviewed_by TEXT, reviewed_at TEXT)"
			),
			db.prepare(
				"CREATE TABLE IF NOT EXISTS rota_audit_log (id TEXT PRIMARY KEY, team_id TEXT NOT NULL, timestamp TEXT NOT NULL, actor TEXT NOT NULL, actor_role TEXT, month_key TEXT NOT NULL, action TEXT NOT NULL, category TEXT, is_post_publish INTEGER NOT NULL DEFAULT 0, details TEXT)"
			),
			db.prepare(
				"CREATE INDEX IF NOT EXISTS idx_rota_months_pub ON rota_months (team_id, is_published, month_key)"
			),
			db.prepare(
				"CREATE INDEX IF NOT EXISTS idx_rota_requests_status ON rota_access_requests (team_id, status, requested_at)"
			),
			db.prepare(
				"CREATE INDEX IF NOT EXISTS idx_rota_audit_ts ON rota_audit_log (team_id, timestamp DESC)"
			),
		]);
	} else {
		const cols = await db.prepare("PRAGMA table_info(rota_roster)").all<{ name: string }>();
		const hasTeamCol = (cols.results ?? []).some((c) => c.name === "team_id");
		if (!hasTeamCol) {
			await db
				.prepare(
					"INSERT OR IGNORE INTO rota_teams (id, slug, name, locations, is_default, sort_order, settings, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 0, ?, ?, ?)"
				)
				.bind(
					DEFAULT_TEAM_ID,
					DEFAULT_TEAM_ID,
					DEFAULT_TEAM_NAME,
					JSON.stringify(DEFAULT_LOCATIONS),
					JSON.stringify(DEFAULT_SETTINGS),
					nowIso,
					nowIso
				)
				.run();

			await db.batch([
				db.prepare("ALTER TABLE rota_roster RENAME TO rota_roster_v1_legacy"),
				db.prepare(
					"CREATE TABLE rota_roster (team_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, location TEXT NOT NULL, role TEXT NOT NULL, sort_order INTEGER NOT NULL, PRIMARY KEY (team_id, id))"
				),
				db
					.prepare(
						"INSERT INTO rota_roster (team_id, id, name, location, role, sort_order) SELECT ?, id, name, location, role, sort_order FROM rota_roster_v1_legacy"
					)
					.bind(DEFAULT_TEAM_ID),
				db.prepare("DROP TABLE rota_roster_v1_legacy"),

				db.prepare("ALTER TABLE rota_months RENAME TO rota_months_v1_legacy"),
				db.prepare(
					"CREATE TABLE rota_months (team_id TEXT NOT NULL, month_key TEXT NOT NULL, year INTEGER NOT NULL, month_index INTEGER NOT NULL, is_published INTEGER NOT NULL DEFAULT 0, first_published_at TEXT, first_published_by TEXT, published_at TEXT, published_by TEXT, updated_at TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (team_id, month_key))"
				),
				db
					.prepare(
						"INSERT INTO rota_months (team_id, month_key, year, month_index, is_published, first_published_at, first_published_by, published_at, published_by, updated_at, payload) SELECT ?, month_key, year, month_index, is_published, first_published_at, first_published_by, published_at, published_by, updated_at, payload FROM rota_months_v1_legacy"
					)
					.bind(DEFAULT_TEAM_ID),
				db.prepare("DROP TABLE rota_months_v1_legacy"),

				db.prepare("ALTER TABLE rota_users RENAME TO rota_users_v1_legacy"),
				db.prepare(
					"CREATE TABLE rota_users (id TEXT PRIMARY KEY, team_id TEXT, name TEXT NOT NULL COLLATE NOCASE, pin_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('super_admin', 'admin', 'editor')), member_id TEXT, approved_by TEXT, approved_at TEXT, created_at TEXT NOT NULL, token_version INTEGER NOT NULL DEFAULT 1, UNIQUE (team_id, name))"
				),
				db
					.prepare(
						"INSERT INTO rota_users (id, team_id, name, pin_hash, role, member_id, approved_by, approved_at, created_at) SELECT id, CASE WHEN id = 'admin-sandeep' AND role = 'admin' THEN NULL ELSE ? END, name, pin_hash, CASE WHEN id = 'admin-sandeep' AND role = 'admin' THEN 'super_admin' ELSE role END, member_id, approved_by, approved_at, created_at FROM rota_users_v1_legacy"
					)
					.bind(DEFAULT_TEAM_ID),
				db.prepare("DROP TABLE rota_users_v1_legacy"),

				db.prepare("ALTER TABLE rota_access_requests RENAME TO rota_access_requests_v1_legacy"),
				db.prepare(
					"CREATE TABLE rota_access_requests (id TEXT PRIMARY KEY, team_id TEXT NOT NULL, member_id TEXT, name TEXT NOT NULL, desired_pin_hash TEXT NOT NULL, reason TEXT, status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')), requested_at TEXT NOT NULL, reviewed_by TEXT, reviewed_at TEXT)"
				),
				db
					.prepare(
						"INSERT INTO rota_access_requests (id, team_id, member_id, name, desired_pin_hash, reason, status, requested_at, reviewed_by, reviewed_at) SELECT id, ?, member_id, name, desired_pin_hash, reason, status, requested_at, reviewed_by, reviewed_at FROM rota_access_requests_v1_legacy"
					)
					.bind(DEFAULT_TEAM_ID),
				db.prepare("DROP TABLE rota_access_requests_v1_legacy"),

				db.prepare("ALTER TABLE rota_audit_log RENAME TO rota_audit_log_v1_legacy"),
				db.prepare(
					"CREATE TABLE rota_audit_log (id TEXT PRIMARY KEY, team_id TEXT NOT NULL, timestamp TEXT NOT NULL, actor TEXT NOT NULL, actor_role TEXT, month_key TEXT NOT NULL, action TEXT NOT NULL, category TEXT, is_post_publish INTEGER NOT NULL DEFAULT 0, details TEXT)"
				),
				db
					.prepare(
						"INSERT INTO rota_audit_log (id, team_id, timestamp, actor, actor_role, month_key, action, category, is_post_publish, details) SELECT id, ?, timestamp, actor, actor_role, month_key, action, category, is_post_publish, details FROM rota_audit_log_v1_legacy"
					)
					.bind(DEFAULT_TEAM_ID),
				db.prepare("DROP TABLE rota_audit_log_v1_legacy"),

				db.prepare(
					"CREATE INDEX IF NOT EXISTS idx_rota_months_pub ON rota_months (team_id, is_published, month_key)"
				),
				db.prepare(
					"CREATE INDEX IF NOT EXISTS idx_rota_requests_status ON rota_access_requests (team_id, status, requested_at)"
				),
				db.prepare(
					"CREATE INDEX IF NOT EXISTS idx_rota_audit_ts ON rota_audit_log (team_id, timestamp DESC)"
				),
			]);
			console.log(
				JSON.stringify({
					message: "migrated single-team schema to multi-team",
					defaultTeamId: DEFAULT_TEAM_ID,
				})
			);
		}
	}

	await db.prepare(VERSION_TABLE_SQL).run();
	const userCols = await db.prepare("PRAGMA table_info(rota_users)").all<{ name: string }>();
	if (!(userCols.results ?? []).some((c) => c.name === "token_version")) {
		await db
			.prepare("ALTER TABLE rota_users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1")
			.run();
	}

	const teamsCount = await db
		.prepare("SELECT COUNT(*) as cnt FROM rota_teams")
		.first<{ cnt: number }>();
	if ((teamsCount?.cnt ?? 0) === 0) {
		await db
			.prepare(
				"INSERT OR IGNORE INTO rota_teams (id, slug, name, locations, is_default, sort_order, settings, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 0, ?, ?, ?)"
			)
			.bind(
				DEFAULT_TEAM_ID,
				DEFAULT_TEAM_ID,
				DEFAULT_TEAM_NAME,
				JSON.stringify(DEFAULT_LOCATIONS),
				JSON.stringify(DEFAULT_SETTINGS),
				nowIso,
				nowIso
			)
			.run();
	}

	const existingSuper = await db.prepare("SELECT id, pin_hash FROM rota_users WHERE role = 'super_admin' LIMIT 1")
		.first<{id: string; pin_hash: string}>();
	// Only a private deployment binding can enroll a new administrator. During migration,
	// supplying the binding explicitly rotates a legacy privileged password once.
	const initial = env.INITIAL_ADMIN_PASSWORD?.trim();
	const existingSuperProtected = existingSuper
		? isStrongPasswordHash(existingSuper.pin_hash) || existingSuper.pin_hash.startsWith(TEMPORARY)
		: false;
	if (initial && meetsPasswordMinimum(initial) && !existingSuperProtected) {
		const hash = await hashPin(initial, secret);
		if (existingSuper) {
			await db.prepare("UPDATE rota_users SET pin_hash = ?, token_version = COALESCE(token_version, 1) + 1 WHERE id = ? AND pin_hash = ?")
				.bind(TEMPORARY + hash, existingSuper.id, existingSuper.pin_hash).run();
		} else {
			await db.prepare("INSERT OR IGNORE INTO rota_users (id, team_id, name, pin_hash, role, member_id, approved_by, approved_at, created_at) VALUES (?, NULL, ?, ?, 'super_admin', 'm-3', 'System', ?, ?)")
				.bind("admin-sandeep", "Sandeep", hash, nowIso, nowIso).run();
		}
	}
	initializedDbs.add(db);
}

async function resolveTeam(db: D1Database, requestedSlugOrId: string | null | undefined): Promise<StoredTeamRow> {
	const raw = (requestedSlugOrId ?? "").trim();
	if (raw) {
		const match = await db
			.prepare("SELECT * FROM rota_teams WHERE lower(slug) = lower(?) OR id = ? LIMIT 1")
			.bind(raw, raw)
			.first<StoredTeamRow>();
		if (match) return match;
		throw new ClientError("Team not found. Check the team link.", 404);
	}
	const fallback = await db
		.prepare("SELECT * FROM rota_teams ORDER BY is_default DESC, sort_order ASC, created_at ASC LIMIT 1")
		.first<StoredTeamRow>();
	if (!fallback) {
		throw new Error("No teams configured.");
	}
	return fallback;
}

async function findExactTeam(db: D1Database, teamSlugOrId: string): Promise<StoredTeamRow | null> {
	const clean = teamSlugOrId.trim();
	if (!clean) return null;
	const row = await db
		.prepare("SELECT * FROM rota_teams WHERE id = ? OR lower(slug) = lower(?) LIMIT 1")
		.bind(clean, clean)
		.first<StoredTeamRow>();
	return row ?? null;
}

function canWriteTeam(user: StoredUserRow | null, teamId: string): boolean {
	if (!user) return false;
	if (user.role === "super_admin") return true;
	return user.team_id === teamId;
}

function isTeamAdmin(user: StoredUserRow | null, teamId: string): boolean {
	if (!user) return false;
	if (user.role === "super_admin") return true;
	return user.role === "admin" && user.team_id === teamId;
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
			"SELECT id, team_id, name, pin_hash, role, member_id, approved_by, approved_at, created_at, token_version FROM rota_users WHERE id = ? LIMIT 1"
		)
		.bind(payload.sub)
		.first<StoredUserRow>();
	if (!row || row.pin_hash === "!inactive" || (row.role === "super_admin" && !isStrongPasswordHash(row.pin_hash))) return null;
	const tokenVer = payload.ver ?? 1;
	const currentVer = row.token_version ?? 1;
	if (tokenVer !== currentVer) return null;
	return row;
}

function buildAuditInsert(
	db: D1Database,
	opts: {
		teamId: string;
		actor: string;
		actorRole?: string | null;
		monthKey: string;
		action: string;
		category?: string;
		isPostPublish?: boolean;
		details?: string[];
		onlyAfterChange?: boolean;
	}
): D1PreparedStatement {
	return db
		.prepare(
			"INSERT INTO rota_audit_log (id, team_id, timestamp, actor, actor_role, month_key, action, category, is_post_publish, details) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?" +
				(opts.onlyAfterChange ? " WHERE changes() = 1" : "")
		)
		.bind(
			`au-${crypto.randomUUID()}`,
			opts.teamId,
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

function serializeUserPublic(u: Omit<StoredUserRow, "pin_hash"> | StoredUserRow) {
	return {
		id: u.id,
		teamId: u.team_id ?? undefined,
		name: u.name,
		pin: "",
		role: u.role,
		memberId: u.member_id ?? undefined,
		approvedBy: u.approved_by ?? undefined,
		approvedAt: u.approved_at ?? undefined,
	};
}

async function buildStatePayload(
	db: D1Database,
	requestedTeam: string | null,
	sessionUser: StoredUserRow | null
) {
	const activeTeamRow = await resolveTeam(db, requestedTeam);
	const teamId = activeTeamRow.id;
	const isEditorOrAdminForTeam = canWriteTeam(sessionUser, teamId);
	const isAdminForTeam = isTeamAdmin(sessionUser, teamId);

	const [
		allTeamsRes,
		teamCountsRes,
		teamAdminsRes,
		teamLatestPubRes,
		rosterRes,
		monthsRes,
		usersRes,
		requestsRes,
		auditRes,
	] = await Promise.all([
		db
			.prepare("SELECT * FROM rota_teams ORDER BY is_default DESC, sort_order ASC, created_at ASC")
			.all<StoredTeamRow>(),
		db
			.prepare("SELECT team_id, COUNT(*) as cnt FROM rota_roster GROUP BY team_id")
			.all<{ team_id: string; cnt: number }>(),
		db
			.prepare(
				"SELECT team_id, name FROM rota_users WHERE pin_hash != '!inactive' AND role IN ('admin', 'super_admin') ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END, name ASC"
			)
			.all<{ team_id: string | null; name: string }>(),
		db
			.prepare(
				"SELECT team_id, MAX(month_key) as latest_pub FROM rota_months WHERE is_published = 1 GROUP BY team_id"
			)
			.all<{ team_id: string; latest_pub: string }>(),
		db
			.prepare(
				"SELECT team_id, id, name, location, role, sort_order FROM rota_roster WHERE team_id = ? ORDER BY sort_order ASC"
			)
			.bind(teamId)
			.all<StoredRosterRow>(),
		isEditorOrAdminForTeam
			? db
					.prepare("SELECT * FROM rota_months WHERE team_id = ? ORDER BY month_key ASC")
					.bind(teamId)
					.all<StoredMonthRow>()
			: db
					.prepare(
						"SELECT * FROM rota_months WHERE team_id = ? AND is_published = 1 ORDER BY month_key ASC"
					)
					.bind(teamId)
					.all<StoredMonthRow>(),
		db
			.prepare(
				"SELECT id, team_id, name, role, member_id, approved_by, approved_at, created_at, pin_hash = '!inactive' AS inactive FROM rota_users WHERE role = 'super_admin' OR team_id = ? ORDER BY CASE WHEN role = 'super_admin' THEN 0 WHEN role = 'admin' THEN 1 ELSE 2 END, name ASC"
			)
			.bind(teamId)
			.all<Omit<StoredUserRow, "pin_hash"> & {inactive: number}>(),
		isAdminForTeam
			? db
					.prepare(
						"SELECT id, team_id, member_id, name, reason, status, requested_at, reviewed_by, reviewed_at FROM rota_access_requests WHERE team_id = ? ORDER BY requested_at DESC LIMIT 50"
					)
					.bind(teamId)
					.all<Omit<StoredRequestRow, "desired_pin_hash">>()
			: Promise.resolve({ results: [] }),
		isEditorOrAdminForTeam
			? db
					.prepare(
						"SELECT * FROM rota_audit_log WHERE team_id = ? ORDER BY timestamp DESC LIMIT 300"
					)
					.bind(teamId)
					.all<StoredAuditRow>()
			: Promise.resolve({ results: [] as StoredAuditRow[] }),
	]);

	const countMap = new Map((teamCountsRes.results ?? []).map((r) => [r.team_id, r.cnt]));
	const pubMap = new Map((teamLatestPubRes.results ?? []).map((r) => [r.team_id, r.latest_pub]));
	const adminByTeam = new Map<string, string>();
	let superAdminName = "Sandeep";
	for (const row of teamAdminsRes.results ?? []) {
		if (!row.team_id) {
			superAdminName = row.name;
		} else if (!adminByTeam.has(row.team_id)) {
			adminByTeam.set(row.team_id, row.name);
		}
	}

	const teams = (allTeamsRes.results ?? []).map((t) =>
		serializeTeamRow(t, {
			memberCount: countMap.get(t.id) ?? 0,
			teamAdminName: adminByTeam.get(t.id) ?? superAdminName,
			latestPublishedMonthKey: pubMap.get(t.id),
		})
	);
	const activeTeam =
		teams.find((t) => t.id === teamId) ?? serializeTeamRow(activeTeamRow);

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
				manualSaveOverride: isEditorOrAdminForTeam ? parsed.manualSaveOverride : undefined,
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

	const admins = (usersRes.results ?? [])
		.filter((u) => !u.inactive || sessionUser?.role === "super_admin")
		.map((u) => isAdminForTeam ? { ...serializeUserPublic(u), inactive: Boolean(u.inactive) }
			: { id: u.id, name: u.name, role: u.role, pin: "" });

	const requests = (isAdminForTeam ? requestsRes.results ?? [] : []).map((r) => ({
		id: r.id,
		teamId: r.team_id,
		memberId: isAdminForTeam ? r.member_id ?? undefined : undefined,
		name: r.name,
		desiredPin: "",
		reason: isAdminForTeam ? r.reason ?? undefined : undefined,
		status: r.status,
		requestedAt: r.requested_at,
		reviewedBy: isAdminForTeam ? r.reviewed_by ?? undefined : undefined,
		reviewedAt: isAdminForTeam ? r.reviewed_at ?? undefined : undefined,
	}));

	const auditLog = (auditRes.results ?? []).map((a) => ({
		id: a.id,
		teamId: a.team_id,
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
		sessionUser: sessionUser ? serializeUserPublic(sessionUser) : null,
		teams,
		activeTeam,
		roster,
		months,
		accessConfig: { admins, requests },
		auditLog,
	};
}

export function handleEdgeRequest(request: Request): Response | null {
	const url = new URL(request.url);
	const allowedOrigin = env?.ALLOWED_ORIGIN || "https://imdceo1512-lgtm.github.io";
	if (request.method === "OPTIONS") {
		return new Response(null, {
			status: 204,
			headers: buildCorsHeaders(request, allowedOrigin),
		});
	}
	if (url.pathname === "/api/health" && request.method === "GET") {
		return jsonResponse(request, allowedOrigin, {
			ok: true,
			time: new Date().toISOString(),
		});
	}
	return null;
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

			// GET /api/state?team=<slugOrId>
			if (path === "/api/state" && request.method === "GET") {
				const sessionUser = await getAuthenticatedUser(request, env.DB, secret);
				const requestedTeam = url.searchParams.get("team");
				const payload = await buildStatePayload(env.DB, requestedTeam, sessionUser);
				return jsonResponse(request, allowedOrigin, payload);
			}

			// POST /api/bootstrap — seeds initial default team ONLY when BOTH roster and months are completely empty
			if (path === "/api/bootstrap" && request.method === "POST") {
				const operator = await getAuthenticatedUser(request, env.DB, secret);
				if (!operator) return errorResponse(request, allowedOrigin, "Sign in to initialize the team.", 401);
				if (operator.role !== "super_admin") return errorResponse(request, allowedOrigin, "Super Admin required.", 403);
				const body = (await readBody(request)) as {
					teamId?: string;
					roster?: RosterMemberPayload[];
					months?: Record<string, MonthPayload>;
				};
				const targetTeam = await resolveTeam(env.DB, url.searchParams.get("team") ?? body.teamId);
				const teamId = targetTeam.id;

				if (teamId !== DEFAULT_TEAM_ID) {
					return errorResponse(request, allowedOrigin, "Bootstrap is disabled for custom teams.", 403);
				}

				validateBackup(body);
				const initialized = await env.DB.prepare("SELECT 1 FROM rota_app_meta WHERE key = ?").bind("bootstrapped:" + teamId).first();
				if (initialized) return jsonResponse(request, allowedOrigin, {ok:true, alreadyBootstrapped:true});
				const existingCountRow = await env.DB
					.prepare("SELECT COUNT(*) as cnt FROM rota_months WHERE team_id = ?")
					.bind(teamId)
					.first<{ cnt: number }>();
				const existingRosterRow = await env.DB
					.prepare("SELECT COUNT(*) as cnt FROM rota_roster WHERE team_id = ?")
					.bind(teamId)
					.first<{ cnt: number }>();
				if ((existingCountRow?.cnt ?? 0) > 0 || (existingRosterRow?.cnt ?? 0) > 0) {
					return jsonResponse(request, allowedOrigin, { ok: true, alreadyBootstrapped: true });
				}
				const bootstrapConflict = weekendWriteConflict(body.months as unknown as Record<string, MonthRecord>, {}, Object.keys(body.months ?? {}));
				if (bootstrapConflict) throw new ClientError(`Weekend weekday-role rules conflict in ${bootstrapConflict}.`);

				const stmts: D1PreparedStatement[] = [];
				const nowIso = new Date().toISOString();

				if ((existingRosterRow?.cnt ?? 0) === 0 && Array.isArray(body.roster)) {
					body.roster.forEach((m, idx) => {
						stmts.push(
							env.DB
								.prepare(
									"INSERT OR IGNORE INTO rota_roster (team_id, id, name, location, role, sort_order) VALUES (?, ?, ?, ?, ?, ?)"
								)
								.bind(teamId, m.id, m.name, m.location, m.role, idx)
						);
					});
				}
				if ((existingCountRow?.cnt ?? 0) === 0 && body.months) {
					for (const [key, rec] of Object.entries(body.months)) {
						stmts.push(
							env.DB
								.prepare(
									"INSERT OR IGNORE INTO rota_months (team_id, month_key, year, month_index, is_published, first_published_at, first_published_by, published_at, published_by, updated_at, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
								)
								.bind(
									teamId,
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
							"INSERT INTO rota_app_meta (key, value, updated_at) VALUES (?, '1', ?)"
						)
						.bind(`bootstrapped:${teamId}`, nowIso)
				);
				if (stmts.length > 0) {
					await env.DB.batch(stmts);
				}
				console.log(JSON.stringify({ message: "bootstrapped initial D1 rota state", teamId, count: stmts.length }));
				return jsonResponse(request, allowedOrigin, { ok: true, seeded: true });
			}

			// POST /api/auth/login
			if (path === "/api/auth/login" && request.method === "POST") {
				const clientIp = getClientIp(request);
				if (!await checkRateLimit(`login:${clientIp}`, 25, 5 * 60 * 1000)) {
					return errorResponse(request, allowedOrigin, "Too many login attempts. Try again shortly.", 429);
				}
				const body = (await readBody(request)) as {
					userId?: string;
					name?: string;
					teamId?: string;
					pin?: string;
					nextPin?: string;
				};
				const pin = (body.pin ?? "").trim();
				if (!pin) return errorResponse(request, allowedOrigin, "Password / PIN is required.", 400);

				let user: StoredUserRow | null = null;
				if (body.userId) {
					user = await env.DB
						.prepare(
							"SELECT id, team_id, name, pin_hash, role, member_id, approved_by, approved_at, created_at, token_version FROM rota_users WHERE id = ? LIMIT 1"
						)
						.bind(body.userId)
						.first<StoredUserRow>();
				} else if (body.name) {
					const targetTeam = await resolveTeam(env.DB, body.teamId);
					user = await env.DB
						.prepare(
							"SELECT id, team_id, name, pin_hash, role, member_id, approved_by, approved_at, created_at, token_version FROM rota_users WHERE lower(name) = lower(?) AND (team_id = ? OR role = 'super_admin') ORDER BY CASE WHEN role = 'super_admin' THEN 0 ELSE 1 END LIMIT 1"
						)
						.bind(body.name.trim(), targetTeam.id)
						.first<StoredUserRow>();
				}

				if (!user || user.pin_hash === "!inactive") {
					return errorResponse(request, allowedOrigin, "Incorrect password / PIN.", 401);
				}
				const temporary = user.role === "super_admin" && user.pin_hash.startsWith(TEMPORARY);
				const stored = temporary ? user.pin_hash.slice(TEMPORARY.length) : user.pin_hash;
				const strongHash = isStrongPasswordHash(stored);
				if ((temporary || strongHash) && !meetsPasswordMinimum(pin)) {
					return errorResponse(request, allowedOrigin, "Incorrect password / PIN.", 401);
				}
				if (!await verifyPin(pin, stored, secret)) {
					return errorResponse(request, allowedOrigin, "Incorrect password / PIN.", 401);
				}

				const requiresUpgrade = temporary || !meetsPasswordMinimum(pin);
				if (requiresUpgrade) {
					const next = typeof body.nextPin === "string" ? body.nextPin.trim() : "";
					if (!next) return errorResponse(request, allowedOrigin, "Choose a private password to finish setup.", 428);
					if (!meetsPasswordMinimum(next) || next === pin || (temporary && next.includes(pin))) {
						return errorResponse(request, allowedOrigin, "Use at least 8 characters without repeating your temporary or current password.", 400);
					}
					// One conditional write consumes the temporary credential. Only the
					// winning request can issue a session, even during simultaneous setup.
					const changed = await env.DB.prepare(
						"UPDATE rota_users SET pin_hash = ?, token_version = COALESCE(token_version, 1) + 1 WHERE id = ? AND pin_hash = ? RETURNING token_version"
					).bind(await hashPin(next, secret), user.id, user.pin_hash).first<{token_version: number}>();
					if (!changed) return errorResponse(request, allowedOrigin, "Sign in again.", 401);
					user.token_version = changed.token_version;
				} else if (!user.pin_hash.startsWith(PASSWORD_FORMAT)) {
					const upgrade = await env.DB.prepare("UPDATE rota_users SET pin_hash = ? WHERE id = ? AND pin_hash = ?")
						.bind(await hashPin(pin, secret), user.id, user.pin_hash).run();
					if (!upgrade.meta.changes) return errorResponse(request, allowedOrigin, "Sign in again.", 401);
				}
				const token = await signSessionToken(
					{
						sub: user.id,
						name: user.name,
						exp: Date.now() + SESSION_TTL_MS,
						jti: crypto.randomUUID(),
						ver: user.token_version ?? 1,
					},
					secret
				);

				return jsonResponse(request, allowedOrigin, {
					token,
					user: serializeUserPublic(user),
				});
			}

			// POST /api/access/request (open for non-admin team members scoped to a team)
			if (path === "/api/access/request" && request.method === "POST") {
				const clientIp = getClientIp(request);
				if (!await checkRateLimit(`req:${clientIp}`, 10, 10 * 60 * 1000)) {
					return errorResponse(request, allowedOrigin, "Too many access requests. Please wait before trying again.", 429);
				}
				const body = (await readBody(request)) as {
					teamId?: string;
					memberId?: string;
					name?: string;
					desiredPin?: string;
					reason?: string;
					monthKey?: string;
				};
				const targetTeam = await resolveTeam(env.DB, url.searchParams.get("team") ?? body.teamId);
				const teamId = targetTeam.id;
				const name = (body.name ?? "").trim().slice(0, 60);
				const desiredPin = (body.desiredPin ?? "").trim();
				const reason = (body.reason ?? "").trim().slice(0, 300) || null;
				const monthKey = (body.monthKey ?? currentMonthIso()).trim();

				if (!name || name.length < 2) {
					return errorResponse(request, allowedOrigin, "Please enter a valid name.", 400);
				}
				if (!meetsPasswordMinimum(desiredPin)) {
					return errorResponse(
						request,
						allowedOrigin,
						"Choose a password / PIN of at least 8 characters.",
						400
					);
				}

				const existingUser = await env.DB
					.prepare(
						"SELECT id FROM rota_users WHERE lower(name) = lower(?) AND (team_id = ? OR role = 'super_admin') LIMIT 1"
					)
					.bind(name, teamId)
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
						"SELECT id FROM rota_access_requests WHERE team_id = ? AND lower(name) = lower(?) AND status = 'pending' LIMIT 1"
					)
					.bind(teamId, name)
					.first<{ id: string }>();
				if (existingPending) {
					return errorResponse(
						request,
						allowedOrigin,
						`An edit request for ${name} is already pending Team Admin approval.`,
						409
					);
				}

				const reqId = `req-${crypto.randomUUID()}`;
				const pinHash = await hashPin(desiredPin, secret);
				const nowIso = new Date().toISOString();

				await env.DB.batch([
					env.DB
						.prepare(
							"INSERT INTO rota_access_requests (id, team_id, member_id, name, desired_pin_hash, reason, status, requested_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)"
						)
						.bind(reqId, teamId, body.memberId ?? null, name, pinHash, reason, nowIso),
					buildAuditInsert(env.DB, {
						teamId,
						actor: name,
						actorRole: "editor",
						monthKey,
						action: `Requested edit access${reason ? ` (${reason})` : ""}`,
						category: "access",
						isPostPublish: false,
					}),
				]);

				console.log(JSON.stringify({ message: "access request created", teamId, name }));
				return jsonResponse(request, allowedOrigin, { ok: true, id: reqId }, 201);
			}

			// All remaining endpoints require verified authentication
			const sessionUser = await getAuthenticatedUser(request, env.DB, secret);
			if (!sessionUser) {
				return errorResponse(request, allowedOrigin, "Authentication required.", 401);
			}

			// POST /api/auth/logout — invalidates active tokens for this user across devices/sessions
			if (path === "/api/auth/logout" && request.method === "POST") {
				await env.DB
					.prepare("UPDATE rota_users SET token_version = COALESCE(token_version, 1) + 1 WHERE id = ?")
					.bind(sessionUser.id)
					.run();
				return jsonResponse(request, allowedOrigin, { ok: true });
			}

			// POST /api/access/password — current user updates ONLY their own password (revokes prior tokens)
			if (path === "/api/access/password" && request.method === "POST") {
				const body = (await readBody(request)) as {
					teamId?: string;
					currentPin?: string;
					nextPin?: string;
					monthKey?: string;
				};
				const currentPin = (body.currentPin ?? "").trim();
				const nextPin = (body.nextPin ?? "").trim();
				if (!meetsPasswordMinimum(nextPin)) {
					return errorResponse(
						request,
						allowedOrigin,
						"New password must be at least 8 characters.",
						400
					);
				}
				const ok = await verifyPin(currentPin, sessionUser.pin_hash, secret);
				if (!ok) {
					return errorResponse(request, allowedOrigin, "Current password / PIN is incorrect.", 400);
				}
				const auditTeam = await resolveTeam(
					env.DB,
					url.searchParams.get("team") ?? body.teamId ?? sessionUser.team_id
				);
				const newHash = await hashPin(nextPin, secret);
				await env.DB.batch([
					env.DB
						.prepare(
							"UPDATE rota_users SET pin_hash = ?, token_version = COALESCE(token_version, 1) + 1 WHERE id = ?"
						)
						.bind(newHash, sessionUser.id),
					buildAuditInsert(env.DB, {
						teamId: auditTeam.id,
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey: body.monthKey ?? currentMonthIso(),
						action: "Updated own password",
						category: "access",
						isPostPublish: false,
					}),
				]);
				const freshToken = await signSessionToken(
					{
						sub: sessionUser.id,
						name: sessionUser.name,
						exp: Date.now() + SESSION_TTL_MS,
						jti: crypto.randomUUID(),
						ver: (sessionUser.token_version ?? 1) + 1,
					},
					secret
				);
				return jsonResponse(request, allowedOrigin, { ok: true, token: freshToken });
			}

			// -------------------------------------------------------
			// SUPER ADMIN TEAM MANAGEMENT (/api/teams*)
			// -------------------------------------------------------
			if (path === "/api/teams" && request.method === "POST") {
				if (sessionUser.role !== "super_admin") {
					return errorResponse(
						request,
						allowedOrigin,
						"Only Super Admin can create teams.",
						403
					);
				}
				const body = (await readBody(request)) as {
					name?: string;
					slug?: string;
					locations?: string[];
					defaultMorningHeadcount?: number;
					defaultAfternoonHeadcount?: number;
					defaultWeekendMode?: WeekendMode;
					defaultStandby?: boolean;
					adminName?: string;
					adminPin?: string;
					makeDefault?: boolean;
				};
				const name = (body.name ?? "").trim();
				if (name.length < 2) {
					return errorResponse(request, allowedOrigin, "Enter a valid team name (min 2 chars).", 400);
				}
				const slug = normalizeTeamSlug(body.slug?.trim() || name);
				if (!slug || slug.length < 2) {
					return errorResponse(request, allowedOrigin, "Enter a valid team slug.", 400);
				}
				const existingTeam = await env.DB
					.prepare("SELECT id FROM rota_teams WHERE lower(slug) = lower(?) OR id = ? LIMIT 1")
					.bind(slug, slug)
					.first<{ id: string }>();
				if (existingTeam) {
					return errorResponse(request, allowedOrigin, `Team slug "${slug}" already exists.`, 409);
				}

				const adminName = (body.adminName ?? "").trim();
				const adminPin = (body.adminPin ?? "").trim();
				if (adminName && !meetsPasswordMinimum(adminPin)) {
					return errorResponse(
						request,
						allowedOrigin,
						"Assigned Team Admin password must be at least 8 characters.",
						400
					);
				}

				const locations = sanitizeLocations(body.locations);
				const settings: TeamSettings = {
					defaultMorningHeadcount: clampHeadcount(
						body.defaultMorningHeadcount,
						2,
						6,
						DEFAULT_SETTINGS.defaultMorningHeadcount
					),
					defaultAfternoonHeadcount: clampHeadcount(
						body.defaultAfternoonHeadcount,
						1,
						8,
						DEFAULT_SETTINGS.defaultAfternoonHeadcount
					),
					defaultWeekendMode: normalizeWeekendMode(
						body.defaultWeekendMode,
						DEFAULT_SETTINGS.defaultWeekendMode
					),
					defaultStandby:
						typeof body.defaultStandby === "boolean" ? body.defaultStandby : true,
				};

				const sortRow = await env.DB
					.prepare("SELECT COALESCE(MAX(sort_order), 0) as max_sort FROM rota_teams")
					.first<{ max_sort: number }>();
				const nextSort = (sortRow?.max_sort ?? 0) + 1;
				const nowIso = new Date().toISOString();
				const newTeamId = slug;

				const stmts: D1PreparedStatement[] = [];
				if (body.makeDefault) {
					stmts.push(env.DB.prepare("UPDATE rota_teams SET is_default = 0"));
				}
				stmts.push(
					env.DB
						.prepare(
							"INSERT INTO rota_teams (id, slug, name, locations, is_default, sort_order, settings, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
						)
						.bind(
							newTeamId,
							slug,
							name,
							JSON.stringify(locations),
							body.makeDefault ? 1 : 0,
							nextSort,
							JSON.stringify(settings),
							nowIso,
							nowIso
						)
				);

				if (adminName) {
					const adminPinHash = await hashPin(adminPin, secret);
					const adminId = `tadmin-${crypto.randomUUID()}`;
					const memberId = `m-${Date.now()}`;
					stmts.push(
						env.DB
							.prepare(
								"INSERT INTO rota_users (id, team_id, name, pin_hash, role, member_id, approved_by, approved_at, created_at) VALUES (?, ?, ?, ?, 'admin', ?, ?, ?, ?)"
							)
							.bind(
								adminId,
								newTeamId,
								adminName,
								adminPinHash,
								memberId,
								sessionUser.name,
								nowIso,
								nowIso
							),
						env.DB
							.prepare(
								"INSERT INTO rota_roster (team_id, id, name, location, role, sort_order) VALUES (?, ?, ?, ?, 'SME', 0)"
							)
							.bind(newTeamId, memberId, adminName, locations[0])
					);
				}

				stmts.push(
					buildAuditInsert(env.DB, {
						teamId: newTeamId,
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey: new Date().toISOString().slice(0, 7),
						action: `Created team "${name}" (${locations.join(", ")})${
							adminName ? ` with Team Admin ${adminName}` : ""
						}`,
						category: "team",
						isPostPublish: false,
					})
				);

				await env.DB.batch(stmts);
				const createdRow = await env.DB
					.prepare("SELECT * FROM rota_teams WHERE id = ?")
					.bind(newTeamId)
					.first<StoredTeamRow>();
				return jsonResponse(
					request,
					allowedOrigin,
					{ ok: true, team: createdRow ? serializeTeamRow(createdRow) : null },
					201
				);
			}

			const teamAssignAdminMatch = /^\/api\/teams\/([^/]+)\/assign-admin$/.exec(path);
			if (teamAssignAdminMatch && request.method === "POST") {
				if (sessionUser.role !== "super_admin") {
					return errorResponse(request, allowedOrigin, "Only Super Admin can assign Team Admins.", 403);
				}
				const targetTeam = await findExactTeam(env.DB, decodeURIComponent(teamAssignAdminMatch[1]));
				if (!targetTeam) return errorResponse(request, allowedOrigin, "Team not found.", 404);

				const body = (await readBody(request)) as {
					userId?: string;
					name?: string;
					pin?: string;
					memberId?: string;
				};
				const nowIso = new Date().toISOString();
				const stmts: D1PreparedStatement[] = [];
				let assignedName = "";

				if (body.userId) {
					const existingUser = await env.DB
						.prepare("SELECT * FROM rota_users WHERE id = ? AND team_id = ? AND pin_hash != '!inactive' LIMIT 1")
						.bind(body.userId, targetTeam.id)
						.first<StoredUserRow>();
					if (!existingUser) {
						return errorResponse(request, allowedOrigin, "User not found in this team.", 404);
					}
					assignedName = existingUser.name;
					stmts.push(
						env.DB
							.prepare("UPDATE rota_users SET role = 'editor' WHERE team_id = ? AND role = 'admin'")
							.bind(targetTeam.id),
						env.DB
							.prepare("UPDATE rota_users SET role = 'admin', approved_by = ?, approved_at = ? WHERE id = ?")
							.bind(sessionUser.name, nowIso, existingUser.id)
					);
				} else {
					const name = (body.name ?? "").trim();
					const pin = (body.pin ?? "").trim();
					if (!name || !meetsPasswordMinimum(pin)) {
						return errorResponse(
							request,
							allowedOrigin,
							"Select an existing team user or enter Team Admin name and password (min 8 chars).",
							400
						);
					}
					const dup = await env.DB
						.prepare(
							"SELECT id FROM rota_users WHERE lower(name) = lower(?) AND (team_id = ? OR role = 'super_admin') LIMIT 1"
						)
						.bind(name, targetTeam.id)
						.first<{ id: string }>();
					if (dup) {
						return errorResponse(
							request,
							allowedOrigin,
							`${name} already exists — select them from the existing team user dropdown to promote to Team Admin.`,
							409
						);
					}
					assignedName = name;
					const hash = await hashPin(pin, secret);
					stmts.push(
						env.DB
							.prepare("UPDATE rota_users SET role = 'editor' WHERE team_id = ? AND role = 'admin'")
							.bind(targetTeam.id),
						env.DB
							.prepare(
								"INSERT INTO rota_users (id, team_id, name, pin_hash, role, member_id, approved_by, approved_at, created_at) VALUES (?, ?, ?, ?, 'admin', ?, ?, ?, ?)"
							)
							.bind(
								`tadmin-${crypto.randomUUID()}`,
								targetTeam.id,
								name,
								hash,
								body.memberId ?? null,
								sessionUser.name,
								nowIso,
								nowIso
							)
					);
				}

				stmts.push(
					buildAuditInsert(env.DB, {
						teamId: targetTeam.id,
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey: new Date().toISOString().slice(0, 7),
						action: `Assigned ${assignedName} as Team Admin for ${targetTeam.name}`,
						category: "access",
						isPostPublish: false,
					})
				);
				await env.DB.batch(stmts);
				return jsonResponse(request, allowedOrigin, { ok: true });
			}

			const teamIdMatch = /^\/api\/teams\/([^/]+)$/.exec(path);
			if (teamIdMatch && request.method === "PUT") {
				if (sessionUser.role !== "super_admin") {
					return errorResponse(request, allowedOrigin, "Only Super Admin can update team settings.", 403);
				}
				const targetTeam = await findExactTeam(env.DB, decodeURIComponent(teamIdMatch[1]));
				if (!targetTeam) return errorResponse(request, allowedOrigin, "Team not found.", 404);

				const body = (await readBody(request)) as {
					name?: string;
					locations?: string[];
					defaultMorningHeadcount?: number;
					defaultAfternoonHeadcount?: number;
					defaultWeekendMode?: WeekendMode;
					defaultStandby?: boolean;
					makeDefault?: boolean;
				};
				const name = (body.name ?? targetTeam.name).trim();
				if (name.length < 2) {
					return errorResponse(request, allowedOrigin, "Team name must be at least 2 characters.", 400);
				}
				const locations = body.locations ? sanitizeLocations(body.locations) : parseTeamLocations(targetTeam.locations);
				const prevSettings = parseTeamSettings(targetTeam.settings);
				const nextSettings: TeamSettings = {
					defaultMorningHeadcount: clampHeadcount(
						body.defaultMorningHeadcount,
						2,
						6,
						prevSettings.defaultMorningHeadcount
					),
					defaultAfternoonHeadcount: clampHeadcount(
						body.defaultAfternoonHeadcount,
						1,
						8,
						prevSettings.defaultAfternoonHeadcount
					),
					defaultWeekendMode: normalizeWeekendMode(
						body.defaultWeekendMode,
						prevSettings.defaultWeekendMode
					),
					defaultStandby:
						typeof body.defaultStandby === "boolean"
							? body.defaultStandby
							: prevSettings.defaultStandby,
				};
				const nowIso = new Date().toISOString();
				const stmts: D1PreparedStatement[] = [];
				if (body.makeDefault) {
					stmts.push(env.DB.prepare("UPDATE rota_teams SET is_default = 0"));
				}
				stmts.push(
					env.DB
						.prepare(
							"UPDATE rota_teams SET name = ?, locations = ?, is_default = ?, settings = ?, updated_at = ? WHERE id = ?"
						)
						.bind(
							name,
							JSON.stringify(locations),
							body.makeDefault ? 1 : targetTeam.is_default,
							JSON.stringify(nextSettings),
							nowIso,
							targetTeam.id
						),
					buildAuditInsert(env.DB, {
						teamId: targetTeam.id,
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey: new Date().toISOString().slice(0, 7),
						action: `Updated team "${name}" (${locations.join(", ")})`,
						details: changes(
							new Map(Object.entries({ ...prevSettings, team: targetTeam.name, locations: targetTeam.locations,
								primary: targetTeam.is_default }).map(([k,v]) => [k,String(v)])),
							new Map(Object.entries({ ...nextSettings, team: name, locations: JSON.stringify(locations),
								primary: body.makeDefault ? 1 : targetTeam.is_default }).map(([k,v]) => [k,String(v)])),
						),
						category: "team",
						isPostPublish: false,
					})
				);
				await env.DB.batch(stmts);
				return jsonResponse(request, allowedOrigin, { ok: true });
			}

			if (teamIdMatch && request.method === "DELETE") {
				if (sessionUser.role !== "super_admin") {
					return errorResponse(request, allowedOrigin, "Only Super Admin can delete teams.", 403);
				}
				const targetTeam = await findExactTeam(env.DB, decodeURIComponent(teamIdMatch[1]));
				if (!targetTeam) return errorResponse(request, allowedOrigin, "Team not found.", 404);
				if (targetTeam.is_default === 1) {
					return errorResponse(
						request,
						allowedOrigin,
						"Default primary team cannot be deleted. Make another team default first.",
						400
					);
				}
				const totalTeams = await env.DB
					.prepare("SELECT COUNT(*) as cnt FROM rota_teams")
					.first<{ cnt: number }>();
				if ((totalTeams?.cnt ?? 0) <= 1) {
					return errorResponse(request, allowedOrigin, "At least one team must remain.", 400);
				}
				await env.DB.batch([
					env.DB.prepare("DELETE FROM rota_roster WHERE team_id = ?").bind(targetTeam.id),
					env.DB.prepare("DELETE FROM rota_months WHERE team_id = ?").bind(targetTeam.id),
					env.DB.prepare("DELETE FROM rota_month_versions WHERE team_id = ?").bind(targetTeam.id),
					env.DB.prepare("DELETE FROM rota_users WHERE team_id = ?").bind(targetTeam.id),
					env.DB.prepare("DELETE FROM rota_access_requests WHERE team_id = ?").bind(targetTeam.id),
					env.DB.prepare("DELETE FROM rota_audit_log WHERE team_id = ?").bind(targetTeam.id),
					// A later team can reuse this slug. Keep the deletion receipt outside that namespace.
					buildAuditInsert(env.DB, {
						teamId: "deleted:" + targetTeam.id, actor: sessionUser.name, actorRole: sessionUser.role,
						monthKey: currentMonthIso(), action: "Deleted team " + targetTeam.name, category: "team",
					}),
					env.DB.prepare("DELETE FROM rota_teams WHERE id = ?").bind(targetTeam.id),
				]);
				return jsonResponse(request, allowedOrigin, { ok: true });
			}

			// -------------------------------------------------------
			// TEAM-SCOPED ADMIN USER & REQUEST MANAGEMENT (/api/access/*)
			// -------------------------------------------------------
			if (path.startsWith("/api/access/")) {
				const body = (await readBody(request)) as Record<string, unknown>;
				const targetTeam = await resolveTeam(
					env.DB,
					url.searchParams.get("team") ?? (body.teamId as string | undefined)
				);
				const teamId = targetTeam.id;

				if (!isTeamAdmin(sessionUser, teamId)) {
					return errorResponse(
						request,
						allowedOrigin,
						"Only Super Admin or this team's Team Admin can approve, grant, revoke, or reset accounts.",
						403
					);
				}

				if (path === "/api/access/approve" && request.method === "POST") {
					const requestId = String(body.requestId ?? "");
					const monthKey = String(body.monthKey ?? currentMonthIso());
					if (!requestId) return errorResponse(request, allowedOrigin, "requestId required.", 400);
					const req = await env.DB
						.prepare("SELECT * FROM rota_access_requests WHERE id = ? AND team_id = ? LIMIT 1")
						.bind(requestId, teamId)
						.first<StoredRequestRow>();
					if (!req) return errorResponse(request, allowedOrigin, "Request not found for this team.", 404);

					const existingUser = await env.DB
						.prepare(
							"SELECT id FROM rota_users WHERE lower(name) = lower(?) AND (team_id = ? OR role = 'super_admin') LIMIT 1"
						)
						.bind(req.name, teamId)
						.first<{ id: string }>();

					const nowIso = new Date().toISOString();
					const stmts: D1PreparedStatement[] = [];
					if (!existingUser) {
						stmts.push(
							env.DB
								.prepare(
									"INSERT INTO rota_users (id, team_id, name, pin_hash, role, member_id, approved_by, approved_at, created_at) VALUES (?, ?, ?, ?, 'editor', ?, ?, ?, ?)"
								)
								.bind(
									`editor-${crypto.randomUUID()}`,
									teamId,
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
							teamId,
							actor: sessionUser.name,
							actorRole: sessionUser.role,
							monthKey,
							action: `Approved edit access for ${req.name}`,
							category: "access",
							isPostPublish: false,
						})
					);
					await env.DB.batch(stmts);
					return jsonResponse(request, allowedOrigin, { ok: true });
				}

				if (path === "/api/access/reject" && request.method === "POST") {
					const requestId = String(body.requestId ?? "");
					const monthKey = String(body.monthKey ?? currentMonthIso());
					if (!requestId) return errorResponse(request, allowedOrigin, "requestId required.", 400);
					const req = await env.DB
						.prepare("SELECT * FROM rota_access_requests WHERE id = ? AND team_id = ? LIMIT 1")
						.bind(requestId, teamId)
						.first<StoredRequestRow>();
					if (!req) return errorResponse(request, allowedOrigin, "Request not found for this team.", 404);
					const nowIso = new Date().toISOString();
					await env.DB.batch([
						env.DB
							.prepare(
								"UPDATE rota_access_requests SET status = 'rejected', reviewed_by = ?, reviewed_at = ? WHERE id = ?"
							)
							.bind(sessionUser.name, nowIso, req.id),
						buildAuditInsert(env.DB, {
							teamId,
							actor: sessionUser.name,
							actorRole: sessionUser.role,
							monthKey,
							action: `Declined edit access request for ${req.name}`,
							category: "access",
							isPostPublish: false,
						}),
					]);
					return jsonResponse(request, allowedOrigin, { ok: true });
				}

				if (path === "/api/access/grant" && request.method === "POST") {
					const name = String(body.name ?? "").trim();
					const pin = String(body.pin ?? "").trim();
					const memberId = typeof body.memberId === "string" ? body.memberId : undefined;
					const monthKey = String(body.monthKey ?? currentMonthIso());
					if (!name || !meetsPasswordMinimum(pin)) {
						return errorResponse(
							request,
							allowedOrigin,
							"Enter member name and password (min 8 characters).",
							400
						);
					}
					const existing = await env.DB
						.prepare(
							"SELECT id FROM rota_users WHERE lower(name) = lower(?) AND (team_id = ? OR role = 'super_admin') LIMIT 1"
						)
						.bind(name, teamId)
						.first<{ id: string }>();
					if (existing) {
						return errorResponse(
							request,
							allowedOrigin,
							"An editor with that name already exists in this team.",
							409
						);
					}
					const nowIso = new Date().toISOString();
					const pinHash = await hashPin(pin, secret);
					await env.DB.batch([
						env.DB
							.prepare(
								"INSERT INTO rota_users (id, team_id, name, pin_hash, role, member_id, approved_by, approved_at, created_at) VALUES (?, ?, ?, ?, 'editor', ?, ?, ?, ?)"
							)
							.bind(
								`editor-${crypto.randomUUID()}`,
								teamId,
								name,
								pinHash,
								memberId ?? null,
								sessionUser.name,
								nowIso,
								nowIso
							),
						buildAuditInsert(env.DB, {
							teamId,
							actor: sessionUser.name,
							actorRole: sessionUser.role,
							monthKey,
							action: `Granted edit access to ${name}`,
							category: "access",
							isPostPublish: false,
						}),
					]);
					return jsonResponse(request, allowedOrigin, { ok: true }, 201);
				}

				if (path === "/api/access/reset-pin" && request.method === "POST") {
					const userId = String(body.userId ?? "");
					const newPin = String(body.newPin ?? "").trim();
					const monthKey = String(body.monthKey ?? currentMonthIso());
					if (!userId || !meetsPasswordMinimum(newPin)) {
						return errorResponse(
							request,
							allowedOrigin,
							"Target user and new password (min 8 chars) required.",
							400
						);
					}
					const target = await env.DB
						.prepare("SELECT id, team_id, name, role FROM rota_users WHERE id = ? AND team_id = ? LIMIT 1")
						.bind(userId, teamId)
						.first<{ id: string; team_id: string | null; name: string; role: AdminRole }>();
					if (!target) return errorResponse(request, allowedOrigin, "User not found in this team.", 404);
					if (target.role === "super_admin") {
						return errorResponse(request, allowedOrigin, "Cannot reset Super Admin here.", 403);
					}
					if (target.role === "admin" && sessionUser.role !== "super_admin") {
						return errorResponse(request, allowedOrigin, "Only Super Admin can reset a Team Admin password.", 403);
					}
					const hash = await hashPin(newPin, secret);
					await env.DB.batch([
						env.DB
							.prepare(
								"UPDATE rota_users SET pin_hash = ?, token_version = COALESCE(token_version, 1) + 1 WHERE id = ?"
							)
							.bind(hash, target.id),
						buildAuditInsert(env.DB, {
							teamId,
							actor: sessionUser.name,
							actorRole: sessionUser.role,
							monthKey,
							action: `Reset password for ${target.name}`,
							category: "access",
							isPostPublish: false,
						}),
					]);
					return jsonResponse(request, allowedOrigin, { ok: true });
				}

				if (path === "/api/access/revoke" && request.method === "POST") {
					const userId = String(body.userId ?? "");
					const monthKey = String(body.monthKey ?? currentMonthIso());
					if (!userId) return errorResponse(request, allowedOrigin, "userId required.", 400);
					const target = await env.DB
						.prepare("SELECT id, team_id, name, role FROM rota_users WHERE id = ? AND team_id = ? LIMIT 1")
						.bind(userId, teamId)
						.first<{ id: string; team_id: string | null; name: string; role: AdminRole }>();
					if (!target) return errorResponse(request, allowedOrigin, "User not found in this team.", 404);
					if (target.role === "super_admin") {
						return errorResponse(request, allowedOrigin, "Super Admin cannot be revoked.", 400);
					}
					if (target.role === "admin" && sessionUser.role !== "super_admin") {
						return errorResponse(
							request,
							allowedOrigin,
							"Only Super Admin can revoke or replace a Team Admin.",
							403
						);
					}
					await env.DB.batch([
						env.DB.prepare("DELETE FROM rota_users WHERE id = ?").bind(target.id),
						buildAuditInsert(env.DB, {
							teamId,
							actor: sessionUser.name,
							actorRole: sessionUser.role,
							monthKey,
							action: `Revoked edit access for ${target.name}`,
							category: "access",
							isPostPublish: false,
						}),
					]);
					return jsonResponse(request, allowedOrigin, { ok: true });
				}
			}

			// -------------------------------------------------------
			// TEAM-SCOPED ROSTER, MONTHS & BACKUP IMPORT
			// -------------------------------------------------------
			if (path === "/api/roster" && request.method === "PUT") {
				const body = (await readBody(request)) as {
					teamId?: string;
					roster?: RosterMemberPayload[];
					monthKey?: string;
				};
				const targetTeam = await resolveTeam(env.DB, url.searchParams.get("team") ?? body.teamId);
				const teamId = targetTeam.id;
				if (!canWriteTeam(sessionUser, teamId)) {
					return errorResponse(
						request,
						allowedOrigin,
						`You do not have edit permission for team "${targetTeam.name}".`,
						403
					);
				}
				if (!Array.isArray(body.roster) || body.roster.length === 0) {
					return errorResponse(request, allowedOrigin, "Non-empty roster array required.", 400);
				}
				const priorRoster = await env.DB.prepare("SELECT id, name, role, location FROM rota_roster WHERE team_id = ? ORDER BY sort_order")
					.bind(teamId).all<StoredRosterRow>();
				const cleanRoster: RosterMemberPayload[] = [];
				for (const m of body.roster) {
					const id = typeof m?.id === "string" ? m.id.trim() : "";
					const mName = typeof m?.name === "string" ? m.name.trim().slice(0, 60) : "";
					const loc = typeof m?.location === "string" ? m.location.trim().slice(0, 40) : "";
					const role = typeof m?.role === "string" ? m.role.trim() : "";
					if (!id || !mName || !loc || !ALLOWED_ROSTER_ROLES.has(role)) {
						return errorResponse(
							request,
							allowedOrigin,
							"Invalid roster member entry (id, name, location, and valid role are required).",
							400
						);
					}
					cleanRoster.push({ id, name: mName, location: loc, role });
				}
				const stmts: D1PreparedStatement[] = [
					env.DB.prepare("DELETE FROM rota_roster WHERE team_id = ?").bind(teamId),
				];
				cleanRoster.forEach((m, idx) => {
					stmts.push(
						env.DB
							.prepare(
								"INSERT INTO rota_roster (team_id, id, name, location, role, sort_order) VALUES (?, ?, ?, ?, ?, ?)"
							)
							.bind(teamId, m.id, m.name, m.location, m.role, idx)
					);
				});
				stmts.push(
					buildAuditInsert(env.DB, {
						teamId,
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey: body.monthKey ?? currentMonthIso(),
						action: `Updated team roster (${cleanRoster.length} members)`,
						details: rosterChanges(priorRoster.results, cleanRoster),
						category: "team",
						isPostPublish: false,
					})
				);
				await env.DB.batch(stmts);
				return jsonResponse(request, allowedOrigin, { ok: true });
			}

			const unpublishMatch = /^\/api\/months\/(\d{4}-\d{2})\/unpublish$/.exec(path);
			if (unpublishMatch && request.method === "POST") {
				const monthKey = unpublishMatch[1];
				const body = (await readBody(request)) as {
					teamId?: string;
					pin?: string;
					reason?: string;
					expectedUpdatedAt?: string;
				};
				const targetTeam = await resolveTeam(env.DB, url.searchParams.get("team") ?? body.teamId);
				const teamId = targetTeam.id;
				if (!canWriteTeam(sessionUser, teamId)) {
					return errorResponse(
						request,
						allowedOrigin,
						`You do not have edit permission for team "${targetTeam.name}".`,
						403
					);
				}
				const reason = (body.reason ?? "").trim().slice(0, 300);
				const pin = (body.pin ?? "").trim();
				if (reason.length < 3) {
					return errorResponse(request, allowedOrigin, "Please enter an emergency reason (at least 3 characters).", 400);
				}
				if (!pin) {
					return errorResponse(request, allowedOrigin, "Password / PIN is required.", 400);
				}
				const validPin = await verifyPin(pin, sessionUser.pin_hash, secret);
				if (!validPin) {
					return errorResponse(request, allowedOrigin, "Incorrect password / PIN.", 401);
				}
				const existing = await env.DB
					.prepare(
						"SELECT updated_at, is_published, published_at, published_by, payload FROM rota_months WHERE team_id = ? AND month_key = ? LIMIT 1"
					)
					.bind(teamId, monthKey)
					.first<{ updated_at: string; is_published: number; published_at: string | null; published_by: string | null; payload: string }>();
				if (!existing || existing.is_published !== 1) {
					return errorResponse(request, allowedOrigin, "Month is not currently published.", 400);
				}
				if (body.expectedUpdatedAt !== existing.updated_at) throw new ClientError("Refresh this rota before returning it to draft.",409);
				const parsedPayload = JSON.parse(existing.payload) as MonthPayload;
				const nowIso = new Date(Math.max(Date.now(),Date.parse(existing.updated_at)+1)).toISOString();
				const nextPayload: MonthPayload = {
					...parsedPayload,
					monthKey,
					isPublished: false,
					publishedAt: undefined,
					publishedBy: undefined,
					updatedAt: nowIso,
				};
				const prevPubNote =
					existing.published_by || existing.published_at
						? ` [prev publish: ${existing.published_by ?? "Editor"}${existing.published_at ? ` @ ${existing.published_at}` : ""}]`
						: "";
				const [, unpublished] = await env.DB.batch([
					snapshotMonth(env.DB, teamId, monthKey, existing.updated_at, null),
					env.DB
						.prepare(
							"UPDATE rota_months SET is_published = 0, published_at = NULL, published_by = NULL, updated_at = ?, payload = ? WHERE team_id = ? AND month_key = ? AND updated_at = ?"
						)
						.bind(nowIso, JSON.stringify(nextPayload), teamId, monthKey, body.expectedUpdatedAt),
					buildAuditInsert(env.DB, {
						teamId,
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey,
						action: `FORCE UNPUBLISHED (Emergency) ${monthKey} — Reason: ${reason}${prevPubNote}`,
						category: "unpublish",
						isPostPublish: true, onlyAfterChange: true,
					}),
					snapshotMonth(env.DB, teamId, monthKey, nowIso, sessionUser.name),
					pruneVersions(env.DB, new Date(), teamId, { monthKey, updatedAt: nowIso }),
				]);
				if (!unpublished.meta.changes) throw new ClientError("Concurrent change. Review the latest rota.",409);
				return jsonResponse(request, allowedOrigin, { ok: true, updatedAt: nowIso });
			}

			const versionMatch = /^\/api\/months\/(\d{4}-(?:0[1-9]|1[0-2]))\/versions(?:\/([^/]+))?$/.exec(path);
			if (versionMatch && request.method === "GET") {
				const targetTeam = await resolveTeam(env.DB, url.searchParams.get("team"));
				if (!canWriteTeam(sessionUser, targetTeam.id)) return errorResponse(request, allowedOrigin, "Team edit permission required.", 403);
				const monthKey = versionMatch[1];
				const source = `SELECT updated_at, saved_by, payload FROM rota_month_versions WHERE team_id = ? AND month_key = ?
					UNION ALL SELECT updated_at, NULL AS saved_by, payload FROM rota_months m WHERE team_id = ? AND month_key = ?
					AND NOT EXISTS (SELECT 1 FROM rota_month_versions v WHERE v.team_id = m.team_id AND v.month_key = m.month_key AND v.updated_at = m.updated_at)`;
				const params = [targetTeam.id, monthKey, targetTeam.id, monthKey];
				if (versionMatch[2]) {
					const row = await env.DB.prepare(`SELECT * FROM (${source}) WHERE updated_at = ?`).bind(...params, decodeURIComponent(versionMatch[2])).first<{ payload: string }>();
					if (!row) return errorResponse(request, allowedOrigin, "Version not found.", 404);
					return jsonResponse(request, allowedOrigin, { record: JSON.parse(row.payload) });
				}
				const rows = await env.DB.prepare(`SELECT updated_at, saved_by FROM (${source}) ORDER BY updated_at DESC`).bind(...params).all();
				return jsonResponse(request, allowedOrigin, { versions: rows.results });
			}
			const monthMatch = /^\/api\/months\/(\d{4}-\d{2})$/.exec(path);
			if (monthMatch && request.method === "PUT") {
				const monthKey = monthMatch[1];
				const body = (await readBody(request)) as {
					teamId?: string;
					record?: MonthPayload;
					audit?: AuditInput;
					expectedUpdatedAt?: string;
					acknowledgeCoverage?: boolean;
					manualSaveReason?: string;
					expectedAdjacent?: Record<string, string | null>;
				};
				const targetTeam = await resolveTeam(env.DB, url.searchParams.get("team") ?? body.teamId);
				const teamId = targetTeam.id;
				if (!canWriteTeam(sessionUser, teamId)) {
					return errorResponse(
						request,
						allowedOrigin,
						`You do not have edit permission for team "${targetTeam.name}".`,
						403
					);
				}
				if (!body.record || typeof body.record !== "object") {
					return errorResponse(request, allowedOrigin, "Valid month record required.", 400);
				}
				const existing = await env.DB
					.prepare(
						"SELECT is_published, first_published_at, first_published_by, updated_at FROM rota_months WHERE team_id = ? AND month_key = ? LIMIT 1"
					)
					.bind(teamId, monthKey)
					.first<{
						is_published: number;
						first_published_at: string | null;
						first_published_by: string | null;
						updated_at: string | null;
					}>();

				const rec = body.record;
				if (existing?.is_published === 1 && !rec.isPublished) {
					return errorResponse(
						request,
						allowedOrigin,
						"Published rota cannot be unpublished directly. Use Emergency Force Unpublish with your Password / PIN.",
						403
					);
				}
				if ((body.expectedUpdatedAt ?? null) !== (existing?.updated_at ?? null)) {
					throw new ClientError("This rota changed. Review the latest version before saving.", 409);
				}

				const [members, saved] = await Promise.all([
					env.DB.prepare("SELECT id, name, role, location FROM rota_roster WHERE team_id = ?").bind(teamId).all<TeamMember>(),
					env.DB.prepare("SELECT month_key, updated_at, is_published, first_published_at, first_published_by, published_at, published_by, payload FROM rota_months WHERE team_id = ?").bind(teamId).all<{
						month_key: string;
						updated_at: string;
						is_published: number;
						first_published_at: string | null;
						first_published_by: string | null;
						published_at: string | null;
						published_by: string | null;
						payload: string;
					}>(),
				]);
				const savedRowByKey = new Map(saved.results.map(r => [r.month_key, r]));
				const month = { ...rec, manualSaveOverride: undefined } as unknown as MonthRecord;
				validateMonth(monthKey, month, members.results);
				const savedHistory: Record<string, MonthRecord> = Object.fromEntries(saved.results.map(r => [r.month_key, JSON.parse(r.payload)]));
				const previousMonth = savedHistory[monthKey];
				month.manualSaveOverride = previousMonth?.manualSaveOverride;
				if ((savedRowByKey.get(monthKey)?.updated_at ?? null) !== (body.expectedUpdatedAt ?? null))
					throw new ClientError("This rota changed. Review the latest version before saving.", 409);
				const plan = planMonthSave(month, savedHistory, members.results);
				const { history, synced, keys } = plan;
				for (const { key } of synced) {
					if (body.expectedAdjacent && body.expectedAdjacent[key] !== savedRowByKey.get(key)?.updated_at)
						throw new ClientError("An overlapping month changed. Reload before saving.", 409);
					validateMonth(key, history[key], members.results);
				}
				const currentMemberIds = new Set(members.results.map(m => m.id));
				const eligibilityRoster = [...members.results, ...(previousMonth?.rosterSnapshot ?? []).filter(m => !currentMemberIds.has(m.id))];
				const reason = typeof body.manualSaveReason === "string" ? body.manualSaveReason.trim() : "";
				const isManualReviewSave = Boolean(
					existing && (existing.is_published === 1 || body.audit?.category === "manual_edit")
				);
				if (body.manualSaveReason !== undefined && (!isManualReviewSave ||
					!!rec.isPublished !== !!existing?.is_published || reason.length < 3 || reason.length > 500))
					throw new ClientError("A manual save acknowledgement requires an existing rota and a reason of 3 to 500 characters.");
				const { invalidMorningRoles, weekendConflicts, gaps } = reviewMonthSave(plan, savedHistory, members.results, isManualReviewSave);
				const blocked = weekendConflicts.find(c => c.hasMorning);
				if (blocked) throw new ClientError(blocked.detail);
				const creditIssues = findCreditIssues(members.results, history, keys[0]);
				const acknowledgedKeys = new Set(
					Object.values(history).flatMap(r => r.manualSaveOverride?.creditIssueKeys ?? [])
				);
				const unbackedCOCells = keys.flatMap(k => {
					const monthItem = history[k];
					if (!monthItem?.hasGenerated) return [];
					const prevK = adjacentMonth(k, -1);
					const prevM = history[prevK]?.hasGenerated ? history[prevK] : null;
					const mRoster = monthItem.rosterSnapshot ?? members.results;
					const mCarry = computeCarryOver(mRoster, history, monthItem.year, monthItem.monthIndex);
					return findUnbackedCOCells({
						roster: mRoster,
						days: getExtendedMonthDays(monthItem.year, monthItem.monthIndex),
						grid: monthItem.grid,
						holidays: monthItem.holidays,
						metadata: monthItem.metadata,
						carryOver: mCarry,
						previousMonthGrid: prevM?.grid ?? null,
						previousMonthRedeemed: prevM?.metadata?.redeemedCOCells ?? null,
					}).map(u => ({
						...u,
						key: JSON.stringify([k, u.memberId, "co", u.dateIso, u.reason]),
					}));
				});
				const unacknowledgedCOCells = unbackedCOCells.filter(u => !acknowledgedKeys.has(u.key));
				const coverageDates = [...new Set(gaps.map(day => day.iso))];
				const canOverrideSave = isManualReviewSave && reason.length >= 3;
				if (invalidMorningRoles.length && !canOverrideSave)
					throw new ClientError("SLM requires an SME and IML requires an eligible DBA. Provide an override approval reason to save.");
				if (weekendConflicts.length && !canOverrideSave)
					throw new ClientError(`Weekend weekday roles conflict in ${weekendConflicts[0].monthKey}. Provide an override approval reason to save.`);
				if (creditIssues.length && !reason) validateCredits(members.results, history, keys[0]);
				if (unbackedCOCells.length && !isManualReviewSave)
					throw new ClientError(unbackedCOCells[0].message);
				if (unacknowledgedCOCells.length && !canOverrideSave)
					throw new ClientError(unacknowledgedCOCells[0].message);
				if (coverageDates.length && !reason) throw new ClientError("Review critical coverage on " + coverageDates.join(", ") + " before saving.");
				const hasManualException = Boolean(
					invalidMorningRoles.length || weekendConflicts.length || creditIssues.length || unacknowledgedCOCells.length || coverageDates.length
				);
				if (reason && hasManualException) {
					month.manualSaveOverride = {
						reason, acknowledgedAt: new Date().toISOString(), acknowledgedBy: sessionUser.name,
						creditIssueKeys: [...new Set([
							...(month.manualSaveOverride?.creditIssueKeys ?? []),
							...creditIssues.map(i => i.key),
							...unacknowledgedCOCells.map(u => u.key),
						])],
						coverageDates,
					};
				}
				const publishing = !!rec.isPublished && !existing?.is_published;
				const publishedEdit = !!existing?.is_published;
				const nowIso = new Date(Math.max(Date.now(), existing?.updated_at ? Date.parse(existing.updated_at)+1 : 0)).toISOString();
				const previous = JSON.parse(saved.results.find(r => r.month_key === monthKey)?.payload ?? "{}") as MonthPayload;
				const details = monthChanges(existing ? previous as unknown as MonthRecord : undefined, month, members.results);
				const memberName = (id: string) => eligibilityRoster.find(m => m.id === id)?.name ?? id;
				if (reason && hasManualException) {
					details.push("Manual save acknowledged: " + reason);
					for (const v of invalidMorningRoles) details.push(`Morning role override: ${memberName(v.memberId)} (${v.date}) assigned ${v.code}`);
					for (const c of weekendConflicts) details.push(`Weekend weekday-role override: ${memberName(c.memberId)} (week of ${c.weekMon} in ${c.monthKey}) — ${c.detail}`);
					for (const issue of creditIssues) details.push(issue.message);
					for (const u of unacknowledgedCOCells) details.push(u.message);
					if (coverageDates.length) details.push("Critical coverage: " + coverageDates.join(", "));
				}
				if (publishing) {
					const publishCreditDeficits = findCreditIssues(members.results, history, keys[0], monthKey);
					if (unbackedCOCells.length || publishCreditDeficits.length) {
						throw new ClientError(
							unbackedCOCells[0]?.message ??
							publishCreditDeficits[0]?.message ??
							"Cannot publish rota with CO assigned without comp-offs or Pending CO."
						);
					}
					const critical = computeDayCoverage(month.rosterSnapshot ?? members.results,
						getExtendedMonthDays(month.year,month.monthIndex), month.grid, month.morningHeadcount,month.afternoonHeadcount)
						.filter(d => d.isCritical).map(d => d.iso);
					if (critical.length) {
						if (body.acknowledgeCoverage !== true) throw new ClientError("Review and acknowledge critical coverage dates before publishing.");
						details.push("Coverage exception acknowledged for " + critical.join(", "));
					}
				}
				const stored = {
					...rec, manualSaveOverride: month.manualSaveOverride, updatedAt: nowIso,
					firstPublishedAt: existing?.first_published_at ?? (publishing ? nowIso : undefined),
					firstPublishedBy: existing?.first_published_by ?? (publishing ? sessionUser.name : undefined),
					publishedAt: publishing ? nowIso : publishedEdit ? previous.publishedAt : undefined,
					publishedBy: publishing ? sessionUser.name : publishedEdit ? previous.publishedBy : undefined,
				};
				const values = [stored.year, stored.monthIndex, stored.isPublished ? 1 : 0,
					stored.firstPublishedAt ?? null, stored.firstPublishedBy ?? null, stored.publishedAt ?? null,
					stored.publishedBy ?? null, nowIso, JSON.stringify(stored), teamId, monthKey];
				// D1 executes a batch in one transaction. Compare both neighboring revisions
				// in the first write, and chain the remaining writes with changes().
				const adjacent = [-1, 1].map(offset => adjacentMonth(monthKey, offset));
				const neighborsMatch = adjacent.map(() =>
					"(SELECT updated_at FROM rota_months WHERE team_id=? AND month_key=?) IS ?"
				).join(" AND ");
				const revisions = adjacent.flatMap(key => [teamId, key, savedRowByKey.get(key)?.updated_at ?? null]);
				const write = existing
					? env.DB.prepare("UPDATE rota_months SET year=?,month_index=?,is_published=?,first_published_at=?,first_published_by=?,published_at=?,published_by=?,updated_at=?,payload=? WHERE team_id=? AND month_key=? AND updated_at=? AND " + neighborsMatch)
						.bind(...values, body.expectedUpdatedAt, ...revisions)
					: env.DB.prepare("INSERT INTO rota_months (year,month_index,is_published,first_published_at,first_published_by,published_at,published_by,updated_at,payload,team_id,month_key) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE " + neighborsMatch + " ON CONFLICT(team_id,month_key) DO NOTHING")
						.bind(...values, ...revisions);
				const category = publishing ? "publish" : publishedEdit || body.audit?.category === "manual_edit" ? "manual_edit" :
					!previous.hasGenerated && month.hasGenerated ? "generate" : "other";
				const action = publishing ? (existing?.first_published_at ? "RE-PUBLISHED " : "FIRST PUBLISH ") + monthKey :
					publishedEdit ? "Manual edit to published rota " + monthKey :
					category === "generate" ? "Generated draft " + monthKey : "Saved draft " + monthKey;
				const snapshots = keys.map(key => snapshotMonth(env.DB, teamId, key, savedRowByKey.get(key)?.updated_at ?? "", null));
				const writes = [write];
				const audits = [buildAuditInsert(env.DB, {
					teamId, actor: sessionUser.name, actorRole: sessionUser.role, monthKey, action, category,
					isPostPublish: !!existing?.first_published_at || publishedEdit, details, onlyAfterChange: true,
				})];
				const syncedMonths: Record<string, { updatedAt: string }> = {};
				for (const { key, dates } of synced) {
					const row = savedRowByKey.get(key)!;
					const updatedAt = new Date(Math.max(Date.parse(row.updated_at) + 1, Date.parse(nowIso) + 1)).toISOString();
					const neighbor = { ...history[key], updatedAt };
					const changes = monthChanges(savedHistory[key], neighbor, members.results);
					if (reason && hasManualException) changes.push("Manual save acknowledged: " + reason);
					writes.push(env.DB.prepare(
						"UPDATE rota_months SET updated_at=?,payload=? WHERE team_id=? AND month_key=? AND updated_at=? AND changes()=1"
					).bind(updatedAt, JSON.stringify(neighbor), teamId, key, row.updated_at));
					audits.push(buildAuditInsert(env.DB, {
						teamId, actor: sessionUser.name, actorRole: sessionUser.role, monthKey: key,
						action: `Synced shared boundary (${boundaryRangeLabel(dates)}) from ${monthKey}`,
						category: category === "manual_edit" ? "manual_edit" : "other",
						isPostPublish: Boolean(row.first_published_at || row.is_published),
						details: changes, onlyAfterChange: true,
					}));
					syncedMonths[key] = { updatedAt };
				}
				// Nothing may run between guarded writes and their conditional audits.
				const versions = keys.flatMap(key => {
					const updatedAt = key === monthKey ? nowIso : syncedMonths[key].updatedAt;
					return [
						snapshotMonth(env.DB, teamId, key, updatedAt, sessionUser.name),
						pruneVersions(env.DB, new Date(), teamId, { monthKey: key, updatedAt }),
					];
				});
				const batchResults = await env.DB.batch([...snapshots, ...writes, ...audits, ...versions]);
				if (writes.some((_, i) => batchResults[snapshots.length + i]?.meta.changes !== 1)) {
					throw new ClientError("Concurrent change. Review the latest rota.", 409);
				}
				return jsonResponse(request, allowedOrigin, {
					ok: true,
					updatedAt: nowIso,
					...(Object.keys(syncedMonths).length ? { syncedMonths } : {}),
				});
			}

			if (monthMatch && request.method === "DELETE") {
				const monthKey = monthMatch[1];
				const targetTeam = await resolveTeam(env.DB, url.searchParams.get("team"));
				const teamId = targetTeam.id;
				if (!canWriteTeam(sessionUser, teamId)) {
					return errorResponse(
						request,
						allowedOrigin,
						`You do not have edit permission for team "${targetTeam.name}".`,
						403
					);
				}
				const revision = url.searchParams.get("revision");
				if (!revision) throw new ClientError("A saved revision is required.",409);
				const [removed] = await env.DB.batch([
					env.DB.prepare("DELETE FROM rota_months WHERE team_id = ? AND month_key = ? AND updated_at = ? AND is_published = 0")
						.bind(teamId, monthKey, revision),
					buildAuditInsert(env.DB, {
						teamId,
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey,
						action: `Deleted saved month ${monthKey}`,
						category: "other",
						isPostPublish: false, onlyAfterChange:true,
					}),
				]);
				if (!removed.meta.changes) throw new ClientError("Only a current draft can be deleted. Refresh the rota.",409);
				return jsonResponse(request, allowedOrigin, { ok: true });
			}

			// POST /api/backup/import — team-scoped full restore (Super Admin or Team Admin only)
			if (path === "/api/backup/import" && request.method === "POST") {
				const body = (await readBody(request)) as {
					teamId?: string;
					roster?: RosterMemberPayload[];
					months?: Record<string, MonthPayload>;
				};
				const targetTeam = await resolveTeam(env.DB, url.searchParams.get("team") ?? body.teamId);
				const teamId = targetTeam.id;
				if (!isTeamAdmin(sessionUser, teamId)) {
					return errorResponse(
						request,
						allowedOrigin,
						"Only Super Admin or Team Admin can import JSON backups.",
						403
					);
				}
				validateBackup(body);
				if (!Array.isArray(body.roster) || !body.months) {
					return errorResponse(request, allowedOrigin, "Invalid backup payload.", 400);
				}
				const oldRows = await env.DB.prepare('SELECT month_key, payload FROM rota_months WHERE team_id = ?')
					.bind(teamId).all<{ month_key: string; payload: string }>();
				const oldMonths = Object.fromEntries(oldRows.results.map(r => [r.month_key, JSON.parse(r.payload) as MonthRecord]));
				const importConflicts = weekendWriteConflicts(body.months as unknown as Record<string, MonthRecord>, oldMonths, Object.keys(body.months))
					.filter(c => c.hasMorning || !body.months?.[c.monthKey]?.manualSaveOverride?.reason);
				if (importConflicts.length) throw new ClientError(`Weekend staff cannot work weekday mornings or more than two weekday roles in ${importConflicts[0].monthKey}.`);
				const nowIso = new Date().toISOString();
				const stmts: D1PreparedStatement[] = [
					env.DB.prepare("INSERT OR IGNORE INTO rota_month_versions (team_id, month_key, updated_at, saved_by, payload) SELECT team_id, month_key, updated_at, NULL, payload FROM rota_months WHERE team_id = ?").bind(teamId),
					env.DB.prepare("DELETE FROM rota_roster WHERE team_id = ?").bind(teamId),
					env.DB.prepare("DELETE FROM rota_months WHERE team_id = ?").bind(teamId),
				];
				body.roster.forEach((m, idx) => {
					stmts.push(
						env.DB
							.prepare(
								"INSERT INTO rota_roster (team_id, id, name, location, role, sort_order) VALUES (?, ?, ?, ?, ?, ?)"
							)
							.bind(teamId, m.id, m.name, m.location, m.role, idx)
					);
				});
				for (const [key, rec] of Object.entries(body.months)) {
					stmts.push(
						env.DB
							.prepare(
								"INSERT INTO rota_months (team_id, month_key, year, month_index, is_published, first_published_at, first_published_by, published_at, published_by, updated_at, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
							)
							.bind(
								teamId,
								key,
								rec.year,
								rec.monthIndex,
								rec.isPublished ? 1 : 0,
								rec.firstPublishedAt ?? null,
								rec.firstPublishedBy ?? null,
								rec.publishedAt ?? null,
								rec.publishedBy ?? null,
								nowIso,
								JSON.stringify({...rec,updatedAt:nowIso})
							)
					);
				}
				stmts.push(
					env.DB.prepare("INSERT OR IGNORE INTO rota_month_versions (team_id, month_key, updated_at, saved_by, payload) SELECT team_id, month_key, updated_at, ?, payload FROM rota_months WHERE team_id = ? AND updated_at = ?").bind(sessionUser.name, teamId, nowIso),
					pruneVersions(env.DB, new Date(), teamId),
					buildAuditInsert(env.DB, {
						teamId,
						actor: sessionUser.name,
						actorRole: sessionUser.role,
						monthKey: currentMonthIso(),
						action: `Imported JSON backup (${Object.keys(body.months).length} month(s))`,
						details: ["Restored months " + Object.keys(body.months).sort().join(", "), "Roster size " + body.roster.length],
						category: "other",
						isPostPublish: false,
					})
				);
				await env.DB.batch(stmts);
				return jsonResponse(request, allowedOrigin, { ok: true });
			}

			return errorResponse(request, allowedOrigin, "Not found.", 404);
		} catch (error) {
			if (error instanceof RotaValidationError) return errorResponse(request, allowedOrigin, error.message, 400);
			if (error instanceof ClientError) return errorResponse(request, allowedOrigin, error.message, error.status);
			const message = error instanceof Error ? error.message : String(error);
			console.error(JSON.stringify({ message: "unhandled worker error", path, error: message }));
			return errorResponse(request, allowedOrigin, "Internal server error.", 500);
		}
	},
} satisfies ExportedHandler;
