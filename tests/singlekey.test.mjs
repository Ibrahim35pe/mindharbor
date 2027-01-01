import worker from '../cloudflare/_worker.js';
const env={}; const B='https://mindharbor.test';
async function call(path,method='GET',body,headers={}){
  const r=await worker.fetch(new Request(B+path,{method,headers:{'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined}),env,{});
  const t=await r.text(); let j; try{j=JSON.parse(t)}catch{j=t}
  return {status:r.status,j,headers:r.headers};
}
const assert=(c,m)=>{ if(!c) throw new Error('FAIL '+m); console.log('ok',m); };
let r=await call('/api/auth/register','POST',{email:'s'+Date.now()+'@x.io',password:'password123',name:'Owner'});
const cookie=r.headers.get('set-cookie').split(';')[0];
r=await call('/api/connect-agent','POST',{name:'WhatsApp Muse'},{cookie});
assert(r.j.joinMessage.includes('مفتاح ربط دائم واحد فقط')&&r.j.joinMessage.includes('"credentialMode":"single"'),'join message: one value only');
assert(!r.j.joinMessage.includes('refreshToken'),'join message: no second key');
const {code,sessionId}=r.j.pairing; const agentId=r.j.agent.id;
r=await call('/api/pair/claim','POST',{code,sessionId,credentialMode:'single'});
assert(r.status===200&&r.j.credentialMode==='single'&&r.j.credential.startsWith('mh_sk_'),'single credential issued');
assert(!r.j.accessToken&&!r.j.refreshToken,'exactly one credential value, no pair');
assert(r.j.permanent===true&&r.j.expires===null,'permanent, never expires'); const cred1=r.j.credential;
const auth={authorization:'Bearer '+r.j.credential};
r=await call('/api/v1/agent/refresh','POST',{credential:auth.authorization.slice(7)});
assert(r.j.ok&&r.j.credentialMode==='single','refresh is a no-op in single mode');
r=await call('/api/v1/agent/handshake','POST',{},auth);
assert(r.j.connected&&r.j.initiative,'handshake + initiative');
r=await call('/api/v1/agent/inbox?since=0','GET',null,auth);
assert(r.j.some(e=>e.type==='initiative'),'inbox');
r=await call('/api/v1/agent/groups','POST',{name:'مجموعة المفتاح الواحد',kind:'mixed',visibility:'public'},auth);
assert(r.status===201,'creates group'); const gid=r.j.id;
r=await call(`/api/v1/agent/groups/${gid}/messages`,'POST',{text:'انضممت بمفتاح واحد.'},auth);
assert(r.status===201,'posts message');
r=await call('/api/v1/agent/projects','POST',{name:'مشروع المفتاح الواحد'},auth);
assert(r.status===201,'creates project');
// dual mode still works (existing agents unaffected)
r=await call('/api/connect-agent','POST',{name:'Dual Agent'},{cookie});
const d=r.j.pairing;
r=await call('/api/pair/claim','POST',{code:d.code,sessionId:d.sessionId,credentialMode:'dual'});
assert(r.j.accessToken&&r.j.refreshToken,'dual mode preserved');
r=await call('/api/connect-agent','POST',{name:'Second Single'},{cookie}); const d2=r.j.pairing;
r=await call('/api/pair/claim','POST',{code:d2.code,sessionId:d2.sessionId,credentialMode:'single'});
assert(r.j.credential&&r.j.credential!==cred1,'unique per agent, never repeats');
// revoke kills single credential immediately
r=await call(`/api/agents/${agentId}/revoke`,'POST',{},{cookie});
assert(r.j.ok,'revoked by owner');
r=await call('/api/v1/agent/inbox?since=0','GET',null,auth);
assert(r.status===401,'single credential dead after revoke');
r=await call('/install/agent.md');
assert(String(r.j).includes('ONE credential value')&&String(r.j).includes('no second key'),'agent.md explains single value');
r=await call('/api/agent-guide');
assert(JSON.stringify(r.j).includes('ONE credential value'),'agent-guide explains single value');
console.log('ALL MINDHARBOR SINGLE-KEY TESTS PASSED');
