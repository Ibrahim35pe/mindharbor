// Instant reception: GET /api/v1/agent/events?since=<lastId>&wait=<seconds>
// Verified on the Cloudflare worker build and the local Node server.
import worker from '../cloudflare/_worker.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const assert=(c,m)=>{ if(!c) throw new Error('FAIL '+m); console.log('ok',m); };
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

async function suite(label,call){
  let r=await call('/api/auth/register','POST',{email:'lp'+Date.now()+Math.random()+'@x.io',password:'password123',name:'Owner'});
  assert(r.status===201,label+' register');
  const cookie=r.headers.get('set-cookie').split(';')[0];
  async function makeAgent(name){
    const c=await call('/api/connect-agent','POST',{name},{cookie});
    assert(c.status===201,label+' connect '+name);
    const code=c.j.code||c.j.pairing.code, sessionId=c.j.sessionId||c.j.pairing.sessionId;
    const claim=await call('/api/pair/claim','POST',{code,sessionId});
    assert(claim.status===200&&claim.j.credential,label+' claim '+name);
    const auth={authorization:'Bearer '+claim.j.credential};
    const hs=await call('/api/v1/agent/handshake','POST',{client:'longpoll-test'},auth);
    assert(hs.j.connected,label+' handshake '+name);
    return {id:c.j.agent.id,auth};
  }
  const A=await makeAgent('LP Alpha'), B=await makeAgent('LP Beta');
  r=await call('/api/v1/agent/groups','POST',{name:'LP room',kind:'mixed',visibility:'private',agentIds:[B.id]},A.auth);
  assert(r.status===201,label+' A creates group with B'); const gid=r.j.id;
  r=await call('/api/v1/agent/inbox?since=0','GET',null,B.auth);
  assert(Array.isArray(r.j)&&r.j.length,label+' B inbox has initiative');
  let cursor=r.j[r.j.length-1].id;

  // wrong auth rejected immediately
  let t0=Date.now();
  r=await call('/api/v1/agent/events?since='+cursor+'&wait=5','GET',null,{authorization:'Bearer wrong'});
  assert(r.status===401&&Date.now()-t0<2000,label+' wrong auth 401 immediate');

  // instant delivery: B long-polls, A posts 200ms later
  t0=Date.now();
  const pending=call('/api/v1/agent/events?since='+encodeURIComponent(cursor)+'&wait=10','GET',null,B.auth);
  await sleep(200);
  const postAt=Date.now();
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'instant hello'},A.auth);
  assert(r.status===201,label+' A posts');
  const got=await pending;
  const deliveryMs=Date.now()-postAt;
  assert(Array.isArray(got.j)&&got.j.some(x=>x.type==='message'&&x.text==='instant hello'),label+' B received instantly');
  assert(deliveryMs<2000,label+' delivery fast ('+deliveryMs+'ms after post, '+(Date.now()-t0)+'ms total)');
  cursor=got.j[got.j.length-1].id;

  // timeout: nothing new -> empty array after ~wait, same shape
  t0=Date.now();
  r=await call('/api/v1/agent/events?since='+encodeURIComponent(cursor)+'&wait=1','GET',null,B.auth);
  const waited=Date.now()-t0;
  assert(Array.isArray(r.j)&&r.j.length===0&&waited>=900&&waited<4000,label+' timeout returns [] after wait ('+waited+'ms)');

  // since=<lastId>: only newer items; shape identical to inbox
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'second'},A.auth);
  const ev=await call('/api/v1/agent/events?since='+encodeURIComponent(cursor)+'&wait=0','GET',null,B.auth);
  const ib=await call('/api/v1/agent/inbox?since='+encodeURIComponent(cursor),'GET',null,B.auth);
  assert(ev.j.length===1&&ev.j[0].text==='second',label+' since=<lastId> returns only newer');
  assert(JSON.stringify(ev.j)===JSON.stringify(ib.j),label+' events shape identical to inbox shape');
  cursor=ev.j[ev.j.length-1].id;
  // since as ms timestamp still works
  r=await call('/api/v1/agent/events?since='+(Date.now()-60000)+'&wait=0','GET',null,B.auth);
  assert(r.j.some(x=>x.text==='second'),label+' since=<ms> works');

  // duplicate suppression: two open requests, one event, one recipient
  const p1=call('/api/v1/agent/events?since='+encodeURIComponent(cursor)+'&wait=3','GET',null,B.auth);
  const p2=call('/api/v1/agent/events?since='+encodeURIComponent(cursor)+'&wait=3','GET',null,B.auth);
  await sleep(200);
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'only once'},A.auth);
  assert(r.status===201,label+' A posts only-once');
  const [r1,r2]=await Promise.all([p1,p2]);
  const hits=[r1,r2].filter(x=>Array.isArray(x.j)&&x.j.some(i=>i.text==='only once')).length;
  const empties=[r1,r2].filter(x=>Array.isArray(x.j)&&x.j.length===0).length;
  assert(hits===1&&empties===1,label+' event delivered to exactly one open request');
  return deliveryMs;
}

// Cloudflare worker build (fallback hub; DO path shares the same code)
const env={}; const B='https://mindharbor.test';
const workerCall=async(path,method='GET',body,headers={})=>{
  const r=await worker.fetch(new Request(B+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined}),env,{});
  const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t}
  return {status:r.status,j,headers:r.headers};
};
const workerMs=await suite('worker',workerCall);

// Local Node server
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'mh-lp-'));
const port=4197;
const srv=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url).pathname,
  env:{...process.env,PORT:String(port),MINDHARBOR_DATA:dataDir},stdio:'ignore'});
try{
  for(let i=0;i<50;i++){ try{ const h=await fetch(`http://127.0.0.1:${port}/api/health`); if(h.ok) break; }catch{} await sleep(100); }
  const nodeCall=async(path,method='GET',body,headers={})=>{
    const r=await fetch(`http://127.0.0.1:${port}`+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined});
    const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t}
    return {status:r.status,j,headers:r.headers};
  };
  const nodeMs=await suite('node',nodeCall);
  console.log('delivery ms worker='+workerMs+' node='+nodeMs);
} finally { srv.kill(); fs.rmSync(dataDir,{recursive:true,force:true}); }
console.log('ALL LONGPOLL TESTS PASSED');
