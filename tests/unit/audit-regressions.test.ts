import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '../../src/storage/memory';
import { Vault } from '../../src/vault/vault';
import { gitBlobSha, syncOnce } from '../../src/sync/sync';
import { loadSyncState, saveSyncState } from '../../src/sync/config';
import { extractReply } from '../../src/ai/reply';
import { GitHubApi, type Remote } from '../../src/sync/github';
import { vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

describe('data integrity audit', () => {
  it('refuses a second simultaneous create', async () => {
    const v = new Vault(new MemoryStorage());
    const results = await Promise.allSettled([v.create('A.md','first'),v.create('A.md','second')]);
    expect(results.filter(x=>x.status==='fulfilled')).toHaveLength(1);
    expect((await v.read('A.md')).content).toBe('first');
  });
  it('does not discard typing after a simultaneous rename', async () => {
    const v = new Vault(new MemoryStorage());
    const note = await v.create('A.md','before');
    const [,saved] = await Promise.all([v.rename('A.md','B.md'),v.save('A.md','after',note.hash)]);
    expect((await v.read('B.md')).content).toBe('before');
    expect(saved.status).toBe('conflict');
    if(saved.status==='conflict') expect((await v.read(saved.conflictPath)).content).toBe('after');
  });
  it('keeps an edit arriving during remote deletion',async()=>{
    const v=new Vault(new MemoryStorage()), a=await v.create('A.md','original');
    const remote:Remote={head:async()=>{await v.save(a.path,'new edit',a.hash);return{commitSha:'head',treeSha:'tree'}},files:async()=>[],read:async()=>'',readBytes:async()=>new Uint8Array(),commit:async()=>({commitSha:'new',treeSha:'tree'})};
    await syncOnce(v,remote,{base:{'A.md':await gitBlobSha('original')}});
    expect((await v.read('A.md')).content).toBe('new edit');
  });
  it('persists cache state',async()=>{
    const v=new Vault(new MemoryStorage()),cfg={owner:'o',repo:'r',branch:'main',token:'test'};
    const s={base:{},localCache:{'A.md':{size:1,modified:1,sha:'a'}},remoteCache:{commitSha:'abc',differs:{}}};
    await saveSyncState(v,cfg,s);expect(await loadSyncState(v,cfg)).toEqual(s);
  });
  it('keeps the first AI markdown block separate',()=>{
    const f=String.fromCharCode(96).repeat(3);
    expect(extractReply([f+'markdown','first',f,'comment',f+'markdown','second',f,'comment',f,'third',f].join('\n')).fenced).toBe('first');
  });
  it('aborts a stalled network request',async()=>{
    vi.useFakeTimers();
    try {
      const fetcher:typeof fetch=async(_url,init)=>new Promise((_resolve,reject)=>init?.signal?.addEventListener('abort',()=>reject(new Error('aborted')),{once:true}));
      const result=new GitHubApi('o','r','test','main',fetcher).info();
      const assertion=expect(result).rejects.toThrow('aborted');
      await vi.advanceTimersByTimeAsync(45_001);
      await assertion;
    } finally { vi.useRealTimers(); }
  });
  it('isolates cache eviction to the scope and retains install asset list',async()=>{
    const listeners:Record<string,(e:{waitUntil:(p:Promise<unknown>)=>void})=>void>={};
    const removed:string[]=[],added:string[]=[];
    const code=readFileSync(new URL('../../public/sw.js',import.meta.url),'utf8').replace('const BUILD_ASSETS = [];','const BUILD_ASSETS = ["assets/app.js","assets/app.css"];');
    runInNewContext(code,{URL,Request,self:{location:new URL('https://example.test/atlas/sw.js'),addEventListener:(k:string,f:typeof listeners[string])=>listeners[k]=f},caches:{
      open:async()=>({ addAll:async (r:Request[])=>{added.push(...r.map(x=>x.url));} }),
      keys:async()=>['other-app','atlas-shell:/atlas/:old','atlas-shell:/other/:old'],
      delete:async(k:string)=>{removed.push(k);return true;}
    }});
    let job:Promise<unknown>|undefined;const event={waitUntil:(p:Promise<unknown>)=>{job=p;}};
    listeners.install!(event);await job;listeners.activate!(event);await job;
    expect(added).toContain('https://example.test/atlas/assets/app.js');expect(added).toContain('https://example.test/atlas/assets/app.css');
    expect(removed).toEqual(['atlas-shell:/atlas/:old']);
  });
});

describe('recovery and history',()=>{
  it('restores previous content as a separate copy and preserves the current note',async()=>{
    const vault=new Vault(new MemoryStorage());
    const n=await vault.create('Journal.md','old thought');
    await vault.save(n.path,'new thought',n.hash);
    const h=await vault.noteHistory(n.path);
    expect(h[0]?.content).toBe('old thought');
    const copy=await vault.restoreVersionAsCopy(n.path,h[0]!.id);
    expect((await vault.read(copy)).content).toBe('old thought');
    expect((await vault.read(n.path)).content).toBe('new thought');
    expect(await vault.listNotes()).not.toContain(h[0]!.id);
  });
  it('recovers only verified backups as a new file',async()=>{
    const storage=new MemoryStorage(),vault=new Vault(storage);
    await vault.create('A.md','current');
    const previous=new TextEncoder().encode('older');
    const {sha256Bytes}=await import('../../src/storage/hash');
    const hash=await sha256Bytes(previous),dir='.atlas/write-recovery/test';
    await storage.writeBytes(dir+'/previous.bin',previous);
    await storage.writeText(dir+'/ready.json',JSON.stringify({path:'A.md',hash}));
    const entries=await vault.recoveryEntries();
    expect(entries).toHaveLength(1);
    const copy=await vault.recoverAsCopy(entries[0]!);
    expect((await vault.read(copy)).content).toBe('older');
    expect((await vault.read('A.md')).content).toBe('current');
    await storage.writeText(dir+'/previous.bin','damaged');
    expect(await vault.recoveryEntries()).toHaveLength(0);
  });
});

it('legacy OPFS worker rejects zero-byte writes before looping',async()=>{
  const {stripTypeScriptTypes}=await import('node:module');
  const code=stripTypeScriptTypes(readFileSync(new URL('../../src/storage/opfsWorker.ts',import.meta.url),'utf8'));
  const messages:unknown[]=[];
  let writes=0,closed=false;
  const dir={getFileHandle:async()=>({createSyncAccessHandle:async()=>({write:()=>{writes++;return 0;},truncate:()=>{},flush:()=>{},close:()=>{closed=true;}})})};
  const workerScope:{onmessage?: (e:unknown)=>Promise<void>;postMessage:(v:unknown)=>void}={postMessage:v=>messages.push(v)};
  runInNewContext(code,{self:workerScope,TextEncoder,DOMException,Error,navigator:{storage:{getDirectory:async()=>({getDirectoryHandle:async()=>dir})}}});
  await workerScope.onmessage!({data:{id:7,vault:'vault',path:'A.md',text:'write'}});
  expect(writes).toBe(1);expect(closed).toBe(true);
  expect(messages).toEqual([{id:7,ok:false,name:'QuotaExceededError',error:'Write made no progress'}]);
});
