import assert from "node:assert/strict";
import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tempDir = mkdtempSync(join(tmpdir(), "rota-worker-test-"));
const outFile = join(tempDir, "worker.mjs");

try {
	await build({
		entryPoints: ["src/index.ts"],
		outfile: outFile,
		bundle: true,
		format: "esm",
		target: "es2024",
		external: ["cloudflare:*", "node:*"],
	});

	const mf = new Miniflare({
		modules: true,
		modulesRoot: tempDir,
		scriptPath: outFile,
		compatibilityDate: "2026-08-06",
		compatibilityFlags: ["nodejs_compat"],
		d1Databases: { DB: "rota-gen-test-db" },
		bindings: {
			SESSION_SECRET: "test-only-hmac-secret-32-bytes-minimum",
			ALLOWED_ORIGIN: "https://imdceo1512-lgtm.github.io",
		},
	});

	async function api(path, opts = {}) {
		const headers = { Origin: "https://imdceo1512-lgtm.github.io" };
		if (opts.body !== undefined) headers["Content-Type"] = "application/json";
		if (opts.token) headers["Authorization"] = `Bearer ${opts.token}`;
		const res = await mf.dispatchFetch(`https://example.com${path}`, {
			method: opts.method ?? "GET",
			headers,
			body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
		});
		const data = await res.json();
		return { status: res.status, data, headers: res.headers };
	}

	// 1. Health & CORS
	const health = await api("/api/health");
	assert.equal(health.status, 200);
	assert.equal(health.data.ok, true);
	assert.equal(health.headers.get("Access-Control-Allow-Origin"), "https://imdceo1512-lgtm.github.io");

	// 2. Bootstrap initial roster + published Dec 2026 + draft Jan 2027
	const boot = await api("/api/bootstrap", {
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

	// 3. Viewer sees ONLY published Dec 2026 (Jan 2027 draft hidden), no audit logs, no PINs
	const viewerState = await api("/api/state");
	assert.equal(viewerState.status, 200);
	assert.deepEqual(Object.keys(viewerState.data.months), ["2026-12"]);
	assert.deepEqual(viewerState.data.auditLog, []);
	assert.equal(viewerState.data.accessConfig.admins[0].name, "Sandeep");
	assert.equal(viewerState.data.accessConfig.admins[0].pin, "");

	// 4. Hari requests edit access from another device
	const reqRes = await api("/api/access/request", {
		method: "POST",
		body: { memberId: "m-6", name: "Hari", desiredPin: "hari1234", reason: "Jan updates" },
	});
	assert.equal(reqRes.status, 201);
	assert.ok(reqRes.data.id);

	// 5. Sandeep signs in with default 2026, sees request, and approves Hari
	const sandeepLogin = await api("/api/auth/login", {
		method: "POST",
		body: { name: "Sandeep", pin: "2026" },
	});
	assert.equal(sandeepLogin.status, 200);
	assert.equal(sandeepLogin.data.user.role, "admin");
	const sandeepToken = sandeepLogin.data.token;

	const approveRes = await api("/api/access/approve", {
		method: "POST",
		token: sandeepToken,
		body: { requestId: reqRes.data.id },
	});
	assert.equal(approveRes.status, 200);

	// 6. Hari signs in with his chosen password and sees both Dec and Jan draft
	const hariLogin = await api("/api/auth/login", {
		method: "POST",
		body: { name: "Hari", pin: "hari1234" },
	});
	assert.equal(hariLogin.status, 200);
	assert.equal(hariLogin.data.user.role, "editor");
	const hariToken = hariLogin.data.token;

	const hariState = await api("/api/state", { token: hariToken });
	assert.deepEqual(Object.keys(hariState.data.months).sort(), ["2026-12", "2027-01"]);

	// 7. Approved editor cannot approve/grant/revoke other users (403)
	const forbiddenGrant = await api("/api/access/grant", {
		method: "POST",
		token: hariToken,
		body: { name: "Vaibhav", pin: "vaibhav123" },
	});
	assert.equal(forbiddenGrant.status, 403);

	// 8. Approved editor updates ONLY his own password
	const pwdRes = await api("/api/access/password", {
		method: "POST",
		token: hariToken,
		body: { currentPin: "hari1234", nextPin: "hari5678" },
	});
	assert.equal(pwdRes.status, 200);

	const relogin = await api("/api/auth/login", {
		method: "POST",
		body: { name: "Hari", pin: "hari5678" },
	});
	assert.equal(relogin.status, 200);

	// 9. Editor publishes Jan 2027 + logs FIRST PUBLISH + post-publish manual edit audit
	const pubJan = await api("/api/months/2027-01", {
		method: "PUT",
		token: relogin.data.token,
		body: {
			record: {
				monthKey: "2027-01",
				year: 2027,
				monthIndex: 0,
				isPublished: true,
				publishedBy: "Hari",
				hasGenerated: true,
				grid: {},
			},
			audit: {
				action: "FIRST PUBLISH: Published January 2027 rota (locked)",
				monthKey: "2027-01",
				category: "publish",
				isPostPublish: true,
			},
		},
	});
	assert.equal(pubJan.status, 200);

	const viewerAfterPub = await api("/api/state");
	assert.deepEqual(Object.keys(viewerAfterPub.data.months).sort(), ["2026-12", "2027-01"]);

	// 10. Sandeep revokes Hari -> Hari token immediately gets 401
	const revokeRes = await api("/api/access/revoke", {
		method: "POST",
		token: sandeepToken,
		body: { userId: hariLogin.data.user.id },
	});
	assert.equal(revokeRes.status, 200);

	const revokedCall = await api("/api/roster", {
		method: "PUT",
		token: relogin.data.token,
		body: { roster: [{ id: "m-3", name: "Sandeep", location: "Chennai", role: "SME" }] },
	});
	assert.equal(revokedCall.status, 401);

	await mf.dispose();
	console.log("ALL WORKER + D1 RUNTIME TESTS PASSED");
} finally {
	rmSync(tempDir, { recursive: true, force: true });
}
