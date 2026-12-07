import test from 'node:test'
import assert from 'node:assert/strict'
import { registryRecords, catalogRecord, makeProjector, scopePlan, retrieve } from './context-retrieve.mjs'

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { inspect } from './context-drift.mjs'
import { assess } from './context-assurance.mjs'

const catalog='governance/portfolio/product-catalog.json',registry='packages/platform-contracts/src/registry.ts'
const code=body=>"// header\nimport type { AppManifestInput } from './app-registry.js'\nimport { validateAppRegistry } from './app-registry.js'\nconst APP_REGISTRY_RAW: AppManifestInput[] = [\n"+body+'\n]\n\n/** Parsed registry with Zod defaults filled in. */\nexport { APP_REGISTRY_RAW as APP_REGISTRY }\n// helpers\n'
const record=(id,extra='')=>"  { id: '"+id+"', packageName: '@nzila/"+id+"', description: 'braces } and \\' quotes', settings: { flags: [true, false, null, 2.5] }, "+extra+'},'
const raw=code(record('a')+'\n'+record('b'))
const doc=JSON.stringify({schema_version:1,authority:'inventory',products:[{id:'a',name:'é',status:'estimated'},{id:'b',name:'B'}],engines:[{id:'shared',consumers:['a','b']},{id:'other',consumers:['b']}],capital_model:{secret:'excluded fixture'}})
const project=makeProjector(p=>p===catalog?doc:raw)
const source=(path,blob='a',bytes=100000)=>({path,blob,bytes})
const plan={commit:'a'.repeat(40),route:'a',host:'claude',sources:[source('AGENTS.md','r',100),source('CLAUDE.md','r',100),source('apps/a/AGENTS.md','s',200),source(catalog,'c'),source(registry,'d'),source('mandatory.ts','m',300)],totalBytes:200700,fileCount:6,budget:{maxBytes:65536,maxFiles:12}}

test('registry scanner preserves complete literal object including nested values and escaped strings',()=>{
  const records=registryRecords(raw);assert.equal(records.size,2);const a=records.get('a');assert.equal(a.packageName,'@nzila/a');assert.ok(a.source.includes('settings: { flags: [true, false, null, 2.5] }'));assert.ok(!a.source.includes("id: 'b'"));assert.equal(a.lineStart,5);assert.equal(a.lineEnd,5)
})
test('registry scanner rejects executable expressions, spreads, duplicate keys and duplicate IDs',()=>{
  for(const body of [record('a','evil: process.exit(),'),record('a','...other,'),record('a','id: \'b\','),record('a')+'\n'+record('a'),record('a','x: '+String.fromCharCode(96)+'template'+String.fromCharCode(96)+','),record('a','x: 1 + 2,'),record('a','x: trueish,')])assert.throws(()=>registryRecords(code(body)))
  assert.throws(()=>registryRecords(raw.replace(']\n\n/**','] + other\n\n/**')))
  assert.throws(()=>registryRecords(raw.replace(']\n\n/**',']\n.map(f)\n\n/**')))
})
test('catalog projection preserves complete selected row and related engines, rejects duplicates',()=>{
  const row=catalogRecord(doc,'a');assert.deepEqual(row.product,{id:'a',name:'é',status:'estimated'});assert.deepEqual(row.relatedEngines.map(e=>e.id),['shared']);assert.ok(!JSON.stringify(row).includes('excluded fixture'));assert.throws(()=>catalogRecord(doc,'missing'));assert.throws(()=>catalogRecord(JSON.stringify({products:[{id:'a'},{id:'a'}],engines:[]}),'a'))
})
test('orientation preserves full mandatory sources, whole blob identity and scoped payload size',()=>{
  const r=scopePlan(plan,{productId:'a',packageName:'@nzila/a',project});assert.equal(r.sources.length,plan.sources.length);assert.equal(r.sources[1].delivery,'IDENTICAL_ALIAS');assert.equal(r.sources[2].delivery,'FULL');assert.equal(r.sources[5].delivery,'FULL');assert.equal(r.sources[3].delivery,'SCOPED');assert.equal(r.sources[4].delivery,'SCOPED');assert.equal(r.sources[4].blob,'d');assert.equal(r.sources[3].loadedBytes,Buffer.byteLength(JSON.stringify(r.sources[3].projection)));assert.equal(r.loadedFiles,5);assert.equal(r.budget.status,'WITHIN_BUDGET');assert.equal(r.qualification,'NOT_PROVEN')
})
test('full mode and non-product routes never project; failed projections require full read',()=>{
  for(const opts of [{profile:'full',productId:'a',project},{project},{productId:'a',project:()=>{throw Error('unsupported')}}]){const r=scopePlan(plan,opts);assert.equal(r.sources[3].delivery,'FULL');assert.equal(r.sources[4].delivery,'FULL');assert.equal(r.budget.status,'REVIEW_REQUIRED')}
  const mismatch=scopePlan(plan,{productId:'a',packageName:'wrong',project});assert.equal(mismatch.sources[4].delivery,'FULL');assert.equal(mismatch.sources[3].delivery,'SCOPED');assert.throws(()=>scopePlan(plan,{profile:'unsafe',project}));const changed={...plan,sources:plan.sources.map(s=>s.path==='CLAUDE.md'?{...s,blob:'different'}:s)};assert.equal(scopePlan(changed,{project}).sources[1].delivery,'FULL')
})

test('projection is never substituted when it is larger than the canonical source',()=>{
  const small={...plan,sources:plan.sources.map(s=>s.path===catalog?{...s,bytes:5}:s)};const r=scopePlan(small,{productId:'a',project});assert.equal(r.sources[3].delivery,'FULL');assert.equal(r.sources[3].loadedBytes,5)
})


test('commit-pinned retrieval integrates product planning, full mode and whole-blob drift',async()=>{
  const root=mkdtempSync(join(tmpdir(),'nzila-retrieve-'))
  const put=(path,text)=>{const target=join(root,path);mkdirSync(dirname(target),{recursive:true});writeFileSync(target,text)}
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
  const commit=message=>{git('add','.');git('-c','user.name=fixture','-c','user.email=fixture@example.invalid','commit','-qm',message);return git('rev-parse','HEAD')}
  try {
    git('init','-q')
    put('AGENTS.md','mandatory');put('CLAUDE.md','mandatory');put('docs/context-architecture/AGENTS.md','router');put('apps/a/AGENTS.md','scoped mandatory');put('docs/a.md','source')
    put('governance/portfolio/README.md','catalog interpretation');put(registry,code(record('a')+'\n'+record('b','large: '+JSON.stringify('b'.repeat(8000))+',')))
    put(catalog,JSON.stringify({products:[{id:'a'},{id:'b',large:'b'.repeat(8000)}],engines:[]}))
    put('pnpm-workspace.yaml','packages:\n - "apps/*"\n - "packages/*"\n');put('apps/a/package.json',JSON.stringify({name:'@nzila/a'}));put('apps/b/package.json',JSON.stringify({name:'@nzila/b'}))
    put('docs/context-architecture/routes.json',JSON.stringify({schemaVersion:1,authority:'discovery-only',routes:[{id:'a',purpose:'fixture',sources:['docs/a.md']}] }))
    put('docs/context-architecture/processes.json',JSON.stringify({schemaVersion:1,authority:'discovery-only',processes:[{id:'sample-process',route:'a',source:'docs/a.md',boundary:'no authority',stages:[{id:'01-review',input:'candidate',output:'finding',check:'review'}]}]}))
    const first=commit('baseline'),r=await retrieve(root,'product:a',first,'claude')
    assert.equal(r.commit,first);assert.equal(r.sources.find(s=>s.path==='apps/a/AGENTS.md').delivery,'FULL');assert.equal(r.sources.find(s=>s.path===catalog).delivery,'SCOPED');assert.equal(r.sources.find(s=>s.path===registry).delivery,'SCOPED')
    assert.equal((await retrieve(root,'product:a',first,'claude','full')).sources.find(s=>s.path===catalog).delivery,'FULL')
    const assurance=assess(root,first),summary=assurance.plans.find(p=>p.kind==='product'&&p.id==='a'&&p.host==='claude');assert.equal(summary.orientation.loadedSourceBytes,r.loadedSourceBytes);assert.equal(summary.orientation.estimatedInputBytes,r.fullSourceBytes+Buffer.byteLength(JSON.stringify(r))+1);assert.equal(summary.orientation.scopedSources,2);assert.ok(!JSON.stringify(assurance).includes('b'.repeat(8000)))
    put(catalog,JSON.stringify({products:[{id:'a'},{id:'b',large:'c'.repeat(8000)}],engines:[]}))
    assert.deepEqual(await retrieve(root,'product:a',first,'claude'),r)
    const second=commit('other product changed'),next=await retrieve(root,'product:a',second,'claude')
    assert.deepEqual(next.sources.find(s=>s.path===catalog).projection,r.sources.find(s=>s.path===catalog).projection)
    assert.notEqual(next.sources.find(s=>s.path===catalog).blob,r.sources.find(s=>s.path===catalog).blob)
    assert.equal((await inspect(root,'product:a',first,second)).status,'CONTEXT_DRIFT_REVIEW_REQUIRED')
    await assert.rejects(retrieve(root,'product:unknown',first))
  } finally {rmSync(root,{recursive:true,force:true})}
})

import { capabilityRecords, PHASES } from './context-retrieve.mjs'
const capabilities='apps/union-eyes/lib/reality/capability-registry.ts'
const capCode=body=>"/** States: REAL, LIMITED. */\nexport interface Capability { id: string }\n\nexport const CAPABILITY_REGISTRY: readonly Capability[] = [\n"+body+"\n] as const;\n\nexport function getCapability(id: string) { return CAPABILITY_REGISTRY.find(c => c.id === id) }\n"
const cap=(id,extra='')=>"  {\n    id: '"+id+"',\n    title: 'Title "+id+"',\n    state: 'LIMITED',\n    notes:\n      'first part ' +\n      'second part',\n    evidence: ['a — b'],\n    targetWave: 9,"+extra+"\n  },"
const capRaw=capCode(cap('UE-A')+'\n'+cap('UE-B'))

test('capability extractor keeps complete records, the whole declaration header and literal concatenation; refuses code',()=>{
  const {header,records}=capabilityRecords(capRaw);assert.equal(records.size,2);assert.ok(header.includes('export interface Capability'));const a=records.get('UE-A')
  assert.equal(a.state,'LIMITED');assert.ok(a.source.includes("'first part ' +\n      'second part'"));assert.ok(!a.source.includes("'UE-B'"));assert.equal(a.lineStart,5)
  for(const extra of ['\n    x: f(),','\n    ...rest,','\n    x: '+String.fromCharCode(96)+'t'+String.fromCharCode(96)+',',"\n    x: 'a' + b,","\n    id: 'UE-C',"])assert.throws(()=>capabilityRecords(capCode(cap('UE-A',extra))))
  assert.throws(()=>capabilityRecords(capCode(cap('UE-A')+'\n'+cap('UE-A'))))
  assert.throws(()=>capabilityRecords(capRaw.replace('] as const;','].map(f);')))
})

test('capability projection is an index without a selection and complete records with one; an unknown id requires the full read',()=>{
  const projector=makeProjector(()=>capRaw),selected=makeProjector(()=>capRaw,{capabilities:['UE-B']})
  const index=projector(capabilities,'union-eyes');assert.equal(index.kind,'capability-index');assert.deepEqual(index.index.map(i=>i.id),['UE-A','UE-B']);assert.ok(!JSON.stringify(index).includes('second part'))
  const records=selected(capabilities,'union-eyes');assert.equal(records.kind,'capability-records');assert.deepEqual(records.records.map(r=>r.id),['UE-B']);assert.ok(records.header.includes('States'))
  assert.throws(()=>makeProjector(()=>capRaw,{capabilities:['UE-Z']})(capabilities,'union-eyes'));assert.throws(()=>makeProjector(()=>capRaw,{capabilities:['lower']}));assert.throws(()=>projector(capabilities,'other-product'))
})

test('phases that decide changes, security or acceptance read every canonical source whole and refuse the orientation profile',()=>{
  const big={...plan,sources:[...plan.sources,source(capabilities,'k',148000)]}
  const project=makeProjector(p=>p===catalog?doc:p===registry?raw:capRaw)
  for(const phase of ['implementation','security','acceptance']){
    assert.throws(()=>scopePlan(big,{phase,productId:'union-eyes',project}),/Phase requires full context/)
    const r=scopePlan(big,{profile:'full',phase,productId:'union-eyes',project});assert.ok(r.sources.every(s=>s.delivery!=='SCOPED'));assert.match(r.stages.at(-1).requirement,/delivered whole/)
  }
  const oriented=scopePlan(big,{phase:'capability',productId:'union-eyes',project});assert.equal(oriented.sources.find(s=>s.path===capabilities).delivery,'SCOPED');assert.match(oriented.stages.at(-1).requirement,/Not satisfied/)
  assert.throws(()=>scopePlan(big,{phase:'unknown',project}));assert.deepEqual(PHASES.slice(-3),['implementation','security','acceptance'])
})

test('over budget, every whole source is a governed exception that never permits skipping it, and delivery is staged',()=>{
  const r=scopePlan(plan,{profile:'full',project});assert.equal(r.budget.status,'REVIEW_REQUIRED');assert.equal(r.budget.advisory,true)
  assert.deepEqual(r.budgetExceptions.map(e=>e.source),[catalog,registry,'mandatory.ts','apps/a/AGENTS.md','AGENTS.md'])
  assert.ok(r.budgetExceptions.every(e=>e.mandatory&&e.skipPermitted===false&&e.blob&&e.reason));assert.equal(r.budgetExceptions[0].refactoringJustified,true);assert.equal(r.budgetExceptions.at(-1).stagedDeliveryPossible,false)
  assert.deepEqual(r.stages.map(s=>s.id),['01-orientation','02-mandatory-policy','03-requirement-navigation','04-capability-discovery','06-implementation','07-security-acceptance'])
  assert.equal(r.stages.reduce((n,s)=>n+s.loadedBytes,0),r.loadedSourceBytes);assert.deepEqual(scopePlan({...plan,sources:plan.sources.slice(0,3)},{project}).budgetExceptions,[])
})
