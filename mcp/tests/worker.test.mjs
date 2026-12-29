import test from 'node:test';
import assert from 'node:assert/strict';
import {handle} from '../worker.mjs';

const env={ATLAS_MCP_TOKEN:'a'.repeat(40),ATLAS_GITHUB_TOKEN:'fake-read-token',ATLAS_VAULT_REPO:'example/private-vault'};
const sha=n=>String(n).repeat(40);
const note='Project summary\nCurrent state: working.\nNext: test.\n';
const skill='---\nname: testing\n---\n# Testing\nRun focused tests.\n';
const data=new Map([[sha(3),note],[sha(4),skill]]);
const entry=(path,n,size,mode='100644')=>({path,sha:sha(n),size,type:'blob',mode});
const files=[entry('Projects/Atlas summary.md',3,Buffer.byteLength(note)),entry('Claude/Skills/Engineering/testing.md',4,Buffer.byteLength(skill)),entry('.atlas/sync.md',5,12),entry('Projects/unsafe.md',5,12,'120000'),entry('../secret.md',6,12),entry('photo.png',7,10)];
let requests;
function fake(repoPrivate=true,truncated=false){
  requests=[];
  return async (url,options)=>{
    requests.push(url);
    assert.equal(new URL(url).origin,'https://api.github.com');
    assert.equal(options.redirect,'manual');assert.equal(options.headers.Authorization,'Bearer fake-read-token');
    const path=new URL(url).pathname.split('/repos/example/private-vault')[1];
    if(!path)return Response.json({private:repoPrivate});
    if(path.startsWith('/git/ref/heads/'))return Response.json({object:{sha:sha(1)}});
    if(path==='/git/commits/'+sha(1))return Response.json({tree:{sha:sha(2)}});
    if(path==='/git/trees/'+sha(2))return Response.json({truncated,tree:files});
    if(path.startsWith('/git/blobs/')){
      const k=path.split('/').at(-1);assert.ok(data.has(k));
      return Response.json({sha:k,encoding:'base64',content:Buffer.from(data.get(k)).toString('base64')});
    }
    throw Error('Unexpected network request: '+path);
  };
}
function request(method,params={},opts={}){
  const h={'Authorization':'Bearer '+env.ATLAS_MCP_TOKEN,'Content-Type':'application/json',Accept:'application/json, text/event-stream',...opts.headers};
  return new Request('https://atlas.example/mcp',{method:'POST',headers:h,body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
}
async function call(name,args,fetcher=fake()){
  const r=await handle(request('tools/call',{name,arguments:args}),env,fetcher);
  const j=await r.json();return {result:j.result,value:JSON.parse(j.result.content[0].text)};
}

test('fails closed on missing configuration, rejects wrong token and foreign Origin without GitHub calls',async()=>{
  const fail=()=>{throw Error('network not allowed')};
  assert.equal((await handle(request('tools/list'),{},fail)).status,503);
  assert.equal((await handle(request('tools/list',{}, {headers:{Authorization:'Bearer wrong'}}),env,fail)).status,401);
  assert.equal((await handle(request('tools/list',{}, {headers:{Origin:'https://evil.example'}}),env,fail)).status,403);
});
test('legacy handshake, notification, and tool list require no vault calls',async()=>{
  const fail=()=>{throw Error('network not allowed')};
  const r=await handle(request('initialize',{protocolVersion:'2025-11-25'}),env,fail);
  assert.equal((await r.json()).result.protocolVersion,'2025-11-25');
  const list=await handle(request('tools/list'),env,fail);
  assert.equal((await list.json()).result.tools.length,6);
  const notification=new Request('https://atlas.example/mcp',{method:'POST',headers:{Authorization:'Bearer '+env.ATLAS_MCP_TOKEN,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})});
  assert.equal((await handle(notification,env,fail)).status,202);
});
test('modern discovery and metadata consistency',async()=>{
  const meta={'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientCapabilities':{}};
  const h={'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'server/discover'};
  const r=await handle(request('server/discover',{_meta:meta},{headers:h}),env,fake());
  assert.ok((await r.json()).result.supportedVersions.includes('2026-07-28'));
  const invalid=await handle(request('server/discover',{_meta:meta},{headers:{...h,'Mcp-Method':'tools/list'}}),env,fake());
  assert.equal(invalid.status,400);
});
test('catalog exposes only approved Markdown file metadata; skill discovery is lazy',async()=>{
  const {value}=await call('atlas_catalog',{});
  assert.deepEqual(value.entries.map(e=>e.sha).sort(),[sha(3),sha(4)]);
  assert.equal(requests.filter(u=>u.includes('/blobs/')).length,0);
  const s=await call('atlas_list_skills',{query:'testing'});
  assert.equal(s.value.entries[0].sha,sha(4));
  assert.equal(requests.filter(u=>u.includes('/blobs/')).length,0);
});
test('selected note and selected skill, unchanged SHA skips body',async()=>{
  const path='Projects/Atlas summary.md';
  assert.equal((await call('atlas_read',{path})).value.text,note);
  assert.equal((await call('atlas_read',{path,if_sha:sha(3)})).value.unchanged,true);
  assert.equal(requests.filter(u=>u.includes('/blobs/')).length,0);
  assert.equal((await call('atlas_get_skill',{path:'Claude/Skills/Engineering/testing.md'})).value.text,skill);
  assert.equal((await call('atlas_get_skill',{path})).result.isError,true);
});
test('context only reads relevant candidates, respects excerpt byte ceiling',async()=>{
  const {value}=await call('atlas_get_context',{query:'Atlas',max_tokens:256});
  assert.equal(value.excerpts.length,1);
  assert.ok(value.excerpt_bytes<=256);
  assert.equal(requests.filter(u=>u.includes('/blobs/')).length,1);
});
test('change detection compares current SHAs without reading blobs',async()=>{
  const {value}=await call('atlas_get_changes',{known:{'Projects/Atlas summary.md':sha(3),'Claude/Skills/Engineering/testing.md':sha(9),'gone.md':sha(0)}});
  assert.deepEqual(value.changes.map(c=>c.status),['unchanged','changed','missing']);
  assert.ok(!requests.some(u=>u.includes('/blobs/')));
});
test('rejects traversal, hidden path, oversized budget, and unknown arguments',async()=>{
  for(const args of [{path:'../secret.md'},{path:'.atlas/sync.md'},{path:'Projects/Atlas summary.md',max_tokens:999999},{path:'Projects/Atlas summary.md',unexpected:true}]){
    assert.equal((await call('atlas_read',args)).result.isError,true);
    assert.ok(!requests.some(u=>u.includes('/blobs/')));
  }
});
test('public repository and truncated tree fail closed',async()=>{
  assert.equal((await call('atlas_catalog',{},fake(false))).result.isError,true);
  assert.equal(requests.length,1);
  assert.equal((await call('atlas_catalog',{},fake(true,true))).result.isError,true);
});
test('does not expose GET or non-MCP paths; rejects malformed or oversized JSON',async()=>{
  const h={Authorization:'Bearer '+env.ATLAS_MCP_TOKEN,'Content-Type':'application/json',Accept:'application/json'};
  assert.equal((await handle(new Request('https://atlas.example/mcp',{headers:h}),env,fake())).status,405);
  assert.equal((await handle(new Request('https://atlas.example/other',{headers:h}),env,fake())).status,404);
  for (const body of ['{','x'.repeat(33000)])assert.equal((await handle(new Request('https://atlas.example/mcp',{method:'POST',headers:h,body}),env,fake())).status,400);
});

test('rejects unexpected GitHub redirects without following them',async()=>{
  let calls=0;
  const fetcher=async (url,options)=>{
    calls++;
    assert.equal(options.redirect,'manual');
    assert.equal(new URL(url).origin,'https://api.github.com');
    return new Response(null,{status:302,headers:{Location:'https://example.invalid/never-follow'}});
  };
  const {result}=await call('atlas_catalog',{},fetcher);
  assert.equal(result.isError,true);
  assert.equal(calls,1);
});
