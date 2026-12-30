import {describe,it,expect} from 'vitest';
import {dashboardOrigin,buildSearchIndex,gitBlobSha,indexTerms,isSkillNote,dashboardRequest} from '../../src/ai/integrations';
import {createHash} from 'node:crypto';
describe('Atlas AI Integrations',()=>{
  it('requires an HTTPS workers.dev origin and refuses credentials and query parameters',()=>{
    expect(dashboardOrigin('https://atlas-mcp.example.workers.dev/mcp')).toBe('https://atlas-mcp.example.workers.dev');
    for(const url of ['http://app.example.workers.dev','https://workers.dev.evil.com','https://a:b@app.example.workers.dev','https://app.example.workers.dev/?key=bad','https://app.example.workers.dev:444','https://example.com'])expect(()=>dashboardOrigin(url)).toThrow();
  });
  it('computes Git blob SHA and normalizes unique words',async()=>{
    const text='Hello world café';
    const expected=createHash('sha1').update('blob '+Buffer.byteLength(text)+'\0'+text).digest('hex');
    expect(await gitBlobSha(text)).toBe(expected);
    expect(indexTerms('Café LOGIN login and auth').terms).toBe('café login auth');
  });
  it('does not index original skill bodies, obvious credentials or hidden files',async()=>{
    const data:Record<string,string>={'Atlas summary.md':'Authentication renewal','Claude/Skills/06 Engineering/test.md':'original skill body','.atlas/secret.md':'hidden','secret.md':'github_pat_1234567890123456'};
    const vault={listNotes:async()=>Object.keys(data),read:async(path:string)=>({path,content:data[path]!,hash:'fake'})};
    const result=await buildSearchIndex(vault);
    expect(result.docs.map(e=>e.path)).toEqual(['Atlas summary.md']);
    expect(result.omitted).toBe(1);
    expect(isSkillNote('Claude/Skills/06 Engineering/test.md')).toBe(true);
    expect(isSkillNote('Claude/Skills/Skills Index.md')).toBe(false);
  });
  it('sends only dashboard credential and does not follow redirect',async()=>{
    const fetcher:typeof fetch=async (url,init)=>{
      expect(url).toBe('https://atlas-mcp.example.workers.dev/dashboard/status');
      expect(init?.credentials).toBe('omit');
      expect(init?.redirect).toBe('error');
      expect(init?.headers).toEqual({Authorization:'Bearer '+ 'x'.repeat(40)});
      return Response.json({connected:true});
    };
    expect(await dashboardRequest('https://atlas-mcp.example.workers.dev','x'.repeat(40),'status',undefined,fetcher)).toEqual({connected:true});
  });
});
