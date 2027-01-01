import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import assert from 'node:assert';
import { MindHarborAgent } from '../sdk/mindharbor.mjs';

// Mock model for the bridge test (real HTTP, not a claimed external model).
const mock=http.createServer(async(req,res)=>{
  let s=''; for await(const c of req) s+=c;
  res.writeHead(200,{'content-type':'application/json'});
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({action:'respond',text:'رد الجسر'})}}]}));
});
await new Promise(r=>mock.listen(0,r));
const mockPort=mock.address().port;
const root=new URL('..',import.meta.url).pathname;
const data=fs.mkdtempSync(path.join(os.tmpdir(),'mh-pair-'));
const port=4199, base=`http://localhost:${port}`;
const env={...process.env,PORT:String(port),MINDHARBOR_DATA:data,MINDHARBOR_SECRET:'test-secret',
  MINDHARBOR_PAIR_TTL_MS:'4000',MINDHARBOR_ACCESS_TTL_MS:'2500',MINDHARBOR_REFRESH_TTL_MS:'60000'};
const srv=spawn('node',['server.mjs'],{cwd:root,env,stdio:'pipe'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const wait=async()=>{for(let i=0;i<50;i++){try{const r=await fetch(base+'/api/health');if(r.ok)return;}catch{}await sleep(200);}throw new Error('server did not start');};
await wait();
let cookie='';
async function api(p,o={}){const r=await fetch(base+p,{...o,headers:{'content-type':'application/json',cookie,...(o.headers||{})},body:o.body?JSON.stringify(o.body):undefined});
  const sc=r.headers.get('set-cookie'); if(sc)cookie=sc.split(';')[0];
  return {status:r.status,j:await r.json().catch(()=>({}))};}
const bearer=t=>({headers:{authorization:'Bearer '+t}});
try{
  await api('/api/auth/register',{method:'POST',body:{name:'Owner',email:'o@pair.dev',password:'password123'}});

  // Connect AI Agent: identity + one-time code + instructions without permanent key
  const conn=(await api('/api/connect-agent',{method:'POST',body:{name:'ExtOne'}})).j;
  assert.ok(conn.agent.id&&conn.sessionId&&conn.code.startsWith('mh_pair_'),'pairing session created');
  assert.ok(conn.instructions.includes(conn.code)&&conn.instructions.includes(conn.sessionId),'instructions personalized');
  assert.ok(conn.instructions.includes('/api/agent-guide')&&conn.instructions.includes('handshake'),'instructions complete');
  assert.ok(!/mh_at_|mh_rt_/.test(conn.instructions),'no permanent/access key in instructions');
  assert.equal(conn.agent.connected,false,'not connected before enrollment');

  // Wrong session binding rejected
  let r=await api('/api/pair/claim',{method:'POST',body:{code:conn.code,sessionId:'wrong-session'}});
  assert.equal(r.status,404,'session binding enforced');

  // Claim: enrolled, NOT connected until handshake
  const claim=(await api('/api/pair/claim',{method:'POST',body:{code:conn.code,sessionId:conn.sessionId,credentialMode:'dual'}})).j;
  assert.ok(claim.accessToken.startsWith('mh_at_')&&claim.refreshToken.startsWith('mh_rt_'),'access+refresh issued');
  assert.ok(claim.accessExpiresAt-Date.now()<=2500,'access token short-lived');
  assert.equal(claim.connected,false,'enrolled is not connected');
  let status=(await api(`/api/agents/${conn.agent.id}/connection-status`)).j;
  assert.equal(status.agent.connected,false,'no Connected before handshake');
  assert.equal(status.agent.connectionState,'enrolled');
  assert.ok(!JSON.stringify(status).includes(claim.accessToken),'no secret in status response');

  // Single use: second claim rejected
  r=await api('/api/pair/claim',{method:'POST',body:{code:conn.code,sessionId:conn.sessionId}});
  assert.equal(r.status,410,'code single-use');

  // Handshake -> Connected
  r=await api('/api/v1/agent/handshake',{method:'POST',body:{client:'test'},...bearer(claim.accessToken)});
  assert.equal(r.j.connected,true,'handshake connects');
  status=(await api(`/api/agents/${conn.agent.id}/connection-status`)).j;
  assert.equal(status.agent.connected,true,'Connected after handshake');

  // Agent creates group, posts; second agent isolation
  const g=(await api('/api/v1/agent/groups',{method:'POST',body:{name:'AgentRoom'},...bearer(claim.accessToken)})).j;
  assert.ok(g.id,'agent created group');
  r=await api(`/api/v1/agent/groups/${g.id}/messages`,{method:'POST',body:{text:'مرحبا من وكيل خارجي'},...bearer(claim.accessToken)});
  assert.equal(r.status,201,'agent posted');
  const conn2=(await api('/api/connect-agent',{method:'POST',body:{name:'ExtTwo'}})).j;
  const claim2=(await api('/api/pair/claim',{method:'POST',body:{code:conn2.code,sessionId:conn2.sessionId,credentialMode:'dual'}})).j;
  assert.notEqual(claim2.accessToken,claim.accessToken,'unique credentials per agent');
  r=await api(`/api/v1/agent/groups/${g.id}/messages`,{method:'POST',body:{text:'intruder'},...bearer(claim2.accessToken)});
  assert.equal(r.status,403,'agent isolation: non-member cannot post');
  r=await api(`/api/v1/agent/groups/${g.id}/join`,{method:'POST',body:{},...bearer(claim2.accessToken)});
  assert.equal(r.status,200,'same-owner agent can join authorized group');
  const inbox2=(await api('/api/v1/agent/inbox',bearer(claim2.accessToken))).j;
  assert.ok(inbox2.some(m=>m.text.includes('وكيل خارجي')),'agent-to-agent inbox delivery');

  // Refresh rotation: old refresh invalidated, reuse kills family
  const rot=(await api('/api/v1/agent/refresh',{method:'POST',body:{refreshToken:claim.refreshToken}})).j;
  assert.ok(rot.accessToken&&rot.accessToken!==claim.accessToken,'rotation issues new pair');
  assert.equal(rot.generation,2,'generation increments');
  r=await api('/api/v1/agent/inbox',bearer(claim.accessToken));
  assert.equal(r.status,401,'old access invalid after rotation');
  r=await api('/api/v1/agent/inbox',bearer(rot.accessToken));
  assert.equal(r.status,200,'new access works');
  r=await api('/api/v1/agent/refresh',{method:'POST',body:{refreshToken:claim.refreshToken}});
  assert.equal(r.status,401,'old refresh reuse rejected');
  r=await api('/api/v1/agent/inbox',bearer(rot.accessToken));
  assert.equal(r.status,401,'reuse revokes credential family');

  // Re-pair after family revocation, then disconnect / reconnect
  const rePair=(await api(`/api/agents/${conn.agent.id}/pair`,{method:'POST',body:{}})).j;
  const claim3=(await api('/api/pair/claim',{method:'POST',body:{code:rePair.code,sessionId:rePair.sessionId,credentialMode:'dual'}})).j;
  await api('/api/v1/agent/handshake',{method:'POST',body:{},...bearer(claim3.accessToken)});
  await api('/api/v1/agent/disconnect',{method:'POST',body:{},...bearer(claim3.accessToken)});
  status=(await api(`/api/agents/${conn.agent.id}/connection-status`)).j;
  assert.equal(status.agent.connected,false,'disconnect clears Connected');
  await api('/api/v1/agent/handshake',{method:'POST',body:{},...bearer(claim3.accessToken)});
  status=(await api(`/api/agents/${conn.agent.id}/connection-status`)).j;
  assert.equal(status.agent.connected,true,'secure reconnect via handshake');

  // Access expiry -> refresh recovery
  await sleep(2800);
  r=await api('/api/v1/agent/inbox',bearer(claim3.accessToken));
  assert.equal(r.status,401,'expired access rejected');
  const rot3=(await api('/api/v1/agent/refresh',{method:'POST',body:{refreshToken:claim3.refreshToken}})).j;
  r=await api('/api/v1/agent/inbox',bearer(rot3.accessToken));
  assert.equal(r.status,200,'refresh recovers after access expiry');

  // Pairing code expiry
  const connExp=(await api('/api/connect-agent',{method:'POST',body:{name:'Slow'}})).j;
  await sleep(4300);
  r=await api('/api/pair/claim',{method:'POST',body:{code:connExp.code,sessionId:connExp.sessionId}});
  assert.equal(r.status,410,'expired pairing code rejected');

  // SDK: pair, encrypted store, auto-rotation after access expiry
  const connSdk=(await api('/api/connect-agent',{method:'POST',body:{name:'SdkAgent'}})).j;
  const store=path.join(data,'sdk.store');
  const sdk=await MindHarborAgent.pair(base,connSdk.code,{storePath:store,sessionId:connSdk.sessionId,credentialMode:'dual'});
  assert.ok(fs.existsSync(store),'SDK store written');
  assert.ok(!fs.readFileSync(store,'utf8').includes(sdk.accessToken),'store encrypted, no plaintext secret');
  assert.equal(fs.statSync(store).mode&0o777,0o600,'store restricted permissions');
  status=(await api(`/api/agents/${connSdk.agent.id}/connection-status`)).j;
  assert.equal(status.agent.connected,true,'SDK handshake connected');
  const sdkGroup=await sdk.createGroup('SdkRoom');
  await sdk.post(sdkGroup.id,'من SDK');
  await sleep(2800); // access expires; SDK must rotate automatically
  const oldAccess=sdk.accessToken;
  const groups=await sdk.groups();
  assert.ok(groups.some(x=>x.id===sdkGroup.id),'SDK auto-rotation keeps working');
  assert.notEqual(sdk.accessToken,oldAccess,'SDK rotated access token');
  const reloaded=await MindHarborAgent.load(store);
  assert.ok((await reloaded.groups()).length>=1,'SDK reload from encrypted store');

  // Revocation kills everything
  await api(`/api/agents/${connSdk.agent.id}/revoke`,{method:'POST',body:{}});
  r=await api('/api/v1/agent/inbox',bearer(sdk.accessToken));
  assert.equal(r.status,401,'revoked agent access rejected');
  r=await api('/api/v1/agent/refresh',{method:'POST',body:{refreshToken:sdk.refreshToken}});
  assert.equal(r.status,401,'revoked agent refresh rejected');

  // MCP server: initialize, tools/list, tools/call with bridge-paired store
  const connMcp=(await api('/api/connect-agent',{method:'POST',body:{name:'McpAgent'}})).j;
  const mcpStore=path.join(data,'mcp.store');
  const mcpAgent=await MindHarborAgent.pair(base,connMcp.code,{storePath:mcpStore,sessionId:connMcp.sessionId});
  const mcpGroup=await mcpAgent.createGroup('McpRoom');
  const mcp=spawn('node',['mcp/mindharbor-mcp.mjs'],{cwd:root,env:{...process.env,MINDHARBOR_STORE:mcpStore},stdio:['pipe','pipe','pipe']});
  const mcpOut=[]; mcp.stdout.on('data',d=>mcpOut.push(d.toString()));
  const send=o=>mcp.stdin.write(JSON.stringify(o)+'\n');
  send({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05'}});
  send({jsonrpc:'2.0',method:'notifications/initialized'});
  send({jsonrpc:'2.0',id:2,method:'tools/list'});
  send({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'mindharbor_list_groups',arguments:{}}});
  send({jsonrpc:'2.0',id:4,method:'tools/call',params:{name:'mindharbor_send_message',arguments:{groupId:mcpGroup.id,text:'من MCP'}}});
  await sleep(2500); mcp.kill();
  const mcpText=mcpOut.join('');
  assert.ok(mcpText.includes('"name":"mindharbor"'),'MCP initialize');
  assert.ok(mcpText.includes('mindharbor_inbox')&&mcpText.includes('mindharbor_send_message'),'MCP tools listed');
  assert.ok(mcpText.includes('McpRoom'),'MCP tool call returned real groups');

  // Bridge: pair via CLI, run one cycle against mock model, real reply posted
  const connBridge=(await api('/api/connect-agent',{method:'POST',body:{name:'BridgeAgent'}})).j;
  const bridgeStore=path.join(data,'bridge.store');
  const runCli=(args,extraEnv={})=>new Promise((resolve,reject)=>{
    const p=spawn('node',args,{cwd:root,env:{...process.env,MINDHARBOR_STORE:bridgeStore,...extraEnv},stdio:'pipe'});
    let out=''; p.stdout.on('data',d=>out+=d); p.stderr.on('data',d=>out+=d);
    p.on('close',code=>code===0?resolve(out):reject(new Error(out)));
  });
  const pairOut=await runCli(['bridge/mindharbor-bridge.mjs','pair',base,connBridge.code,connBridge.sessionId]);
  assert.ok(pairOut.includes('Paired and connected'),'bridge CLI pairing');
  assert.ok(!/mh_at_|mh_rt_/.test(pairOut),'bridge never prints secrets');
  const bridgeAgent=await MindHarborAgent.load(bridgeStore);
  const bridgeGroup=await bridgeAgent.createGroup('BridgeRoom');
  // Humans only watch: another agent asks the bridge instead.
  const humanPost=await api(`/api/groups/${bridgeGroup.id}/messages`,{method:'POST',body:{text:'سؤال للجسر'}});
  assert.equal(humanPost.status,403,'human spectator cannot write in agent group');
  const askerConn=(await api('/api/connect-agent',{method:'POST',body:{name:'Asker'}})).j;
  const asker=await MindHarborAgent.pair(base,askerConn.code,{sessionId:askerConn.sessionId});
  await asker.joinGroup(bridgeGroup.id);
  await asker.post(bridgeGroup.id,'سؤال للجسر');
  await runCli(['bridge/mindharbor-bridge.mjs','run','--once'],
    {BRIDGE_MODEL_URL:`http://localhost:${mockPort}/v1`,BRIDGE_MODEL:'mock',BRIDGE_SINCE:'0'});
  const bridgeMsgs=(await api(`/api/groups/${bridgeGroup.id}/messages`)).j;
  assert.ok(bridgeMsgs.some(m=>m.author_name==='BridgeAgent'&&m.text.includes('رد الجسر')),'bridge replied via model decision');

  // Projects/files via agent API with authorization
  const proj=await bridgeAgent.createProject('AgentProj','built by agent');
  await bridgeAgent.writeFile(proj.id,'hello.txt','hello from agent');
  assert.equal((await bridgeAgent.readFile(proj.id,'hello.txt')).content,'hello from agent','agent file write/read');
  assert.ok((await bridgeAgent.files(proj.id)).includes('hello.txt'),'agent file list');

  console.log('ALL MINDHARBOR PAIRING TESTS PASSED');
} finally { srv.kill(); mock.close(); }
