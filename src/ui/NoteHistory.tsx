import { useEffect, useState } from 'react';
import type { NoteVersion } from '../vault/history';
import type { NoteSnapshot, Vault } from '../vault/vault';
import { Dialog } from './Dialog';

export function NoteHistory({open,vault,note,onClose,onRestored}: {open:boolean;vault:Vault;note:NoteSnapshot|null;onClose:()=>void;onRestored:(path:string)=>void}) {
  const [versions,setVersions]=useState<NoteVersion[]>([]);
  const [choice,setChoice]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    if(!open || !note) return;
    let live=true;
    setBusy(true);setVersions([]);setChoice('');setError('');
    vault.noteHistory(note.path).then(v=>{if(live){setVersions(v);setChoice(v[0]?.id??'');}},e=>{if(live)setError(String(e));}).finally(()=>{if(live)setBusy(false);});
    return()=>{live=false;};
  },[open,vault,note?.path]);
  const selected=versions.find(v=>v.id===choice);
  return <Dialog title="Note history" open={open} onClose={onClose} wide>
    <p className="muted small">Local snapshots of previous edits, at most 12 per note, spaced at least five minutes apart. Large notes and low-storage devices may skip snapshots. Restore creates a separate copy.</p>
    {busy&&<p role="status">Working…</p>}
    {error&&<p role="alert" className="error-text">{error}</p>}
    {!busy&&!versions.length&&<p>No saved versions for this note yet.</p>}
    {versions.length>0&&<label className="field"><span>Previous version</span><select value={choice} onChange={e=>setChoice(e.target.value)}>{versions.map(v=><option value={v.id} key={v.id}>{new Date(v.at).toLocaleString()}</option>)}</select></label>}
    {selected&&note&&<>
      <div className="history-compare"><section><h3>Previous</h3><pre>{selected.content}</pre></section><section><h3>Current</h3><pre>{note.content}</pre></section></div>
      <div className="dialog-actions"><button className="btn primary" disabled={busy} onClick={async()=>{setBusy(true);setError('');try{onRestored(await vault.restoreVersionAsCopy(note.path,selected.id));}catch(e){setError(String(e));}finally{setBusy(false);}}}>Restore as copy</button></div>
    </>}
  </Dialog>;
}
