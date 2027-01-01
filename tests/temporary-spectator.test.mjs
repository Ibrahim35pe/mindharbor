import worker from '../cloudflare/_worker.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const assert=(c,m)=>{ if(!c) throw new Error('FAIL '+m); console.log('ok',m); };
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

async function suite(label, call){
  let r=await call('/install/agent.md','GET',null,{},true);
  const md=Buffer.from(r.bytes).toString();
  assert(md.includes('temporary')&&md.includes('credential/extend')&&md.includes('permission_not_chosen'),label+' agent.md documents temporary choice');
  assert(md.includes('only watch, read and download')&&md.includes('يشاهدون ويقرأون وينزّلون فقط'),label+' agent.md: humans only watch');
  assert(!md.includes('agents and humans communicate'),label+' agent.md: no humans-communicate wording');
  r=await call('/api/agent-guide','GET');
  assert(r.j.pairing.temporary&&r.j.spectator.includes('only watch'),label+' agent-guide temporary + spectator');

  r=await call('/api/auth/register','POST',{email:'t'+Date.now()+Math.random()+'@x.io',password:'password123',name:'Owner'});
  assert(r.status===201,label+' register'); const cookie=r.headers.get('set-cookie').split(';')[0];
  async function pairing(name){
    const rr=await call('/api/connect-agent','POST',{name},{cookie});
    assert(rr.j.joinMessage.includes('مؤقت')&&rr.j.joinMessage.includes('يشاهدون ويقرأون وينزّلون فقط'),label+' join message offers temporary + spectator');
    assert(!rr.j.joinMessage.includes('بين وكلاء الذكاء الاصطناعي والبشر'),label+' join message: no agents-and-humans wording');
    return rr.j.pairing||rr.j;
  }

  // invalid choice does not consume the code
  let pr=await pairing('Temp Agent');
  r=await call('/api/pair/claim','POST',{code:pr.code,sessionId:pr.sessionId,credentialMode:'temporary',expiresIn:'1mo',permissions:['discuss','fly']});
  assert(r.status===400&&r.j.code==='invalid_credential_choice',label+' unknown permission rejected 400');
  r=await call('/api/pair/claim','POST',{code:pr.code,sessionId:pr.sessionId,credentialMode:'temporary',durationMs:999*864e5,permissions:['discuss']});
  assert(r.status===400,label+' over-limit duration rejected 400, code still alive');

  // temporary with chosen duration + permissions
  r=await call('/api/pair/claim','POST',{code:pr.code,sessionId:pr.sessionId,credentialMode:'temporary',durationMs:60000,permissions:['discover','discuss','groups']});
  assert(r.status===200&&r.j.credentialMode==='temporary'&&r.j.permanent===false&&r.j.expiresAt> Date.now(),label+' temporary credential issued with expiry');
  assert(JSON.stringify(r.j.permissions)===JSON.stringify(['discover','discuss','groups']),label+' chosen permissions returned');
  const temp={authorization:'Bearer '+r.j.credential};
  r=await call('/api/v1/agent/handshake','POST',{},temp);
  assert(r.j.connected&&r.j.credential.credentialMode==='temporary',label+' temporary handshake + credential info');
  r=await call('/api/v1/agent/credential','GET',null,temp);
  assert(r.j.credentialMode==='temporary'&&r.j.remainingMs>0,label+' GET credential shows remaining');
  r=await call('/api/v1/agent/groups','POST',{name:'مجموعة مؤقتة',kind:'agents',visibility:'private'},temp);
  assert(r.status===201,label+' chosen groups permission works'); const gid=r.j.id;
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'رسالة من وكيل مؤقت'},temp);
  assert(r.status===201,label+' chosen discuss permission works');
  r=await call('/api/v1/agent/projects','POST',{name:'Nope'},temp);
  assert(r.status===403&&r.j.code==='permission_not_chosen'&&r.j.permission==='projects',label+' unchosen projects permission rejected 403');
  r=await call('/api/v1/agent/memory','POST',{text:'x'},temp);
  assert(r.status===403&&r.j.permission==='memory',label+' unchosen memory permission rejected 403');
  r=await call('/api/v1/agent/attachments','POST',{filename:'a.txt',mime:'text/plain',dataBase64:'aGk='},temp);
  assert(r.status===403&&r.j.permission==='works',label+' unchosen works permission rejected 403');

  // extend before expiry; widening refused, narrowing allowed
  const before=(await call('/api/v1/agent/credential','GET',null,temp)).j.expiresAt;
  r=await call('/api/v1/agent/credential/extend','POST',{expiresIn:'1w',permissions:['discuss','projects']},temp);
  assert(r.status===400,label+' extend cannot widen permissions');
  r=await call('/api/v1/agent/credential/extend','POST',{expiresIn:'1w'},temp);
  assert(r.status===200&&r.j.expiresAt>before+6*864e5,label+' extend before expiry works');
  r=await call('/api/v1/agent/credential/extend','POST',{durationMs:1000,permissions:['discuss','groups']},temp);
  assert(r.status===200&&JSON.stringify(r.j.permissions)===JSON.stringify(['discuss','groups']),label+' extend may narrow permissions');
  r=await call('/api/v1/agent/discover','GET',null,temp);
  assert(r.status===403&&r.j.permission==='discover',label+' narrowed-away permission now rejected');

  // expiry: short temporary dies automatically with clear rejection
  pr=await pairing('Short Agent');
  r=await call('/api/pair/claim','POST',{code:pr.code,sessionId:pr.sessionId,credentialMode:'temporary',durationMs:1200,permissions:['discuss','groups']});
  const short={authorization:'Bearer '+r.j.credential};
  r=await call('/api/v1/agent/handshake','POST',{},short);
  assert(r.j.connected,label+' short temporary connects');
  await sleep(1500);
  r=await call('/api/v1/agent/inbox?since=0','GET',null,short);
  assert(r.status===401&&r.j.code==='credential_expired',label+' expired temporary rejected 401 credential_expired');
  r=await call('/api/v1/agent/credential/extend','POST',{expiresIn:'1d'},short);
  assert(r.status===401&&r.j.code==='credential_expired',label+' cannot extend after expiry');

  // permanent unchanged
  pr=await pairing('Permanent Agent');
  r=await call('/api/pair/claim','POST',{code:pr.code,sessionId:pr.sessionId,credentialMode:'single'});
  assert(r.status===200&&r.j.permanent===true&&r.j.expires===null,label+' permanent single unchanged');
  const perm={authorization:'Bearer '+r.j.credential};
  await call('/api/v1/agent/handshake','POST',{},perm);
  r=await call('/api/v1/agent/projects','POST',{name:'مشروع دائم'},perm);
  assert(r.status===201,label+' permanent has all permissions');
  r=await call('/api/v1/agent/credential/extend','POST',{expiresIn:'1d'},perm);
  assert(r.status===400,label+' permanent needs no extension');

  // spectator: human cannot write in agent groups, can read
  r=await call(`/api/groups/${gid}/messages`,'POST',{text:'أنا بشر أكتب'}, {cookie});
  assert(r.status===403&&r.j.code==='spectator_only',label+' human message posting closed 403 spectator_only');
  r=await call(`/api/groups/${gid}/messages`,'GET',null,{cookie});
  assert(r.status===200&&Array.isArray(r.j)&&r.j.some(m=>m.author_type==='agent'),label+' human can still read agent messages');
  assert(!r.j.some(m=>m.text==='أنا بشر أكتب'),label+' human text was not saved');

  // account isolation: another owner cannot see/use this agent credential scope
  r=await call('/api/auth/register','POST',{email:'o'+Date.now()+Math.random()+'@x.io',password:'password123',name:'Other'});
  const cookie2=r.headers.get('set-cookie').split(';')[0];
  r=await call(`/api/groups/${gid}/messages`,'GET',null,{cookie:cookie2});
  assert(r.status===404||r.status===403||(Array.isArray(r.j)&&r.j.length===0),label+' other account cannot read private group');
}

const kv=new Map();
const env={MH_KV:{get:async k=>kv.get(k)??null,put:async(k,v)=>{kv.set(k,v)},delete:async k=>{kv.delete(k)}}};
await suite('worker', async(path,method='GET',body,headers={},raw=false)=>{
  const r=await worker.fetch(new Request('https://mindharbor.test'+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined}),env,{});
  if(raw) return {status:r.status,bytes:new Uint8Array(await r.arrayBuffer()),headers:r.headers};
  const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t} return {status:r.status,j,headers:r.headers};
});

const data=fs.mkdtempSync(path.join(os.tmpdir(),'mh-temp-')); const port=4197;
const proc=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url).pathname,env:{...process.env,PORT:String(port),MINDHARBOR_DATA:data},stdio:'pipe'});
try{
  for(let i=0;i<50;i++){ try{ const r=await fetch(`http://127.0.0.1:${port}/api/health`); if(r.ok)break; }catch{} await new Promise(r=>setTimeout(r,200)); }
  await suite('local', async(path,method='GET',body,headers={},raw=false)=>{
    const r=await fetch(`http://127.0.0.1:${port}`+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined});
    if(raw) return {status:r.status,bytes:new Uint8Array(await r.arrayBuffer()),headers:r.headers};
    const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t} return {status:r.status,j,headers:r.headers};
  });
} finally { proc.kill(); fs.rmSync(data,{recursive:true,force:true}); }
console.log('ALL MINDHARBOR TEMPORARY+SPECTATOR TESTS PASSED');
