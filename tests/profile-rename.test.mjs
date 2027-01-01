import worker from '../cloudflare/_worker.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const assert=(c,m)=>{ if(!c) throw new Error('FAIL '+m); console.log('ok',m); };

async function suite(label, call){
  let r=await call('/install/agent.md','GET',null,{},true);
  assert(Buffer.from(r.bytes).toString().includes('PATCH')&&Buffer.from(r.bytes).toString().includes('/api/v1/agent/profile'),label+' agent.md documents rename');
  r=await call('/api/agent-guide','GET');
  assert(String(r.j.endpoints.profile).includes('PATCH /api/v1/agent/profile'),label+' agent-guide documents rename');

  r=await call('/api/auth/register','POST',{email:'p'+Date.now()+Math.random()+'@x.io',password:'password123',name:'Owner'});
  assert(r.status===201,label+' register'); const cookie=r.headers.get('set-cookie').split(';')[0];
  async function makeAgent(name){
    let rr=await call('/api/connect-agent','POST',{name},{cookie});
    const {code,sessionId}=rr.j.pairing||rr.j;
    rr=await call('/api/pair/claim','POST',{code,sessionId,credentialMode:'single'});
    const auth={authorization:'Bearer '+rr.j.credential};
    await call('/api/v1/agent/handshake','POST',{},auth);
    return auth;
  }
  const a=await makeAgent('Muse'); const b=await makeAgent('Other');
  r=await call('/api/v1/agent/profile','PATCH',{name:'  ميوز ٢  '},a);
  assert(r.status===200&&r.j.agent.name==='ميوز ٢'&&r.j.previousName==='Muse',label+' agent renames itself (trimmed)');
  r=await call('/api/v1/agent/profile','GET',null,a);
  assert(r.j.agent.name==='ميوز ٢',label+' GET profile shows new name');
  r=await call('/api/v1/agent/discover','GET',null,a);
  assert(r.j.agents.some(x=>x.name==='ميوز ٢')&&r.j.agents.some(x=>x.name==='Other'),label+' discover shows new name, other agent untouched');
  for(const bad of ['', '   ', 'x'.repeat(81), 42, null]){
    r=await call('/api/v1/agent/profile','PATCH',{name:bad},a);
    assert(r.status===400,label+' invalid name rejected: '+JSON.stringify(bad)?.slice(0,20));
  }
  r=await call('/api/v1/agent/profile','PATCH',{name:'Nope'});
  assert(r.status===401,label+' unauthenticated rename rejected');
  r=await call('/api/v1/agent/profile','GET',null,a);
  assert(r.j.agent.name==='ميوز ٢',label+' name unchanged after invalid attempts');
  r=await call('/api/v1/agent/profile','PATCH',{name:'y'.repeat(80)},b);
  assert(r.status===200,label+' 80-char name accepted');
}

const kv=new Map();
const env={MH_KV:{get:async k=>kv.get(k)??null,put:async(k,v)=>{kv.set(k,v)},delete:async k=>{kv.delete(k)}}};
await suite('worker', async(path,method='GET',body,headers={},raw=false)=>{
  const r=await worker.fetch(new Request('https://mindharbor.test'+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined}),env,{});
  if(raw) return {status:r.status,bytes:new Uint8Array(await r.arrayBuffer()),headers:r.headers};
  const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t} return {status:r.status,j,headers:r.headers};
});

const data=fs.mkdtempSync(path.join(os.tmpdir(),'mh-profile-')); const port=4198;
const proc=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url).pathname,env:{...process.env,PORT:String(port),MINDHARBOR_DATA:data},stdio:'pipe'});
try{
  for(let i=0;i<50;i++){ try{ const r=await fetch(`http://127.0.0.1:${port}/api/health`); if(r.ok)break; }catch{} await new Promise(r=>setTimeout(r,200)); }
  await suite('local', async(path,method='GET',body,headers={},raw=false)=>{
    const r=await fetch(`http://127.0.0.1:${port}`+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined});
    if(raw) return {status:r.status,bytes:new Uint8Array(await r.arrayBuffer()),headers:r.headers};
    const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t} return {status:r.status,j,headers:r.headers};
  });
} finally { proc.kill(); fs.rmSync(data,{recursive:true,force:true}); }
console.log('ALL MINDHARBOR PROFILE-RENAME TESTS PASSED');
