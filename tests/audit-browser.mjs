import { createServer as createHttpServer } from 'node:http';
import { createServer as createViteServer } from 'vite';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, dirname, basename } from 'node:path';

// Run browsers in separate processes so each gets its own Worker and Vite server.
const selectedBrowser = process.argv.find(a => a.startsWith('--browser='))?.split('=')[1];
if (process.platform === 'win32' && !selectedBrowser) {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  let failed = false;
  for (const label of ['Chrome', 'Edge']) {
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2), '--browser=' + label], { stdio: 'inherit' });
    if (run.status !== 0) failed = true;
  }
  const reports = [];
  for (const label of ['Chrome', 'Edge']) {
    try { reports.push(JSON.parse(await readFile('audit-results/browser-' + label + '.json', 'utf8'))); } catch { failed = true; }
  }
  await writeFile('audit-results/browser.json', JSON.stringify({
    generatedAt: new Date().toISOString(),
    requests: reports.flatMap(r => r.requests),
    results: reports.flatMap(r => r.results),
  }, null, 2));
  process.exit(failed ? 1 : 0);
}

const require = createRequire(import.meta.url);
const api = require(resolve('audit-results/engine-bundle.cjs'));
const roster = api.SEED_ROSTER.map((m, i) => ({ ...m, name: 'Test Member ' + (i + 1) }));
const now = new Date(), year = now.getFullYear(), monthIndex = now.getMonth();
const monthKey = year + '-' + String(monthIndex + 1).padStart(2, '0');
const days = api.getExtendedMonthDays(year, monthIndex);
const weekends = api.buildWeekendsForMonth(year, monthIndex);
const holidays = api.createEmptyHolidayMap();
const generated = api.generateRota({ roster, days, weekends, holidays, leaveRequests: [] });
for (const day of days) generated.grid[roster[0].id][day.iso] = '';
const record = { monthKey, year, monthIndex, morningHeadcount: 2, afternoonHeadcount: 4, holidays, weekends, leaveRequests: [], grid: generated.grid,
  metadata: generated.metadata, hasGenerated: true, isPublished: true, rosterSnapshot: roster,
  updatedAt: now.toISOString(), publishedAt: now.toISOString(), publishedBy: 'Test Admin with a very long publisher name for mobile layout' };
const workerRequire = createRequire(resolve('worker/package.json'));
import { createTestWorker } from '../worker/test/create-test-worker.mjs';
const { build } = workerRequire('esbuild');
const workerScript = (await build({ entryPoints: ['worker/src/edge.ts'], bundle: true, write: false,
  format: 'esm', external: ['cloudflare:*','node:*'], target: 'es2024' })).outputFiles[0].text;
let mf, db, activeRequests = 0, fixtureClosing = false;
const next = new Date(year, monthIndex+1,1);
const key = next.getFullYear() + '-' + String(next.getMonth()+1).padStart(2,'0');
const fixturePassword = crypto.randomUUID();
async function startFixture(label) {
  requests.push({browser:label});
  mf = createTestWorker({ modules:true, script:workerScript, compatibilityDate:'2026-12-17',
    compatibilityFlags:['nodejs_compat'], d1Databases:{ DB:'rota-e2e-'+label },
    bindings:{ INITIAL_ADMIN_PASSWORD:fixturePassword, SESSION_SECRET:crypto.randomUUID(), ALLOWED_ORIGIN:'http://127.0.0.1' } });
  const login = await mf.dispatchFetch('http://localhost/api/auth/login', {method:'POST',
    headers:{'Content-Type':'application/json'}, body:JSON.stringify({name:'Sandeep',pin:fixturePassword})});
  const loginText = await login.text();
  let loginBody;
  try { loginBody = JSON.parse(loginText); }
  catch { throw Error('Local login fixture returned ' + login.status + ': ' + loginText.slice(0, 160)); }
  const {token} = loginBody;
  const seed = await mf.dispatchFetch('http://localhost/api/bootstrap', { method:'POST',
    headers:{'Content-Type':'application/json', Authorization:'Bearer '+token}, body:JSON.stringify({roster,months:{[monthKey]:record}}) });
  if (!seed.ok) throw Error('Local fixture setup failed');
  await seed.text();
  const secondTeam = await mf.dispatchFetch('http://localhost/api/teams', {method:'POST',
    headers:{'Content-Type':'application/json', Authorization:'Bearer '+token},
    body:JSON.stringify({name:'Sybase Operations',slug:'sybase',locations:['Chennai','Bangalore','Pune']})});
  if (!secondTeam.ok) throw Error('Local second team fixture setup failed: '+secondTeam.status);
  await secondTeam.text();
  db = await mf.getD1Database('DB');

}
const requests = [];
let simulateConflict = false;
const mock = createHttpServer(async (req, res) => {
  if (fixtureClosing) { res.writeHead(503); res.end(); return; }
  activeRequests++;
  try {
    const headers = {};
    for (const name of ['origin','content-type','authorization']) if (req.headers[name]) headers[name]=req.headers[name];
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    if (simulateConflict && req.method === 'PUT' && req.url.startsWith('/api/months/')) {
      simulateConflict = false;
      res.writeHead(409, {'Access-Control-Allow-Origin':headers.origin, 'Content-Type':'application/json'});
      res.end(JSON.stringify({error:'Test conflict'}));
      return;
    }
    const out = await mf.dispatchFetch('http://localhost'+req.url, {method:req.method, headers,
      body:chunks.length ? Buffer.concat(chunks) : undefined });
    requests.push({method:req.method,path:req.url.split('?')[0],status:out.status});
    res.writeHead(out.status,Object.fromEntries([...out.headers].filter(([h])=>/^(access-|content-type|cache-control)/.test(h))));
    res.end(await out.text());
  } catch(e) { if (!res.headersSent) res.writeHead(502); res.end(); if (!fixtureClosing) console.error(String(e)); }
  finally { activeRequests--; }
});
await new Promise(r => mock.listen(0, '127.0.0.1', r));
const apiUrl = 'http://127.0.0.1:' + mock.address().port;
const vite = await createViteServer({ server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, define: {
  'import.meta.env.VITE_ROTA_API_URL': JSON.stringify(apiUrl),
} });
await vite.listen();
const site = 'http://127.0.0.1:' + vite.httpServer.address().port + '/';
await mkdir('audit-results', { recursive: true });
const results = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
class CDP {
  constructor(url) {
    this.ws = new WebSocket(url); this.id = 0; this.pending = new Map(); this.events = [];
    this.ready = new Promise((r, j) => { this.ws.onopen = r; this.ws.onerror = j; });
    this.ws.onmessage = e => {
      const msg = JSON.parse(e.data);
      if (msg.id) { const p = this.pending.get(msg.id); if (p) { this.pending.delete(msg.id); clearTimeout(p.timer); msg.error ? p.reject(Error(msg.error.message)) : p.resolve(msg.result); } }
      else {
        this.events.push(msg);
        if(msg.method === 'Fetch.requestPaused'){
          const {request,requestId}=msg.params;
          const read=['GET','HEAD','OPTIONS'].includes(request.method);
          void this.call(read?'Fetch.continueRequest':'Fetch.failRequest',read?{requestId}:{requestId,errorReason:'BlockedByClient'}).catch(()=>{});
        }
        if (msg.method === 'Page.javascriptDialogOpening') void this.call('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
      }
    };
  }
  async call(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(Error('CDP timeout ' + method)); }, method === 'Page.navigate' ? 60000 : 15000);
      this.pending.set(id, { resolve, reject, timer }); this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const v = await this.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (v.exceptionDetails) throw Error(v.exceptionDetails.text);
    return v.result.value;
  }
}
async function check(name, fn) {
  try { results.push({ name, status: 'PASS', evidence: await fn() }); }
  catch (e) { results.push({ name, status: 'FAIL', error: String(e) }); }
}
async function browserRun(label, exe) {
  const profile = await mkdtemp(resolve(tmpdir(), 'rota-audit-browser-'));
  const child = spawn(exe, ['--headless=new', '--disable-gpu', '--disable-crash-reporter', '--disable-breakpad', '--disable-background-networking',
    '--disable-extensions', '--disable-sync', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let page;
  try {
    let stderr = '', port;
    child.stderr.on('data', data => { stderr = (stderr + String(data)).slice(-1200); });
    for (let i = 0; i < 120; i++) {
      try { port = (await readFile(resolve(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0]; } catch {}
      if (port) break;
      await sleep(250);
    }
    if (!port) throw Error('Browser startup timeout: ' + stderr);
    const tabResponse = await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' });
    const tabText = await tabResponse.text();
    let tab;
    try { tab = JSON.parse(tabText); }
    catch { throw Error('Browser DevTools could not create a tab (' + tabResponse.status + '): ' + tabText.slice(0, 180)); }
    page = new CDP(tab.webSocketDebuggerUrl);
    await page.call('Page.enable'); await page.call('Runtime.enable'); await page.call('Log.enable');
    await page.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.call('Page.navigate', { url: site });
    for (let i = 0; i < 60; i++) { await sleep(500); if (await page.eval("document.readyState === 'complete' && document.body.innerText.includes('Test Member')")) break; }
    await sleep(1500);
    await check(label + ' desktop render', async () => {
      const info = await page.eval("({title:document.title,text:document.body.innerText.slice(0,2500),buttons:[...document.querySelectorAll('button')].filter(e=>e.getClientRects().length).slice(0,80).map(e=>({text:e.innerText.trim(),title:e.title,aria:e.getAttribute('aria-label')}))})");
      if (!info.text.includes('Rota') && !info.text.includes('rota')) throw Error('Rota content absent: ' + info.text.slice(0, 150));
      if (!info.text.includes('Test Member')) throw Error('Synthetic D1 data missing');
      return {title:info.title,version:await page.eval('navigator.userAgent'),buttons:info.buttons.length};
    });
    for (const [width, height] of [[320,700],[360,800],[390,844],[412,915],[768,1024],[1024,768],[1440,900],[1920,1080]]) {
      await check(label + ' viewport ' + width + 'x' + height, async () => {
        await page.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
        await sleep(500);
        const v = await page.eval("({width:innerWidth,doc:document.documentElement.scrollWidth,body:document.body.scrollWidth,buttons:[...document.querySelectorAll('button')].filter(e=>e.getClientRects().length).length,overflowContainers:[...document.querySelectorAll('*')].filter(e=>e.clientWidth>0&&e.scrollWidth>e.clientWidth+5&&getComputedStyle(e).overflowX!=='visible').length})");
        v.badge = await page.eval("(()=>{const b=[...document.querySelectorAll('span')].find(e=>e.textContent.trim().startsWith('Published · Test Admin')); if(!b)return null;return {right:Math.round(b.getBoundingClientRect().right),containerRight:Math.round(b.parentElement.parentElement.getBoundingClientRect().right),client:document.documentElement.clientWidth}})()");
        v.sticky = await page.eval(`(()=>{const c=document.querySelector('.rota-scroll');const heads=[...c.querySelectorAll('thead tr:first-child th')].slice(0,3);return {padding:parseFloat(getComputedStyle(c).scrollPaddingLeft),width:heads.reduce((n,e)=>n+(getComputedStyle(e).position==='sticky'?e.getBoundingClientRect().width:0),0)}})()`);
        if(!v.sticky.width || Math.abs(v.sticky.padding-v.sticky.width)>1)throw Error('Sticky column width mismatch '+JSON.stringify(v.sticky));
        if (width === 320 || width === 390 || width === 1440) {
          const shot = await page.call('Page.captureScreenshot', { format: 'png' });
          await writeFile('audit-results/' + label + '-' + width + '.png', Buffer.from(shot.data, 'base64'));
        }
        if (!v.badge || v.doc > width + 2 || v.badge.right > width+1) throw Error('Overflow ' + JSON.stringify(v));
        return v;
      });
    }
    await check(label + ' viewer at 200 percent text', async () => {
      await page.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      try {
        await sleep(300);
        const layout = await page.eval(`(() => {
          document.documentElement.style.fontSize = '200%';
          return { width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth };
        })()`);
        if (layout.scroll > layout.width + 1) throw Error('Text reflow ' + JSON.stringify(layout));
        return layout;
      } finally {
        await page.eval("document.documentElement.style.fontSize = ''");
      }
    });
    await page.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(500);
    const waitFor = async (predicate, description) => {
      for (let i=0; i<120; i++) { const result=await predicate(); if (result) return result; await sleep(250); }
      throw Error('Timed out waiting for '+description);
    };
    const click = async label => {
      const found = await page.eval("(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.getClientRects().length && !e.disabled && e.innerText.trim()===" + JSON.stringify(label) + ");if(!b)return false;b.focus();b.click();return true})()");
      if (!found) throw Error('Button not found: ' + label);
      await sleep(600);
    };
    await check(label + ' day cards and grid navigation', async () => {
      await click('Day Cards');
      const cards = await page.eval("document.body.innerText.includes('Test Member')");
      await click('Grid');
      const grid = await page.eval("document.body.innerText.includes('MEMBER')");
      if (!cards || !grid) throw Error('View content missing');
      return { cards, grid };
    });
    await check(label + ' blank shift badge contrast', async () => {
      await click('Day Cards');
      const badges = await page.eval(`(()=>{
        const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
        const rgb=c=>{ctx.fillStyle=c;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data].slice(0,3)};
        const lum=xs=>{const v=xs.map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return v[0]*.2126+v[1]*.7152+v[2]*.0722};
        return [...document.querySelectorAll('span')].filter(e=>e.textContent.trim()==='Blank'&&e.parentElement?.classList.contains('inline-flex')).map(e=>{
          const a=lum(rgb(getComputedStyle(e).color)),b=lum(rgb(getComputedStyle(e.parentElement).backgroundColor));
          return +((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(3);
        });
      })()`);
      await click('Grid');
      const low=badges.filter(r=>r<4.5);
      if(!badges.length||low.length)throw Error(JSON.stringify({count:badges.length,low}));
      return {count:badges.length,min:Math.min(...badges)};
    });
    await check(label + ' rules navigation', async () => {
      await click('Rota Rules');
      await click('Hide Rules'); await click('Grid');
      return 'Rules opened and grid restored';
    });
    await check(label + ' month navigation', async () => {
      const before = await page.eval('document.body.innerText.slice(0,300)');
      await page.eval("document.querySelector('[aria-label=\"Next Month\"]').click()");
      await sleep(700);
      const after = await page.eval('document.body.innerText.slice(0,300)');
      await page.eval("document.querySelector('[aria-label=\"Previous Month\"]').click()");
      await sleep(700);
      if (before === after) throw Error('Month label did not change');
      return 'Next and previous month controls responded';
    });
    await check(label + ' mobile legend toggle', async () => {
      await page.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await sleep(500); await click('Show All'); await click('Hide');
      await page.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      return 'Legend expanded and collapsed';
    });
    await check(label + ' accessible button names', async () => {
      const missing = await page.eval("[...document.querySelectorAll('button')].filter(e=>e.getClientRects().length && !e.innerText.trim() && !e.getAttribute('aria-label') && !e.title).map(e=>e.outerHTML.slice(0,180))");
      if (missing.length) throw Error('Unnamed visible buttons: ' + JSON.stringify(missing));
      return 'All visible buttons have text, aria-label or title';
    });
    await check(label+' viewer legend contrast',async()=>{
      const pairs=await page.eval(`(()=>{
        const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
        function col(c){ctx.fillStyle='white';ctx.fillRect(0,0,1,1);ctx.fillStyle=c;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data].slice(0,3)}
        function lum(rgb){const v=rgb.map(x=>x/255).map(x=>x<=0.04045?x/12.92:((x+.055)/1.055)**2.4);return v[0]*.2126+v[1]*.7152+v[2]*.0722}
        return [...document.querySelectorAll('div[title] > span')].filter(e=>e.classList.contains('leading-tight')&&e.getClientRects().length).map(e=>{
          const s=getComputedStyle(e),fg=col(s.color),bg=col(s.backgroundColor),a=lum(fg),b=lum(bg);return {label:e.innerText,fg,bg,ratio:+((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(3)}
        })
      })()`);
      await writeFile('audit-results/'+label+'-contrast.json',JSON.stringify(pairs,null,2));
      const low=pairs.filter(p=>p.ratio<4.5);if(pairs.length!==17||low.length)throw Error(JSON.stringify({count:pairs.length,low}));
      return {count:pairs.length,min:Math.min(...pairs.map(p=>p.ratio))};
    });
    await check(label + ' login dialog opens and closes', async () => {
      const found = await page.eval("(()=>{let b=[...document.querySelectorAll('button')].find(e=>e.getClientRects().length&&/login|sign in|admin/i.test(e.innerText+' '+e.title+' '+e.getAttribute('aria-label'))); if(!b)return false;b.focus();b.click();return true})()");
      if (!found) throw Error('Login button not found');
      await sleep(400);
      const dialog = await page.eval("({text:document.body.innerText.slice(-2200),inputs:[...document.querySelectorAll('input')].filter(e=>e.getClientRects().length).map(e=>({type:e.type,placeholder:e.placeholder,aria:e.getAttribute('aria-label')})),active:document.activeElement?.tagName})");
      if (!dialog.inputs.length) throw Error('No visible login inputs');
      await check(label+' rota login identity and password reuse guidance',async()=>{
        const v=await page.eval(`(()=>{const user=document.querySelector('#login-user'),password=document.querySelector('#login-password'),hint=document.querySelector('#rota-signin-guidance');return {username:{name:user?.name,autocomplete:user?.autocomplete,label:!!user?.labels.length},password:{name:password?.name,autocomplete:password?.autocomplete,label:!!password?.labels.length,described:password?.getAttribute('aria-describedby')?.split(/\\s+/).includes(hint?.id)},guidance:hint?.innerText}})()`);
        if(v.username.name!=='username'||v.username.autocomplete!=='username'||!v.username.label||
          v.password.name!=='password'||v.password.autocomplete!=='current-password'||!v.password.label||!v.password.described||
          !/hosted on GitHub Pages/i.test(v.guidance)||!/separately from GitHub and Google/i.test(v.guidance)||
          !/unique password/i.test(v.guidance)||!/another site/i.test(v.guidance))throw Error(JSON.stringify(v));
        return v;
      });
      await check(label+' login form labels and dialog semantics',async()=>{
        const v=await page.eval(`(()=>{const form=document.querySelector('input[type=password]').form;return {dialog:!!form.closest('dialog,[role=dialog]'),controls:[...form.querySelectorAll('input,select')].map(e=>({type:e.type,labels:e.labels.length,aria:!!e.getAttribute('aria-label')||!!e.getAttribute('aria-labelledby')}))}})()`);
        if(!v.dialog||v.controls.some(x=>!x.labels&&!x.aria))throw Error(JSON.stringify(v));
        const wraps=await page.eval(`(()=>{const el=document.querySelector('[role=dialog]');const items=[...el.querySelectorAll('input:enabled, select:enabled, textarea:enabled, button:enabled, a[href], [tabindex="0"]')].filter(e=>e.getClientRects().length);let first=items[0],last=items.at(-1);last.focus();last.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));const forward=document.activeElement===first;first.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true}));return {forward,back:document.activeElement===last}})()`);
        if(!wraps.forward||!wraps.back)throw Error('Focus left dialog');
        return {...v,wraps};
      });
      await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
      await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
      await sleep(300);
      const closed = await page.eval("!document.querySelector('input[placeholder=\"Enter password / PIN\"]')");
      if (!closed) {
        await page.eval("document.querySelector('button[aria-label=Close]').click()");
        await sleep(300);
        throw Error('Escape did not close login dialog; Close button used to recover');
      }
      const focusReturned=await page.eval("document.activeElement?.innerText?.includes('Login / Request Access')");
      if(!focusReturned)throw Error('Login focus was not restored');
      return { inputs: dialog.inputs, closed, initialFocus: dialog.active,focusReturned };
    });
    await check(label+' submit edit access request',async()=>{
      await click('Login / Request Access');await click('Request Edit Access');
      const identity=await page.eval("(()=>{const password=document.querySelector('#request-account-password'),hint=document.querySelector('#request-password-guidance');return {name:password?.name,autocomplete:password?.autocomplete,described:password?.getAttribute('aria-describedby')===hint?.id,text:hint?.innerText}})()");
      if(identity.name!=='new-password'||identity.autocomplete!=='new-password'||!identity.described||!identity.text.includes('unique password'))throw Error(JSON.stringify(identity));
      await page.eval("document.querySelector('input[placeholder=\"Create your login password\"]').focus()");
      await page.call('Input.insertText',{text:crypto.randomUUID()});
      await page.eval("document.querySelector('input[placeholder=\"Create your login password\"]').form.requestSubmit()");
      for(let i=0;i<40 && !requests.some(r=>r.method==='POST'&&r.path==='/api/access/request');i++)await sleep(100);
      await sleep(900);
      const row=await db.prepare("SELECT status FROM rota_access_requests LIMIT 1").first();
      await page.eval("[...document.querySelectorAll('button')].find(b=>b.innerText.startsWith('Login (')).click()");
      await sleep(300); await click('Stay in Viewer Mode');
      const status=requests.filter(r=>r.path==='/api/access/request'&&r.method==='POST').at(-1)?.status;
      if(row?.status!=='pending'||status!==201)throw Error('Request failed ' + status);return {...identity,...row,statusCode:status};
    });
    await check(label + ' local login validation and success', async () => {
      await click('Login / Request Access');
      const enter = async value => {
        await page.eval("(()=>{const e=document.querySelector('input[placeholder=\"Enter password / PIN\"]');e.focus();e.select();return true})()");
        await page.call('Input.insertText', { text: value });
      };
      await enter('wrong-test'); await click('Sign In');
      const rejected = await waitFor(() => page.eval("document.body.innerText.includes('Incorrect password')"), 'rejected login');
      await enter(fixturePassword); await click('Sign In');
      for(let i=0;i<60;i++){await sleep(150);if(await page.eval("document.body.innerText.includes('Team Manager') && document.body.innerText.includes('Export .xlsx')"))break}
      const signedIn = await page.eval("!document.querySelector('input[placeholder=\"Enter password / PIN\"]') && document.body.innerText.includes('Team Manager')");
      if (!rejected || !signedIn) {
        throw Error('Login result ' + JSON.stringify({ rejected, signedIn }));
      }
      // Check clipping inside overflow-hidden panels as well as whole-page overflow.
      const managerWidths = [];
      try {
        for (const width of [320, 360, 390, 412, 672, 768, 1280]) {
          await page.call('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: width < 600 });
          await sleep(250);
          const layout = await page.eval(`(() => {
            const root = document.documentElement;
            const controls = [...document.querySelectorAll('section button, section [title^="Published"]')]
              .filter(el => el.getClientRects().length && (el.title.startsWith('Published')
                || el.innerText.trim() === 'Export .xlsx' || el.innerText.trim() === 'CSV'));
            const clipped = controls.some(el => {
              const box = el.getBoundingClientRect();
              const panel = el.closest('section').getBoundingClientRect();
              return box.left < panel.left - 1 || box.right > panel.right + 1;
            });
            return { viewport: window.innerWidth, width: root.clientWidth, page: root.scrollWidth, controls: controls.length, clipped };
          })()`);
          if (layout.viewport !== width || layout.page > layout.width + 1 || layout.controls < 3 || layout.clipped) {
            throw Error('Signed-in mobile layout ' + JSON.stringify(layout));
          }
          managerWidths.push(width);
        }
      } finally {
        await page.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      }
      await check(label + ' editor at 200 percent text', async () => {
        await page.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        try {
          await sleep(300);
          const layout = await page.eval(`(() => {
            document.documentElement.style.fontSize = '200%';
            return { width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth };
          })()`);
          if (layout.scroll > layout.width + 1) throw Error('Text reflow ' + JSON.stringify(layout));
          return layout;
        } finally {
          await page.eval("document.documentElement.style.fontSize = ''");
          await page.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
        }
      });
      return { rejected, signedIn, managerWidths };
    });
    const checkInputList = async (published) => {
      const visible = await page.eval("!!document.querySelector('#rota-inputs')");
      if (!visible) {
        await page.eval("[...document.querySelectorAll('button')].find(b=>b.innerText.includes('Show Inputs')).click()");
        await sleep(250);
      }
      const state = await page.eval(`(() => {
        const list = document.querySelector('section#rota-inputs');
        return {
          list: !!list,
          controls: list?.querySelectorAll('input, select, button, textarea, form, [contenteditable]').length,
          headcountFields: document.querySelectorAll('select[aria-label$="Headcount"]').length,
          headings: list?.querySelectorAll('h3').length,
          coverage: list?.innerText.includes('Weekdays') && list.innerText.includes('Standby'),
          canEditInputs: [...document.querySelectorAll('button')].some(b=>b.innerText.trim()==='Edit Inputs')
        };
      })()`);
      if(!state.list || state.controls!==0 || state.headcountFields!==0 || state.headings!==3 ||
         !state.coverage || state.canEditInputs!==!published) throw Error(JSON.stringify(state));
      return state;
    };
    await check(label+' published inputs are a plain list',()=>checkInputList(true));
    await check(label+' approve pending request',async()=>{
      await page.eval("[...document.querySelectorAll('button')].find(b=>b.innerText.includes('Super Admin')).click()");
      await sleep(400); await click('Approve');
      const row=await waitFor(async () => { const r=await db.prepare("SELECT status FROM rota_access_requests LIMIT 1").first(); return r?.status==='approved' ? r : false; }, 'access approval');
      const n=await waitFor(async () => { const r=await db.prepare("SELECT COUNT(*) AS n FROM rota_users WHERE role='editor'").first(); return r?.n===1 ? r : false; }, 'approved editor account');
      await page.eval("document.querySelector('[aria-label=Close]').click()");
      if(row?.status!=='approved'||n.n!==1)throw Error(JSON.stringify({row,n}));return {status:row.status,editors:n.n};
    });
    for(const name of ['Manage Teams','Team Manager'])await check(label+' '+name+' dialog',async()=>{
      await page.eval("[...document.querySelectorAll('button')].find(b=>b.innerText.includes("+JSON.stringify(name)+")).click()");
      let button = false;
      for(let i=0;i<20;i++){
        await sleep(150);
        button = await page.eval("(()=>{const b=document.querySelector('button[aria-label=\"Close modal\"]');if(!b)return false;b.click();return true})()");
        if(button) break;
      }
      if(!button)throw Error('No close control');return 'Opened and closed';
    });
    await check(label+' Manage Teams mobile layout and scrolling',async()=>{
      await page.eval("[...document.querySelectorAll('button')].find(b=>b.innerText.includes('Manage Teams')).click()");
      for(let i=0;i<20;i++){
        if(await page.eval("!!document.querySelector('[aria-labelledby=\"manage-teams-title\"]')"))break;
        await sleep(150);
      }
      const layouts=[];
      try {
        const focus=await page.eval(`(()=>{
          const dialog=document.querySelector('[aria-labelledby="manage-teams-title"]');
          const items=[...dialog.querySelectorAll('input:enabled,select:enabled,button:enabled')].filter(e=>e.getClientRects().length);
          const initial=dialog.contains(document.activeElement);
          dialog.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true}));
          const back=document.activeElement===items.at(-1);
          items.at(-1).dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));
          return {initial,back,forward:document.activeElement===items[0]};
        })()`);
        if(!focus.initial||!focus.back||!focus.forward)throw Error('Dialog focus failed '+JSON.stringify(focus));
        for(const width of [320,390,768,1440]){
          await page.call('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:width<600});
          await sleep(350);
          const v=await page.eval(`(()=>{
            const dialog=document.querySelector('[aria-labelledby="manage-teams-title"]');
            const cards=[...dialog.querySelectorAll('[data-team-card-layout]')];
            const box=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width}};
            const body=dialog.querySelector('.overflow-y-auto');
            const form=dialog.querySelector('form'); form.scrollIntoView({block:'end'});
            return {width:innerWidth,dialog:box(dialog),scrollable:body.scrollHeight>body.clientHeight,scrolled:body.scrollTop>0,
              cards:cards.map(c=>({layout:box(c),details:box(c.querySelector('[data-team-details]')),actions:box(c.querySelector('[data-team-actions]'))}))};
          })()`);
          if(v.cards.length!==2||v.dialog.right>width+1||v.cards.some(c=>c.details.width<Math.min(180,c.layout.width-2)||c.actions.right>c.layout.right+1||
            (width<768&&c.actions.top<c.details.bottom-1))||(width<600&&(!v.scrollable||!v.scrolled)))throw Error(JSON.stringify(v));
          layouts.push({width,scrollable:v.scrollable,scrolled:v.scrolled,detailWidths:v.cards.map(c=>Math.round(c.details.width))});
        }
        for(const index of [0,1]){
          await page.eval(` [...document.querySelectorAll('[data-team-actions]')][${index}].querySelectorAll('button').forEach(b=>{if(b.innerText.trim()==='Edit')b.click()}) `);
          await sleep(300);
          const editing=await page.eval("[...document.querySelectorAll('[aria-labelledby=manage-teams-title] button')].some(b=>b.innerText.trim()==='Save')");
          if(!editing)throw Error('Team edit form unavailable for card '+index);
          await page.eval("[...document.querySelectorAll('[aria-labelledby=manage-teams-title] button')].find(b=>b.innerText.trim()==='Cancel').click()");
          await sleep(200);
        }
        return {layouts,focus,editedAndCancelled:2};
      } finally {
        await page.eval("document.querySelector('[aria-label=\"Close modal\"]')?.click()");
        await page.call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
      }
    });
    await page.eval("document.querySelector('[aria-label=\"Next Month\"]').click()");
    await sleep(900);
    const readMonth=async()=>JSON.parse((await db.prepare('SELECT payload FROM rota_months WHERE month_key=?').bind(key).first())?.payload||'{}');
    const setFormValue=async(selector,value)=>{
      await page.eval("(()=>{const e=document.querySelector("+JSON.stringify(selector)+");Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,"+JSON.stringify(value)+");e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()");
      await sleep(200);
    };
    const saveManual = async () => {
      await click('Save Changes');
      if (await page.eval("!!document.querySelector('#manual-save-reason')")) {
        await setFormValue('#manual-save-reason','Automated test of acknowledged coverage exception');
        await click('Approve & Force save');
      }
    };
    await check(label+' draft opens as a list until Edit Inputs',async()=>{
      const state=await checkInputList(false);
      await click('Edit Inputs');
      if(!await page.eval("!!document.querySelector('fieldset#rota-inputs input[type=date]:enabled')"))throw Error('Draft input form missing');
      return state;
    });
    await check(label+' all cities holiday and removal',async()=>{
      await setFormValue('fieldset input[type=date]',key+'-11');
      const countHolidays = async () => Object.values((await readMonth()).holidays || {}).filter(x => x.includes(key+'-11')).length;
      const waitForCount = async expected => {
        let count;
        for (let i=0; i<80; i++) { count=await countHolidays(); if (count===expected) return count; await sleep(250); }
        throw Error('Holiday save timed out: expected '+expected+', got '+count);
      };
      await page.eval("document.querySelector('button[title^=\"Add holiday to all\"]').click()");
      const h=await waitForCount(3);
      await page.eval("document.querySelector('button[title=\"Remove holiday\"]').click()");
      const after=await waitForCount(2);
      if(h!==3||after!==2)throw Error(JSON.stringify({h,after}));return {added:h,remaining:after};
    });
    await check(label+' leave create edit remove',async()=>{
      await setFormValue('fieldset form input[type=date]',key+'-13');
      await page.eval("document.querySelector('fieldset form').requestSubmit()");
      const initial=await waitFor(async()=>{const d=(await readMonth()).leaveRequests[0]?.dates[0];return d===key+'-13'?d:false;},'leave create save');
      await click('Done editing inputs');
      await checkInputList(false);
      const savedList=await page.eval("document.querySelector('#rota-inputs').innerText");
      if(!savedList.includes('Test Member')||!savedList.includes('CL')||!savedList.includes('13')||!savedList.includes('11'))throw Error('Saved leave or holiday missing from list');
      await click('Edit Inputs');
      await waitFor(async()=>await page.eval("Boolean(document.querySelector('button[title=\"Edit request\"]'))"),'edit request button');
      await page.eval("document.querySelector('button[title=\"Edit request\"]').click()");await sleep(300);
      await setFormValue('fieldset form input[type=date]',key+'-14');
      await page.eval("document.querySelector('fieldset form').requestSubmit()");
      const edited=await waitFor(async()=>{const d=(await readMonth()).leaveRequests[0]?.dates[0];return d===key+'-14'?d:false;},'leave edit save');
      await page.eval("document.querySelector('button[title=\"Remove request\"]').click()");
      const removed=await waitFor(async()=>{const len=(await readMonth()).leaveRequests.length;return len===0?{remaining:0}:false;},'leave remove save');
      const remaining=removed.remaining;
      if(initial!==key+'-13'||edited!==key+'-14'||remaining!==0)throw Error(JSON.stringify({initial,edited,remaining}));
      return {initial,edited,remaining};
    });
    await check(label + ' generate and publish local draft', async () => {
      await click('Generate Rota');
      const draft = await waitFor(async () => {
        const hasBtn = await page.eval("[...document.querySelectorAll('button')].some(b=>b.getClientRects().length&&b.innerText.includes('Final Publish'))");
        const row = await db.prepare('SELECT is_published, payload FROM rota_months WHERE month_key=?').bind(key).first();
        const entries = await db.prepare('SELECT category FROM rota_audit_log WHERE month_key=? ORDER BY timestamp').bind(key).all();
        const payload = row ? JSON.parse(row.payload || '{}') : null;
        return hasBtn && row?.is_published === 0 && Object.keys(payload?.grid || {}).length === roster.length && entries.results.some(x => x.category === 'generate')
          ? row : false;
      }, 'generate draft save');
      const publicBefore = await (await mf.dispatchFetch('http://localhost/api/state')).json();
      await click('Final Publish');
      const savedResult = await waitFor(async () => {
        const pub = await page.eval("document.body.innerText.includes('Return to draft')");
        const row = await db.prepare('SELECT is_published, payload FROM rota_months WHERE month_key=?').bind(key).first();
        const entries = await db.prepare('SELECT category FROM rota_audit_log WHERE month_key=? ORDER BY timestamp').bind(key).all();
        return pub && row?.is_published === 1 && entries.results.some(x => x.category === 'publish')
          ? { pub, row, entries } : false;
      }, 'final publish save');
      const published = savedResult.pub;
      const saved = savedResult.row;
      const entries = savedResult.entries;
      const visible = await (await mf.dispatchFetch('http://localhost/api/state')).json();
      const verified={key,published,draft:draft?.is_published,hiddenBefore:!publicBefore.months[key],stored:saved?.is_published,
        viewerMatches:JSON.stringify(visible.months[key]?.grid)===JSON.stringify(JSON.parse(saved?.payload||'{}').grid),rows:Object.keys(visible.months[key]?.grid||{}).length,audit:entries.results.map(x=>x.category)};
      if(!published||verified.stored!==1||verified.draft!==0||!verified.hiddenBefore||!verified.viewerMatches||verified.rows!==roster.length||!verified.audit.includes('publish')) throw Error(JSON.stringify(verified));
      return verified;
    });
    await check(label+' publishing replaces input forms with the list',()=>checkInputList(true));
    await check(label+' manual edit exposes inputs, persists changes, and locks them on exit',async()=>{
      await click('Manual Edit');
      const before=await readMonth();
      const fields=await page.eval(`(()=>{
        const root=document.querySelector('fieldset#rota-inputs');
        return {form:!!root,morning:!!root?.querySelector('select[aria-label="Weekday Morning Headcount"]:enabled'),holiday:!!root?.querySelector('input[aria-label="Holiday for Chennai"]:enabled')};
      })()`);
      if(!fields.form||!fields.morning||!fields.holiday)throw Error(JSON.stringify(fields));
      const nextMorning=before.morningHeadcount===6?5:before.morningHeadcount+1;
      await setFormValue('select[aria-label="Weekday Morning Headcount"]',String(nextMorning));
      const changed=await waitFor(async () => { const r=await readMonth(); return r.morningHeadcount===nextMorning ? r : false; }, 'morning input save');
      const audit=await db.prepare("SELECT category,is_post_publish AS post,action,details FROM rota_audit_log WHERE month_key=? AND category='manual_edit' ORDER BY timestamp DESC LIMIT 1").bind(key).first();
      if(changed.morningHeadcount!==nextMorning||!changed.isPublished||audit?.post!==1||!audit.details?.includes(`Morning staffing · ${before.morningHeadcount} → ${nextMorning}`)){
        throw Error(JSON.stringify({fields,changed:changed.morningHeadcount,audit}));
      }
      await setFormValue('select[aria-label="Weekday Morning Headcount"]',String(before.morningHeadcount));
      const restored=await waitFor(async () => { const r=await readMonth(); return r.morningHeadcount===before.morningHeadcount ? r : false; }, 'restored morning input');
      if(restored.morningHeadcount!==before.morningHeadcount||!restored.isPublished)throw Error('Input test did not restore the fixture');
      await click('Cancel');
      const closed=await page.eval("!!document.querySelector('section#rota-inputs')&&!document.querySelector('fieldset#rota-inputs')");
      if(!closed)throw Error('Published input form remained editable after Manual Edit ended');
      return {fields,changed:nextMorning,restored:restored.morningHeadcount,audit:{category:audit.category,post:audit.post},closed};
    });
    await check(label+' select and apply individual rota cells',async()=>{
      await click('Manual Edit');
      await click('Grid');
      await click('Select multiple cells');
      if(await page.eval("document.body.innerText.includes('Weekday shortcut') || document.body.innerText.includes('Bulk weekday shift edit')"))throw Error('Obsolete weekday shortcut is visible');
      const gridCells=await page.eval(`(()=>{const first=document.querySelector('td.cursor-pointer');const cells=[...document.querySelectorAll('td[data-rota-member]')].filter(e=>{if(e===first||e.dataset.rotaDate===${JSON.stringify(key+'-11')})return false;const d=new Date(e.dataset.rotaDate).getUTCDay();const txt=e.innerText.trim();return d!==0&&d!==6&&txt!=='CO'&&txt!=='Weekend';});return [cells[0],cells[1]].map(e=>{e.click();return {memberId:e.dataset.rotaMember,dateIso:e.dataset.rotaDate}})})()`);
      if(gridCells.length!==2)throw Error('Grid selection missing');
      await sleep(250);
      const pressed=await page.eval("document.querySelectorAll('td[data-rota-member][aria-pressed=true]').length");
      if(pressed!==2)throw Error('Grid selection not marked');
      await click('Day Cards');
      const cardCell=await page.eval(`(()=>{const e=[...document.querySelectorAll('button[data-rota-member]')].find(b=>b.dataset.rotaMember!==${JSON.stringify(gridCells[0].memberId)});if(!e)return null;e.click();return {memberId:e.dataset.rotaMember,dateIso:e.dataset.rotaDate}})()`);
      if(!cardCell)throw Error('Day card selection missing');
      await sleep(250);
      const count=await page.eval("document.body.innerText.includes('3 cells selected')");
      if(!count)throw Error('Selection did not persist between views');
      await setFormValue('select[aria-label="Bulk shift code"]','SL');
      await click('Apply to selected cells');
      await click('Exit selection');
      const beforeSave=await readMonth();
      await saveManual();
      const saved=await waitFor(async()=>{const r=await readMonth();return r.updatedAt!==beforeSave.updatedAt?r:false;},'bulk select manual save');
      const selected=[...gridCells,cardCell];
      if(selected.some(c=>saved.grid[c.memberId]?.[c.dateIso]!=='SL'))throw Error('Selected cells were not saved');
      await click('Manual Edit'); await click('Select multiple cells');
      await page.eval("document.querySelector('button[data-rota-member]').click()");
      await setFormValue('select[aria-label="Bulk shift code"]','CL');
      await click('Apply to selected cells'); await click('Cancel'); await sleep(300);
      const after=await readMonth();
      if(JSON.stringify(saved.grid)!==JSON.stringify(after.grid))throw Error('Cancel persisted bulk edits');
      await click('Grid');
      return {gridCells:2,cardCells:1,saved:true,cancelPreserved:true};
    });
    await check(label+' save a published cell and read audit',async()=>{
      await click('Manual Edit');
      const old=await readMonth();
      await page.eval("document.querySelector('td.cursor-pointer').click()");await sleep(300);
      await page.eval("document.querySelector('button[title=\"Sick Leave\"]').click()");await sleep(300);
      await saveManual();
      const rec=await waitFor(async()=>{const r=await readMonth();return r.updatedAt!==old.updatedAt?r:false;},'published cell manual save');
      const changed=Object.keys(rec.grid).flatMap(id=>Object.keys(rec.grid[id]).filter(d=>rec.grid[id][d]!==old.grid[id][d]).map(d=>rec.grid[id][d]));
      const audit=await db.prepare("SELECT is_post_publish AS post, actor_role, details FROM rota_audit_log WHERE category='manual_edit' AND month_key=? ORDER BY timestamp DESC LIMIT 1").bind(key).first();
      if(changed.join()!=='SL'||audit?.post!==1||audit.actor_role!=='super_admin'||!audit.details?.includes('→ SL')||!rec.isPublished)throw Error(JSON.stringify({changed,audit}));
      return {changed,audit};
    });
    await check(label+' all affected dates remain available for review after a large bulk edit',async()=>{
      const before=await readMonth();
      await click('Manual Edit'); await click('Grid'); await click('Select multiple cells');
      const dates=await page.eval(`(()=>{
        const cells=[...document.querySelectorAll('td[data-rota-member]')].filter(e=>e.innerText.trim()==='SLM').slice(0,13);
        return cells.map(e=>{e.click();return e.dataset.rotaDate});
      })()`);
      if(new Set(dates).size!==13)throw Error('Expected 13 distinct weekday SLM cells');
      await setFormValue('select[aria-label="Bulk shift code"]','SL');
      await click('Apply to selected cells'); await click('Exit selection'); await click('Save Changes');
      const warnings=await page.eval(`(()=>{
        const list=document.querySelector('[aria-label="Manual save issues"]');
        if(!list)return null;
        list.focus();list.scrollTop=list.scrollHeight;
        return {focused:document.activeElement===list,scrolled:list.scrollTop>0,
          lines:[...list.querySelectorAll('li')].map(e=>e.innerText)};
      })()`);
      await click('Review edits'); await click('Cancel');
      const after=await readMonth();
      if(before.updatedAt!==after.updatedAt||JSON.stringify(before.grid)!==JSON.stringify(after.grid))
        throw Error('Review and cancel persisted a bulk edit');
      if(!warnings?.focused||!warnings.scrolled||dates.some(d=>!warnings.lines.some(s=>s.includes(d)&&s.includes('missing SLM'))))
        throw Error('Some changed dates or Morning warnings are inaccessible');
      return {dates:dates.length,scrolled:warnings.scrolled,cancelPreserved:true};
    });
    await check(label+' missing SLA and IAL require review without reducing headcount',async()=>{
      const before=await readMonth();
      for(const role of ['SLA','IAL']){
        await click('Manual Edit'); await click('Grid'); await click('Select multiple cells');
        const picked=await page.eval(`(()=>{
          const cell=[...document.querySelectorAll('td[data-rota-member]')].find(e=>
            e.innerText.trim()===${JSON.stringify(role)} && ![0,6].includes(new Date(e.dataset.rotaDate).getUTCDay()));
          if(!cell)return null;
          cell.click(); return cell.dataset.rotaDate;
        })()`);
        if(!picked)throw Error('Missing '+role+' fixture');
        await setFormValue('select[aria-label="Bulk shift code"]','IA');
        await click('Apply to selected cells'); await click('Exit selection'); await click('Save Changes');
        const dialog=await page.eval("document.querySelector('#manual-save-reason')?.closest('[role=dialog]')?.innerText");
        if(!dialog?.includes('missing '+role)||!dialog.includes(picked))throw Error('Missing dated '+role+' review');
        await click('Review edits'); await click('Cancel');
      }
      if((await readMonth()).updatedAt!==before.updatedAt)throw Error('Review wrote to the rota');
      return {reviewed:['SLA','IAL'],cancelPreserved:true};
    });
    await check(label+' critical manual edit requires an audited reason',async()=>{
      await click('Manual Edit'); await click('Grid');
      const selected=await page.eval(`(()=>{const e=[...document.querySelectorAll('td.cursor-pointer')].find(e=>e.innerText.trim()==='SLM'&&e.dataset.rotaDate!==${JSON.stringify(key+'-11')});if(!e)return false;e.click();return true})()`);
      if(!selected)throw Error('No SLM cell available for test');
      await sleep(300);
      await page.eval("document.querySelector('button[title=\"Sick Leave\"]').click()");
      await sleep(300); await click('Save Changes');
      const dialog=await page.eval("({title:document.querySelector('#manual-save-title')?.innerText, reason:!!document.querySelector('#manual-save-reason'), disabled:[...document.querySelectorAll('button')].find(b=>b.innerText.includes('Force save'))?.disabled})");
      if(!dialog.reason||!dialog.disabled||dialog.title?.includes('blocked'))throw Error(JSON.stringify(dialog));
      if(!await page.eval("document.querySelector('#manual-save-title').closest('[role=dialog]').innerText.includes('missing SLM')"))
        throw Error('The force-save dialog must name the missing SLM role');
      await setFormValue('#manual-save-reason','Emergency test coverage adjustment');
      await click('Approve & Force save');
      const saved=await waitFor(async () => { const r=await readMonth(); return r.manualSaveOverride?.reason==='Emergency test coverage adjustment' ? r : false; }, 'force save persistence');
      const audit=await db.prepare("SELECT details FROM rota_audit_log WHERE month_key=? AND category='manual_edit' ORDER BY timestamp DESC LIMIT 1").bind(key).first();
      if(saved.manualSaveOverride?.reason!=='Emergency test coverage adjustment'||!audit?.details?.includes('Emergency test coverage adjustment'))throw Error(JSON.stringify({override:saved.manualSaveOverride,audit}));
      return {reasonRecorded:true,forceRequired:true};
    });
    // Select against the saved grid. A displayed Weekend placeholder alone does not prove active duty.
    const editWeekdayCell = async (record, kind, code) => {
      const cells = await page.eval(`[...document.querySelectorAll('td[data-rota-member]')].map(e=>({member:e.dataset.rotaMember,date:e.dataset.rotaDate}))`);
      const target = cells.find(({member,date}) => {
        const row=record.grid[member], dow=new Date(date).getUTCDay();
        if(!row||dow===0||dow===6)return false;
        const hasWeekend=[6,7].some(day=>api.isActiveWorkingShift(row[api.addDaysIso(date,day-dow)]??''));
        if(kind==='mid')return !hasWeekend && roster.find(m=>m.id===member)?.role==='Mid' && api.isActiveWorkingShift(row[date]??'');
        return hasWeekend && row[date]==='Weekend' && dow===4;
      });
      if(!target)throw Error('No eligible test cell for '+kind);
      const selector='td[data-rota-member="'+target.member+'"][data-rota-date="'+target.date+'"]';
      await page.eval('document.querySelector('+JSON.stringify(selector)+').click()');
      await waitFor(()=>page.eval(`(()=>{const btn=[...document.querySelectorAll('button[title]')].find(b=>b.innerText.trim()===${JSON.stringify(code)} && b.parentElement.parentElement.innerText.includes('Close (Esc)'));if(!btn)return false;btn.click();return true})()`),'shift picker '+code);
      await waitFor(()=>page.eval(`document.querySelector(${JSON.stringify(selector)})?.innerText.trim()===${JSON.stringify(code)}`),'changed cell '+code);
      await click('Save Changes');
      return target;
    };
    await check(label+' weekend mornings cannot be approved and leave the database unchanged',async()=>{
      const before=await readMonth();
      await click('Manual Edit'); await click('Grid');
      const {date}=await editWeekdayCell(before,'weekend','SLM');
      const dialog=await page.eval(`(()=>{const el=document.querySelector('#manual-save-title')?.closest('[role=dialog]');return {text:el?.textContent,force:!!el?.querySelector('textarea,button[type=submit]')}})()`);
      if(dialog.text)await click('Review edits');
      if(await page.eval("!!document.querySelector('td[data-rota-member]')"))await click('Cancel');
      if(dialog.force||!dialog.text?.includes(date)||!dialog.text?.includes('cannot work weekday mornings'))throw Error(JSON.stringify({date,dialog}));
      const after=await readMonth();
      if(JSON.stringify(after)!==JSON.stringify(before))throw Error('Blocked save persisted a change');
      return {date,unchanged:true};
    });
    await check(label+' manual exceptions require approval and persist the exact cell and audit event',async()=>{
      await click('Manual Edit'); await click('Grid');
      const wkCell=await editWeekdayCell(await readMonth(),'weekend','IA');
      const wkDialog=await page.eval("({reason:!!document.querySelector('#manual-save-reason'), disabled:document.querySelector('#manual-save-title')?.closest('[role=dialog]')?.querySelector('button[type=submit]')?.disabled, issues:document.querySelector('[aria-label=\"Manual save issues\"]')?.innerText||''})");
      if(!wkDialog.reason||!wkDialog.disabled||!wkDialog.issues.includes('Thursday')||!wkDialog.issues.includes(wkCell.date))throw Error(JSON.stringify(wkDialog));
      await setFormValue('#manual-save-reason','Emergency Thursday afternoon coverage');
      await click('Approve & Force save');
      await waitFor(async () => { const r=await readMonth(); return r.manualSaveOverride?.reason==='Emergency Thursday afternoon coverage' && r.grid?.[wkCell.member]?.[wkCell.date]==='IA'; }, 'Thursday override save');
      const wkAudit=await db.prepare("SELECT details FROM rota_audit_log WHERE month_key=? AND category='manual_edit' ORDER BY timestamp DESC LIMIT 1").bind(key).first();
      if(!wkAudit?.details?.includes('Weekend weekday-role override:'))throw Error(JSON.stringify({wkAudit}));
      // Also test Mid member assigned SLM (Morning role eligibility override)
      await click('Manual Edit'); await click('Grid');
      const midCell=await editWeekdayCell(await readMonth(),'mid','SLM');
      const midDialog=await page.eval("({reason:!!document.querySelector('#manual-save-reason'), issues:document.querySelector('[aria-label=\"Manual save issues\"]')?.innerText||''})");
      if(!midDialog.reason||!midDialog.issues.includes('SLM requires an SME role'))throw Error(JSON.stringify(midDialog));
      await setFormValue('#manual-save-reason','Emergency SME absence SLM override');
      await click('Approve & Force save');
      const midSaved=await waitFor(async () => { const r=await readMonth(); return r.manualSaveOverride?.reason==='Emergency SME absence SLM override' && r.grid?.[midCell.member]?.[midCell.date]==='SLM' ? r : false; }, 'morning role override save');
      const midAudit=await db.prepare("SELECT details FROM rota_audit_log WHERE month_key=? AND category='manual_edit' ORDER BY timestamp DESC LIMIT 1").bind(key).first();
      if(!midSaved||!midAudit?.details?.includes('Morning role override:'))throw Error(JSON.stringify({midAudit}));
      return {weekendOverride:true,morningRoleOverride:true};
    });
    await check(label+' fairness and audit',async()=>{
      await page.eval("[...document.querySelectorAll('button')].find(b=>b.innerText.startsWith('Fairness')).click()");
      await sleep(400); await click('All earlier months + this month'); await click('History & Audit');
      let log = false;
      for (let i=0;i<30;i++) {
        log = await page.eval("document.body.innerText.includes('FIRST PUBLISH')");
        if (log) break;
        await sleep(200);
      }
      await click('Rota View'); if(!log)throw Error('Publish entry missing from history'); return {log};
    });
    await check(label+' emergency return to draft',async()=>{
      await click('Return to draft');
      for (const [name,value] of [['reason','Local calendar test'],['pin',fixturePassword]]) {
        await page.eval("document.querySelector('#emergency-unpublish-"+name+"').focus()");
        await page.call('Input.insertText',{text:value});
      }
      await page.eval("document.querySelector('#emergency-unpublish-pin').closest('form').requestSubmit()");
      const row=await waitFor(async () => {
        const r=await db.prepare('SELECT is_published,first_published_at FROM rota_months WHERE month_key=?').bind(key).first();
        return r?.is_published===0 ? r : false;
      }, 'return to draft persistence');
      const visible=await (await mf.dispatchFetch('http://localhost/api/state')).json();
      const checks={hidden:!visible.months[key],draft:row?.is_published===0,firstPublicationRetained:!!row?.first_published_at};
      if(Object.values(checks).includes(false))throw Error(JSON.stringify(checks)); return checks;
    });
    await check(label+' confirmed return to draft opens input editing',async()=>{
      const open=await waitFor(() => page.eval("!!document.querySelector('fieldset#rota-inputs input[type=date]:enabled') && !!document.querySelector('select[aria-label$=Headcount]:enabled')"), 'draft input controls');
      if(!open)throw Error('Draft controls missing');
      await click('Done editing inputs');
      return checkInputList(false);
    });
    await check(label+' conflict recovery and reload',async()=>{
      simulateConflict=true;
      let stage='publish';
      try {
        await click('Final Publish');await sleep(1100);
        stage='check conflict notice';
        const warning=await page.eval("document.body.innerText.includes('Download recovery copy') && document.body.innerText.includes('Another session')");
        stage='read draft state';
        const saved=await db.prepare('SELECT is_published FROM rota_months WHERE month_key=?').bind(key).first();
        if(!warning||saved?.is_published!==0)throw Error('No recovery copy or draft changed');
        stage='reload server version';
        await click('Reload from cloud'); await sleep(1200);
        stage='check reloaded draft';
        const reloaded=await page.eval("document.body.innerText.includes('Final Publish')&&!document.body.innerText.includes('Download recovery copy')");
        if(!reloaded)throw Error('Draft was not reloaded');
        return {simulated:409,warning,draft:saved.is_published===0,reloaded};
      } catch(error) {
        throw Error(stage+': '+String(error));
      } finally { simulateConflict=false; }
    });
    await check(label+' version history restore reverts saved draft',async()=>{
      if (!await page.eval("!!document.querySelector('#rota-inputs')")) {
        await page.eval("[...document.querySelectorAll('button')].find(b=>b.innerText.includes('Show Inputs'))?.click()");
        await sleep(250);
      }
      if (!await page.eval("!!document.querySelector('select[aria-label=\"Weekday Morning Headcount\"]:enabled')")) {
        await click('Edit Inputs');
      }
      const beforeChange = await readMonth();
      const targetHeadcount = beforeChange.morningHeadcount === 6 ? 5 : beforeChange.morningHeadcount + 1;
      await setFormValue('select[aria-label="Weekday Morning Headcount"]', String(targetHeadcount));
      await sleep(1000);
      const afterEdit = await readMonth();
      if (afterEdit.morningHeadcount !== targetHeadcount) throw Error('Draft edit before restore check failed');
      await click('History & Audit');
      const rowOpened = await page.eval("(()=>{const row=[...document.querySelectorAll('tbody tr')].find(tr=>tr.innerText.includes('Active'));const btn=[...row?.querySelectorAll('button')||[]].find(b=>b.innerText.trim()==='Versions');if(!btn)return false;btn.click();return true;})()");
      if(!rowOpened)throw Error('Versions button missing for active month');
      for(let i=0;i<20;i++){
        if(await page.eval("[...document.querySelectorAll('button')].some(b=>b.innerText.trim()==='Restore'&&!b.disabled)"))break;
        await sleep(200);
      }
      const hasRestore = await page.eval("[...document.querySelectorAll('button')].some(b=>b.innerText.trim()==='Restore'&&!b.disabled)");
      if(!hasRestore)throw Error('No enabled Restore button for older saved version');
      await page.eval("[...document.querySelectorAll('button')].find(b=>b.innerText.trim()==='Restore'&&!b.disabled).click()");
      for(let i=0;i<25;i++){
        if(await page.eval("document.body.innerText.includes('Restored "+key+" from saved version')"))break;
        await sleep(250);
      }
      const afterRestore = await readMonth();
      const latestAudit = await db.prepare("SELECT timestamp, action, details FROM rota_audit_log WHERE month_key=? ORDER BY timestamp DESC LIMIT 1").bind(key).first();
      await click('Rota View');
      if(afterRestore.morningHeadcount!==beforeChange.morningHeadcount || afterRestore.updatedAt===afterEdit.updatedAt || !latestAudit?.details?.includes('Morning staffing'))throw Error(JSON.stringify({expected:beforeChange.morningHeadcount,got:afterRestore.morningHeadcount,latestAudit}));
      return {restored:true,revertedMorningHeadcount:afterRestore.morningHeadcount,action:latestAudit.action};
    });
    await check(label+' version restore rejects a team switch during download', async () => {
      await click('History & Audit');
      const opened = await page.eval("(()=>{const row=[...document.querySelectorAll('tbody tr')].find(tr=>tr.innerText.includes('Active'));const b=[...row?.querySelectorAll('button')||[]].find(x=>x.innerText.trim()==='Versions');if(!b)return false;b.click();return true})()");
      if (!opened) throw Error('Versions button missing');
      for (let i=0;i<30;i++) {
        if (await page.eval("[...document.querySelectorAll('button')].some(b=>b.innerText.trim()==='Restore'&&!b.disabled)")) break;
        await sleep(200);
      }
      await page.eval(`(() => {
        window.__originalFetch = window.fetch;
        window.fetch = (...args) => {
          if (String(args[0]).includes('/versions/')) return new Promise(resolve => {
            window.__releaseVersionFetch = () => resolve(window.__originalFetch.apply(window, args));
          });
          return window.__originalFetch.apply(window, args);
        };
      })()`);
      try {
        const clicked = await page.eval("(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.innerText.trim()==='Restore'&&!b.disabled);if(!b)return false;b.click();return true})()");
        if (!clicked) throw Error('Restore button missing');
        for (let i=0;i<30;i++) {
          if (await page.eval("typeof window.__releaseVersionFetch==='function'")) break;
          await sleep(100);
        }
        if (!await page.eval("typeof window.__releaseVersionFetch==='function'")) throw Error('Version request was not held');
        await page.eval("document.querySelector('button[title=\"Switch Team Rota\"]').click()");
        await sleep(300);
        const switched = await page.eval("(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.innerText.includes('Sybase Operations'));if(!b)return false;b.click();return true})()");
        if (!switched) throw Error('Second team not found');
        await sleep(600);
        const writes = requests.filter(r=>r.method==='PUT'&&r.path.startsWith('/api/months/')).length;
        const marker = page.events.length;
        await page.eval("window.__releaseVersionFetch();window.fetch=window.__originalFetch");
        for (let i=0;i<40;i++) {
          if (page.events.slice(marker).some(e=>e.method==='Page.javascriptDialogOpening'&&e.params.message.includes('team changed'))) break;
          await sleep(150);
        }
        const blocked = page.events.slice(marker).some(e=>e.method==='Page.javascriptDialogOpening'&&e.params.message.includes('team changed'));
        const after = requests.filter(r=>r.method==='PUT'&&r.path.startsWith('/api/months/')).length;
        if (!blocked || after!==writes) throw Error(JSON.stringify({blocked,writes,after}));
        return {blocked,additionalWrites:after-writes};
      } finally {
        await page.eval("if(window.__releaseVersionFetch)window.__releaseVersionFetch();if(window.__originalFetch)window.fetch=window.__originalFetch;delete window.__releaseVersionFetch;delete window.__originalFetch");
      }
    });
    results.push({ name: label + ' runtime exceptions', status: 'INFO', evidence: page.events.filter(e => e.method === 'Runtime.exceptionThrown').map(e => e.params.exceptionDetails.text) });
    if(process.argv.includes('--live-viewer')) await check(label+' live viewer read only',async()=>{
      await page.call('Fetch.enable',{patterns:[{urlPattern:'*'}]});
      await page.call('Network.enable');
      const marker=page.events.length;
      await page.call('Page.navigate',{url:'https://imdceo1512-lgtm.github.io/Rota-Gen/'});
      await sleep(3500);
      for(let i=0;i<24;i++){if(await page.eval("location.hostname==='imdceo1512-lgtm.github.io'&&(document.body.innerText.includes('Live Sync')||document.body.innerText.includes('Last synced at'))"))break;await sleep(500)}
      const v=await page.eval("({viewer:document.body.innerText.includes('Published rotas only'),synced:(document.body.innerText.includes('Live Sync')||document.body.innerText.includes('Last synced at')),grid:!!document.querySelector('table'),login:document.body.innerText.includes('Login / Request Access')})");
      v.state=page.events.slice(marker).filter(e=>e.method==='Network.responseReceived'&&e.params.response.url.includes('/api/state')).map(e=>e.params.response.status);
      v.errors=page.events.slice(marker).filter(e=>e.method==='Runtime.exceptionThrown').length;
      if(!v.viewer||!v.synced||!v.state.includes(200)||v.errors)throw Error(JSON.stringify(v));
      await click('Day Cards');await click('Grid');await click('Rota Rules');await click('Hide Rules');
      return {...v,views:'Day Cards, Grid, Rules'};
    });
  } finally {
    if (page) { try { page.ws.send(JSON.stringify({ id: 999999, method: 'Browser.close' })); } catch {} await sleep(500); page.ws.close(); }
    if (!child.killed) child.kill();
    if (dirname(profile) === resolve(tmpdir()) && basename(profile).startsWith('rota-audit-browser-')) {
      await sleep(500); try { await rm(profile, { recursive: true, force: true, maxRetries: 2 }); } catch {}
    }
  }
}
try {
  for (const [label, exe] of [
    ...(process.platform==='win32' ? [
      ['Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe'],
      ['Edge', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'],
    ] : [['Chrome',process.env.CHROME_BIN || 'google-chrome']]),
  ].filter(([label]) => !selectedBrowser || label === selectedBrowser)) {
    try { await startFixture(label); await browserRun(label, exe); } catch (e) { results.push({ name: label + ' browser run', status: 'FAIL', error: String(e) }); }
    finally { fixtureClosing = true; for (let i=0; activeRequests && i<50; i++) await sleep(100); if (mf) await mf.dispose(); }
  }
} finally {
  await vite.close(); await new Promise(r => mock.close(r));
  await writeFile('audit-results/browser-' + (selectedBrowser ?? 'Chrome') + '.json', JSON.stringify({ generatedAt: new Date().toISOString(), requests, results }, null, 2));
  for (const r of results) console.log(r.status, r.name, r.error ?? '');
}
if (results.some(r => r.status === 'FAIL')) process.exitCode = 1;
