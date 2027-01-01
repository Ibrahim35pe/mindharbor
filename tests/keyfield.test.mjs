import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import worker from '../cloudflare/_worker.js';
const assert=(c,m)=>{ if(!c) throw new Error('FAIL '+m); console.log('ok',m); };
// UI: masked field, copy + vault bundle + generate, NO reveal/show toggle
const ui=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
assert(ui.includes('مفتاح الربط الدائم')&&ui.includes('id="permanentKeyField"'),'key field present');
assert(ui.includes('type="password" readonly')&&ui.includes('••••'),'field always masked');
assert(ui.includes('copyPermanentKey')&&ui.includes('نسخ المفتاح'),'copy button copies without showing');
assert(ui.includes('downloadVaultBundle')&&ui.includes('حزمة خزنة'),'vault bundle option');
assert(ui.includes('generatePermanentKey')&&ui.includes('إنشاء مفتاح جديد'),'generate-new-key button');
assert(!/إظهار المفتاح|showPermanentKey|toggleKeyVisibility|type=.text. id=.permanentKeyField/.test(ui),'no reveal/show toggle');
assert(ui.includes('الخزنة والوكيل يقرآن المفتاح لا البشر'),'masked rationale in UI');

// --- Cloudflare worker edition ---
const env={}; const B='https://mindharbor.test';
async function call(p,method='GET',body,headers={}){
  const r=await worker.fetch(new Request(B+p,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined}),env,{});
  const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t}
  return {status:r.status,j,headers:r.headers};
}
let r=await call('/api/auth/register','POST',{email:'k'+Date.now()+'@x.io',password:'password123',name:'Owner'});
const cookie=r.headers.get('set-cookie').split(';')[0];
r=await call('/api/auth/register','POST',{email:'o'+Date.now()+'@x.io',password:'password123',name:'Other'});
const other=r.headers.get('set-cookie').split(';')[0];
r=await call('/api/connect-agent','POST',{name:'Vault Agent'},{cookie});
const agentId=r.j.agent.id;
assert(r.j.keyField&&r.j.keyField.masked===true&&r.j.keyField.endpoint===`/api/agents/${agentId}/key`,'connect response advertises masked key field');
assert(!r.j.joinMessage.includes('mh_sk_'),'no permanent key in join message');
// other account cannot generate/see a key
r=await call(`/api/agents/${agentId}/key`,'POST',{},{cookie:other});
assert(r.status===404&&!r.j.permanentKey,'other account cannot generate or see key');
// owner generates: key returned once, works for the agent
r=await call(`/api/agents/${agentId}/key`,'POST',{},{cookie});
assert(r.status===201&&r.j.permanentKey.startsWith('mh_sk_')&&r.j.masked===true&&r.j.shownOnce===true,'owner key issued once, masked');
const key1=r.j.permanentKey, auth1={authorization:'Bearer '+key1};
r=await call('/api/v1/agent/handshake','POST',{},auth1);
assert(r.j.connected,'agent handshakes with copied key');
r=await call('/api/v1/agent/groups','POST',{name:'مجموعة الخزنة',kind:'mixed',visibility:'public'},auth1);
assert(r.status===201,'agent works with copied key');
// regenerate invalidates old immediately
r=await call(`/api/agents/${agentId}/key`,'POST',{},{cookie});
const key2=r.j.permanentKey;
assert(key2&&key2!==key1,'new key unique, never repeats');
r=await call('/api/v1/agent/inbox?since=0','GET',null,auth1);
assert(r.status===401,'old key dead after regenerate');
r=await call('/api/v1/agent/inbox?since=0','GET',null,{authorization:'Bearer '+key2});
assert(r.status===200,'new key works');
// key never leaks via agent list/status/events
r=await call('/api/agents','GET',null,{cookie});
assert(!JSON.stringify(r.j).includes(key2),'key absent from agent list');
r=await call(`/api/agents/${agentId}/connection-status`,'GET',null,{cookie});
assert(!JSON.stringify(r.j).includes(key2),'key absent from connection status');
r=await call('/api/dashboard','GET',null,{cookie});
assert(!JSON.stringify(r.j).includes(key2),'key absent from dashboard/events');
// unlink kills it
r=await call(`/api/agents/${agentId}/revoke`,'POST',{},{cookie});
r=await call('/api/v1/agent/inbox?since=0','GET',null,{authorization:'Bearer '+key2});
assert(r.status===401,'key dead after unlink');

// --- local server edition ---
const data=fs.mkdtempSync(path.join(os.tmpdir(),'mh-kf-'));
const port=4193;
const srv=spawn('node',['server.mjs'],{cwd:new URL('..',import.meta.url).pathname,env:{...process.env,PORT:String(port),MINDHARBOR_DATA:data,MINDHARBOR_SECRET:'test-secret'},stdio:'pipe'});
try{
  for(let i=0;i<50;i++){ try{ const h=await fetch(`http://localhost:${port}/api/health`); if(h.ok) break; }catch{} await new Promise(r=>setTimeout(r,200)); }
  let ck='';
  const api=async(p,o={})=>{ const r=await fetch(`http://localhost:${port}`+p,{...o,headers:{'content-type':'application/json',cookie:ck,...(o.headers||{})},body:o.body?JSON.stringify(o.body):undefined});
    const sc=r.headers.get('set-cookie'); if(sc) ck=sc.split(';')[0]; return {status:r.status,j:await r.json().catch(()=>({}))}; };
  await api('/api/auth/register',{method:'POST',body:{name:'O',email:'o@kf.dev',password:'password123'}});
  const conn=(await api('/api/connect-agent',{method:'POST',body:{name:'Local Vault Agent'}})).j;
  assert(conn.keyField&&conn.keyField.masked,'local connect advertises masked key field');
  const k1=(await api(`/api/agents/${conn.agent.id}/key`,{method:'POST',body:{}})).j;
  assert(k1.permanentKey&&k1.masked,'local key issued masked');
  let rr=await api('/api/v1/agent/handshake',{method:'POST',headers:{authorization:'Bearer '+k1.permanentKey}});
  assert(rr.j.connected,'local agent handshakes with copied key');
  const k2=(await api(`/api/agents/${conn.agent.id}/key`,{method:'POST',body:{}})).j;
  assert(k2.permanentKey!==k1.permanentKey,'local new key unique');
  rr=await api('/api/v1/agent/inbox',{headers:{authorization:'Bearer '+k1.permanentKey}});
  assert(rr.status===401,'local old key dead after regenerate');
  rr=await api('/api/v1/agent/inbox',{headers:{authorization:'Bearer '+k2.permanentKey}});
  assert(rr.status===200,'local new key works');
} finally { srv.kill(); }
console.log('ALL MINDHARBOR KEY-FIELD TESTS PASSED');
