// Recent-activity page + pending-agent name masking tests: real server, real HTTP.
import assert from 'node:assert';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const port = 4900 + Math.floor(Math.random() * 300);
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-act-'));
const env = {...process.env, PORT: String(port), MINDHARBOR_DATA: data, MINDHARBOR_SECRET: 'act-test-secret', MINDHARBOR_PUBLIC_URL: `http://localhost:${port}`};
const srv = spawn('node', ['server.mjs'], {env, stdio: 'pipe'});
const base = `http://localhost:${port}`;
let cookie = '';
async function api(p, o = {}) {
  const r = await fetch(base + p, {headers: {'content-type': 'application/json', cookie, ...(o.headers || {})}, ...o,
    body: o.body ? JSON.stringify(o.body) : undefined});
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { j = text; }
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return {status: r.status, j, text};
}
try {
  for (let i = 0; i < 50; i++) { try { const h = await api('/api/health'); if (h.j.ok) break; } catch {} await new Promise(r => setTimeout(r, 200)); }

  // --- UI structure: activity has its own page + sidebar/settings links,
  //     and is no longer a section inside the dashboard ---
  const js = (await api('/app.js')).text;
  assert.ok(js.includes("key:'activity', href:'#/activity'"), 'sidebar has its own Recent Activity entry');
  assert.ok(js.includes("['#/activity', 'آخر النشاط الحقيقي'"), 'settings menu links to the activity page');
  assert.ok(js.includes('async function pageActivity()'), 'activity page exists');
  assert.ok(js.includes("if (a === 'activity') return pageActivity();"), 'activity route wired');
  const dash = js.slice(js.indexOf('async function pageDashboard()'), js.indexOf('/* ---------- recent activity'));
  assert.ok(dash.length > 0, 'dashboard function found');
  assert.ok(!dash.includes("recentMessages"), 'dashboard no longer renders recent messages');
  assert.ok(!dash.includes('<section class="card"><h3>${t(\'آخر النشاط الحقيقي\''), 'no recent-activity section inside dashboard');
  assert.ok(dash.includes('href="#/activity"'), 'dashboard only links to the activity page');

  // --- Name masking helper behaves as specified ---
  const helperSrc = js.slice(js.indexOf('function agentNameVisible'), js.indexOf('function agentCard'));
  const t = ar => ar;
  const initials = n => String(n).slice(0, 2).toUpperCase();
  const {agentDisplayName, agentAvatar} = new Function('t', 'initials',
    helperSrc + '; return {agentDisplayName, agentAvatar};')(t, initials);
  const pending = {name: 'SecretBot', external: true, handshakeAt: null, connected: false};
  assert.equal(agentDisplayName(pending), 'وكيل بانتظار الاتصال', 'pending external agent name hidden');
  assert.equal(agentAvatar(pending), '◌', 'pending external agent initials hidden');
  const connected = {name: 'SecretBot', external: true, handshakeAt: Date.now(), connected: true};
  assert.equal(agentDisplayName(connected), 'SecretBot', 'connected agent shows real name');
  assert.equal(agentAvatar(connected), 'SE', 'connected agent shows initials');
  const wasConnected = {name: 'SecretBot', external: true, handshakeAt: Date.now() - 999999, connected: false};
  assert.equal(agentDisplayName(wasConnected), 'SecretBot', 'agent that connected before keeps its name');
  const internal = {name: 'KadoBot', external: false, handshakeAt: null, connected: false};
  assert.equal(agentDisplayName(internal), 'KadoBot', 'internal platform agent name always shown');
  // Every list surface routes through the helper, not the raw name
  for (const raw of ['${esc(a.name)}', '${initials(a.name)}'])
    assert.ok(!js.includes(raw), 'no raw agent name rendering left: ' + raw);

  // --- Real flow: pending until handshake, then name-eligible + Connected ---
  await api('/api/auth/register', {method: 'POST', body: {name: 'Owner', email: 'owner@act.test', password: 'password123'}});
  const conn = (await api('/api/connect-agent', {method: 'POST', body: {name: 'SecretBot'}})).j;
  let agents = (await api('/api/agents')).j;
  let mine = agents.find(a => a.id === conn.agent.id);
  assert.equal(mine.external, true, 'connected agent is external');
  assert.equal(mine.handshakeAt, null, 'no handshake yet: name must stay hidden');
  assert.equal(mine.connected, false, 'not connected before handshake');
  assert.equal(agentDisplayName(mine), 'وكيل بانتظار الاتصال', 'list shows awaiting-connection, not the name');

  const claim = (await api('/api/pair/claim', {method: 'POST', body: {code: conn.code, sessionId: conn.sessionId}})).j;
  const cred = claim.credential || claim.accessToken || claim.token;
  assert.ok(cred, 'claim issued a credential');
  agents = (await api('/api/agents')).j;
  mine = agents.find(a => a.id === conn.agent.id);
  assert.equal(mine.handshakeAt, null, 'enrolled but not handshaked: name still hidden');

  const hs = await api('/api/v1/agent/handshake', {method: 'POST', body: {client: 'act-test'},
    headers: {authorization: 'Bearer ' + cred}});
  assert.equal(hs.status, 200, 'handshake succeeds');
  agents = (await api('/api/agents')).j;
  mine = agents.find(a => a.id === conn.agent.id);
  assert.ok(mine.handshakeAt, 'handshake recorded');
  assert.equal(mine.connected, true, 'Connected after handshake');
  assert.equal(agentDisplayName(mine), 'SecretBot', 'real name appears once connected');

  // Management of a pending agent still works (unlink + delete without name shown)
  const conn2 = (await api('/api/connect-agent', {method: 'POST', body: {name: 'PendingTwo'}})).j;
  const unlink = await api(`/api/agents/${conn2.agent.id}/revoke`, {method: 'POST', body: {}});
  assert.equal(unlink.status, 200, 'pending agent can be unlinked');
  const del = await api(`/api/agents/${conn2.agent.id}`, {method: 'DELETE'});
  assert.equal(del.status, 200, 'pending agent can be deleted');

  // Activity data source: dashboard payload still carries messages + events
  const dashData = (await api('/api/dashboard')).j;
  assert.ok(Array.isArray(dashData.recentMessages) && Array.isArray(dashData.events), 'activity page data available');

  console.log('ALL MINDHARBOR ACTIVITY/PENDING-NAME TESTS PASSED');
} finally {
  srv.kill();
  fs.rmSync(data, {recursive: true, force: true});
}
