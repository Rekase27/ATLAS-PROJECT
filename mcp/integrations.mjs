// Optional private index, activity and scoped write helpers. No vault payloads in activity.
export const INDEX_KEY='atlas-search-v1';
export const INDEX_MAX_BYTES=850_000;
export const INDEX_MAX_DOCS=650;
const encoder=new TextEncoder();
const SHA=/^[0-9a-f]{40}$/;
export const isPlain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
export const normalizedWords=s=>String(s??'').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]{2,48}/gu)??[];
// Transparent concept expansion; this is lexical retrieval, not an embedding model.
const concepts=[
  ['auth','authentication','authorization','login','signin','oauth','identity'],
  ['speed','performance','latency','optimization','optimisation','fast','slow'],
  ['bug','debug','error','failure','fix','regression'],
  ['test','testing','qa','verification','validation'],
  ['deploy','deployment','release','hosting','cloudflare','workers'],
  ['ui','ux','interface','design','layout','accessibility'],
  ['memory','context','vault','knowledge','checkpoint','handover'],
  ['game','gaming','gameplay','rpg','multiplayer'],
  ['search','retrieval','index','find','discovery'],
  ['security','secure','privacy','permission','credential'],
  ['database','storage','persist','sync','repository'],
  ['token','tokens','budget','usage','cost','efficiency'],
];
const stop=new Set(['the','and','for','with','from','about','this','that','what','will','would','please','can','how','into','use','using','need','help','want','work','task']);
export function queryTerms(query){
  const exact=[...new Set(normalizedWords(query).filter(w=>!stop.has(w)))].slice(0,8);
  const related=[...new Set(concepts.filter(g=>g.some(x=>exact.includes(x))).flat())].filter(x=>!exact.includes(x)).slice(0,12);
  return {exact,related};
}
export function parseSkillIndex(text,files){
  const byName=new Map();
  for(const e of files.filter(f=>f.kind==='skill')){
    const name=e.path.split('/').at(-1).replace(/\.md$/i,'').normalize('NFKC').toLowerCase();
    const list=byName.get(name)??[];list.push(e);byName.set(name,list);
  }
  const result=new Map();
  let category='';
  for(const line of text.split('\n')){
    const heading=/^## (.+?)(?: \(\d+\))?$/.exec(line);
    if(heading){category=heading[1].replace(/ \(\d+\)$/,'').toLowerCase();continue;}
    const match=/^- \[\[([^\]|#]+)(?:\|([^\]]+))?\]\]\s+—\s+(.+)$/.exec(line);
    if(!match)continue;
    const candidates=byName.get(match[1].split('/').at(-1).normalize('NFKC').toLowerCase())??[];
    const matching=candidates.filter(e=>e.path.split('/')[2]?.toLowerCase().includes(category));
    const entry=matching.length===1?matching[0]:candidates.length===1?candidates[0]:null;
    if(entry) result.set(entry.path,{name:(match[2]??match[1]).slice(0,120),description:match[3].slice(0,300)});
  }
  return result;
}
export function validateIndex(value,safePath){
  if(!isPlain(value)||value.version!==1||!Array.isArray(value.docs)||value.docs.length>INDEX_MAX_DOCS||!Number.isSafeInteger(value.omitted)||value.omitted<0||value.omitted>100000)throw Error('Invalid search index.');
  const seen=new Set();let termsBytes=0;
  for(const e of value.docs){
    if(!isPlain(e)||Object.keys(e).some(k=>!['path','sha','terms','partial'].includes(k))||!safePath(e.path)||typeof e.sha!=='string'||!SHA.test(e.sha)||seen.has(e.path)||typeof e.terms!=='string'||e.terms.length>16000||typeof e.partial!=='boolean'||!/^(?:[\p{L}\p{N}]{2,48}(?: [\p{L}\p{N}]{2,48})*)?$/u.test(e.terms))throw Error('Invalid search index entry.');
    seen.add(e.path);termsBytes+=encoder.encode(e.terms).byteLength;
    if(termsBytes>INDEX_MAX_BYTES)throw Error('Search index exceeds size limit.');
  }
  return {version:1,docs:value.docs,omitted:value.omitted};
}
export function freshIndex(index,files){
  const live=new Map(files.map(x=>[x.path,x.sha]));
  return new Map((index?.docs??[]).filter(e=>live.get(e.path)===e.sha).map(e=>[e.path,e]));
}
export function scoreEntry(entry,terms,indexed,description){
  const path=entry.path.normalize('NFKC').toLowerCase(),name=path.split('/').at(-1),desc=(description??'').normalize('NFKC').toLowerCase(),body=indexed?' '+indexed.terms+' ':'';
  let score=0;const matches=[];
  for(const t of terms.exact){
    let weight=name.includes(t)?8:path.includes(t)?3:0;
    if(desc.includes(t))weight+=5;
    if(body.includes(' '+t+' '))weight+=2;
    if(weight){score+=weight;matches.push(t);}
  }
  for(const t of terms.related){if(name.includes(t)||desc.includes(t)||body.includes(' '+t+' '))score+=0.8;}
  if(score>0&&/summary|state|handover|checkpoint|decision|operating guide/.test(name))score+=2;
  return {score,matches};
}
export function rankEnhanced(files,query,prefix,kind,metadata,indexed){
  const terms=queryTerms(query);
  const useTerms=terms.exact.length>0;
  return files.filter(e=>(kind==='all'||!kind||e.kind===kind)&&(!prefix||e.path.startsWith(prefix))).map(e=>{
    const desc=metadata.get(e.path);
    const {score,matches}=scoreEntry(e,terms,indexed.get(e.path),desc?.description);
    return {entry:{...e,...(desc??{}),...(matches.length?{matches}:{}),...(indexed.has(e.path)?{body_indexed:true}: {})},score};
  }).filter(x=>!useTerms||x.score>0).sort((a,b)=>b.score-a.score||a.entry.path.localeCompare(b.entry.path)).map(x=>x.entry);
}
export function estimateTraffic(result){
  if(!result||typeof result!=='object')return {source_bytes:0,excerpt_bytes:0,estimated_avoided_tokens:0};
  let source=0,excerpt=0;
  if(result.unchanged&&Number.isSafeInteger(result.size)){source=result.size;}
  else if(typeof result.text==='string'&&Number.isSafeInteger(result.size)){source=result.size;excerpt=result.bytes??encoder.encode(result.text).byteLength;}
  else if(Array.isArray(result.excerpts)){
    for(const x of result.excerpts)if(typeof x.text==='string'&&Number.isSafeInteger(x.size)){source+=x.size;excerpt+=x.bytes??encoder.encode(x.text).byteLength;}
  }
  return {source_bytes:source,excerpt_bytes:excerpt,estimated_avoided_tokens:Math.max(0,Math.floor((source-excerpt)/4))};
}
export async function recordActivity(env,tool,result,failed){
  if(!env.ATLAS_DATA||env.ATLAS_ACTIVITY_ENABLED!=='true')return;
  const at=Date.now(),reverse=String(9999999999999-at).padStart(13,'0');
  // Metadata only: no note text, query, path, token, client identity or credential.
  try{await env.ATLAS_DATA.put('activity:'+reverse+':'+crypto.randomUUID(),'1',{expirationTtl:604800,metadata:{at,tool,ok:!failed,...estimateTraffic(result)}});}catch{/* Quota or transient failure never blocks retrieval. */}
}
export async function recentActivity(env){
  if(!env.ATLAS_DATA||env.ATLAS_ACTIVITY_ENABLED!=='true')return {enabled:false,events:[]};
  const page=await env.ATLAS_DATA.list({prefix:'activity:',limit:30});
  const events=page.keys.map(k=>k.metadata).filter(e=>e&&Number.isSafeInteger(e.at)&&typeof e.tool==='string'&&/^atlas_[a-z_]+$/.test(e.tool)).map(e=>({at:e.at,tool:e.tool,ok:e.ok===true,source_bytes:Number(e.source_bytes)||0,excerpt_bytes:Number(e.excerpt_bytes)||0,estimated_avoided_tokens:Number(e.estimated_avoided_tokens)||0}));
  return {enabled:true,events};
}
export const checkpointPath=id=>/^[a-z0-9][a-z0-9-]{0,79}$/.test(id)?'Codex/Checkpoints/'+id+'.md':null;
