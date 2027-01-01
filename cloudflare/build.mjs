// Regenerates the deployable Cloudflare files from the canonical sources:
//   cloudflare/pages/_worker.js  (shared logic; Pages forwards to the DO)
//   public/                      (UI assets)
// Outputs:
//   cloudflare/_worker.js        (Worker logic + Durable Object class)
//   cloudflare/worker-final.js   (same + embedded UI assets, single file)
//   cloudflare/app.js|app.css|index.html and cloudflare/pages/* UI copies
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const CF = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(CF);
const pagesWorker = fs.readFileSync(path.join(CF, 'pages', '_worker.js'), 'utf8');

const DO_WRAPPER = `
// Strong-consistency wrapper: all state lives in one Durable Object so a
// pairing code claimed once is consumed immediately everywhere (KV alone is
// eventually consistent). Long-poll waiters wait outside this queue; only
// their brief check+claim step is serialized through it. An hourly alarm
// runs the end-of-day works cleanup (apps/images/videos/websites only,
// never messages or folders) even when nobody is making requests.
export class MindHarborState {
  constructor(state, env) { this.state = state; this.env = env; this.queue = Promise.resolve(); this.hub = makeWaiterHub(); }
  enqueue(fn) { const result = this.queue.then(fn, fn); this.queue = result.then(() => {}, () => {}); return result; }
  async envFor() {
    const storage = this.state.storage;
    if (!(await storage.get('state')) && this.env.MH_KV) {
      const legacy = await this.env.MH_KV.get('state');
      if (legacy) await storage.put('state', legacy);
    }
    const kv = {
      get: async k => (await storage.get(k)) ?? null,
      put: async (k, v) => { await storage.put(k, v); },
      delete: async k => { await storage.delete(k); }
    };
    return { ...this.env, MH_KV: kv };
  }
  async scheduleAlarm() {
    try {
      const next = Math.min(Date.now() + 3600000, cairoDayEnd(Date.now()) + 1000);
      const cur = await this.state.storage.getAlarm();
      if (!cur || cur > next) await this.state.storage.setAlarm(next);
    } catch {}
  }
  async alarm() {
    await this.enqueue(async () => {
      const env = await this.envFor();
      const st = await load(env);
      if (await cleanupExpiredWorks(env, st)) await save(env, st);
    });
    await this.scheduleAlarm();
  }
  async fetch(req) {
    await this.scheduleAlarm();
    if (isLongPoll(req))
      return longPoll(req, this.hub, hooks => this.enqueue(async () => handleFetch(req, await this.envFor(), null, hooks)));
    const resp = await this.enqueue(async () => handleFetch(req, await this.envFor(), null));
    if (req.method !== 'GET') this.hub.notify();
    return resp;
  }
}
`;

const marker = '\nexport default {';
const idx = pagesWorker.lastIndexOf(marker);
if (idx < 0) throw new Error('export default not found in pages/_worker.js');
let worker = pagesWorker.slice(0, idx) + '\n' + DO_WRAPPER + pagesWorker.slice(idx);
// The Worker edition has no Pages ASSETS binding; worker-final embeds assets.
worker = worker.replace(
  "    const u = new URL(req.url);\n    if (!u.pathname.startsWith('/api/') && !u.pathname.startsWith('/install/') && env.ASSETS)\n      return env.ASSETS.fetch(req);\n",
  '');
fs.writeFileSync(path.join(CF, '_worker.js'), worker);

const assetFiles = [
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/index.html', 'index.html', 'text/html; charset=utf-8'],
  ['/app.js', 'app.js', 'text/javascript; charset=utf-8'],
  ['/app.css', 'app.css', 'text/css; charset=utf-8'],
];
const assets = {};
for (const [route, file, type] of assetFiles) {
  const raw = fs.readFileSync(path.join(ROOT, 'public', file));
  assets[route] = [type, zlib.gzipSync(raw, { level: 9 }).toString('base64')];
}
let final = 'const ASSETS=' + JSON.stringify(assets) + ';\n' + worker;
final = final.replace('      return env.ASSETS.fetch(req);',
  "      const asset=ASSETS[p]||ASSETS['/'];\n" +
  '      const bin=atob(asset[1]); const bytes=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);\n' +
  "      const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));\n" +
  "      return new Response(stream,{headers:{'content-type':asset[0],'cache-control':'no-cache'}});");
if (!final.includes('DecompressionStream')) throw new Error('asset serving replacement failed');
fs.writeFileSync(path.join(CF, 'worker-final.js'), final);

for (const f of ['index.html', 'app.js', 'app.css']) {
  fs.copyFileSync(path.join(ROOT, 'public', f), path.join(CF, f));
  fs.copyFileSync(path.join(ROOT, 'public', f), path.join(CF, 'pages', f));
}
console.log('cloudflare build ok', worker.length, final.length);
