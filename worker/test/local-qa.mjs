import { randomBytes, randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { createServer, preview } from 'vite';
import { createTestWorker } from './create-test-worker.mjs';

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

try {
  const api = await worker.ready;
  if (api.hostname !== '127.0.0.1' && api.hostname !== 'localhost') throw Error('Expected a loopback Worker');
  const built = process.argv.includes('--preview');
  const local = { host: '127.0.0.1', proxy: { '/api': { target: api.origin, changeOrigin: true } } };
  server = await createServer({
    server: { ...local, middlewareMode: built },
    define: { 'import.meta.env.VITE_ROTA_API_URL': JSON.stringify('') },
  });
  if (!built) await server.listen();
  const { SEED_ROSTER, createEmptyHolidayMap } = await server.ssrLoadModule('/src/constants.ts');
  const { getExtendedMonthDays, buildWeekendsForMonth } = await server.ssrLoadModule('/src/utils/dateUtils.ts');
  const { generateRota } = await server.ssrLoadModule('/src/engine/scheduler.ts');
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
  const post = (path, data, token) => worker.dispatchFetch('http://localhost/api/' + path, {
    method: 'POST', body: JSON.stringify(data),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
  });
  const login = await post('auth/login', { name: 'Sandeep', pin: password });
  const { token } = await login.json();
  if (!login.ok || !token) throw Error('Local test login failed');
  const seed = await post('bootstrap', { roster, months: { [monthKey]: record } }, token);
  if (!seed.ok) throw Error('Local test data could not be loaded');
  await seed.text();
  if (built) {
    await server.close();
    server = await preview({ preview: local });
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop);
  console.log('Local QA only. Restart to reset the sample data.');
  server.printUrls();
  console.log('Test Super Admin · Sandeep · Temporary password ' + password);
} catch (error) {
  await stop();
  throw error;
}
