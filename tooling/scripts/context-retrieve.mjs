#!/usr/bin/env node
// Commit-pinned, read-only context delivery. Never executes registry source or grants authority.
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const CATALOG = 'governance/portfolio/product-catalog.json'
const REGISTRY = 'packages/platform-contracts/src/registry.ts'
const CAPABILITIES = 'apps/union-eyes/lib/reality/capability-registry.ts'
// Task phases, in delivery order. The last three decide changes, security or acceptance: every canonical source is read in full.
export const PHASES = ['orientation','requirement','capability','dependency','implementation','security','acceptance']
const FULL_PHASES = new Set(['implementation','security','acceptance'])
const capabilityIdPattern = /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/
const idPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const bytes = value => encodeURIComponent(value).replace(/%[0-9A-F]{2}/g,'x').length

// Deliberately restricted literal-data grammar. Unsupported syntax must fall back to full read.
export function registryRecords(text) {
  if (typeof text!=='string' || text.length>2_000_000) throw Error('Unsupported registry size')
  const markers=[...text.matchAll(/^const APP_REGISTRY_RAW: AppManifestInput\[\] = \[\r?$/gm)]
  if (markers.length!==1) throw Error('Unsupported registry declaration')
  const prefix=text.slice(0,markers[0].index).replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g,'').trim()
  if (!/^import type \{ AppManifestInput \} from '\.\/app-registry\.js'\s+import \{ validateAppRegistry \} from '\.\/app-registry\.js'$/.test(prefix)) throw Error('Unsupported registry preamble')
  const lexer=/\s+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:\\[^\r\n]|[^'\\\r\n])*'|"(?:\\[^\r\n]|[^"\\\r\n])*"|[A-Za-z_$][\w$]*|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}\[\]:,]/gy
  lexer.lastIndex=markers[0].index+markers[0][0].lastIndexOf('[')
  const next=()=>{
    while (true) {
      const m=lexer.exec(text)
      if (!m) throw Error('Unsupported registry literal')
      if (/^(?:\s|\/\/|\/\*)/.test(m[0])) continue
      return {raw:m[0],start:m.index,end:lexer.lastIndex}
    }
  }
  let token=next()
  const take=raw=>{if(token.raw!==raw)throw Error('Unexpected registry token');const old=token;token=next();return old}
  const plain=t=>/^['"][A-Za-z0-9_@/.-]+['"]$/.test(t.raw)?t.raw.slice(1,-1):null
  const parse=(depth=0)=>{
    if(depth>64)throw Error('Registry nesting limit')
    const start=token.start
    if(token.raw==='{'||token.raw==='['){
      const object=token.raw==='{',end=object?'}':']',fields=new Map(),items=[]
      take(token.raw)
      while(token.raw!==end){
        if(object){
          const key=/^[A-Za-z_$][\w$]*$/.test(token.raw)?token.raw:plain(token)
          if(!key||fields.has(key))throw Error('Unsupported or duplicate registry key')
          take(token.raw);take(':');fields.set(key,parse(depth+1))
        }else items.push(parse(depth+1))
        if(token.raw!==end)take(',')
      }
      // Do not lex arbitrary code after the top-level array.
      const close=token
      if(depth!==0)take(end)
      return {start,end:close.end,fields:object?fields:null,items:object?null:items}
    }
    if(!/^['"]/.test(token.raw)&&! /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/.test(token.raw))throw Error('Nonliteral registry value')
    const leaf=take(token.raw)
    return {start,end:leaf.end,literal:plain(leaf)}
  }
  const root=parse()
  if(!root.items||!/^;?[ \t]*\r?\n(?:[ \t]*\r?\n)*\/\*\* Parsed registry with Zod defaults filled in\. \*\/\r?\nexport \{ APP_REGISTRY_RAW as APP_REGISTRY \}(?:\r?\n|$)/.test(text.slice(root.end)))throw Error('Unsupported registry array suffix')
  const records=new Map()
  for(const item of root.items){
    const id=item.fields?.get('id')?.literal,packageName=item.fields?.get('packageName')?.literal
    if(!idPattern.test(id??'')||!packageName||records.has(id))throw Error('Invalid registry identity')
    records.set(id,{id,packageName,lineStart:text.slice(0,item.start).split('\n').length,lineEnd:text.slice(0,item.end).split('\n').length,source:text.slice(item.start,item.end)})
  }
  if(!records.size)throw Error('Empty registry')
  return records
}

// The Union Eyes capability registry under the same restricted literal grammar, plus concatenation of string literals.
// The declaration header (state semantics and the record type) is always delivered whole with any projection.
export function capabilityRecords(text) {
  if (typeof text!=='string' || text.length>4_000_000) throw Error('Unsupported capability registry size')
  const markers=[...text.matchAll(/^export const CAPABILITY_REGISTRY: readonly Capability\[\] = \[\r?$/gm)]
  if (markers.length!==1) throw Error('Unsupported capability registry declaration')
  const lexer=/\s+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:\\[^\r\n]|[^'\\\r\n])*'|"(?:\\[^\r\n]|[^"\\\r\n])*"|[A-Za-z_$][\w$]*|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}\[\]:,+]/gy
  lexer.lastIndex=markers[0].index+markers[0][0].lastIndexOf('[')
  const next=()=>{
    while (true) {
      const m=lexer.exec(text)
      if (!m) throw Error('Unsupported capability literal')
      if (/^(?:\s|\/\/|\/\*)/.test(m[0])) continue
      return {raw:m[0],start:m.index,end:lexer.lastIndex}
    }
  }
  let token=next()
  const take=raw=>{if(token.raw!==raw)throw Error('Unexpected capability token');const old=token;token=next();return old}
  const quoted=raw=>/^'[^'\\]*'$/.test(raw)?raw.slice(1,-1):null
  const parse=(depth=0)=>{
    if(depth>64)throw Error('Capability nesting limit')
    const start=token.start
    if(token.raw==='{'||token.raw==='['){
      const object=token.raw==='{',end=object?'}':']',fields=new Map(),items=[]
      take(token.raw)
      while(token.raw!==end){
        if(object){
          const key=/^[A-Za-z_$][\w$]*$/.test(token.raw)?token.raw:quoted(token.raw)
          if(!key||fields.has(key))throw Error('Unsupported or duplicate capability key')
          take(token.raw);take(':');fields.set(key,parse(depth+1))
        }else items.push(parse(depth+1))
        if(token.raw!==end)take(',')
      }
      const close=token
      if(depth!==0)take(end)
      return {start,end:close.end,fields:object?fields:null,items:object?null:items}
    }
    if(/^['"]/.test(token.raw)){
      let leaf=take(token.raw)
      const literal=quoted(leaf.raw)
      while(token.raw==='+'){take('+');if(!/^['"]/.test(token.raw))throw Error('Nonliteral capability concatenation');leaf=take(token.raw)}
      return {start,end:leaf.end,literal}
    }
    if(!/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/.test(token.raw))throw Error('Nonliteral capability value')
    const leaf=take(token.raw)
    return {start,end:leaf.end,literal:null}
  }
  const root=parse()
  if(!root.items||!/^\] as const;\r?\n/.test(text.slice(root.end-1)))throw Error('Unsupported capability array suffix')
  const records=new Map()
  for(const item of root.items){
    const id=item.fields?.get('id')?.literal
    if(!capabilityIdPattern.test(id??'')||records.has(id))throw Error('Invalid capability identity')
    records.set(id,{id,title:item.fields.get('title')?.literal??null,state:item.fields.get('state')?.literal??null,
      lineStart:text.slice(0,item.start).split('\n').length,lineEnd:text.slice(0,item.end).split('\n').length,source:text.slice(item.start,item.end)})
  }
  if(!records.size)throw Error('Empty capability registry')
  const header=text.slice(0,markers[0].index)
  return {header,headerLines:header.split('\n').length-1,records}
}

export function catalogRecord(text,id){
  const doc=JSON.parse(text)
  if(!Array.isArray(doc.products)||!Array.isArray(doc.engines)||doc.products.some(p=>!idPattern.test(p?.id??''))||new Set(doc.products.map(p=>p.id)).size!==doc.products.length)throw Error('Invalid catalog identity')
  const product=doc.products.find(p=>p.id===id)
  if(!product)throw Error('Missing product')
  if(doc.engines.some(e=>!idPattern.test(e?.id??'')||!Array.isArray(e.consumers)||e.consumers.some(x=>typeof x!=='string'))||new Set(doc.engines.map(e=>e.id)).size!==doc.engines.length)throw Error('Invalid engine identity')
  return {kind:'catalog-product',selector:id,catalogSchema:doc.schema_version??null,catalogAuthority:doc.authority??null,product,relatedEngines:doc.engines.filter(e=>e.consumers.includes(id)),boundary:'Other products, unrelated engines and global scoring/capital models omitted. Read full source for portfolio-wide decisions. Not a current readiness or authority assertion.'}
}

export function makeProjector(readText,{capabilities=null}={}){
  const cache=new Map()
  const source=path=>{if(!cache.has(path))cache.set(path,readText(path));return cache.get(path)}
  let registry,capability
  if(capabilities!==null&&(!Array.isArray(capabilities)||!capabilities.length||capabilities.some(c=>!capabilityIdPattern.test(c))))throw Error('Invalid capability selector')
  return (path,id,packageName)=>{
    if(!idPattern.test(id??''))throw Error('Invalid product selector')
    if(path===CATALOG)return catalogRecord(source(path),id)
    if(path===CAPABILITIES&&id==='union-eyes'){
      capability??=capabilityRecords(source(path))
      if(!capabilities)return {kind:'capability-index',selector:id,header:capability.header,headerLines:capability.headerLines,
        index:[...capability.records.values()].map(({id,title,state,lineStart,lineEnd})=>({id,title,state,lineStart,lineEnd})),
        boundary:'Navigation index only: identities, titles, states and exact line ranges. Request selected capabilities for complete records; read the full registry before any change to Union Eyes.'}
      const missing=capabilities.filter(c=>!capability.records.has(c))
      if(missing.length)throw Error('Unknown capability: '+missing.join(','))
      return {kind:'capability-records',selector:id,header:capability.header,headerLines:capability.headerLines,records:capabilities.map(c=>capability.records.get(c)),
        boundary:'Complete selected records with the complete declaration header; other capabilities and the registry helpers excluded. Read the full registry before any change to Union Eyes.'}
    }
    if(path===REGISTRY){
      registry??=registryRecords(source(path))
      const record=registry.get(id)
      if(!record||(packageName&&packageName!==record.packageName))throw Error('Registry identity mismatch')
      return {kind:'registry-literal',selector:id,...record,boundary:'Complete declared record only; imports, other records, default/schema evaluation and helper behavior excluded. Read full sources for registry edits, cross-product or authorization decisions.'}
    }
    throw Error('Unsupported projection source')
  }
}

const ROOT_POLICIES = new Set(['AGENTS.md','CLAUDE.md','docs/context-architecture/AGENTS.md'])
const STAGES = ['01-orientation','02-mandatory-policy','03-requirement-navigation','04-capability-discovery','05-dependency-authority','06-implementation','07-security-acceptance']
function stageOf(path){
  if(ROOT_POLICIES.has(path))return '01-orientation'
  if(/(^|\/)(AGENTS|CLAUDE)\.md$/.test(path)||path.startsWith('docs/'))return '02-mandatory-policy'
  if(path===CATALOG||path.startsWith('governance/'))return '03-requirement-navigation'
  if(path===REGISTRY||path===CAPABILITIES)return '04-capability-discovery'
  if(/(^|\/)(package\.json|CONTEXT\.md)$/.test(path))return '05-dependency-authority'
  return '06-implementation'
}
const WHY = {
  '01-orientation':'Root or router policy: governs every task in the repository and must be read in full',
  '02-mandatory-policy':'Scoped policy or mandated reading for this route: host instructions require it in full before work in its scope',
  '03-requirement-navigation':'Canonical portfolio source: full read required in this phase',
  '04-capability-discovery':'Canonical capability truth: full read required in this phase (no safe projection was available or the phase forbids one)',
  '05-dependency-authority':'Workspace manifest: declares the dependencies and scripts the work runs under',
  '06-implementation':'Product source of truth named by the route',
}

export function scopePlan(plan,{profile='orientation',phase=null,productId=null,packageName=null,project}){
  if(!['orientation','full'].includes(profile))throw Error('Unsupported retrieval profile')
  if(phase!==null&&!PHASES.includes(phase))throw Error('Unsupported task phase')
  // A phase that decides a change, a security question or acceptance always reads every canonical source whole.
  if(phase!==null&&FULL_PHASES.has(phase)&&profile!=='full')throw Error('Phase requires full context: '+phase)
  if(productId!==null&&!idPattern.test(productId))throw Error('Invalid product selector')
  const root=plan.sources.find(s=>s.path==='AGENTS.md')
  const sources=plan.sources.map(s=>{
    const stage=stageOf(s.path)
    if(s.path==='CLAUDE.md'&&root&&root.blob===s.blob)return {...s,stage,delivery:'IDENTICAL_ALIAS',aliasOf:'AGENTS.md',loadedBytes:0,reason:'Byte-identical root policy; both path identities retained'}
    if(profile==='orientation'&&productId&&[CATALOG,REGISTRY,CAPABILITIES].includes(s.path)){
      try{const projection=project(s.path,productId,packageName),loadedBytes=bytes(JSON.stringify(projection));if(loadedBytes>=s.bytes)return {...s,stage,delivery:'FULL',loadedBytes:s.bytes,reason:'Projection would not reduce source bytes'};return {...s,stage,delivery:'SCOPED',loadedBytes,projection}}
      catch{return {...s,stage,delivery:'FULL',loadedBytes:s.bytes,reason:'Projection unavailable or unsupported; full read required'}}
    }
    return {...s,stage,delivery:'FULL',loadedBytes:s.bytes}
  })
  // Delivery order: stage by stage, preserving the planner's order (ancestor policy before its source) within a stage.
  const ordered=STAGES.flatMap(stage=>sources.filter(s=>s.stage===stage))
  const loadedSourceBytes=ordered.reduce((sum,s)=>sum+s.loadedBytes,0),loadedFiles=ordered.filter(s=>s.delivery!=='IDENTICAL_ALIAS').length
  const fullSourceBytes=ordered.filter(s=>s.delivery==='FULL').reduce((n,s)=>n+s.bytes,0)
  const {maxBytes,maxFiles}=plan.budget
  const over=loadedSourceBytes>maxBytes||loadedFiles>maxFiles
  const stages=STAGES.map(id=>{const members=ordered.filter(s=>s.stage===id);return {id,sources:members.map(s=>s.path),loadedBytes:members.reduce((n,s)=>n+s.loadedBytes,0)}}).filter(s=>s.sources.length||s.id==='07-security-acceptance')
  stages.find(s=>s.id==='07-security-acceptance').requirement=profile==='full'?'Every canonical source above is delivered whole for this phase.':'Not satisfied by this delivery: security, authority and acceptance decisions require the full profile.'
  // A governed exception names every whole source that keeps the delivery over the advisory target. It never permits skipping one.
  const budgetExceptions=over?ordered.filter(s=>s.delivery==='FULL'&&s.loadedBytes>0).sort((a,b)=>b.bytes-a.bytes).map(s=>({source:s.path,blob:s.blob,bytes:s.bytes,
    phase:phase??profile,stage:s.stage,mandatory:true,reason:s.reason??WHY[s.stage],stagedDeliveryPossible:s.stage!=='01-orientation',
    refactoringJustified:s.bytes>maxBytes/2,skipPermitted:false})):[]
  return {schemaVersion:1,commit:plan.commit,route:plan.route,host:plan.host,profile,phase,productId,authority:'discovery-only',qualification:'NOT_PROVEN',sources:ordered,stages,originalBytes:plan.totalBytes,originalFiles:plan.fileCount,loadedSourceBytes,loadedFiles,fullSourceBytes,budget:{maxBytes,maxFiles,status:over?'REVIEW_REQUIRED':'WITHIN_BUDGET',advisory:true},budgetExceptions,note:'Projected payloads are complete selected records; full reads remain required. Whole source blobs are retained for drift. Orientation only: use full profile for implementation decisions involving catalog or registry, portfolio-wide comparisons, security, authority or acceptance. The 64 KiB target is advisory: a budget exception never permits omitting a source. Metadata envelope overhead is separate; actual agent consumption is unmeasured.'}
}

export async function retrieve(cwd,selector,ref='HEAD',host='generic',mode='orientation',capabilities=null){
  const product=typeof selector==='string'&&selector.startsWith('product:')
  const id=product?selector.slice(8):selector
  if(!idPattern.test(id??''))throw Error('Invalid selector')
  // The fifth argument is a retrieval profile (orientation|full) or a task phase; full phases imply the full profile.
  // 'orientation' and 'full' name the profiles (as before); any other phase name selects that task phase.
  const phase=['orientation','full'].includes(mode)?null:PHASES.includes(mode)?mode:undefined
  if(phase===undefined)throw Error('Unsupported retrieval profile or phase')
  const profile=phase===null?mode:FULL_PHASES.has(phase)?'full':'orientation'
  const {runPlan}=await import('./context-plan.mjs')
  const {inspectProducts}=await import('./context-contracts.mjs')
  const {trackedBlob}=await import('./context-drift.mjs')
  let plan,productId=null,packageName=null
  if(product){const result=await inspectProducts(cwd,id,ref,host);if(result.rootPolicyParity!=='MATCH'||result.contract.binding!=='MANIFEST_OBSERVED')throw Error('Unresolved product or root policy parity');plan={...result.plan,commit:result.commit};productId=id;packageName=result.contract.workspace.packageName}
  else{plan=runPlan(cwd,id,ref,host);if(id==='civic')productId=id}
  const readText=path=>{const s=plan.sources.find(x=>x.path===path);if(!s||trackedBlob(cwd,plan.commit,path).blob!==s.blob)throw Error('Unverified source');return execFileSync('git',['show',plan.commit+':'+path],{cwd,encoding:'utf8',maxBuffer:4_000_000})}
  return scopePlan(plan,{profile,phase,productId,packageName,project:makeProjector(readText,{capabilities})})
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{if(process.argv.length<3||process.argv.length>7)throw Error('Usage: node tooling/scripts/context-retrieve.mjs <route|product:id> [ref] [generic|claude] [orientation|full|'+PHASES.join('|')+'] [CAPABILITY-ID,...]');const [selector,ref,host,mode,caps]=process.argv.slice(2);process.stdout.write(JSON.stringify(await retrieve(process.cwd(),selector,ref,host,mode,caps?caps.split(','):null))+'\n')}
  catch(error){console.error(error.message);process.exitCode=1}
}
