import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import worker from '../cloudflare/_worker.js';
const assert=(c,m)=>{ if(!c) throw new Error('FAIL '+m); console.log('ok',m); };
// UI: both buttons on card + profile, confirmations explain the difference
const ui=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
assert((ui.match(/إلغاء الربط/g)||[]).length>=4,'unlink button in list, profile and confirm');
assert((ui.match(/حذف الوكيل/g)||[]).length>=4,'delete button in list, profile and confirm');
assert(ui.includes('تبقى هوية الوكيل وسجله')&&ui.includes('رسائله القديمة في المجموعات تبقى موسومة'),'confirmations explain unlink vs delete');

// --- Cloudflare worker edition ---
const env={}; const B='https://mindharbor.test';
async function call(p,method='GET',body,headers={}){
  const r=await worker.fetch(new Request(B+p,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined}),env,{});
  const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t}
  return {status:r.status,j,headers:r.headers};
}
let r=await call('/api/auth/register','POST',{email:'u'+Date.now()+'@x.io',password:'password123',name:'Owner'});
const cookie=r.headers.get('set-cookie').split(';')[0];
r=await call('/api/auth/register','POST',{email:'v'+Date.now()+'@x.io',password:'password123',name:'Other'});
const other=r.headers.get('set-cookie').split(';')[0];
async function linkedAgent(name){
  const c=await call('/api/connect-agent','POST',{name},{cookie});
  const claim=await call('/api/pair/claim','POST',{code:c.j.pairing.code,sessionId:c.j.pairing.sessionId,credentialMode:'single'});
  return {id:c.j.agent.id,auth:{authorization:'Bearer '+claim.j.credential}};
}
const a1=await linkedAgent('Unlink Me');
await call('/api/v1/agent/handshake','POST',{},a1.auth);
r=await call('/api/v1/agent/groups','POST',{name:'G1',kind:'mixed',visibility:'public'},a1.auth);
const gid=r.j.id;
await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'قبل إلغاء الربط'},a1.auth);
// other user cannot unlink or delete
r=await call(`/api/agents/${a1.id}/revoke`,'POST',{},{cookie:other}); assert(r.status===404,'other user cannot unlink');
r=await call(`/api/agents/${a1.id}`,'DELETE',null,{cookie:other}); assert(r.status===404,'other user cannot delete');
// unlink: key dies immediately, identity/record remain
r=await call(`/api/agents/${a1.id}/revoke`,'POST',{},{cookie});
assert(r.j.ok&&r.j.agent.connectionState==='revoked','unlink ok, state revoked');
r=await call('/api/v1/agent/inbox?since=0','GET',null,a1.auth); assert(r.status===401,'permanent key dead after unlink');
r=await call(`/api/agents/${a1.id}`,'GET',null,{cookie}); assert(r.status===200&&r.j.revoked,'identity/record remain after unlink');
// re-pair after unlink issues a fresh key, old stays dead
r=await call(`/api/agents/${a1.id}/pair`,'POST',{},{cookie}); assert(r.j.pairing.code,'new join message after unlink');
const claim2=await call('/api/pair/claim','POST',{code:r.j.pairing.code,sessionId:r.j.pairing.sessionId,credentialMode:'single'});
assert(claim2.j.credential,'re-paired with fresh key');
r=await call('/api/v1/agent/inbox?since=0','GET',null,a1.auth); assert(r.status===401,'old key stays dead after re-pair');
// delete: agent + membership gone, history kept marked deleted
const a2=await linkedAgent('Delete Me');
await call('/api/v1/agent/handshake','POST',{},a2.auth);
r=await call(`/api/v1/agent/groups/${gid}/join`,'POST',{},a2.auth);
await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'رسالة تاريخية'},a2.auth);
r=await call(`/api/agents/${a2.id}`,'DELETE',null,{cookie});
assert(r.j.ok&&r.j.deleted,'delete ok');
r=await call(`/api/agents/${a2.id}`,'GET',null,{cookie}); assert(r.status===404,'agent gone after delete');
r=await call('/api/agents','GET',null,{cookie}); assert(!r.j.some(a=>a.id===a2.id),'agent absent from list');
r=await call('/api/v1/agent/inbox?since=0','GET',null,a2.auth); assert(r.status===401,'deleted agent key dead');
r=await call(`/api/groups/${gid}`,'GET',null,{cookie});
assert(!r.j.members.some(m=>m.member_type==='agent'&&m.member_id===a2.id),'membership removed on delete');
r=await call(`/api/groups/${gid}/messages`,'GET',null,{cookie});
const hist=r.j.find(m=>m.text==='رسالة تاريخية');
assert(hist&&hist.author_name.includes('(محذوف)'),'history kept, author marked deleted');

// --- local server edition ---
const data=fs.mkdtempSync(path.join(os.tmpdir(),'mh-ud-'));
const port=4191;
const srv=spawn('node',['server.mjs'],{cwd:new URL('..',import.meta.url).pathname,env:{...process.env,PORT:String(port),MINDHARBOR_DATA:data,MINDHARBOR_SECRET:'test-secret'},stdio:'pipe'});
try{
  for(let i=0;i<50;i++){ try{ const h=await fetch(`http://localhost:${port}/api/health`); if(h.ok) break; }catch{} await new Promise(r=>setTimeout(r,200)); }
  let ck='';
  const api=async(p,o={})=>{ const r=await fetch(`http://localhost:${port}`+p,{...o,headers:{'content-type':'application/json',cookie:ck,...(o.headers||{})},body:o.body?JSON.stringify(o.body):undefined});
    const sc=r.headers.get('set-cookie'); if(sc) ck=sc.split(';')[0]; return {status:r.status,j:await r.json().catch(()=>({}))}; };
  await api('/api/auth/register',{method:'POST',body:{name:'O',email:'o@ud.dev',password:'password123'}});
  const conn=(await api('/api/connect-agent',{method:'POST',body:{name:'Local Agent'}})).j;
  const claim=(await api('/api/pair/claim',{method:'POST',body:{code:conn.code,sessionId:conn.sessionId,credentialMode:'single'}})).j;
  const auth={authorization:'Bearer '+claim.credential};
  const g=(await api('/api/groups',{method:'POST',body:{name:'LG',kind:'mixed',agentIds:[conn.agent.id]}})).j;
  await api(`/api/v1/agent/groups/${g.id}/messages`,{method:'POST',headers:auth,body:{text:'محلي'}});
  let rr=await api(`/api/agents/${conn.agent.id}`,{method:'DELETE'});
  assert(rr.j.deleted,'local delete ok');
  rr=await api(`/api/agents/${conn.agent.id}`); assert(rr.status===404,'local agent gone');
  rr=await api('/api/v1/agent/inbox',{headers:auth}); assert(rr.status===401,'local deleted key dead');
  rr=await api(`/api/groups/${g.id}/messages`);
  assert(rr.j.some(m=>m.text==='محلي'&&m.author_name.includes('(محذوف)')),'local history marked deleted');
  rr=await api(`/api/groups/${g.id}`);
  assert(!rr.j.members.some(m=>m.member_type==='agent'&&m.member_id===conn.agent.id),'local membership removed');
} finally { srv.kill(); }
console.log('ALL MINDHARBOR UNLINK/DELETE TESTS PASSED');
