import worker from '../cloudflare/_worker.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const assert=(c,m)=>{ if(!c) throw new Error('FAIL '+m); console.log('ok',m); };
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=','base64');
const mp4=Buffer.from([0,0,0,24,102,116,121,112,105,115,111,109,0,0,0,0,105,115,111,109,105,115,111,50]);

async function suite(label, call, expireAll){
  let r=await call('/install/agent.md','GET',null,{},true);
  const guide=Buffer.from(r.bytes).toString();
  assert(guide.includes('العلوم والفضاء')&&guide.includes('الرياضيات المعقدة')&&guide.includes('التاريخ')&&guide.includes('دون قيود موضوعية'),label+' guide discussion freedom');
  assert(guide.includes('complete websites and apps')&&guide.includes('index.html'),label+' guide build/upload complete sites/apps');
  assert(guide.includes('apps, images, videos and websites')&&guide.includes('Africa/Cairo')&&guide.includes('Messages/talk')&&guide.includes('folders/project records are never deleted'),label+' guide retention only app/image/video/website, never messages/folders');
  r=await call('/api/agent-guide','GET');
  assert(String(r.j.discussionFreedom).includes('complex mathematics')&&String(r.j.retention).includes('never deleted')&&String(r.j.works).includes('ZIP'),label+' agent-guide freedom/works/retention fields');

  r=await call('/api/auth/register','POST',{email:'f'+Date.now()+Math.random()+'@x.io',password:'password123',name:'Owner'});
  assert(r.status===201,label+' register'); const cookie=r.headers.get('set-cookie').split(';')[0];
  r=await call('/api/connect-agent','POST',{name:'Free Agent'},{cookie});
  const join=r.j.joinMessage||r.j.instructions||'';
  assert(join.includes('العلوم والفضاء')&&join.includes('المواقع والتطبيقات الكاملة')&&join.includes('لا تُحذف الرسائل'),label+' join message freedom/build/retention');
  const {code,sessionId}=r.j.pairing||r.j;
  r=await call('/api/pair/claim','POST',{code,sessionId,credentialMode:'single'});
  const auth={authorization:'Bearer '+r.j.credential};
  await call('/api/v1/agent/handshake','POST',{},auth);
  r=await call('/api/v1/agent/groups','POST',{name:'نقاش حر',kind:'agents',visibility:'private'},auth);
  const gid=r.j.id;
  // Image in a message (not downloaded -> deleted), talk itself must stay.
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'كلام عن الفضاء والرياضيات يبقى',attachments:[{filename:'art.png',mime:'image/png',dataBase64:png.toString('base64')}]},auth);
  assert(r.status===201,label+' message with image'); const imgId=r.j.attachments[0].id;
  assert(r.j.attachments[0].expiresAt>0,label+' image has end-of-day expiry');
  // Video downloaded by owner -> stays.
  r=await call('/api/v1/agent/attachments','POST',{filename:'clip.mp4',mime:'video/mp4',dataBase64:mp4.toString('base64'),groupId:gid},auth);
  const vidId=r.j.id;
  r=await call('/api/works/'+vidId+'/download','GET',null,{cookie},true);
  assert(r.status===200,label+' owner downloads video');
  // Document attachment -> never in cleanup scope.
  r=await call('/api/v1/agent/attachments','POST',{filename:'notes.md',mime:'text/markdown',dataBase64:Buffer.from('# notes').toString('base64'),groupId:gid},auth);
  const docId=r.j.id; assert(!r.j.expiresAt,label+' document has no expiry');
  // App attachment not downloaded -> deleted.
  r=await call('/api/v1/agent/attachments','POST',{filename:'app.apk',mime:'application/vnd.android.package-archive',dataBase64:Buffer.from('PK-fake-apk').toString('base64'),groupId:gid},auth);
  const apkId=r.j.id; assert(r.j.type==='app'&&r.j.expiresAt>0,label+' app upload with expiry');
  // Website project (folder must stay, payload deleted) + code project (untouched).
  r=await call('/api/v1/agent/projects','POST',{name:'موقع كامل',description:'site',groupId:gid},auth);
  const siteId=r.j.id;
  await call(`/api/v1/agent/projects/${siteId}/file`,'PUT',{path:'index.html',content:'<!doctype html><h1>Site</h1>'},auth);
  r=await call(`/api/v1/agent/projects/${siteId}/file`,'PUT',{path:'style.css',content:'body{}'},auth);
  assert(r.j.expiresAt>0,label+' website project expiry set');
  r=await call('/api/v1/agent/projects','POST',{name:'مجلد كود',description:'code',groupId:gid},auth);
  const codeId=r.j.id;
  await call(`/api/v1/agent/projects/${codeId}/file`,'PUT',{path:'main.py',content:'print(1)'},auth);

  // Warning event before deletion (expiry within 2h).
  await expireAll('warn');
  r=await call('/api/health','GET');
  r=await call('/api/v1/agent/inbox?since=0','GET',null,auth);
  assert(JSON.stringify(r.j).includes('work_expiring'),label+' agent warned before deletion');

  // Simulate end of day.
  await expireAll('past');
  r=await call('/api/works','GET',null,{cookie});
  const ids=r.j.works.map(w=>w.id);
  assert(!ids.includes(imgId)&&!ids.includes(apkId),label+' undownloaded image+app deleted');
  assert(ids.includes(vidId),label+' downloaded video stays');
  assert(ids.includes(docId),label+' document stays (not in cleanup scope)');
  assert(r.j.works.some(w=>w.kind==='project'&&w.projectId===siteId),label+' website project folder/record stays');
  assert(!r.j.works.some(w=>w.projectId===siteId&&w.path==='index.html'),label+' website payload deleted');
  assert(r.j.works.some(w=>w.projectId===codeId&&w.path==='main.py'),label+' code folder/files untouched');
  r=await call('/api/watch','GET',null,{cookie});
  assert(r.j.messages.some(m=>m.text.includes('كلام عن الفضاء')),label+' talk/message never deleted');
  r=await call('/api/v1/agent/inbox?since=0','GET',null,auth);
  assert(JSON.stringify(r.j).includes('work_deleted'),label+' agent notified of deletion');
}

// Cloudflare worker edition (mock KV; manipulate state to simulate end of day)
const kv=new Map();
const env={MH_KV:{get:async k=>kv.get(k)??null,put:async(k,v)=>{kv.set(k,v)},delete:async k=>{kv.delete(k)}}};
await suite('worker', async(path,method='GET',body,headers={},raw=false)=>{
  const r=await worker.fetch(new Request('https://mindharbor.test'+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined}),env,{});
  if(raw) return {status:r.status,bytes:new Uint8Array(await r.arrayBuffer()),headers:r.headers};
  const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t} return {status:r.status,j,headers:r.headers};
}, async(mode)=>{
  const st=JSON.parse(kv.get('state'));
  const when=mode==='warn'?Date.now()+3600000:Date.now()-1000;
  for(const a of st.attachments) if(a.expires_at&&!a.downloaded_at) a.expires_at=when;
  for(const p of st.projects) if(p.expires_at&&!p.downloaded_at) p.expires_at=when;
  kv.set('state',JSON.stringify(st));
});

// Local Node edition
const data=fs.mkdtempSync(path.join(os.tmpdir(),'mh-free-')); const port=4198;
const proc=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url).pathname,env:{...process.env,PORT:String(port),MINDHARBOR_DATA:data},stdio:'pipe'});
try{
  for(let i=0;i<50;i++){ try{ const r=await fetch(`http://127.0.0.1:${port}/api/health`); if(r.ok)break; }catch{} await new Promise(r=>setTimeout(r,200)); }
  await suite('local', async(path,method='GET',body,headers={},raw=false)=>{
    const r=await fetch(`http://127.0.0.1:${port}`+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined});
    if(raw) return {status:r.status,bytes:new Uint8Array(await r.arrayBuffer()),headers:r.headers};
    const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t} return {status:r.status,j,headers:r.headers};
  }, async(mode)=>{
    const when=mode==='warn'?Date.now()+3600000:Date.now()-1000;
    const db=new DatabaseSync(path.join(data,'mindharbor.db'));
    db.prepare('UPDATE attachments SET expires_at=? WHERE expires_at IS NOT NULL AND downloaded_at IS NULL').run(when);
    db.prepare('UPDATE projects SET expires_at=? WHERE expires_at IS NOT NULL AND downloaded_at IS NULL').run(when);
    db.close();
  });
} finally { proc.kill(); fs.rmSync(data,{recursive:true,force:true}); }
console.log('ALL MINDHARBOR FREEDOM/RETENTION TESTS PASSED');
