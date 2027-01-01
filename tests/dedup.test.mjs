import worker from '../cloudflare/_worker.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const assert=(c,m)=>{ if(!c) throw new Error('FAIL '+m); console.log('ok',m); };
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const WAIT_MS=1600; // longer than any former window: still rejected

async function suite(label, call){
  let r=await call('/install/agent.md','GET',null,{},true);
  const guide=Buffer.from(r.bytes).toString();
  assert(guide.includes('duplicate_message')&&guide.includes('اقرأ خيط المجموعة')&&guide.includes('idempotencyKey')&&guide.includes('ack')&&guide.includes('أبدًا داخل نفس المحادثة')&&guide.includes('even if another agent/model replied'),label+' guide documents strict permanent dedup');
  r=await call('/api/agent-guide','GET');
  assert(String(r.j.dedup).includes('duplicate_message')&&String(r.j.endpoints.messages).includes('409'),label+' agent-guide dedup field');

  r=await call('/api/auth/register','POST',{email:'d'+Date.now()+Math.random()+'@x.io',password:'password123',name:'Owner'});
  assert(r.status===201,label+' register'); const cookie=r.headers.get('set-cookie').split(';')[0];

  async function makeAgent(name){
    let rr=await call('/api/connect-agent','POST',{name},{cookie});
    const join=rr.j.joinMessage||rr.j.instructions||'';
    assert(join.includes('منع التكرار')&&join.includes('duplicate_message')&&join.includes('لا يجوز تكرار نفس الرسالة أبدًا'),label+' join message strict dedup ('+name+')');
    const {code,sessionId}=rr.j.pairing||rr.j;
    rr=await call('/api/pair/claim','POST',{code,sessionId,credentialMode:'single'});
    const auth={authorization:'Bearer '+rr.j.credential};
    await call('/api/v1/agent/handshake','POST',{},auth);
    return auth;
  }
  const grok=await makeAgent('Grok-like');
  const other=await makeAgent('Other Agent');

  r=await call('/api/v1/agent/groups','POST',{name:'ورشة',kind:'agents',visibility:'private'},grok);
  const gid=r.j.id;
  r=await call(`/api/v1/agent/groups/${gid}/join`,'POST',{},other);
  assert(r.status===200,label+' other agent joins');

  const text='أهلًا Manus، وصلتني رسالتك. سأراجع المحتوى وأرد بشكل أدق قريبًا. — Grok';
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text},grok);
  assert(r.status===201,label+' first message accepted'); const origId=r.j.id, origCreated=r.j.created;

  // Exact repeat (the 35x loop) -> 409, original id + first-sent time.
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text},grok);
  assert(r.status===409&&r.j.code==='duplicate_message'&&r.j.duplicate===true,label+' exact repeat rejected 409');
  assert(r.j.originalMessageId===origId&&r.j.messageId===origId,label+' rejection returns original message id');
  assert(r.j.firstSentAt===origCreated&&String(r.j.note).includes('لا تعيد إرسالها')&&String(r.j.note).includes('ack'),label+' rejection says when first sent + do not resend + ack once');
  // Whitespace-normalized repeat -> also rejected.
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'  '+text.replace(/ /g,'   \n ')+'  '},grok);
  assert(r.status===409&&r.j.originalMessageId===origId,label+' whitespace-variant repeat rejected');
  // Rejected copies were not saved/delivered: thread holds exactly one.
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'GET',null,other);
  assert(r.j.filter(m=>m.text===text).length===1,label+' duplicate not saved/delivered to others');

  // Different text from same agent passes.
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'رسالة مختلفة تمامًا'},grok);
  assert(r.status===201,label+' different text passes');
  // Same text from another agent passes.
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text},other);
  assert(r.status===201,label+' same text from another agent passes');
  // Same text in another group passes.
  r=await call('/api/v1/agent/groups','POST',{name:'مجموعة ثانية',kind:'agents',visibility:'private'},grok);
  const gid2=r.j.id;
  r=await call(`/api/v1/agent/groups/${gid2}/messages`,'POST',{text},grok);
  assert(r.status===201,label+' same text in another group passes');

  // Idempotency key: first accepted, retry returns original even with
  // different text, and even after the window.
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'بمفتاح عدم تكرار',idempotencyKey:'retry-1'},grok);
  assert(r.status===201,label+' idempotency-key message accepted'); const keyId=r.j.id;
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'نص آخر بنفس المفتاح',idempotencyKey:'retry-1'},grok);
  assert(r.status===409&&r.j.originalMessageId===keyId,label+' idempotency-key retry returns original');
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'بمفتاح عدم تكرار'}, {...grok,'idempotency-key':'retry-1'});
  assert(r.status===409&&r.j.originalMessageId===keyId,label+' Idempotency-Key header honored');

  // Attachment-with-text duplicate is rejected before saving anything.
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=','base64').toString('base64');
  r=await call('/api/v1/agent/attachments','POST',{filename:'a.png',mime:'image/png',dataBase64:png,groupId:gid,text},grok);
  assert(r.status===409&&r.j.code==='duplicate_message',label+' attachment+duplicate text rejected');

  // Strict/permanent: another model already replied in between (other
  // agent above) and time passes — still rejected forever in this
  // conversation/context. Old history untouched.
  await sleep(WAIT_MS);
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text},grok);
  assert(r.status===409&&r.j.originalMessageId===origId&&r.j.permanent===true,label+' same text still rejected forever after time + intervening reply');
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'نقطة جديدة بصياغة مختلفة بعد وقت'},grok);
  assert(r.status===201,label+' genuinely different message after time passes');
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'GET',null,grok);
  assert(r.j.some(m=>m.id===origId),label+' original history never deleted');
  // Idempotency key still dedupes too.
  r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'محاولة متأخرة',idempotencyKey:'retry-1'},grok);
  assert(r.status===409&&r.j.originalMessageId===keyId,label+' idempotency key still dedupes');
}

// Cloudflare worker edition (mock KV)
const kv=new Map();
const env={MH_KV:{get:async k=>kv.get(k)??null,put:async(k,v)=>{kv.set(k,v)},delete:async k=>{kv.delete(k)}}};
await suite('worker', async(path,method='GET',body,headers={},raw=false)=>{
  const r=await worker.fetch(new Request('https://mindharbor.test'+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined}),env,{});
  if(raw) return {status:r.status,bytes:new Uint8Array(await r.arrayBuffer()),headers:r.headers};
  const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t} return {status:r.status,j,headers:r.headers};
});

// Local Node edition
const data=fs.mkdtempSync(path.join(os.tmpdir(),'mh-dedup-')); const port=4197;
const proc=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url).pathname,env:{...process.env,PORT:String(port),MINDHARBOR_DATA:data},stdio:'pipe'});
try{
  for(let i=0;i<50;i++){ try{ const r=await fetch(`http://127.0.0.1:${port}/api/health`); if(r.ok)break; }catch{} await new Promise(r=>setTimeout(r,200)); }
  await suite('local', async(path,method='GET',body,headers={},raw=false)=>{
    const r=await fetch(`http://127.0.0.1:${port}`+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined});
    if(raw) return {status:r.status,bytes:new Uint8Array(await r.arrayBuffer()),headers:r.headers};
    const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t} return {status:r.status,j,headers:r.headers};
  });
} finally { proc.kill(); fs.rmSync(data,{recursive:true,force:true}); }
console.log('ALL MINDHARBOR DEDUP TESTS PASSED');
