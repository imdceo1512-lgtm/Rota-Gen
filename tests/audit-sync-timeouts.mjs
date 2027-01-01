// Offline network tests. Virtual timers emulate a connection or body that never completes.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/utils/cloudApi.ts'], write: false, format: 'cjs', bundle: true,
  define: { 'import.meta.env.DEV': 'true', 'import.meta.env.VITE_ROTA_API_URL': '""' },
});
const pending = new Map();
let step = 'connect', calls = 0;
const context = {
  module: {exports:{}}, AbortController,
  localStorage: {getItem: () => null},
  setTimeout(fn, ms) { pending.set(fn, ms); return fn; },
  clearTimeout(fn) { pending.delete(fn); },
  async fetch(path, {signal}) {
    calls++;
    const stall = () => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {once:true});
    });
    if (step === 'connect') return stall();
    return {ok:true, status:200, json:async() => {
      if (step === 'body') return stall();
      if (step === 'broken') throw new SyntaxError('Incomplete body');
      return {ok:true};
    }};
  },
};
vm.runInNewContext(bundle.outputFiles[0].text, context);
const {fetchCloudState, cloudSaveMonth} = context.module.exports;
for(const phase of ['connect','body']) {
  for(const write of [false,true]){
    step = phase;
    const prev = calls;
    const promise = write ? cloudSaveMonth('2027-01', {}) : fetchCloudState();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(pending.size, 1);
    const [abort, delay] = pending.entries().next().value;
    assert.equal(delay, write ? 45000 : 20000);
    abort();
    await assert.rejects(promise,write ? /not confirmed/ : /too long/);
    assert.equal(calls,prev+1,'A timed-out write must never be retried automatically');
    assert.equal(pending.size,0);
    console.log('PASS',phase,write?'write':'read','timeout and cleanup');
  }
}
step='broken';
await assert.rejects(cloudSaveMonth('2027-01',{}),/Incomplete body/);
step='ok';
assert.equal((await fetchCloudState()).ok,true);
assert.equal(pending.size,0);
console.log('PASS malformed response rejected and next sync successful');
