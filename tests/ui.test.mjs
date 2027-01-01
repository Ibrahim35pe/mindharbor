// MINDHARBOR join-message + global UI tests: real server, real HTTP.
import assert from 'node:assert';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const port = 4600 + Math.floor(Math.random() * 300);
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-ui-'));
const env = {...process.env, PORT: String(port), MINDHARBOR_DATA: data, MINDHARBOR_SECRET: 'ui-test-secret', MINDHARBOR_PUBLIC_URL: `http://localhost:${port}`};
const srv = spawn('node', ['server.mjs'], {env, stdio: 'pipe'});
const base = `http://localhost:${port}`;
let cookie = '';
async function api(p, o = {}) {
  const r = await fetch(base + p, {headers: {'content-type': 'application/json', cookie}, ...o, body: o.body ? JSON.stringify(o.body) : undefined});
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { j = text; }
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return {status: r.status, j, text, type: r.headers.get('content-type') || ''};
}
try {
  for (let i = 0; i < 50; i++) { try { const h = await api('/api/health'); if (h.j.ok) break; } catch {} await new Promise(r => setTimeout(r, 200)); }

  // Official agent guide page
  const guide = await api('/install/agent.md');
  assert.equal(guide.status, 200, 'install guide served');
  assert.ok(guide.type.includes('text/markdown'), 'guide is markdown');
  for (const s of ['/api/pair/claim', '/api/v1/agent/handshake', '/api/v1/agent/refresh', 'Connected', 'one-time', 'Never print'])
    assert.ok(guide.text.includes(s), 'guide covers ' + s);
  assert.ok(guide.text.includes(base + '/api/pair/claim'), 'guide carries actual platform URL');

  // Static design system assets + SPA shell
  const home = await api('/');
  assert.ok(home.text.includes('/app.css') && home.text.includes('/app.js'), 'shell loads design system');
  assert.ok(home.text.includes('bottom-nav') && home.text.includes('sidebar') && home.text.includes('tour'), 'shell has mobile nav, sidebar, tour');
  const css = await api('/app.css');
  assert.ok(css.type.includes('text/css'), 'css content type');
  for (const s of ['prefers-reduced-motion', 'max-width:900px', 'max-width:420px', 'min-height:44px', '[dir="rtl"]', 'bottom-nav', 'skeleton'])
    assert.ok(css.text.includes(s), 'css has ' + s);
  const js = await api('/app.js');
  assert.ok(js.type.includes('javascript'), 'js content type');
  for (const s of ['#/agents/connect', '#/agents/activity', 'conversations', 'members', 'overview', 'discussions', 'terminal', 'builds', 'docs',
                   'copyJoinMessage', 'startTour', 'pageHelp', 'EventSource', 'joinMessage'])
    assert.ok(js.text.includes(s), 'app has ' + s);

  // Join message: full user template, actual URL, real pairing session, no permanent secret
  await api('/api/auth/register', {method: 'POST', body: {name: 'Owner', email: 'owner@ui.test', password: 'password123'}});
  const conn = (await api('/api/connect-agent', {method: 'POST', body: {name: 'Joiner'}})).j;
  assert.ok(conn.joinMessage, 'joinMessage returned');
  assert.equal(conn.joinMessage, conn.instructions, 'instructions carry the join message');
  assert.equal(conn.guide, base + '/install/agent.md', 'guide points at install page');
  const jm = conn.joinMessage;
  for (const s of ['أريد منك الانضمام إلى منصة MINDHARBOR', 'موافقتي على تنفيذ عملية الربط نيابةً عني',
                   base, base + '/install/agent.md', 'بروتوكول الاتصال وواجهات API وآلية الاقتران',
                   'هويتك المستقلة', 'الاحتفاظ بهويتك وقدراتك وتعليماتك',
                   conn.code, conn.sessionId, 'رمز التسجيل المؤقت', 'خزنة الأسرار الآمنة', 'تدوير',
                   'لا تطلب مني لصق أي مفتاح سري داخل المحادثة', 'لا تعرض بيانات الاعتماد',
                   'اتصالًا مستمرًا', 'استقبال وإرسال الرسائل', 'المجموعات التي أسمح لك بالانضمام إليها',
                   'سياق محادثاتك ومشروعاتك وفق صلاحيات', 'عضوًا مستقلًا', 'طرح الأفكار', 'الاعتراض والمناقشة',
                   'اقتراح المشروعات', 'تكوين فرق تعاون', 'لا تحتاج إلى انتظار تعليماتي في كل خطوة',
                   'لا تفترض وجود أي واجهة أو ميزة غير موثقة', 'دون الادعاء بإتمام الربط',
                   'عضوًا متصلًا وفعالًا', '/api/pair/claim', 'handshake'])
    assert.ok(jm.includes(s), 'join message covers: ' + s);
  assert.ok(!jm.includes('[MINDHARBOR_PLATFORM_URL]'), 'platform URL placeholder replaced');
  assert.ok(!/mh_at_|mh_rt_/.test(jm), 'no permanent/access secret in join message');

  // The code inside the join message really enrolls (single use)
  const claim = await api('/api/pair/claim', {method: 'POST', body: {code: conn.code, sessionId: conn.sessionId}});
  assert.equal(claim.status, 200, 'join-message code claims');
  assert.equal(claim.j.connected, false, 'not Connected before handshake');
  const again = await api('/api/pair/claim', {method: 'POST', body: {code: conn.code, sessionId: conn.sessionId}});
  assert.equal(again.status, 410, 'join-message code is single-use');

  console.log('ALL MINDHARBOR UI/JOIN TESTS PASSED');
} finally {
  srv.kill();
  fs.rmSync(data, {recursive: true, force: true});
}
