import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
import {Miniflare,Response as WorkerResponse,convertV4MiniflareOptions} from 'miniflare';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {Client as ModernClient,StreamableHTTPClientTransport as ModernTransport} from '@modelcontextprotocol/client';

const ROOT=dirname(dirname(fileURLToPath(import.meta.url)));
const token='client-test-token-'.repeat(3);
const githubToken='fake-read-only-token';
const repo='test/private-vault';
const sha=n=>String(n).repeat(40);
const note='Atlas project summary\nCurrent state: validated.\nNext: deployment.\n';
const skill='---\nname: testing\n---\n# Testing\nRun targeted tests.\n';
const path='Projects/Atlas summary.md';
const skillPath='Claude/Skills/Engineering/testing.md';
const blob=(path,n,body)=>({path,type:'blob',mode:'100644',sha:sha(n),size:Buffer.byteLength(body)});

for (const mode of ['legacy','modern']) test('official '+mode+' MCP client against the Cloudflare workerd runtime', {timeout:30_000}, async()=>{
  const outbound=[];
  const mockGithub=async request=>{
    const url=new URL(request.url);
    outbound.push(url.pathname);
    assert.equal(url.origin,'https://api.github.com');
    assert.equal(request.method,'GET');
    assert.equal(request.headers.get('Authorization'),'Bearer '+githubToken);
    const p=url.pathname.slice(('/repos/'+repo).length);
    const data=(value)=>WorkerResponse.json(value);
    if(p==='')return data({private:true});
    if(p==='/git/ref/heads/main')return data({object:{sha:sha(1)}});
    if(p==='/git/commits/'+sha(1))return data({tree:{sha:sha(2)}});
    if(p==='/git/trees/'+sha(2))return data({truncated:false,tree:[blob(path,3,note),blob(skillPath,4,skill)]});
    if(p==='/git/blobs/'+sha(3))return data({sha:sha(3),encoding:'base64',content:Buffer.from(note).toString('base64')});
    if(p==='/git/blobs/'+sha(4))return data({sha:sha(4),encoding:'base64',content:Buffer.from(skill).toString('base64')});
    throw Error('Unexpected request to fake GitHub: '+p);
  };
  const mf=new Miniflare(convertV4MiniflareOptions({
    name:'atlas-mcp-integration',
    rootPath:ROOT,
    modulesRoot:ROOT,
    modules:[{type:'ESModule',path:join(ROOT,'worker.mjs')},{type:'ESModule',path:join(ROOT,'integrations.mjs')}],
    compatibilityDate:'2026-12-17',
    bindings:{ATLAS_MCP_TOKEN:token,ATLAS_GITHUB_TOKEN:githubToken,ATLAS_VAULT_REPO:repo},
    outboundService:mockGithub,
  }));
  const client=mode==='modern'?new ModernClient({name:'atlas-integration-modern',version:'1.0.0'},{versionNegotiation:{mode:{pin:'2026-07-28'}}}):new Client({name:'atlas-integration-legacy',version:'1.0.0'});
  try {
    const url=new URL('/mcp',await mf.ready);
    const unauthorized=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})});
    assert.equal(unauthorized.status,401);
    assert.equal(outbound.length,0);
    const Transport=mode==='modern'?ModernTransport:StreamableHTTPClientTransport;
    const transport=new Transport(url,{requestInit:{headers:{Authorization:'Bearer '+token}}});
    await client.connect(transport);
    const listed=await client.listTools();
    assert.equal(listed.tools.length,7);
    assert.ok(listed.tools.every(t=>t.annotations?.readOnlyHint===true));
    assert.equal(outbound.length,0);
    const call=async(name,args)=>{
      const response=await client.callTool({name,arguments:args});
      assert.equal(response.isError??false,false,JSON.stringify({content:response.content,outbound}));
      return JSON.parse(response.content[0].text);
    };
    const catalog=await call('atlas_catalog',{query:'Atlas'});
    assert.equal(catalog.entries[0].path,path);
    assert.ok(!outbound.some(p=>p.includes('/git/blobs/')));
    const context=await call('atlas_get_context',{query:'Atlas',max_tokens:256});
    assert.equal(context.excerpts[0].text,note);
    assert.ok(context.excerpt_bytes<=256);
    const discovered=await call('atlas_list_skills',{query:'testing'});
    assert.equal(discovered.entries[0].path,skillPath);
    assert.ok(!outbound.some(p=>p.endsWith(sha(4))));
    assert.equal((await call('atlas_get_skill',{path:skillPath})).text,skill);
    const oldCount=outbound.filter(p=>p.includes('/git/blobs/')).length;
    const unchanged=await call('atlas_read',{path,if_sha:sha(3)});
    assert.equal(unchanged.unchanged,true);
    assert.equal(outbound.filter(p=>p.includes('/git/blobs/')).length,oldCount);
    assert.equal((await call('atlas_get_changes',{known:{[path]:sha(3),[skillPath]:sha(5)}})).changes[1].status,'changed');
    const invalid=await client.callTool({name:'atlas_read',arguments:{path:'../secret.md'}});
    assert.equal(invalid.isError,true);
  }finally{
    await client.close();
    await mf.dispose();
  }
});
