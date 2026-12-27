import { mkdir, writeFile } from 'node:fs/promises';
const site = 'https://imdceo1512-lgtm.github.io/Rota-Gen/';
const api = 'https://rota-gen-api.imdceo1512.workers.dev';
const results = [];
async function probe(name, url, headers = {}) {
  const start = performance.now();
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000), redirect: 'follow' });
    const body = await res.text();
    const securityHeaders = Object.fromEntries(['strict-transport-security', 'content-security-policy',
      'x-content-type-options', 'x-frame-options', 'referrer-policy', 'cache-control',
      'access-control-allow-origin'].map(k => [k, res.headers.get(k)]));
    const result = { name, status: res.ok ? 'PASS' : 'FAIL', http: res.status, bytes: Buffer.byteLength(body),
      ms: Math.round(performance.now() - start), contentType: res.headers.get('content-type'), securityHeaders };
    results.push(result);
    return body;
  } catch (e) { results.push({ name, status: 'ERROR', error: String(e) }); return ''; }
}
const html = await probe('Published frontend HTML', site);
const assets = [...html.matchAll(/(?:src|href)=["']([^"']+\.(?:js|css)(?:\?[^"']*)?)["']/g)].map(m => new URL(m[1], site).href);
for (const url of assets) await probe('Frontend asset ' + new URL(url).pathname.split('/').pop(), url);
const health = await probe('API health', api + '/api/health', { Origin: 'https://imdceo1512-lgtm.github.io' });
const state = await probe('Anonymous published state', api + '/api/state', { Origin: 'https://imdceo1512-lgtm.github.io' });
try {
  const data = JSON.parse(state);
  const access = data.accessConfig;
  const safe = data.sessionUser == null && Array.isArray(access?.requests) && !access.requests.length &&
    Array.isArray(data.auditLog) && !data.auditLog.length &&
    Array.isArray(access?.admins) && access.admins.every(a => !a.pin && !a.memberId && !a.approvedBy && !a.approvedAt) &&
    Object.values(data.months ?? {}).every(m => m.isPublished === true);
  results.push({name:'Public state excludes private requests, approvals, logs and drafts',
    status:safe?'PASS':'FAIL', expected:'No private records or draft months',
    evidence:{requests:access?.requests?.length,audit:data.auditLog?.length,safe}});
  results.push({ name: 'Anonymous state shape', status: 'INFO', evidence: {
    topLevelKeys: Object.keys(data), monthCount: Object.keys(data.months ?? {}).length,
    allReturnedMonthsPublished: Object.values(data.months ?? {}).every(m => m.isPublished === true),
    rosterCount: data.roster?.length, teamCount: data.teams?.length,
    adminCount: data.accessConfig?.admins?.length, requestCount: data.accessConfig?.requests?.length,
    containsNonemptyPin: (data.accessConfig?.admins ?? []).some(u => Boolean(u.pin)),
    containsNonemptyDesiredPin: (data.accessConfig?.requests ?? []).some(u => Boolean(u.desiredPin)),
  } });
} catch (e) { results.push({ name: 'Anonymous state shape', status: 'ERROR', error: String(e) }); }
await probe('Untrusted origin CORS response', api + '/api/health', { Origin: 'https://untrusted.invalid' });
await mkdir('audit-results', { recursive: true });
await writeFile('audit-results/live.json', JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
for (const r of results) console.log(r.status, r.name, r.http ?? '', r.error ?? '');
if (results.some(r => r.status === 'FAIL' || r.status === 'ERROR')) process.exitCode = 1;
