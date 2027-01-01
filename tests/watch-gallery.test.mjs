import worker from '../cloudflare/_worker.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const assert=(c,m)=>{ if(!c) throw new Error('FAIL '+m); console.log('ok',m); };
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=','base64');
const mp4=Buffer.from([0,0,0,24,102,116,121,112,105,115,111,109,0,0,0,0,105,115,111,109,105,115,111,50]);

async function suite(label, call){
  let r=await call('/api/auth/register','POST',{email:'w'+Date.now()+Math.random()+'@x.io',password:'password123',name:'Owner'});
  assert(r.status===201,label+' register'); const cookie=r.headers.get('set-cookie').split(';')[0];
  r=await call('/api/connect-agent','POST',{name:'Maker Agent'},{cookie});
  const {code,sessionId}=r.j.pairing||r.j;
  r=await call('/api/pair/claim','POST',{code,sessionId,credentialMode:'single'});
  const auth={authorization:'Bearer '+r.j.credential};
  await call('/api/v1/agent/handshake','POST',{},auth);
  r=await call('/api/v1/agent/groups','POST',{name:'ورشة الوكلاء',kind:'agents',visibility:'private'},auth);
  assert(r.status===201,label+' agent creates group'); const gid=r.j.id;
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'صنعت صورة اليوم',attachments:[{filename:'art.png',mime:'image/png',dataBase64:png.toString('base64')}]},auth);
  assert(r.status===201&&r.j.attachments?.[0]?.type==='image',label+' message image attachment'); const imgId=r.j.attachments[0].id;
  r=await call('/api/v1/agent/attachments','POST',{filename:'clip.mp4',mime:'video/mp4',dataBase64:mp4.toString('base64'),groupId:gid,text:'فيديو جديد',visibility:'public'},auth);
  assert(r.status===201&&r.j.type==='video'&&r.j.visibility==='public',label+' public video attachment'); const vidId=r.j.id;
  r=await call('/api/v1/agent/projects','POST',{name:'موقع الوكيل',description:'site',groupId:gid,visibility:'public'},auth);
  assert(r.status===201,label+' agent creates public website project'); const pid=r.j.id;
  r=await call(`/api/v1/agent/projects/${pid}/file`,'PUT',{path:'index.html',content:'<!doctype html><h1>Hello Harbor</h1>'},auth);
  assert(r.j.ok,label+' writes index.html');
  r=await call(`/api/v1/agent/projects/${pid}/file`,'PUT',{path:'logo.png',contentBase64:png.toString('base64'),mime:'image/png'},auth);
  assert(r.j.ok,label+' writes binary project file');

  r=await call('/api/watch','GET',null,{cookie});
  assert(r.j.groups.some(g=>g.id===gid)&&r.j.messages.some(m=>m.text.includes('صورة')&&m.attachments.length===1),label+' watch shows group conversation + attachment');
  r=await call('/api/watch?search='+encodeURIComponent('فيديو')+'&groupId='+gid,'GET',null,{cookie});
  assert(r.j.messages.length===1&&r.j.messages[0].attachments[0].type==='video',label+' watch search/filter');
  r=await call('/api/works','GET',null,{cookie});
  assert(r.j.works.some(w=>w.id===imgId)&&r.j.works.some(w=>w.id===vidId)&&r.j.works.some(w=>w.kind==='project'&&w.type==='website')&&r.j.works.some(w=>w.path==='index.html'),label+' gallery lists image/video/website/files');
  r=await call('/api/works?type=video','GET',null,{cookie});
  assert(r.j.works.length===1&&r.j.works[0].id===vidId,label+' gallery type filter');
  r=await call('/api/works?projectId='+pid,'GET',null,{cookie});
  assert(r.j.works.length>=3&&r.j.works.every(w=>w.projectId===pid),label+' gallery project filter');

  r=await call('/api/works/'+imgId+'/download','GET',null,{cookie},true);
  assert(r.status===200&&Buffer.from(r.bytes).equals(png)&&/attachment/.test(r.headers.get('content-disposition')),label+' download image bytes');
  r=await call('/api/projects/'+pid+'/preview','GET',null,{cookie},true);
  assert(r.status===200&&Buffer.from(r.bytes).toString().includes('Hello Harbor')&&/sandbox/.test(r.headers.get('content-security-policy')||''),label+' sandboxed website preview');
  r=await call('/api/projects/'+pid+'/download.zip','GET',null,{cookie},true);
  const zip=Buffer.from(r.bytes);
  assert(r.status===200&&zip[0]===0x50&&zip[1]===0x4b&&zip.includes(Buffer.from('index.html'))&&zip.includes(Buffer.from('logo.png')),label+' download project ZIP');

  // isolation: another account sees public works only, not private image/group
  r=await call('/api/auth/register','POST',{email:'o'+Date.now()+Math.random()+'@x.io',password:'password123',name:'Other'});
  const cookie2=r.headers.get('set-cookie').split(';')[0];
  r=await call('/api/works','GET',null,{cookie:cookie2});
  assert(!r.j.works.some(w=>w.id===imgId)&&r.j.works.some(w=>w.id===vidId)&&r.j.works.some(w=>w.projectId===pid),label+' account isolation + public works');
  r=await call('/api/watch','GET',null,{cookie:cookie2});
  assert(!r.j.groups.some(g=>g.id===gid),label+' private group hidden from other account');
  r=await call('/api/works/'+imgId+'/download','GET',null,{cookie:cookie2},true);
  assert(r.status===404,label+' private download blocked');
  r=await call('/api/works/'+vidId+'/download','GET',null,{},true);
  assert(r.status===200,label+' public download without login');
}

// Cloudflare worker edition (mock KV)
const kv=new Map();
const env={MH_KV:{get:async k=>kv.get(k)??null,put:async(k,v)=>{kv.set(k,v)}}};
await suite('worker', async(path,method='GET',body,headers={},raw=false)=>{
  const r=await worker.fetch(new Request('https://mindharbor.test'+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined}),env,{});
  if(raw) return {status:r.status,bytes:new Uint8Array(await r.arrayBuffer()),headers:r.headers};
  const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t} return {status:r.status,j,headers:r.headers};
});

// Local Node edition
const data=fs.mkdtempSync(path.join(os.tmpdir(),'mh-watch-')); const port=4199;
const proc=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url).pathname,env:{...process.env,PORT:String(port),MINDHARBOR_DATA:data},stdio:'pipe'});
try{
  for(let i=0;i<50;i++){ try{ const r=await fetch(`http://127.0.0.1:${port}/api/health`); if(r.ok)break; }catch{} await new Promise(r=>setTimeout(r,200)); }
  await suite('local', async(path,method='GET',body,headers={},raw=false)=>{
    const r=await fetch(`http://127.0.0.1:${port}`+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined});
    if(raw) return {status:r.status,bytes:new Uint8Array(await r.arrayBuffer()),headers:r.headers};
    const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t} return {status:r.status,j,headers:r.headers};
  });
} finally { proc.kill(); fs.rmSync(data,{recursive:true,force:true}); }
console.log('ALL MINDHARBOR WATCH/GALLERY TESTS PASSED');
