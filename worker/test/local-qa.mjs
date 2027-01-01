import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { createServer, preview } from 'vite';
import { createTestWorker } from './create-test-worker.mjs';

const LIVE_API_ORIGIN = 'https://rota-gen-api.imdceo1512.workers.dev';
const LIVE_SITE_ORIGIN = 'https://imdceo1512-lgtm.github.io';

// Each run has a new database, signing key and login. No Cloudflare account is used.
const password = randomBytes(6).toString('base64url');
const bundle = await build({
  entryPoints: ['worker/src/edge.ts'], bundle: true, write: false, format: 'esm',
  target: 'es2024', external: ['cloudflare:*', 'node:*'],
});
const worker = createTestWorker({
  modules: true, script: bundle.outputFiles[0].text,
  compatibilityDate: '2026-12-17', compatibilityFlags: ['nodejs_compat'],
  d1Databases: { DB: 'rota-local-qa' },
  bindings: { SESSION_SECRET: randomUUID(), INITIAL_ADMIN_PASSWORD: password, ALLOWED_ORIGIN: 'http://127.0.0.1' },
});

let server;
async function stop() {
  try { await server?.close(); } finally { await worker.dispose(); }
}

async function callLocalApi(method, path, data, token) {
  const res = await worker.dispatchFetch('http://localhost/api/' + path, {
    method,
    body: data === undefined ? undefined : JSON.stringify(data),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { ok: res.ok, status: res.status, text, json };
}

function prevMonthKey(key) {
  const [y, m] = key.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 2, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

function attachPublicSeedOverride(months, getExtendedMonthDays, weekendWeekViolations, boundaryCarryFromPrevious) {
  const out = {};
  for (const key of Object.keys(months || {}).sort()) {
    const rec = months[key];
    if (!rec || typeof rec !== 'object') continue;
    const days = getExtendedMonthDays(rec.year, rec.monthIndex);
    const prevRec = out[prevMonthKey(key)] || months[prevMonthKey(key)];
    const carry = boundaryCarryFromPrevious(prevRec, rec.year, rec.monthIndex);
    const issues = weekendWeekViolations(rec.grid || {}, days, carry);
    if (issues.some((c) => !c.hasMorning) && !rec.manualSaveOverride?.reason) {
      out[key] = {
        ...rec,
        manualSaveOverride: {
          reason: 'Local QA copy of live schedule',
          acknowledgedAt: rec.updatedAt || new Date().toISOString(),
          acknowledgedBy: rec.publishedBy || 'Local QA',
          creditIssueKeys: [],
          coverageDates: [],
        },
      };
    } else {
      out[key] = rec;
    }
  }
  return out;
}

async function promptLine(label, { masked = false } = {}) {
  process.stdout.write(label);
  const stdin = process.stdin;
  const canRaw = typeof stdin.setRawMode === 'function' && stdin.isTTY;
  if (canRaw) stdin.setRawMode(true);
  stdin.resume();
  return await new Promise((resolve, reject) => {
    let buf = '';
    const cleanup = () => {
      stdin.off('data', onData);
      if (canRaw) {
        try { stdin.setRawMode(false); } catch {}
      }
      stdin.pause();
    };
    const onData = (chunk) => {
      const str = chunk.toString('utf8');
      for (const ch of str) {
        if (ch === '\u0003') {
          cleanup();
          process.stdout.write('\n');
          reject(new Error('Prompt cancelled by user'));
          return;
        }
        if (ch === '\r' || ch === '\n') {
          cleanup();
          process.stdout.write('\n');
          resolve(buf);
          return;
        }
        if (ch === '\u0008' || ch === '\u007f') {
          if (buf.length > 0) {
            buf = buf.slice(0, -1);
            if (canRaw) process.stdout.write('\b \b');
          }
          continue;
        }
        if (ch >= ' ') {
          buf += ch;
          if (canRaw) process.stdout.write(masked ? '*' : ch);
        }
      }
    };
    stdin.on('data', onData);
  });
}

async function obtainReadOnlyLiveToken(userArg) {
  if (process.argv.includes('--public-only')) return null;
  let name = userArg || (process.env.ROTA_LIVE_USER ?? '').trim();
  let pin = (process.env.ROTA_LIVE_PIN ?? '').trim();
  if (!name && process.stdin.isTTY) {
    name = (await promptLine(
      'Optional: sign in read-only to also load live Drafts & Inputs (e.g. Jan 2027).\nLive username (e.g. Sandeep, or press Enter for public-only): '
    )).trim();
  }
  if (!name) return null;
  if (!pin && process.stdin.isTTY) {
    pin = (await promptLine(`Live password for ${name} (hidden): `, { masked: true })).trim();
  }
  if (!pin) throw Error(`Missing password for live user "${name}"`);
  const res = await fetch(LIVE_API_ORIGIN + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: LIVE_SITE_ORIGIN },
    body: JSON.stringify({ name, pin }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.token) {
    throw Error(body?.error || `Live login failed (HTTP ${res.status})`);
  }
  return { name, token: body.token };
}

async function logoutLiveToken(token) {
  if (!token) return;
  try {
    await fetch(LIVE_API_ORIGIN + '/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, Origin: LIVE_SITE_ORIGIN },
    });
  } catch {
    // Best effort cleanup of temporary read-only live session
  }
}

try {
  const api = await worker.ready;
  if (api.hostname !== '127.0.0.1' && api.hostname !== 'localhost') throw Error('Expected a loopback Worker');
  const built = process.argv.includes('--preview');
  const useLive = process.argv.includes('--live');
  const backupArg = process.argv.find((a) => a.startsWith('--backup='));
  const backupPath = backupArg ? backupArg.slice('--backup='.length).trim() : '';
  const userArgVal = (process.argv.find((a) => a.startsWith('--user=')) ?? '').slice('--user='.length).trim();

  const local = { host: '127.0.0.1', proxy: { '/api': { target: api.origin, changeOrigin: true } } };
  server = await createServer({
    server: { ...local, middlewareMode: built },
    define: { 'import.meta.env.VITE_ROTA_API_URL': JSON.stringify('') },
  });
  if (!built) await server.listen();
  const { SEED_ROSTER, createEmptyHolidayMap } = await server.ssrLoadModule('/src/constants.ts');
  const { getExtendedMonthDays, buildWeekendsForMonth } = await server.ssrLoadModule('/src/utils/dateUtils.ts');
  const { generateRota } = await server.ssrLoadModule('/src/engine/scheduler.ts');
  const { boundaryCarryFromPrevious, weekendWeekViolations } = await server.ssrLoadModule('/src/engine/weekendWeekRules.ts');

  const login = await callLocalApi('POST', 'auth/login', { name: 'Sandeep', pin: password });
  const token = login.json?.token;
  if (!login.ok || !token) throw Error('Local test login failed');

  let seedNote = 'Local QA only. Restart to reset the sample data.';
  if (backupPath) {
    const raw = JSON.parse(await readFile(backupPath, 'utf8'));
    const backup = raw?.roster && raw?.months ? raw : raw?.data;
    if (!backup?.roster || !backup?.months) throw Error('Invalid backup JSON file: expected roster and months');
    const months = attachPublicSeedOverride(backup.months, getExtendedMonthDays, weekendWeekViolations, boundaryCarryFromPrevious);
    const imported = await callLocalApi('POST', 'backup/import', { teamId: 'db2-oracle', roster: backup.roster, months }, token);
    if (!imported.ok) throw Error('Local backup seed failed: ' + imported.text);
    seedNote = `Local QA seeded from backup (${backup.roster.length} members, months: ${Object.keys(months).sort().join(', ') || 'none'}). Writes stay local.`;
  } else if (useLive) {
    let liveSession = null;
    try {
      liveSession = await obtainReadOnlyLiveToken(userArgVal);
      const liveHeaders = {
        Origin: LIVE_SITE_ORIGIN,
        ...(liveSession ? { Authorization: 'Bearer ' + liveSession.token } : {}),
      };
      const stateRes = await fetch(LIVE_API_ORIGIN + '/api/state', { headers: liveHeaders });
      if (!stateRes.ok) throw Error('Could not fetch live state: HTTP ' + stateRes.status);
      const base = await stateRes.json();
      const liveTeams = Array.isArray(base.teams) && base.teams.length ? base.teams : [base.activeTeam].filter(Boolean);
      const summaryParts = [];
      for (const team of liveTeams) {
        const teamData = team.id === base.activeTeam?.id
          ? base
          : await (async () => {
              const tr = await fetch(LIVE_API_ORIGIN + '/api/state?team=' + encodeURIComponent(team.id), { headers: liveHeaders });
              if (!tr.ok) throw Error(`Could not fetch live state for team ${team.id}: HTTP ${tr.status}`);
              return tr.json();
            })();
        const teamMeta = teamData.activeTeam || team;
        if (teamMeta.id === 'db2-oracle') {
          const up = await callLocalApi('PUT', 'teams/' + encodeURIComponent(teamMeta.id), {
            name: teamMeta.name,
            locations: teamMeta.locations,
            defaultMorningHeadcount: teamMeta.defaultMorningHeadcount,
            defaultAfternoonHeadcount: teamMeta.defaultAfternoonHeadcount,
            defaultWeekendMode: teamMeta.defaultWeekendMode,
            defaultStandby: teamMeta.defaultStandby,
            makeDefault: true,
          }, token);
          if (!up.ok) throw Error('Local live team update failed: ' + up.text);
        } else {
          const created = await callLocalApi('POST', 'teams', {
            name: teamMeta.name,
            slug: teamMeta.slug || teamMeta.id,
            locations: teamMeta.locations,
            defaultMorningHeadcount: teamMeta.defaultMorningHeadcount,
            defaultAfternoonHeadcount: teamMeta.defaultAfternoonHeadcount,
            defaultWeekendMode: teamMeta.defaultWeekendMode,
            defaultStandby: teamMeta.defaultStandby,
            makeDefault: Boolean(team.isDefault),
          }, token);
          if (!created.ok) throw Error('Local live team creation failed: ' + created.text);
        }
        const roster = Array.isArray(teamData.roster) ? teamData.roster : [];
        const months = attachPublicSeedOverride(
          teamData.months || {},
          getExtendedMonthDays,
          weekendWeekViolations,
          boundaryCarryFromPrevious
        );
        if (roster.length || Object.keys(months).length) {
          const imp = await callLocalApi('POST', 'backup/import?team=' + encodeURIComponent(teamMeta.id), {
            teamId: teamMeta.id,
            roster,
            months,
          }, token);
          if (!imp.ok) throw Error(`Local live import failed for ${teamMeta.id}: ${imp.text}`);
        }
        const monthKeys = Object.keys(months).sort();
        summaryParts.push(`${teamMeta.name}: ${roster.length} members, months [${monthKeys.join(', ') || 'none'}]`);
      }
      seedNote = liveSession
        ? `Local QA seeded from authenticated LIVE snapshot (${summaryParts.join(' | ')}). Temporary live read-only token logged out; all local writes stay offline.`
        : `Local QA seeded from PUBLIC live data (${summaryParts.join(' | ')}). Live unpublished drafts/inputs (like Jan 2027) require signing in or --backup=...; writes stay 100% local.`;
    } finally {
      await logoutLiveToken(liveSession?.token);
    }
  } else {
    const roster = SEED_ROSTER.map((m, i) => ({ ...m, name: 'Test Member ' + (i + 1) }));
    const now = new Date(), year = now.getFullYear(), monthIndex = now.getMonth();
    const monthKey = year + '-' + String(monthIndex + 1).padStart(2, '0');
    const days = getExtendedMonthDays(year, monthIndex);
    const inputs = { holidays: createEmptyHolidayMap(), weekends: buildWeekendsForMonth(year, monthIndex), leaveRequests: [] };
    const { grid, metadata } = generateRota({ ...inputs, roster, days });
    const record = {
      ...inputs, monthKey, year, monthIndex, grid, metadata, rosterSnapshot: roster,
      hasGenerated: true, isPublished: true, publishedBy: 'Local QA',
      publishedAt: now.toISOString(), updatedAt: now.toISOString(),
    };
    const seed = await callLocalApi('POST', 'bootstrap', { roster, months: { [monthKey]: record } }, token);
    if (!seed.ok) throw Error('Local test data could not be loaded');
  }

  if (built) {
    await server.close();
    server = await preview({ preview: local });
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop);
  console.log(seedNote);
  server.printUrls();
  console.log('Test Super Admin · Sandeep · Temporary password ' + password);
} catch (error) {
  await stop();
  throw error;
}
