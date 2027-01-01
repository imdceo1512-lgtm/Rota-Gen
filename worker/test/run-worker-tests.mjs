import assert from "node:assert/strict";
import { scryptSync } from "node:crypto";
import { build } from "esbuild";
import { createTestWorker } from './create-test-worker.mjs';
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tempDir = mkdtempSync(join(tmpdir(), "rota-worker-test-"));
const outFile = join(tempDir, "worker.mjs");

try {
	await build({
		entryPoints: ["src/edge.ts"],
		outfile: outFile,
		bundle: true,
		format: "esm",
		target: "es2024",
		external: ["cloudflare:*", "node:*"],
	});

	// ------------------------------------------------------------
	// SUITE A: Fresh Multi-Team Worker + D1 Runtime Verification
	// ------------------------------------------------------------
	const initialPassword = crypto.randomUUID();
	const mf = createTestWorker({
		modules: true,
		modulesRoot: tempDir,
		scriptPath: outFile,
		compatibilityDate: "2026-12-17",
		compatibilityFlags: ["nodejs_compat"],
		d1Databases: { DB: "rota-gen-test-db" },
		bindings: {
			INITIAL_ADMIN_PASSWORD: initialPassword,
			SESSION_SECRET: "test-only-hmac-secret-32-bytes-minimum",
			ALLOWED_ORIGIN: "https://imdceo1512-lgtm.github.io",
		},
	});

	async function api(targetMf, path, opts = {}) {
		const headers = { Origin: "https://imdceo1512-lgtm.github.io" };
		if (opts.body !== undefined) headers["Content-Type"] = "application/json";
		if (opts.token) headers["Authorization"] = `Bearer ${opts.token}`;
		const res = await targetMf.dispatchFetch(`https://example.com${path}`, {
			method: opts.method ?? "GET",
			headers,
			body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
		});
		const data = await res.json();
		return { status: res.status, data, headers: res.headers };
	}

	// 1. Health & CORS
	const health = await api(mf, "/api/health");
	assert.equal(health.status, 200);
	assert.equal(health.data.ok, true);
	assert.equal(health.headers.get("Access-Control-Allow-Origin"), "https://imdceo1512-lgtm.github.io");

	// 2. Bootstrap initial roster + published Dec 2026 + draft Jan 2027 into default team (db2-oracle)
	const provision = await api(mf, "/api/auth/login", { method: "POST", body: {name:"Sandeep", pin:initialPassword} });
	assert.equal(provision.status, 200);
	const boot = await api(mf, "/api/bootstrap", {
		token: provision.data.token,
		method: "POST",
		body: {
			roster: [
				{ id: "m-3", name: "Sandeep", location: "Chennai", role: "SME" },
				{ id: "m-6", name: "Hari", location: "Chennai", role: "Lead" },
			],
			months: {
				"2026-12": {
					monthKey: "2026-12",
					year: 2026,
					monthIndex: 11,
					isPublished: true,
					publishedBy: "Sandeep",
					firstPublishedBy: "Sandeep",
					hasGenerated: true,
					grid: {},
					holidays: { Chennai: [], Pune: [], Bangalore: [] },
					leaveRequests: [],
					weekends: [],
					metadata: null,
				},
				"2027-01": {
					monthKey: "2027-01",
					year: 2027,
					monthIndex: 0,
					isPublished: false,
					hasGenerated: true,
					grid: {},
					holidays: { Chennai: [], Pune: [], Bangalore: [] },
					leaveRequests: [],
					weekends: [],
					metadata: null,
				},
			},
		},
	});
	assert.equal(boot.status, 200);

	// 3. Viewer sees ONLY published Dec 2026 + public team metadata (no PIN required)
	const viewerState = await api(mf, "/api/state");
	assert.equal(viewerState.status, 200);
	assert.equal(viewerState.data.activeTeam.slug, "db2-oracle");
	assert.deepEqual(Object.keys(viewerState.data.months), ["2026-12"]);
	assert.deepEqual(viewerState.data.auditLog, []);
	assert.equal(viewerState.data.accessConfig.admins[0].name, "Sandeep");
	assert.equal(viewerState.data.accessConfig.admins[0].role, "super_admin");
	assert.equal(viewerState.data.accessConfig.admins[0].pin, "");

	// 4. Hari requests edit access for db2-oracle
	const reqRes = await api(mf, "/api/access/request", {
		method: "POST",
		body: { teamId: "db2-oracle", memberId: "m-6", name: "Hari", desiredPin: "hari1234-fixture", reason: "Jan updates" },
	});
	assert.equal(reqRes.status, 201);
	assert.ok(reqRes.data.id);

	// 5. Sandeep signs in (Super Admin) & approves Hari for db2-oracle
	const sandeepLogin = await api(mf, "/api/auth/login", {
		method: "POST",
		body: { name: "Sandeep", pin: initialPassword },
	});
	assert.equal(sandeepLogin.status, 200);
	assert.equal(sandeepLogin.data.user.role, "super_admin");
	const sandeepToken = sandeepLogin.data.token;

	const approveRes = await api(mf, "/api/access/approve", {
		method: "POST",
		token: sandeepToken,
		body: { teamId: "db2-oracle", requestId: reqRes.data.id },
	});
	assert.equal(approveRes.status, 200);

	// 6. Hari signs in with chosen password & sees both Dec and Jan draft
	const hariLogin = await api(mf, "/api/auth/login", {
		method: "POST",
		body: { name: "Hari", teamId: "db2-oracle", pin: "hari1234-fixture" },
	});
	assert.equal(hariLogin.status, 200);
	assert.equal(hariLogin.data.user.role, "editor");
	const hariToken = hariLogin.data.token;

	const hariState = await api(mf, "/api/state?team=db2-oracle", { token: hariToken });
	assert.deepEqual(Object.keys(hariState.data.months).sort(), ["2026-12", "2027-01"]);

	// 7. Editor cannot grant access or create teams (403)
	const forbiddenGrant = await api(mf, "/api/access/grant", {
		method: "POST",
		token: hariToken,
		body: { teamId: "db2-oracle", name: "Vaibhav", pin: "vaibhav123-fixture" },
	});
	assert.equal(forbiddenGrant.status, 403);

	const forbiddenTeamCreate = await api(mf, "/api/teams", {
		method: "POST",
		token: hariToken,
		body: { name: "Storage Ops", locations: ["Chennai"] },
	});
	assert.equal(forbiddenTeamCreate.status, 403);

	// 8. Editor updates ONLY his own password
	const pwdRes = await api(mf, "/api/access/password", {
		method: "POST",
		token: hariToken,
		body: { currentPin: "hari1234-fixture", nextPin: "hari5678-fixture" },
	});
	assert.equal(pwdRes.status, 200);

	const relogin = await api(mf, "/api/auth/login", {
		method: "POST",
		body: { name: "Hari", teamId: "db2-oracle", pin: "hari5678-fixture" },
	});
	assert.equal(relogin.status, 200);

	// 9. Super Admin creates second team "Middleware Ops" with custom cities & Team Admin Karthik
	const createTeam = await api(mf, "/api/teams", {
		method: "POST",
		token: sandeepToken,
		body: {
			name: "Middleware Ops",
			locations: ["Chennai", "Hyderabad"],
			defaultMorningHeadcount: 3,
			defaultWeekendMode: "normal",
			defaultStandby: false,
			adminName: "Karthik",
			adminPin: "karthik123-fixture",
		},
	});
	assert.equal(createTeam.status, 201);
	assert.equal(createTeam.data.team.slug, "middleware-ops");

	const karthikLogin = await api(mf, "/api/auth/login", {
		method: "POST",
		body: { name: "Karthik", teamId: "middleware-ops", pin: "karthik123-fixture" },
	});
	assert.equal(karthikLogin.status, 200);
	assert.equal(karthikLogin.data.user.role, "admin");
	assert.equal(karthikLogin.data.user.teamId, "middleware-ops");
	const karthikToken = karthikLogin.data.token;

	// Karthik (Team Admin for middleware-ops) can write to middleware-ops, blocked (403) on db2-oracle!
	const karthikSaveOwn = await api(mf, "/api/months/2027-01?team=middleware-ops", {
		method: "PUT",
		token: karthikToken,
		body: {
			teamId: "middleware-ops",
			record: {
				monthKey: "2027-01",
				year: 2027,
				monthIndex: 0,
				isPublished: false,
				hasGenerated: true,
				holidays: {}, weekends: [], leaveRequests: [], metadata: null,
				grid: {},
			},
		},
	});
	assert.equal(karthikSaveOwn.status, 200);

	const karthikBlockedOtherTeam = await api(mf, "/api/months/2027-01?team=db2-oracle", {
		method: "PUT",
		token: karthikToken,
		body: {
			teamId: "db2-oracle",
			record: { monthKey: "2027-01", year: 2027, monthIndex: 0, hasGenerated: true, grid: {} },
		},
	});
	assert.equal(karthikBlockedOtherTeam.status, 403);

	const karthikBlockedTeamCreate = await api(mf, "/api/teams", {
		method: "POST",
		token: karthikToken,
		body: { name: "Unauthorized Team" },
	});
	assert.equal(karthikBlockedTeamCreate.status, 403);

	// Cross-team state check: Karthik viewing db2-oracle sees ONLY published Dec 2026 (not Jan draft)
	const karthikViewDb2 = await api(mf, "/api/state?team=db2-oracle", { token: karthikToken });
	assert.deepEqual(Object.keys(karthikViewDb2.data.months), ["2026-12"]);

	// Viewer on middleware-ops sees NO unpublished Jan draft
	const viewerMw = await api(mf, "/api/state?team=middleware-ops");
	assert.equal(viewerMw.data.teams.length, 2);
	assert.deepEqual(Object.keys(viewerMw.data.months), []);

	// Version access is authenticated and team-scoped. A stale write creates no snapshot.
	const now = new Date();
	const versionDate = [0, -1, 1].map(offset => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1))).find(d => !["2026-12", "2027-01", "2027-03"].includes(d.toISOString().slice(0, 7)));
	const versionMonth = versionDate.toISOString().slice(0, 7);
	const versionRecord = { monthKey: versionMonth, year: versionDate.getUTCFullYear(), monthIndex: versionDate.getUTCMonth(), isPublished: false,
		hasGenerated: false, holidays: {}, weekends: [], leaveRequests: [], metadata: null, grid: {} };
	const firstVersion = await api(mf, "/api/months/" + versionMonth + "?team=db2-oracle", {
		method: "PUT", token: sandeepToken, body: { record: versionRecord },
	});
	assert.equal(firstVersion.status, 200);
	const secondVersion = await api(mf, "/api/months/" + versionMonth + "?team=db2-oracle", {
		method: "PUT", token: sandeepToken, body: { record: versionRecord, expectedUpdatedAt: firstVersion.data.updatedAt },
	});
	assert.equal(secondVersion.status, 200);
	const staleVersion = await api(mf, "/api/months/" + versionMonth + "?team=db2-oracle", {
		method: "PUT", token: sandeepToken, body: { record: versionRecord, expectedUpdatedAt: firstVersion.data.updatedAt },
	});
	assert.equal(staleVersion.status, 409);
	assert.equal((await api(mf, "/api/months/" + versionMonth + "/versions?team=db2-oracle")).status, 401);
	assert.equal((await api(mf, "/api/months/" + versionMonth + "/versions?team=db2-oracle", { token: karthikToken })).status, 403);
	const versionList = await api(mf, "/api/months/" + versionMonth + "/versions?team=db2-oracle", { token: sandeepToken });
	assert.equal(versionList.status, 200);
	assert.equal(versionList.data.versions.length, 2);
	const versionDownload = await api(mf, "/api/months/" + versionMonth + "/versions/" + encodeURIComponent(firstVersion.data.updatedAt) + "?team=db2-oracle", { token: sandeepToken });
	assert.equal(versionDownload.status, 200);
	assert.equal(versionDownload.data.record.updatedAt, firstVersion.data.updatedAt);

	// The API enforces weekend limits even when the client is bypassed.
	const ruleRecord = { monthKey: '2027-03', year: 2027, monthIndex: 2, isPublished: false,
		hasGenerated: true, holidays: {}, weekends: [], leaveRequests: [], metadata: null,
		grid: { 'm-3': { '2027-03-01': 'SLM', '2027-03-06': 'IA' } } };
	const badMorning = await api(mf, '/api/months/2027-03?team=db2-oracle', {
		method: 'PUT', token: sandeepToken, body: { record: ruleRecord },
	});
	assert.equal(badMorning.status, 400);
	ruleRecord.grid['m-3'] = { '2027-03-01': 'SLA', '2027-03-02': 'IAL', '2027-03-06': 'IA' };
	const twoRoles = await api(mf, '/api/months/2027-03?team=db2-oracle', {
		method: 'PUT', token: sandeepToken, body: { record: ruleRecord },
	});
	assert.equal(twoRoles.status, 200);
	ruleRecord.grid['m-3']['2027-03-03'] = 'IA';
	const threeRoles = await api(mf, '/api/months/2027-03?team=db2-oracle', {
		method: 'PUT', token: sandeepToken, body: { record: ruleRecord, expectedUpdatedAt: twoRoles.data.updatedAt },
	});
	assert.equal(threeRoles.status, 400);

  // A forged client roster snapshot cannot hide Morning leadership overrides from review/audit.
  let ruleUpdatedAt = twoRoles.data.updatedAt;
  for (const code of ['SLM', 'IML']) {
    const forged = structuredClone(ruleRecord);
    forged.grid['m-6'] = { '2027-03-01': code };
    forged.rosterSnapshot = [
      { id: 'm-3', name: 'Sandeep', location: 'Chennai', role: 'SME' },
      { id: 'm-6', name: 'Hari', location: 'Chennai', role: 'SME' },
    ];
    const rejectedWithoutReason = await api(mf, '/api/months/2027-03?team=db2-oracle', {
      method: 'PUT', token: sandeepToken,
      body: { record: forged, expectedUpdatedAt: ruleUpdatedAt,
        audit: { action: 'Manual edit', category: 'manual_edit' } },
    });
    assert.equal(rejectedWithoutReason.status, 400, code + ' must still require override approval when using stored roster role');
    const approvedOverride = await api(mf, '/api/months/2027-03?team=db2-oracle', {
      method: 'PUT', token: sandeepToken,
      body: { record: forged, expectedUpdatedAt: ruleUpdatedAt,
        audit: { action: 'Manual edit', category: 'manual_edit' }, manualSaveReason: 'Emergency ' + code + ' override' },
    });
    assert.equal(approvedOverride.status, 200, code + ' manual override should save with audited reason');
    ruleUpdatedAt = approvedOverride.data.updatedAt;
    const stateAfter = await api(mf, '/api/state?team=db2-oracle', { token: sandeepToken });
    assert.ok(stateAfter.data.auditLog.some(a =>
      a.details?.some(d => d.includes('Manual save acknowledged: Emergency ' + code + ' override')) &&
      a.details?.some(d => d.includes('Morning role override:'))
    ), code + ' override must be audited against stored roster');
  }


	// Manual credit and coverage exceptions require an explicit, audited acknowledgement.
	const publishedState = await api(mf, "/api/state?team=db2-oracle", { token: sandeepToken });
	const publishedRecord = structuredClone(publishedState.data.months["2026-12"]);
	publishedRecord.leaveRequests = [{ id: "credit-test", memberId: "m-3", dates: ["2026-12-01"], type: "Redeem Pending CO" }];
	const manualAudit = { action: "Manual edit", monthKey: "2026-12", category: "manual_edit" };
	const manualPut = body => api(mf, "/api/months/2026-12?team=db2-oracle", {
		method: "PUT", token: sandeepToken, body: { record: publishedRecord, expectedUpdatedAt: publishedRecord.updatedAt, audit: manualAudit, ...body },
	});
	publishedRecord.manualSaveOverride = { reason: "forged", acknowledgedAt: new Date().toISOString(),
		acknowledgedBy: "forged", creditIssueKeys: ["forged"], coverageDates: [] };
	assert.equal((await manualPut({})).status, 400);
	assert.equal((await manualPut({ manualSaveReason: "no" })).status, 400);
	const forced = await manualPut({ manualSaveReason: "Approved emergency credit adjustment" });
	assert.equal(forced.status, 200);
	const forcedState = await api(mf, "/api/state?team=db2-oracle", { token: sandeepToken });
	assert.equal(forcedState.data.months["2026-12"].manualSaveOverride.acknowledgedBy, "Sandeep");
	assert.ok(forcedState.data.months["2026-12"].manualSaveOverride.creditIssueKeys.length);
	assert.ok(forcedState.data.auditLog.some(a => a.details?.some(d => d.includes("Approved emergency credit adjustment"))));
	const publicAfterForce = await api(mf, "/api/state?team=db2-oracle");
	assert.equal(publicAfterForce.data.months["2026-12"].manualSaveOverride, undefined);
	assert.equal((await api(mf, "/api/months/2026-12?team=db2-oracle", {
		method: "PUT", token: sandeepToken, body: { record: publishedRecord, expectedUpdatedAt: "stale", audit: manualAudit,
			manualSaveReason: "Approved emergency credit adjustment" },
	})).status, 409);

	// 9b. Generating or publishing a rota with unbacked CO (no prior weekend comp-off or Pending CO) is blocked
	const unbackedGenDraft = {
		monthKey: "2027-05", year: 2027, monthIndex: 4, isPublished: false, hasGenerated: true,
		holidays: {}, weekends: [], leaveRequests: [], metadata: null,
		grid: { "m-3": { "2027-05-05": "CO" } },
	};
	const genBlocked = await api(mf, "/api/months/2027-05?team=db2-oracle", {
		method: "PUT", token: sandeepToken,
		body: { record: unbackedGenDraft, audit: { action: "Generate May", category: "generate" } },
	});
	assert.equal(genBlocked.status, 400);

	// Publishing a draft containing unbacked CO must fail even if saved earlier in draft mode
	const cleanDraft = {
		monthKey: "2027-05", year: 2027, monthIndex: 4, isPublished: false, hasGenerated: true,
		holidays: {}, weekends: [], leaveRequests: [], metadata: null, grid: {},
	};
	const createdMay = await api(mf, "/api/months/2027-05?team=db2-oracle", {
		method: "PUT", token: sandeepToken, body: { record: cleanDraft },
	});
	assert.equal(createdMay.status, 200);
	const draftWithCO = { ...cleanDraft, grid: { "m-3": { "2027-05-05": "CO" } } };
	assert.equal((await api(mf, "/api/months/2027-05?team=db2-oracle", {
		method: "PUT", token: sandeepToken,
		body: { record: draftWithCO, expectedUpdatedAt: createdMay.data.updatedAt, audit: manualAudit },
	})).status, 400);
	const forcedDraftCO = await api(mf, "/api/months/2027-05?team=db2-oracle", {
		method: "PUT", token: sandeepToken,
		body: { record: draftWithCO, expectedUpdatedAt: createdMay.data.updatedAt, audit: manualAudit, manualSaveReason: "Temporary note" },
	});
	assert.equal(forcedDraftCO.status, 200);
	const publishBlocked = await api(mf, "/api/months/2027-05?team=db2-oracle", {
		method: "PUT", token: sandeepToken,
		body: { record: { ...draftWithCO, isPublished: true }, expectedUpdatedAt: forcedDraftCO.data.updatedAt, acknowledgeCoverage: true },
	});
	assert.equal(publishBlocked.status, 400);

	// 10. Revoke Hari -> Hari token immediately gets 401
	const revokeRes = await api(mf, "/api/access/revoke", {
		method: "POST",
		token: sandeepToken,
		body: { teamId: "db2-oracle", userId: hariLogin.data.user.id },
	});
	assert.equal(revokeRes.status, 200);

	const revokedCall = await api(mf, "/api/roster?team=db2-oracle", {
		method: "PUT",
		token: relogin.data.token,
		body: { roster: [{ id: "m-3", name: "Sandeep", location: "Chennai", role: "SME" }] },
	});
	assert.equal(revokedCall.status, 401);

	await mf.dispose();

	// ------------------------------------------------------------
	// SUITE B: Zero-Data-Loss Legacy Single-Team v1 -> v2 Migration
	// ------------------------------------------------------------
	const mfMig = createTestWorker({
		modules: true,
		modulesRoot: tempDir,
		scriptPath: outFile,
		compatibilityDate: "2026-12-17",
		compatibilityFlags: ["nodejs_compat"],
		d1Databases: { DB: "rota-gen-mig-db" },
		bindings: {
			SESSION_SECRET: "test-only-hmac-secret-32-bytes-minimum",
			ALLOWED_ORIGIN: "https://imdceo1512-lgtm.github.io",
		},
	});

	// Pre-populate legacy single-team D1 tables (NO team_id columns)
	const db = await mfMig.getD1Database("DB");
	const makeLegacyHmac = async (pinText) => {
		const salt = "0102030405060708090a0b0c0d0e0f10";
		const key = await crypto.subtle.importKey(
			"raw",
			new TextEncoder().encode("test-only-hmac-secret-32-bytes-minimum"),
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign"]
		);
		const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${salt}:${pinText}`));
		const hex = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
		return `${salt}:${hex}`;
	};
	const legacyPinHash = await makeLegacyHmac("sandeepLive99");
	const legacyShortPinHash = await makeLegacyHmac("2026");
	const legacyP5Hash = await (async () => {
		const saltHex = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
		const salt = Uint8Array.from(saltHex.match(/../g).map((x) => Number.parseInt(x, 16)));
		const key = await crypto.subtle.importKey(
			"raw",
			new TextEncoder().encode("test-only-hmac-secret-32-bytes-minimum"),
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign"]
		);
		const peppered = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("legacyScrypt88"));
		const derived = new Uint8Array(scryptSync(new Uint8Array(peppered), salt, 32, { N: 16_384, r: 8, p: 5 }));
		const hex = Array.from(derived).map((b) => b.toString(16).padStart(2, "0")).join("");
		return `scrypt:16384:8:5:${saltHex}:${hex}`;
	})();

	await db.batch([
		db.prepare("CREATE TABLE rota_app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)"),
		db.prepare("CREATE TABLE rota_roster (id TEXT PRIMARY KEY, name TEXT NOT NULL, location TEXT NOT NULL, role TEXT NOT NULL, sort_order INTEGER NOT NULL)"),
		db.prepare("CREATE TABLE rota_months (month_key TEXT PRIMARY KEY, year INTEGER NOT NULL, month_index INTEGER NOT NULL, is_published INTEGER NOT NULL DEFAULT 0, first_published_at TEXT, first_published_by TEXT, published_at TEXT, published_by TEXT, updated_at TEXT NOT NULL, payload TEXT NOT NULL)"),
		db.prepare("CREATE TABLE rota_users (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, pin_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin', 'editor')), member_id TEXT, approved_by TEXT, approved_at TEXT, created_at TEXT NOT NULL)"),
		db.prepare("CREATE TABLE rota_access_requests (id TEXT PRIMARY KEY, member_id TEXT, name TEXT NOT NULL, desired_pin_hash TEXT NOT NULL, reason TEXT, status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')), requested_at TEXT NOT NULL, reviewed_by TEXT, reviewed_at TEXT)"),
		db.prepare("CREATE TABLE rota_audit_log (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, actor TEXT NOT NULL, actor_role TEXT, month_key TEXT NOT NULL, action TEXT NOT NULL, category TEXT, is_post_publish INTEGER NOT NULL DEFAULT 0, details TEXT)"),
		db.prepare("INSERT INTO rota_roster VALUES ('m-5', 'Vinay', 'Bangalore', 'SME', 0)"),
		db.prepare("INSERT INTO rota_roster VALUES ('m-3', 'Sandeep', 'Chennai', 'SME', 1)"),
		db.prepare("INSERT INTO rota_roster VALUES ('m-6', 'Hari', 'Chennai', 'Lead', 2)"),
		db.prepare(
			"INSERT INTO rota_months VALUES ('2026-12', 2026, 11, 1, '2026-12-25T10:00:00Z', 'Sandeep', '2026-12-26T09:55:53Z', 'Sandeep', '2026-12-26T09:55:53Z', ?)"
		).bind(JSON.stringify({ monthKey: "2026-12", year: 2026, monthIndex: 11, grid: { "m-5": { "2026-12-25": "Weekend" } } })),
		db.prepare(
			"INSERT INTO rota_users VALUES ('admin-sandeep', 'Sandeep', ?, 'admin', 'm-3', 'System', '2026-12-25T00:00:00Z', '2026-12-25T00:00:00Z')"
		).bind(legacyPinHash),
		db.prepare(
			"INSERT INTO rota_users VALUES ('ed-vinay', 'Vinay', ?, 'editor', 'm-5', 'Sandeep', '2026-12-26T00:00:00Z', '2026-12-26T00:00:00Z')"
		).bind(legacyPinHash),
		db.prepare(
			"INSERT INTO rota_users VALUES ('ed-hari', 'Hari', ?, 'editor', 'm-6', 'Sandeep', '2026-12-26T00:00:00Z', '2026-12-26T00:00:00Z')"
		).bind(legacyShortPinHash),
		db.prepare(
			"INSERT INTO rota_users VALUES ('ed-p5', 'LegacyScrypt', ?, 'editor', NULL, 'Sandeep', '2026-12-26T00:00:00Z', '2026-12-26T00:00:00Z')"
		).bind(legacyP5Hash),
		db.prepare(
			"INSERT INTO rota_audit_log VALUES ('au-legacy-1', '2026-12-26T09:55:53Z', 'Sandeep', 'admin', '2026-12', 'Preserved manual edit', 'manual_edit', 1, NULL)"
		),
	]);

	// First request triggers automatic migration to team_id = 'db2-oracle'
	const migViewer = await api(mfMig, "/api/state");
	assert.equal(migViewer.status, 200);
	assert.equal(migViewer.data.activeTeam.id, "db2-oracle");
	assert.equal(migViewer.data.roster.length, 3);
	assert.equal(migViewer.data.months["2026-12"].grid["m-5"]["2026-12-25"], "Weekend");

	// Sandeep logs in with exact preserved password and sees role upgraded to super_admin + audit preserved
	const migLogin = await api(mfMig, "/api/auth/login", {
		method: "POST",
		body: { name: "Sandeep", pin: "sandeepLive99" },
	});
	assert.equal(migLogin.status, 200);
	assert.equal(migLogin.data.user.role, "super_admin");

	// Legacy <8-char PIN user must verify old PIN, upgrade cleanly via 428, and never remain locked out
	const hariWrongShort = await api(mfMig, "/api/auth/login", {
		method: "POST",
		body: { name: "Hari", teamId: "db2-oracle", pin: "9999" },
	});
	assert.equal(hariWrongShort.status, 401);

	const hariNeedsUpgrade = await api(mfMig, "/api/auth/login", {
		method: "POST",
		body: { name: "Hari", teamId: "db2-oracle", pin: "2026" },
	});
	assert.equal(hariNeedsUpgrade.status, 428);
	assert.equal(hariNeedsUpgrade.data.token, undefined);

	const hariTooShortNext = await api(mfMig, "/api/auth/login", {
		method: "POST",
		body: { name: "Hari", teamId: "db2-oracle", pin: "2026", nextPin: "1234567" },
	});
	assert.equal(hariTooShortNext.status, 400);

	const hariUpgraded = await api(mfMig, "/api/auth/login", {
		method: "POST",
		body: { name: "Hari", teamId: "db2-oracle", pin: "2026", nextPin: "hariUpdated88" },
	});
	assert.equal(hariUpgraded.status, 200);
	assert.ok(hariUpgraded.data.token);

	const hariOldRejected = await api(mfMig, "/api/auth/login", {
		method: "POST",
		body: { name: "Hari", teamId: "db2-oracle", pin: "2026" },
	});
	assert.equal(hariOldRejected.status, 401);

	// Existing scrypt p=5 hashes verify without a downgrade.
	const p5Login = await api(mfMig, "/api/auth/login", {
		method: "POST",
		body: { name: "LegacyScrypt", teamId: "db2-oracle", pin: "legacyScrypt88" },
	});
	assert.equal(p5Login.status, 200);
	const p5After = await db.prepare("SELECT pin_hash FROM rota_users WHERE id = 'ed-p5'").first();
	assert.equal(p5After.pin_hash, legacyP5Hash);

	const migAdminState = await api(mfMig, "/api/state", { token: migLogin.data.token });
	assert.equal(migAdminState.data.auditLog.length, 1);
	assert.equal(migAdminState.data.auditLog[0].action, "Preserved manual edit");
	const vinayUser = migAdminState.data.accessConfig.admins.find((u) => u.name === "Vinay");
	assert.equal(vinayUser.role, "editor");
	assert.equal(vinayUser.teamId, "db2-oracle");

	// Edge CORS preflight and rate-limiter (25/5m max; 26th returns 429 without further D1 writes)
	const preflight = await mfMig.dispatchFetch("https://example.com/api/state", {
		method: "OPTIONS",
		headers: { Origin: "https://imdceo1512-lgtm.github.io" },
	});
	assert.equal(preflight.status, 204);
	for (let i = 0; i < 25; i++) {
		const res = await mfMig.dispatchFetch("https://example.com/api/auth/login", {
			method: "POST",
			headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.55" },
			body: JSON.stringify({ name: "Vinay", pin: "bad" }),
		});
		assert.equal(res.status, 401);
	}
	const throttled = await mfMig.dispatchFetch("https://example.com/api/auth/login", {
		method: "POST",
		headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.55" },
		body: JSON.stringify({ name: "Vinay", pin: "bad" }),
	});
	assert.equal(throttled.status, 429);

	await mfMig.dispose();
	console.log("ALL MULTI-TEAM WORKER + MIGRATION TESTS PASSED");
} finally {
	rmSync(tempDir, { recursive: true, force: true });
}
