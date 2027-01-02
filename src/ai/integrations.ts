import type { Vault } from '../vault/vault';

export const MAX_INDEX_BYTES = 850_000;
export const MAX_INDEX_DOCS = 650;
export type IndexedNote = { path: string; sha: string; terms: string; partial: boolean };
export type SearchIndex = { version: 1; docs: IndexedNote[]; omitted: number };
export type ContextPreviewEntry = {path:string;size:number;bytes:number;matches:string[];body_indexed:boolean;skipped?:string};
export type ContextPreview = {commit:string;search:string;notes:ContextPreviewEntry[];skills:ContextPreviewEntry[];excerpt_bytes:number};
export type ActivityEvent = { at: number; tool: string; ok: boolean; source_bytes: number; excerpt_bytes: number; estimated_avoided_tokens: number };
export type DashboardStatus = {
  connected: boolean; version: string; commit: string; tools: number; skill_count: number; note_count: number;
  write_enabled: boolean; index_enabled: boolean; index_count: number; index_total: number; index_omitted: number;
  index_partial: number; index_updated: string | null; activity: { enabled: boolean; events: ActivityEvent[]; unavailable?: boolean };
};

const encoder = new TextEncoder();
export const isSkillNote = (path: string) => /^Claude\/Skills\//i.test(path) && !/\/(?:About [^/]+|Skills Index)\.md$/i.test(path);
/** Restrict requests to explicit HTTPS workers.dev origins; never forward GitHub/agent credentials. */
export function dashboardOrigin(raw: string): string {
  const url = new URL(raw.trim());
  if (url.protocol !== 'https:' || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+\.workers\.dev$/i.test(url.hostname) || url.port || url.username || url.password || url.search || url.hash || !['/', '/mcp', '/dashboard/status'].includes(url.pathname)) throw new Error('Enter your own HTTPS workers.dev MCP URL.');
  return url.origin;
}
/** Git blob SHA-1, used only to match the exact synced Markdown version, not for security. */
export async function gitBlobSha(text: string): Promise<string> {
  const bytes = encoder.encode(text), head = encoder.encode('blob ' + bytes.length + '\0');
  const buffer = new Uint8Array(head.length + bytes.length);
  buffer.set(head); buffer.set(bytes, head.length);
  const digest = await crypto.subtle.digest('SHA-1', buffer);
  return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('');
}
const skipTerms = new Set(['the','and','for','with','from','about','this','that','what','will','would','please','can','how','into','use','using','need','help','want','work','task']);
export function indexTerms(text: string): { terms: string; partial: boolean } {
  const words = [...new Set((text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]{2,48}/gu) ?? []).filter(w => !skipTerms.has(w)))];
  const terms: string[] = []; let len = 0;
  for (const word of words) {
    if (len + word.length + 1 > 15000) return { terms: terms.join(' '), partial: true };
    terms.push(word); len += word.length + 1;
  }
  return { terms: terms.join(' '), partial: false };
}
/** Build only when the user explicitly publishes. Skill metadata is maintained separately in the canonical Skills Index. */
export async function buildSearchIndex(vault: Pick<Vault, 'listNotes' | 'read'>, onProgress?: (count: number, total: number) => void): Promise<SearchIndex> {
  const paths=(await vault.listNotes()).filter(p=>!/^Claude\/Skills\//i.test(p)&&!p.split('/').some(part=>part.startsWith('.'))&&p.length<=500);
  // Stable ordering, with current state and checkpoints first when a cap is reached.
  const priority=(p:string)=>/summary|state|checkpoint|handover|decision|operating guide/i.test(p)?1:0;
  paths.sort((a,b)=>priority(b)-priority(a)||a.localeCompare(b));
  const docs: IndexedNote[]=[];let omitted=0,bytes=64;
  for(let i=0;i<paths.length;i++){
    const path=paths[i]!;
    if(docs.length>=MAX_INDEX_DOCS){omitted+=paths.length-i;break;}
    try{
      const {content}=await vault.read(path);
      // No raw note bodies leave the app; index individual terms, not full notes or credentials.
      if(encoder.encode(content).length>96_000||/-----BEGIN .*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-proj-)[A-Za-z0-9_-]{12,}/.test(content)){omitted++;continue;}
      const item={path,sha:await gitBlobSha(content),...indexTerms(content)};
      const size=encoder.encode(JSON.stringify(item)).length+1;
      if(bytes+size>MAX_INDEX_BYTES-1024){omitted++;continue;}
      docs.push(item);bytes+=size;
    }catch{omitted++;}
    finally{onProgress?.(i+1,paths.length);}
  }
  return {version:1,docs,omitted};
}
export async function dashboardRequest<T>(raw: string,token: string,path:'status'|'index'|'context',body?:SearchIndex|{query:string;max_tokens:number},fetcher:typeof fetch=(...a)=>fetch(...a)):Promise<T>{
  const origin=dashboardOrigin(raw);
  if(token.length<32||token.length>3000)throw new Error('Enter the separate dashboard token.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45_000);
    try {
    const response=await fetcher(origin+'/dashboard/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
    if(!response.ok)throw new Error(response.status===404&&path==='context'?'Update the private Atlas MCP Worker to enable context previews.':response.status===401?'Dashboard token was rejected.':response.status===503?'Dashboard support is not configured on this Worker.':response.status===409?'Private index storage is not configured.':`Worker returned ${response.status}. Check the Worker setup and allowed PWA origin.`);
    return await response.json() as T;
    } finally { clearTimeout(timer); }
}
