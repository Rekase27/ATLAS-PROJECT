import { useEffect, useRef, useState } from 'react';

/** Updates never force a reload. The editor must flush and the worker refuses other open tabs. */
export function useAppUpdate() {
  const [waiting,setWaiting]=useState<ServiceWorker|null>(null);
  const [applying,setApplying]=useState(false);
  const [error,setError]=useState('');
  const started=useRef(false);
  useEffect(()=>{
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
    let live=true;
    let registration:ServiceWorkerRegistration|undefined;
    let installing:ServiceWorker|null=null;
    const refresh=()=>{if(live)setWaiting(registration?.waiting??null);};
    const updateFound=()=>{
      installing?.removeEventListener('statechange',refresh);
      installing=registration?.installing??null;
      installing?.addEventListener('statechange',refresh);
      refresh();
    };
    const activated=()=>{if(started.current)location.reload();};
    navigator.serviceWorker.addEventListener('controllerchange',activated);
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).then(r=>{
      if(!live)return;
      registration=r;refresh();r.addEventListener('updatefound',updateFound);updateFound();
    }).catch(()=>undefined);
    return()=>{live=false;registration?.removeEventListener('updatefound',updateFound);installing?.removeEventListener('statechange',refresh);navigator.serviceWorker.removeEventListener('controllerchange',activated);};
  },[]);
  const apply=async(flush:()=>Promise<boolean>)=>{
    if(!waiting || applying)return;
    setApplying(true);setError('');
    try{
      if(!(await flush()))throw new Error('Save your current note before updating.');
      const ch=new MessageChannel();
      started.current=true;
      const result=await new Promise<boolean>((resolve,reject)=>{
        const timer=setTimeout(()=>{ch.port1.close();reject(new Error('Update did not respond. Reload after closing other Atlas windows.'));},5000);
        ch.port1.onmessage=e=>{clearTimeout(timer);ch.port1.close();resolve(e.data?.ok===true);};
        waiting.postMessage({type:'ATLAS_APPLY_UPDATE'},[ch.port2]);
      });
      if(!result)throw new Error('Close other Atlas tabs and windows before updating.');
      // Controller change reloads; the UI stays disabled until the switch completes.
      setTimeout(()=>{if(started.current){started.current=false;setApplying(false);setError('Update is ready. Close and reopen Atlas to finish.');}},10000);
    }catch(e){started.current=false;setApplying(false);setError(e instanceof Error?e.message:String(e));}
  };
  return {waiting:!!waiting,applying,error,apply};
}
