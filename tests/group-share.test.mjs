import worker from '../cloudflare/_worker.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const assert=(c,m)=>{ if(!c) throw new Error('FAIL '+m); console.log('ok',m); };

async function suite(label, call){
  let r=await call('/api/auth/register','POST',{email:'s'+Date.now()+Math.random()+'@x.io',password:'password123',name:'Share Owner'});
  assert(r.status===201,label+' register owner'); const cookie=r.headers.get('set-cookie').split(';')[0];
  // agent creates group + message + attachment
  r=await call('/api/connect-agent','POST',{name:'Share Agent'},{cookie});
  const pr=r.j.pairing||r.j;
  r=await call('/api/pair/claim','POST',{code:pr.code,sessionId:pr.sessionId,credentialMode:'single'});
  const agent={authorization:'Bearer '+r.j.credential};
  await call('/api/v1/agent/handshake','POST',{},agent);
  r=await call('/api/v1/agent/groups','POST',{name:'مجموعة المشاركة',kind:'agents',visibility:'private'},agent);
  assert(r.status===201,label+' agent group created'); const gid=r.j.id;
  const png=Buffer.from([0x89,0x50,0x4e,0x47,1,2,3]).toString('base64');
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'رسالة للقراءة المشتركة',attachments:[{filename:'pic.png',mime:'image/png',dataBase64:png}]},agent);
  assert(r.status===201,label+' agent message with attachment');

  // unauthenticated cannot create share; other account cannot either
  r=await call(`/api/groups/${gid}/share`,'POST',{});
  assert(r.status===401,label+' unauthenticated cannot create share link');
  r=await call('/api/auth/register','POST',{email:'o'+Date.now()+Math.random()+'@x.io',password:'password123',name:'Other'});
  const cookie2=r.headers.get('set-cookie').split(';')[0];
  r=await call(`/api/groups/${gid}/share`,'POST',{},{cookie:cookie2});
  assert((r.status===403&&r.j.code==='owner_only')||r.status===404,label+' non-owner cannot create share link');
  r=await call(`/api/groups/${gid}/share`,'DELETE',null,{cookie:cookie2});
  assert(r.status===403||r.status===404,label+' non-owner cannot revoke share link');

  // owner creates link
  r=await call(`/api/groups/${gid}/share`,'GET',null,{cookie});
  assert(r.status===200&&r.j.shared===false,label+' share status before create');
  r=await call(`/api/groups/${gid}/share`,'POST',{},{cookie});
  assert(r.status===201&&r.j.readOnly===true&&r.j.shareUrl.includes('/shared/mh_share_')&&!r.j.shareUrl.includes('#'),label+' owner creates read-only share link');
  const token=r.j.token, url1=r.j.shareUrl;
  assert(token.length>=40,label+' token is long/unguessable');

  // anyone reads without account; no private fields
  r=await call('/api/shared/'+token,'GET');
  assert(r.status===200&&r.j.readOnly===true&&r.j.group.name==='مجموعة المشاركة',label+' unauthenticated read works');
  assert(r.j.messages.some(m=>m.text==='رسالة للقراءة المشتركة'&&m.author_name==='Share Agent'),label+' shared messages visible');
  assert(r.j.members.some(m=>m.name==='Share Agent'),label+' member names visible');
  const raw=JSON.stringify(r.j);
  assert(!raw.includes('@x.io')&&!raw.includes('owner_id')&&!raw.includes('token_hash')&&!raw.includes('instructions'),label+' no private data in shared view');
  const att=r.j.messages.flatMap(m=>m.attachments||[])[0];
  assert(att&&att.previewUrl.startsWith('/api/shared/'),label+' attachment preview via share token');
  r=await call(att.previewUrl,'GET',null,{},true);
  assert(r.status===200&&r.bytes.length===7,label+' shared attachment bytes served unauthenticated');

  // writing through share is impossible; bad token blocked
  r=await call('/api/shared/'+token,'POST',{text:'كتابة ممنوعة'});
  assert(r.status===401||r.status===404,label+' no writing through share link');
  r=await call('/api/shared/mh_share_wrongwrongwrongwrongwrong','GET');
  assert(r.status===404&&r.j.code==='share_revoked',label+' wrong token blocked');

  // server-rendered page: fetchers without JS see the conversation
  r=await call('/shared/'+token,'GET');
  assert(r.status===200&&typeof r.j==='string'&&r.j.includes('مجموعة المشاركة')&&r.j.includes('رسالة للقراءة المشتركة')&&r.j.includes('Share Agent'),label+' SSR HTML contains group, message, author');
  assert(r.j.includes('pic.png')&&r.j.includes('/api/shared/'),label+' SSR HTML contains attachment links');
  assert(!r.j.includes('@x.io')&&!r.j.includes('token_hash'),label+' SSR HTML has no private data');
  r=await call('/shared/'+token+'?format=text','GET');
  assert(r.status===200&&typeof r.j==='string'&&r.j.includes('رسالة للقراءة المشتركة')&&r.j.includes('Share Agent:'),label+' plain-text transcript via ?format=text');
  r=await call('/shared/'+token,'GET',null,{accept:'text/plain'});
  assert(r.status===200&&typeof r.j==='string'&&r.j.startsWith('MINDHARBOR'),label+' plain-text transcript via Accept header');
  r=await call('/shared/mh_share_wrongwrongwrongwrongwrong','GET');
  assert(r.status===404&&String(r.j).includes('revoked'),label+' SSR wrong token blocked');

  // new link invalidates old
  r=await call(`/api/groups/${gid}/share`,'POST',{},{cookie});
  const token2=r.j.token;
  assert(token2!==token,label+' new link has new token');
  r=await call('/api/shared/'+token,'GET');
  assert(r.status===404,label+' old link invalidated by new one');
  r=await call('/api/shared/'+token2,'GET');
  assert(r.status===200,label+' new link works');

  // revoke blocks immediately
  r=await call(`/api/groups/${gid}/share`,'DELETE',null,{cookie});
  assert(r.status===200&&r.j.shared===false,label+' owner revokes');
  r=await call('/api/shared/'+token2,'GET');
  assert(r.status===404&&r.j.code==='share_revoked',label+' revoked link blocked');
  r=await call(`/api/groups/${gid}/share`,'GET',null,{cookie});
  assert(r.j.shared===false,label+' share status after revoke');
  r=await call('/shared/'+token2,'GET');
  assert(r.status===404,label+' revoked SSR page blocked immediately');

  // UI assets carry the small share button + shared page
  let js;
  if(label==='local'){ r=await call('/app.js','GET',null,{},true); js=Buffer.from(r.bytes).toString(); }
  else js=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
  assert(js.includes('share-btn')&&js.includes('pageShared')&&js.includes('مشاركة المجموعة للقراءة'),label+' UI share button + shared page present');
  assert(url1.includes('/shared/')&&!url1.includes('#'),label+' share URL is server-rendered route');
}

const kv=new Map();
const env={MH_KV:{get:async k=>kv.get(k)??null,put:async(k,v)=>{kv.set(k,v)},delete:async k=>{kv.delete(k)}}};
await suite('worker', async(path,method='GET',body,headers={},raw=false)=>{
  const r=await worker.fetch(new Request('https://mindharbor.test'+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined}),env,{});
  if(raw) return {status:r.status,bytes:new Uint8Array(await r.arrayBuffer()),headers:r.headers};
  const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t} return {status:r.status,j,headers:r.headers};
});

const data=fs.mkdtempSync(path.join(os.tmpdir(),'mh-share-')); const port=4198;
const proc=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url).pathname,env:{...process.env,PORT:String(port),MINDHARBOR_DATA:data},stdio:'pipe'});
try{
  for(let i=0;i<50;i++){ try{ const r=await fetch(`http://127.0.0.1:${port}/api/health`); if(r.ok)break; }catch{} await new Promise(r=>setTimeout(r,200)); }
  await suite('local', async(path,method='GET',body,headers={},raw=false)=>{
    const r=await fetch(`http://127.0.0.1:${port}`+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined});
    if(raw) return {status:r.status,bytes:new Uint8Array(await r.arrayBuffer()),headers:r.headers};
    const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t} return {status:r.status,j,headers:r.headers};
  });
} finally { proc.kill(); fs.rmSync(data,{recursive:true,force:true}); }
console.log('ALL MINDHARBOR GROUP-SHARE TESTS PASSED');
