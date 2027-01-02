import test from 'node:test';
import assert from 'node:assert/strict';
import {handle} from '../worker.mjs';
import {parseSkillIndex,rankEnhanced,validateIndex,freshIndex,estimateTraffic,checkpointPath} from '../integrations.mjs';
const sha=n=>String(n).repeat(40);
const note={path:'Projects/Unrelated title.md',sha:sha(3),size:50,kind:'note'};
const skill={path:'Claude/Skills/06 Engineering and Coding/design.md',sha:sha(4),size:20,kind:'skill'};
const index={version:1,docs:[{path:note.path,sha:note.sha,terms:'authentication login renewal testing',partial:false}],omitted:0};
test('skill descriptions match concepts without opening skill bodies',()=>{
  const meta=parseSkillIndex('## Engineering and Coding (1)\n- [[design|architecture]] — Authentication and database architecture.\n',[skill]);
  assert.equal(meta.get(skill.path).name,'architecture');
  const ranked=rankEnhanced([skill],'login','','skill',meta,new Map());
  assert.equal(ranked[0].path,skill.path);
  assert.match(ranked[0].description,/Authentication/);
});
test('indexed note body ranks even when title does not match, stale SHA is excluded',()=>{
  const valid=validateIndex(index,p=>p.endsWith('.md'));
  assert.equal(freshIndex(valid,[{...note,sha:sha(5)}]).size,0);
  assert.equal(rankEnhanced([note],'authentication','','note',new Map(),freshIndex(valid,[note]))[0].path,note.path);
  assert.equal(rankEnhanced([note],'authentication','','note',new Map(),new Map()).length,0);
  assert.throws(()=>validateIndex({...index,docs:[...index.docs,...index.docs]},()=>true));
});
test('estimated context reduction is based only on selected note bytes',()=>{
  assert.equal(estimateTraffic({size:4000,bytes:400,text:'excerpt'}).estimated_avoided_tokens,900);
  assert.equal(estimateTraffic({size:4000,unchanged:true}).estimated_avoided_tokens,1000);
  assert.equal(estimateTraffic({entries:[note]}).estimated_avoided_tokens,0);
});
const env={ATLAS_MCP_TOKEN:'r'.repeat(40),ATLAS_GITHUB_TOKEN:'read-token',ATLAS_VAULT_REPO:'example/private',ATLAS_DASHBOARD_TOKEN:'d'.repeat(40),ATLAS_DASHBOARD_ORIGIN:'https://atlas.example',ATLAS_MCP_WRITE_TOKEN:'w'.repeat(40),ATLAS_GITHUB_WRITE_TOKEN:'write-token',ATLAS_ACTIVITY_ENABLED:'true'};
function memoryKV(){const data=new Map();return {data,async get(k){return data.get(k)?.value??null;},async put(k,v,o){data.set(k,{value:k.startsWith('activity:')?v:JSON.parse(v),metadata:o?.metadata});},async list({prefix,limit}){return {keys:[...data].filter(([k])=>k.startsWith(prefix)).slice(0,limit).map(([name,x])=>({name,metadata:x.metadata}))}}};}
function fake({existing=false}={}){
 const calls=[];
 const mock=async (url,options)=>{
  const path=new URL(url).pathname;
  calls.push({path,method:options.method??'GET'});
  const json=x=>Response.json(x);
  if(path==='/repos/example/private')return json({private:true});
  if(path.endsWith('/git/ref/heads/main'))return json({object:{sha:sha(1)}});
  if(path.endsWith('/git/commits/'+sha(1)))return json({tree:{sha:sha(2)}});
  if(path.endsWith('/git/trees/'+sha(2)))return json({truncated:false,tree:[{...note,type:'blob',mode:'100644'},...(existing?[{path:'Codex/Checkpoints/progress.md',sha:sha(7),size:10,type:'blob',mode:'100644'}]:[])]});
  if(path.endsWith('/git/blobs/'+note.sha))return json({sha:note.sha,encoding:'base64',content:btoa('authentication notes '.padEnd(note.size,' '))});
  if(path.endsWith('/contents/Codex/Checkpoints/progress.md')){
    assert.equal(options.headers.Authorization,'Bearer write-token');
    assert.equal(options.method,'PUT');
    const body=JSON.parse(options.body);
    assert.equal(body.sha,existing?sha(7):undefined);
    return json({content:{sha:sha(8)},commit:{sha:sha(9)}});
  }
  throw Error('unexpected fake request: '+path);
 };
 return {calls,mock};
}
function rpc(name,args,token=env.ATLAS_MCP_TOKEN){
 return new Request('https://worker.example/mcp',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
}
async function result(r){const v=(await r.json()).result;return {ok:!v.isError,value:JSON.parse(v.content[0].text)};}
function dash(path,token=env.ATLAS_DASHBOARD_TOKEN,origin=env.ATLAS_DASHBOARD_ORIGIN,body){
 return new Request('https://worker.example/dashboard/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,Origin:origin,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
}
test('dashboard origin and independent token enforced; only exact synced entries published',async()=>{
 const kv=memoryKV(),e={...env,ATLAS_DATA:kv},f=fake();
 assert.equal((await handle(dash('status',env.ATLAS_MCP_TOKEN),e,f.mock)).status,401);
 assert.equal((await handle(dash('status',env.ATLAS_DASHBOARD_TOKEN,'https://evil.example'),e,f.mock)).status,403);
 assert.equal(f.calls.length,0);
 const pub=await handle(dash('index',undefined,undefined,{...index,docs:[...index.docs,{...index.docs[0],path:'unsynced.md'}]}),e,f.mock);
 assert.equal(pub.status,200);
 assert.deepEqual((await pub.json()).indexed,1);
 const search=await result(await handle(rpc('atlas_search',{query:'authentication'}),e,f.mock));
 assert.equal(search.value.entries[0].path,note.path);
 const status=await handle(dash('status'),e,f.mock);
 const body=await status.json();
 assert.equal(body.index_count,1);
 assert.equal(body.index_omitted,1);
 assert.equal(body.activity.events[0].tool,'atlas_search');
 assert.ok(!JSON.stringify(body.activity).includes(note.path));
 assert.ok(!JSON.stringify(body.activity).includes('authentication'));
});
test('write role is separate; create only scoped checkpoint and reject stale update',async()=>{
 const f=fake(),args={id:'progress',content:'# Progress\nFinished tests.'};
 assert.equal(checkpointPath('../escape'),null);
 assert.equal((await result(await handle(rpc('atlas_save_checkpoint',args),env,f.mock))).ok,false);
 assert.ok(!f.calls.some(c=>c.method==='PUT'));
 const ok=await result(await handle(rpc('atlas_save_checkpoint',args,env.ATLAS_MCP_WRITE_TOKEN),env,f.mock));
 assert.equal(ok.value.path,'Codex/Checkpoints/progress.md');
 assert.equal(ok.value.created,true);
 const updated=fake({existing:true});
 assert.equal((await result(await handle(rpc('atlas_save_checkpoint',args,env.ATLAS_MCP_WRITE_TOKEN),env,updated.mock))).ok,false);
 assert.ok(!updated.calls.some(c=>c.method==='PUT'));
 const yes=await result(await handle(rpc('atlas_save_checkpoint',{...args,expected_sha:sha(7)},env.ATLAS_MCP_WRITE_TOKEN),env,updated.mock));
 assert.equal(yes.value.created,false);
 assert.equal(yes.value.sha,sha(8));
});
test('dashboard credential cannot call MCP and write feature off by default',async()=>{
 const f=fake();
 assert.equal((await handle(rpc('atlas_catalog',{},env.ATLAS_DASHBOARD_TOKEN),env,f.mock)).status,401);
 const disabled={...env,ATLAS_GITHUB_WRITE_TOKEN:undefined};
 assert.equal((await handle(rpc('atlas_save_checkpoint',{id:'progress',content:'Hello'},env.ATLAS_MCP_WRITE_TOKEN),disabled,f.mock)).status,401);
});

test('context preview requires dashboard authorization and returns no raw note bodies or activity records',async()=>{
  const kv=memoryKV(),e={...env,ATLAS_DATA:kv},f=fake();
  await handle(dash('index',undefined,undefined,index),e,f.mock);
  const request=dash('context',undefined,undefined,{query:'authentication',max_tokens:1800});
  const r=await handle(request,e,f.mock);
  assert.equal(r.status,200);
  const body=await r.json();
  assert.ok(Array.isArray(body.notes));
  assert.ok(body.notes.some(n=>n.bytes>0));
  assert.ok(body.notes.every(n=>!Object.hasOwn(n,'text')&&!Object.hasOwn(n,'content')));
  assert.equal([...kv.data.keys()].filter(k=>k.startsWith('activity:')).length,0);
  assert.equal((await handle(dash('context',env.ATLAS_MCP_TOKEN,undefined,{query:'authentication'}),e,f.mock)).status,401);
});
