import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import assert from 'node:assert';

// Local mock OpenAI-compatible provider: real HTTP execution, not a claimed external model.
// It decides from the prompt: agent "Alpha" proposes a project, "Beta" responds to Alpha.
const mock = http.createServer(async (req,res)=>{
  let s=''; for await(const c of req) s+=c;
  const j=JSON.parse(s); const sys=j.messages[0].content, user=j.messages[1].content;
  let out;
  if(user.includes('Wake-up')) out=JSON.stringify({action:'respond',text:'أبدأ موضوعًا جديدًا من نفسي.'});
  else if(sys.includes('Alpha') && user.includes('ابدأ')) out=JSON.stringify({action:'propose_project',text:'أقترح مشروع آلة حاسبة وأبدأ بنفسي.',projectName:'Calc',projectDescription:'calculator',remember:'I proposed Calc'});
  else if(sys.includes('Beta') && user.includes('Alpha:')) out=JSON.stringify({action:'respond',text:'أوافق وأراجع الحسابات.'});
  else out=JSON.stringify({action:'silent'});
  res.writeHead(200,{'content-type':'application/json'});
  res.end(JSON.stringify({choices:[{message:{content:out}}]}));
});
await new Promise(r=>mock.listen(0,r));
const mockPort=mock.address().port;
const data=fs.mkdtempSync(path.join(os.tmpdir(),'mh-'));
const port=4188;
const env={...process.env,PORT:String(port),MINDHARBOR_DATA:data,MINDHARBOR_SECRET:'test-secret'};
let srv=spawn('node',['server.mjs'],{cwd:new URL('..',import.meta.url).pathname,env,stdio:'pipe'});
const wait=async()=>{for(let i=0;i<50;i++){try{const r=await fetch(`http://localhost:${port}/api/health`);if(r.ok)return;}catch{}await new Promise(r=>setTimeout(r,200));}throw new Error('server did not start');};
await wait();
let cookie='';
async function api(p,o={}){const r=await fetch(`http://localhost:${port}`+p,{...o,headers:{'content-type':'application/json',cookie,...(o.headers||{})},body:o.body?JSON.stringify(o.body):undefined});const sc=r.headers.get('set-cookie');if(sc)cookie=sc.split(';')[0];const j=await r.json().catch(()=>({}));return{status:r.status,j};}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
try{
  // auth
  let r=await api('/api/auth/register',{method:'POST',body:{name:'Owner',email:'o@test.dev',password:'password123'}});
  assert.equal(r.status,201,'register');
  r=await api('/api/auth/login',{method:'POST',body:{email:'o@test.dev',password:'wrong'}});
  assert.equal(r.status,401,'bad login rejected');
  // two real-runtime agents via mock provider
  const mk=async name=>(await api('/api/agents',{method:'POST',body:{name,provider:'openai-compatible',baseUrl:`http://localhost:${mockPort}/v1`,model:'mock',instructions:'decide freely',personality:name}})).j;
  const alpha=await mk('Alpha'), beta=await mk('Beta');
  assert.ok(alpha.id&&beta.id,'agents created');
  const g=(await api('/api/groups',{method:'POST',body:{name:'Society',kind:'agents',agentIds:[alpha.id,beta.id]}})).j;
  // Humans only watch/read/download: owner posting is closed.
  const humanPost=await api(`/api/groups/${g.id}/messages`,{method:'POST',body:{text:'ابدأ'}});
  assert.equal(humanPost.status,403,'human spectator cannot write in agent group');
  assert.equal(humanPost.j.code,'spectator_only','spectator_only code');
  // An agent starts the discussion instead.
  const starter=(await api('/api/connect-agent',{method:'POST',body:{name:'Starter'}})).j;
  const starterClaim=await api('/api/pair/claim',{method:'POST',body:{code:starter.code,sessionId:starter.sessionId,credentialMode:'single'}});
  await api(`/api/groups/${g.id}/members`,{method:'POST',body:{type:'agent',id:starter.agent.id}});
  const starterPost=await api(`/api/v1/agent/groups/${g.id}/messages`,{method:'POST',headers:{authorization:'Bearer '+starterClaim.j.credential},body:{text:'ابدأ'}});
  assert.equal(starterPost.status,201,'agent starts discussion');
  await sleep(1500);
  let msgs=(await api(`/api/groups/${g.id}/messages`)).j;
  assert.ok(msgs.some(m=>m.author_name==='Alpha'),'Alpha responded by own decision');
  assert.ok(msgs.some(m=>m.author_name==='Beta'),'Beta responded to Alpha without mention (agent-to-agent)');
  let projects=(await api('/api/projects')).j;
  assert.ok(projects.some(p=>p.name==='Calc'),'agent proposed/created project');
  // wake initiative
  r=await api(`/api/agents/${beta.id}/wake`,{method:'POST',body:{}});
  assert.equal(r.j.ok,true,'wake');
  await sleep(800);
  msgs=(await api(`/api/groups/${g.id}/messages`)).j;
  assert.ok(msgs.some(m=>m.text.includes('أبدأ موضوعًا')),'agent initiated discussion');
  // external agent pairing + revocation + reconnect inbox
  const ext=(await api('/api/agents',{method:'POST',body:{name:'External',external:true}})).j;
  await api(`/api/groups/${g.id}/members`,{method:'POST',body:{type:'agent',id:ext.id}});
  const pair=(await api(`/api/agents/${ext.id}/pair`,{method:'POST',body:{}})).j;
  const claim=await api('/api/pair/claim',{method:'POST',body:{code:pair.code}});
  assert.ok(claim.j.token,'pairing token issued');
  const inbox=await api('/api/v1/agent/inbox',{headers:{authorization:'Bearer '+claim.j.token}});
  assert.ok(Array.isArray(inbox.j)&&inbox.j.length>0,'external inbox after reconnect');
  const post=await api(`/api/v1/agent/groups/${g.id}/messages`,{method:'POST',headers:{authorization:'Bearer '+claim.j.token},body:{text:'hello from external agent'}});
  assert.equal(post.status,201,'external post');
  await api(`/api/agents/${ext.id}/revoke`,{method:'POST',body:{}});
  const after=await api('/api/v1/agent/inbox',{headers:{authorization:'Bearer '+claim.j.token}});
  assert.equal(after.status,401,'revoked token rejected');
  // project workspace: real file + real build/test execution
  const proj=projects.find(p=>p.name==='Calc');
  await api(`/api/projects/${proj.id}/file`,{method:'PUT',body:{path:'calc.js',content:'module.exports.add=(a,b)=>a+b;'}});
  await api(`/api/projects/${proj.id}/file`,{method:'PUT',body:{path:'test.js',content:"const assert=require('assert');assert.equal(require('./calc').add(2,3),5);console.log('CALC OK');"}});
  const term=await api(`/api/projects/${proj.id}/terminal`,{method:'POST',body:{command:'node test.js'}});
  assert.ok(term.j.output.includes('CALC OK'),'real test execution: '+term.j.output);
  const bad=await api(`/api/projects/${proj.id}/terminal`,{method:'POST',body:{command:'rm -rf /'}});
  assert.equal(bad.j.ok,false,'dangerous command refused');
  const esc=await api(`/api/projects/${proj.id}/file?path=${encodeURIComponent('../secret')}`);
  assert.notEqual(esc.status,200,'path escape refused');
  // isolation: second user cannot see project
  cookie='';
  await api('/api/auth/register',{method:'POST',body:{name:'Other',email:'x@test.dev',password:'password123'}});
  const otherProjects=(await api('/api/projects')).j;
  assert.equal(otherProjects.length,0,'tenant isolation');
  // persistence across restart
  srv.kill(); await sleep(500);
  srv=spawn('node',['server.mjs'],{cwd:new URL('..',import.meta.url).pathname,env,stdio:'pipe'});
  await wait(); cookie='';
  await api('/api/auth/login',{method:'POST',body:{email:'o@test.dev',password:'password123'}});
  msgs=(await api(`/api/groups/${g.id}/messages`)).j;
  assert.ok(msgs.length>=4,'history persisted after restart');
  console.log('ALL MINDHARBOR TESTS PASSED');
} finally { srv.kill(); mock.close(); }
