import { useEffect, useRef, useState } from 'react';
import { Dialog } from './Dialog';
import { buildSearchIndex, dashboardRequest, isSkillNote, type DashboardStatus, type ContextPreview } from '../ai/integrations';
import type { Vault } from '../vault/vault';

const ENDPOINT_KEY='atlas:ai-endpoint-v1';
const labels:Record<string,string>={
  atlas_catalog:'Catalog lookup',atlas_get_context:'Context retrieved',atlas_read:'Note read',
  atlas_list_skills:'Skills discovered',atlas_get_skill:'Skill retrieved',atlas_get_changes:'Changes checked',
  atlas_search:'Knowledge search',atlas_save_checkpoint:'Checkpoint saved',
};
type State='idle'|'checking'|'ready'|'publishing';
const format=(n:number)=>new Intl.NumberFormat().format(n);
export function AIIntegrations({open,onClose,vault}:{open:boolean;onClose:()=>void;vault:Vault}){
  const [endpoint,setEndpoint]=useState(()=>{try{return localStorage.getItem(ENDPOINT_KEY)??'';}catch{return '';}});
  const [token,setToken]=useState('');
  const [status,setStatus]=useState<DashboardStatus|null>(null);
  const [local,setLocal]=useState<{notes:number;skills:number}|null>(null);
  const [state,setState]=useState<State>('idle');
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [confirmed,setConfirmed]=useState(false);
  const [progress,setProgress]=useState('');
  const [query,setQuery]=useState('');
  const [preview,setPreview]=useState<ContextPreview|null>(null);
  const [previewBusy,setPreviewBusy]=useState(false);
  const [previewError,setPreviewError]=useState('');
  const operation=useRef(0);
  useEffect(()=>{
    if(!open){operation.current++;setQuery('');setPreview(null);setPreviewBusy(false);setPreviewError('');setToken('');setStatus(null);setState('idle');setConfirmed(false);setError('');setNotice('');return;}
    let live=true;vault.listNotes().then(paths=>{if(live)setLocal({notes:paths.length,skills:paths.filter(isSkillNote).length});},()=>{if(live)setLocal(null);});
    return ()=>{live=false;};
  },[open,vault]);
  const reset=(kind:'endpoint'|'token',value:string)=>{
    operation.current++;setPreview(null);setPreviewBusy(false);setPreviewError('');setStatus(null);setError('');setNotice('');setState('idle');setConfirmed(false);
    if(kind==='endpoint')setEndpoint(value);else setToken(value);
  };
  const connect=async()=>{
    const op=++operation.current;setState('checking');setError('');setNotice('');
    try{
      const response=await dashboardRequest<DashboardStatus>(endpoint,token,'status');
      if(operation.current!==op)return;
      if(!response.connected||!Array.isArray(response.activity?.events))throw new Error('Unexpected dashboard response.');
      setStatus(response);setState('ready');
      try{localStorage.setItem(ENDPOINT_KEY,endpoint.trim());}catch{/* the endpoint need not persist */}
    }catch(e){if(operation.current===op){setStatus(null);setState('idle');setError(e instanceof Error?e.message:'Connection failed.');}}
  };
  const publish=async()=>{
    const op=++operation.current;setState('publishing');setError('');setNotice('');setProgress('Preparing index…');
    try{
      const index=await buildSearchIndex(vault,(done,total)=>{if(operation.current===op)setProgress(`Indexed ${done} of ${total} notes…`);});
      if(operation.current!==op)return;
      const result=await dashboardRequest<{indexed:number;skipped:number;partial:number}>(endpoint,token,'index',index);
      if(operation.current!==op)return;
      const refreshed=await dashboardRequest<DashboardStatus>(endpoint,token,'status');
      if(operation.current!==op)return;
      setStatus(refreshed);setNotice(`Published ${result.indexed} synced notes. ${result.skipped} skipped; ${result.partial} partial.`);setConfirmed(false);
    }catch(e){if(operation.current===op)setError(e instanceof Error?e.message:'Index publication failed.');}
    finally{if(operation.current===op){setState('ready');setProgress('');}}
  };
  const inspect=async()=>{
    const op=++operation.current;setPreview(null);setPreviewBusy(true);setPreviewError('');
    try{const result=await dashboardRequest<ContextPreview>(endpoint,token,'context',{query:query.trim(),max_tokens:1800});
      if(operation.current===op)setPreview(result);
    }catch(e){if(operation.current===op)setPreviewError(e instanceof Error?e.message:String(e));}
    finally{if(operation.current===op)setPreviewBusy(false);}
  };
  const busy=previewBusy||state==='checking'||state==='publishing';
  const events=status?.activity.events??[];
  const recentAvoided=events.reduce((total,e)=>total+e.estimated_avoided_tokens,0);
  return <Dialog title="AI Integrations" open={open} onClose={onClose} wide>
    <section className="ai-integration-head">
      <div><h3>Atlas MCP</h3><p className="muted">Shared context and skills for your AI assistants.</p></div>
      <span className={status?'ai-status connected':'ai-status'}>{status?'Connected':busy?'Checking…':'Not connected'}</span>
    </section>
    <div className="ai-metrics">
      <div><span>Available skills</span><strong>{status?format(status.skill_count):local?format(local.skills):'—'}</strong><small>{status?'Synced vault':'On this device'}</small></div>
      <div><span>MCP read tools</span><strong>{status?format(status.tools):'—'}</strong><small>{status?'Live gateway':'Connect to verify'}</small></div>
      <div><span>Indexed notes</span><strong>{status?format(status.index_count):'—'}</strong><small>{status?.index_enabled?'Current synced versions':'Private index not connected'}</small></div>
    </div>
    <section className="settings-section ai-section">
      <h3>Connection</h3>
      <label className="field"><span>MCP Worker URL</span><input value={endpoint} onChange={e=>reset('endpoint',e.target.value)} placeholder="https://worker.account.workers.dev/mcp" type="url" autoCapitalize="none" autoCorrect="off" disabled={busy}/></label>
      <label className="field"><span>Dashboard token</span><input value={token} onChange={e=>reset('token',e.target.value)} placeholder="Separate dashboard secret" type="password" autoComplete="off" disabled={busy}/></label>
      <p className="muted small">Use your own Worker and its dashboard credential. The token is kept only while this panel is open, never synced.</p>
      <div className="ai-actions"><button type="button" className="btn primary" disabled={busy||!endpoint||!token} onClick={()=>void connect()}>{state==='checking'?'Checking…':status?'Refresh status':'Connect'}</button>{status&&<button type="button" className="btn" disabled={busy} onClick={()=>reset('token','')}>Disconnect</button>}</div>
      {error&&<p className="fail" role="alert">{error}</p>}
      {status&&<p className="muted small">Worker {status.version} · checkpoint writes {status.write_enabled?'configured (separate credential)':'off'}</p>}
    </section>
    <section className="settings-section ai-section">
      <h3>Knowledge retrieval</h3>
      <p className="muted small">Skills are discovered by title and description. Publishing an index enables body-term search with related concepts.</p>
      {status?.index_enabled?<><dl className="props"><dt>Synced knowledge notes</dt><dd>{status.note_count}</dd><dt>Synced skills (separate)</dt><dd>{status.skill_count}</dd><dt>Current indexed notes</dt><dd>{status.index_count}</dd><dt>Stale / deleted published entries</dt><dd>{Math.max(0,status.index_total-status.index_count)}</dd><dt>Not currently indexed</dt><dd>{Math.max(0,status.note_count-status.index_count)}</dd><dt>Skipped on last publish</dt><dd>{status.index_omitted}</dd><dt>Partial published entries</dt><dd>{status.index_partial}</dd></dl>
        {local&&<p className="muted small">On this device: {local.notes} Markdown files, including {local.skills} skills. Skills are discovered separately and do not count against the note index.</p>}
        <p className="muted small">{status.index_updated?`Last published ${new Date(status.index_updated).toLocaleString()}`:'No index published.'}</p>
        <label className="ai-confirm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/><span>Publish searchable terms and note paths to my private Worker storage. Only exact synced versions will be searchable.</span></label>
        <button type="button" className="btn" disabled={busy||!confirmed} onClick={()=>void publish()}>{state==='publishing'?'Publishing…':'Publish / refresh index'}</button>
        {progress&&<p role="status" className="muted small">{progress}</p>}{notice&&<p role="status" className="ok">{notice}</p>}
      </>:<p className="muted">Connect a Worker with private index storage to publish an index.</p>}
    </section>
    {status&&<section className="settings-section ai-section">
      <h3>Context inspector</h3><p className="muted small">Preview current MCP retrieval for a task. This is not a past Codex call. The query and result are not retained in activity storage.</p>
      <label className="field"><span>Task or project keywords</span><input maxLength={300} value={query} onChange={e=>{setQuery(e.target.value);setPreview(null);}} disabled={busy}/></label>
      <button className="btn" disabled={busy||!query.trim()} onClick={()=>void inspect()}>{previewBusy?'Checking…':'Preview context'}</button>
      {previewError&&<p className="error-text" role="alert">{previewError}</p>}
      {preview&&<div className="ai-activity" data-testid="context-preview"><p className="muted small">{preview.search} · approximately {Math.ceil(preview.excerpt_bytes/4)} excerpt tokens (not billed usage)</p>
        <h4>Note excerpts</h4>{preview.notes.length?preview.notes.map(n=><div className="ai-event" key={n.path}><div><strong>{n.path}</strong><small>{n.skipped??(n.matches.length?'Matched: '+n.matches.join(', '):n.body_indexed?'Indexed match':'Path match')}</small></div><span>{n.skipped?'Skipped':'~'+Math.ceil(n.bytes/4)+' tokens'}</span></div>):<p>No matching notes.</p>}
        <h4>Skill candidates (not loaded)</h4>{preview.skills.length?preview.skills.map(n=><div className="ai-event" key={n.path}><div><strong>{n.path}</strong><small>{n.matches.length?'Matched: '+n.matches.join(', '):'Path / description match'}</small></div></div>):<p>No matching skills.</p>}
      </div>}
    </section>}
    <section className="settings-section ai-section">
      <div className="ai-section-title"><h3>Recent activity</h3><span className="muted small">Last 30 events · up to 7 days</span></div>
      {status?.activity.enabled&&!status.activity.unavailable?<><div className="ai-metrics two"><div><span>Recorded calls</span><strong>{events.length}</strong></div><div><span>Estimated tokens avoided</span><strong>{format(recentAvoided)}</strong></div></div>
        <p className="muted small">Approximation from selected source bytes not returned (4 bytes/token). Not billed usage or measured end-to-end savings.</p>
        {events.length?<div className="ai-activity">{events.map((e,i)=><div className="ai-event" key={e.at+'-'+i}><div><strong>{labels[e.tool]??'Atlas request'}</strong><small>{new Date(e.at).toLocaleString()} · {format(e.excerpt_bytes)} excerpt bytes / {format(e.source_bytes)} source bytes</small></div><span className={e.ok?'ok':'fail'}>{e.ok?'Success':'Failed'}</span></div>)}</div>:<p className="muted">No recent calls recorded.</p>}
      </>:<p className="muted">{status?.activity.unavailable?'Activity storage temporarily unavailable.':'Activity is not connected or logging is disabled.'}</p>}
    </section>
    <section className="settings-section ai-section">
      <h3>What's new</h3>
      <ul className="ai-changelog"><li>AI Integrations dashboard with connection status and skill counts.</li><li>Description-based skill discovery and optional synced note index.</li><li>Private activity metrics and approximate retrieval savings.</li><li>Optional, version-checked checkpoint writes and remote MCP client compatibility.</li></ul>
    </section>
    <div className="dialog-actions"><button type="button" className="btn" onClick={onClose}>Done</button></div>
  </Dialog>;
}
