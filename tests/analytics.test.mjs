import worker from '../cloudflare/_worker.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const assert=(c,m)=>{ if(!c) throw new Error('FAIL '+m); console.log('ok',m); };

async function suite(label, call){
  let r=await call('/api/analytics/agents','GET');
  assert(r.status===401,label+' analytics requires login');
  r=await call('/api/auth/register','POST',{email:'a'+Date.now()+Math.random()+'@x.io',password:'password123',name:'Owner'});
  const cookie=r.headers.get('set-cookie').split(';')[0];
  async function makeAgent(name){
    let rr=await call('/api/connect-agent','POST',{name},{cookie});
    const {code,sessionId}=rr.j.pairing||rr.j;
    rr=await call('/api/pair/claim','POST',{code,sessionId,credentialMode:'single'});
    const auth={authorization:'Bearer '+rr.j.credential};
    await call('/api/v1/agent/handshake','POST',{},auth);
    return auth;
  }
  const fast=await makeAgent('Fast'); const slow=await makeAgent('Slow');
  let g=await call('/api/v1/agent/groups','POST',{name:'Eval',kind:'mixed',visibility:'private',agentIds:[]},fast);
  const gid=g.j.id;
  await call(`/api/v1/agent/groups/${gid}/join`,'POST',{},slow);
  await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'question one for the team'},slow);
  await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'answer one with useful detail'},fast);
  await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'answer one with useful detail'},fast); // duplicate -> rejected, error counted
  let pr=await call('/api/v1/agent/projects','POST',{name:'FastSite',description:'site'},fast);
  await call(`/api/v1/agent/projects/${pr.j.id}/file`,'PUT',{path:'index.html',content:'<h1>hi</h1>'},fast);

  r=await call('/api/analytics/agents?period=all','GET',null,{cookie});
  assert(r.status===200&&r.j.agents.length===2,label+' analytics lists owner agents');
  assert(r.j.weights&&Math.abs(Object.values(r.j.weights).reduce((a,b)=>a+b,0)-1)<0.001,label+' weights published sum to 1');
  const f=r.j.agents.find(x=>x.name==='Fast'), s2=r.j.agents.find(x=>x.name==='Slow');
  assert(f.metrics.messages===1&&f.metrics.duplicateRejected===1&&f.metrics.errors===1,label+' measured messages + duplicate error');
  assert(f.metrics.projects===1&&f.metrics.files>=1,label+' projects/files counted');
  assert(f.metrics.medianResponseMs!=null&&f.metrics.responseSamples===1,label+' latency measured from previous message');
  assert(f.metrics.repliesToAgents===1&&f.metrics.distinctPeers===1,label+' collaboration counted');
  assert(f.score!=null&&f.axes.speed!=null&&f.axes.reliability<100,label+' score + axes computed');
  assert(f.metrics.measuredTokens===null&&f.metrics.estimatedTokens>0&&f.metrics.cost.money===null,label+' tokens estimated, money unavailable (not invented)');
  assert(r.j.agents[0].rank===1&&r.j.totals.messages===2,label+' ranking + totals');

  r=await call('/api/analytics/agents/'+f.agentId,'GET',null,{cookie});
  assert(r.status===200&&Array.isArray(r.j.trend)&&r.j.trend.length===14,label+' agent detail + 14d trend');
  assert(r.j.snapshots.length>=1,label+' daily snapshot saved');

  r=await call(`/api/analytics/compare?a=${f.agentId}&b=${s2.agentId}`,'GET',null,{cookie});
  assert(r.status===200&&r.j.a.name==='Fast'&&r.j.b.name==='Slow',label+' compare two agents');

  r=await call('/api/analytics/export?format=csv','GET',null,{cookie},true);
  const csv=Buffer.from(r.bytes).toString();
  assert(csv.includes('rank,agentId,name,score')&&csv.includes('Fast'),label+' CSV export');
  r=await call('/api/analytics/export?format=json','GET',null,{cookie});
  assert(r.j.agents.length===2,label+' JSON export');
  r=await call('/api/analytics/agents?period=today','GET',null,{cookie});
  assert(r.j.period.key==='today'&&r.j.totals.messages===2,label+' period filter today');

  // isolation: second owner sees none of these
  r=await call('/api/auth/register','POST',{email:'b'+Date.now()+Math.random()+'@x.io',password:'password123',name:'Other'});
  const cookie2=r.headers.get('set-cookie').split(';')[0];
  r=await call('/api/analytics/agents','GET',null,{cookie:cookie2});
  assert(r.j.agents.length===0,label+' isolation: other owner sees no agents');
  r=await call('/api/analytics/agents/'+f.agentId,'GET',null,{cookie:cookie2});
  assert(r.status===404,label+' isolation: other owner cannot open detail');
}

const kv=new Map();
const env={MH_KV:{get:async k=>kv.get(k)??null,put:async(k,v)=>{kv.set(k,v)},delete:async k=>{kv.delete(k)}}};
await suite('worker', async(path,method='GET',body,headers={},raw=false)=>{
  const r=await worker.fetch(new Request('https://mindharbor.test'+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined}),env,{});
  if(raw) return {status:r.status,bytes:new Uint8Array(await r.arrayBuffer()),headers:r.headers};
  const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t} return {status:r.status,j,headers:r.headers};
});

const data=fs.mkdtempSync(path.join(os.tmpdir(),'mh-analytics-')); const port=4197;
const proc=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url).pathname,env:{...process.env,PORT:String(port),MINDHARBOR_DATA:data},stdio:'pipe'});
try{
  for(let i=0;i<50;i++){ try{ const r=await fetch(`http://127.0.0.1:${port}/api/health`); if(r.ok)break; }catch{} await new Promise(r=>setTimeout(r,200)); }
  await suite('local', async(path,method='GET',body,headers={},raw=false)=>{
    const r=await fetch(`http://127.0.0.1:${port}`+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined});
    if(raw) return {status:r.status,bytes:new Uint8Array(await r.arrayBuffer()),headers:r.headers};
    const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t} return {status:r.status,j,headers:r.headers};
  });
} finally { proc.kill(); fs.rmSync(data,{recursive:true,force:true}); }
console.log('ALL MINDHARBOR ANALYTICS TESTS PASSED');
