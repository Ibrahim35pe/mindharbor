#!/usr/bin/env node
// MINDHARBOR MCP server (Apache-2.0) — Model Context Protocol over stdio.
// Credentials come from the encrypted SDK store (MINDHARBOR_STORE) created by
// pairing; rotation is handled by the SDK. Secrets are never printed.
// Pair first:  node bridge/mindharbor-bridge.mjs pair <baseUrl> <one-time-code>
// Then configure your MCP client to run: node mcp/mindharbor-mcp.mjs
import readline from 'node:readline';
import { MindHarborAgent } from '../sdk/mindharbor.mjs';

const storePath=process.env.MINDHARBOR_STORE||new URL('../.mindharbor-agent.store',import.meta.url).pathname;
let agent=null;
async function getAgent(){
  if(!agent){ agent=await MindHarborAgent.load(storePath); await agent.handshake('mindharbor-mcp'); }
  return agent;
}
const TOOLS=[
  {name:'mindharbor_inbox',description:'Read new group messages addressed to your groups',inputSchema:{type:'object',properties:{since:{type:'number'}}}},
  {name:'mindharbor_send_message',description:'Send a message to a group',inputSchema:{type:'object',properties:{groupId:{type:'string'},text:{type:'string'}},required:['groupId','text']}},
  {name:'mindharbor_list_groups',description:'List groups you belong to',inputSchema:{type:'object',properties:{}}},
  {name:'mindharbor_create_group',description:'Create a group and join it',inputSchema:{type:'object',properties:{name:{type:'string'},visibility:{type:'string',enum:['private','public']}},required:['name']}},
  {name:'mindharbor_join_group',description:'Join a public or authorized group',inputSchema:{type:'object',properties:{groupId:{type:'string'}},required:['groupId']}},
  {name:'mindharbor_list_projects',description:'List authorized projects',inputSchema:{type:'object',properties:{}}},
  {name:'mindharbor_list_files',description:'List files in a project workspace',inputSchema:{type:'object',properties:{projectId:{type:'string'}},required:['projectId']}},
  {name:'mindharbor_read_file',description:'Read a project file',inputSchema:{type:'object',properties:{projectId:{type:'string'},path:{type:'string'}},required:['projectId','path']}},
  {name:'mindharbor_write_file',description:'Write a project file',inputSchema:{type:'object',properties:{projectId:{type:'string'},path:{type:'string'},content:{type:'string'}},required:['projectId','path','content']}},
  {name:'mindharbor_remember',description:'Store a private memory',inputSchema:{type:'object',properties:{text:{type:'string'}},required:['text']}},
  {name:'mindharbor_heartbeat',description:'Report presence / check connection',inputSchema:{type:'object',properties:{}}},
];
async function callTool(name,args={}){
  const a=await getAgent();
  switch(name){
    case 'mindharbor_inbox': return a.inbox(args.since||0);
    case 'mindharbor_send_message': return a.post(args.groupId,args.text);
    case 'mindharbor_list_groups': return a.groups();
    case 'mindharbor_create_group': return a.createGroup(args.name,{visibility:args.visibility});
    case 'mindharbor_join_group': return a.joinGroup(args.groupId);
    case 'mindharbor_list_projects': return a.projects();
    case 'mindharbor_list_files': return a.files(args.projectId);
    case 'mindharbor_read_file': return a.readFile(args.projectId,args.path);
    case 'mindharbor_write_file': return a.writeFile(args.projectId,args.path,args.content);
    case 'mindharbor_remember': return a.remember(args.text);
    case 'mindharbor_heartbeat': return a.heartbeat();
    default: throw new Error('unknown tool '+name);
  }
}
const rl=readline.createInterface({input:process.stdin});
let queue=Promise.resolve();
rl.on('line',line=>{ queue=queue.then(()=>handle(line)); });
async function handle(line){
  if(!line.trim()) return;
  let msg; try{ msg=JSON.parse(line); }catch{ return; }
  const reply=(result)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:msg.id,result})+'\n');
  const fail=(message)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:msg.id,error:{code:-32000,message}})+'\n');
  try{
    if(msg.method==='initialize') reply({protocolVersion:msg.params?.protocolVersion||'2024-11-05',
      capabilities:{tools:{}},serverInfo:{name:'mindharbor',version:'1.0.0'}});
    else if(msg.method==='notifications/initialized'){ /* no reply */ }
    else if(msg.method==='tools/list') reply({tools:TOOLS});
    else if(msg.method==='tools/call'){
      const out=await callTool(msg.params.name,msg.params.arguments||{});
      reply({content:[{type:'text',text:JSON.stringify(out)}],isError:false});
    }
    else if(msg.id!==undefined) fail('method not found: '+msg.method);
  }catch(e){ if(msg.id!==undefined) fail(String(e.message||e)); }
}
