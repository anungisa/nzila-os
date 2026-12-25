/** Actual current producer closure; source capture is not institutional or runtime qualification. */
import { afterEach, expect, it } from 'vitest'
import path from 'node:path'
import { protectedWorkflowSourcePaths, protectedNativeQualificationSourcePaths, NATIVE_QUALIFICATION_SOURCE_FILES, SOURCE_PREPARATION_GATE_SOURCE_FILES, SOURCE_PREPARATION_DEMO_EVIDENCE_SOURCE_FILES, SOURCE_PREPARATION_OPTIONAL_EVIDENCE_RECIPIENT_FILES, protectedSourcePreparationDemoEvidenceSourcePaths, STAGING_FORWARD_OPERATOR_SOURCE_FILES,protectedStagingForwardOperatorSourcePaths, protectedToolingSourceDependencies as collect } from './protected-workflow-source'
const root=path.resolve(__dirname,'../../../..')
const capturedSourceTests = [
 'apps/union-eyes/e2e/frozen-demo-rehearsal/qualified-joins.spec.ts',
 'apps/union-eyes/scripts/__tests__/runtime-schema-authority-oracle.test.ts',
 'apps/union-eyes/scripts/runtime/__tests__/fixture-auth.test.ts',
 'apps/union-eyes/scripts/runtime/__tests__/frozen-demo-rehearsal.test.ts',
 'tooling/scripts/lib/ue-c01-private-run.test.mjs',
 'tooling/scripts/lib/ue-canonical-oracle-source-regression.test.mjs',
 'tooling/scripts/lib/ue-frozen-demo-evidence-reader.test.mjs',
 'tooling/scripts/lib/ue-frozen-demo-evidence.test.mjs',
 'tooling/scripts/lib/ue-private-evidence-envelope.test.mjs',
]
it('keeps the generated whole-plan catalog out of its own inputs while binding its authority and writers',()=>{
 const files=protectedWorkflowSourcePaths(root)
 expect(files).not.toContain('apps/union-eyes/lib/operations/catalog-v2-decisions.json')
 for(const file of [
  'apps/union-eyes/lib/operations/catalog-authority-contract.json',
  'apps/union-eyes/lib/operations/canonical-catalog-admission.ts',
  'tooling/scripts/write-union-eyes-current-catalog.ts',
  'tooling/scripts/lib/union-eyes-current-security-programs.ts',
  'tooling/scripts/capture-ue-native-admission.mts',
  'tooling/scripts/lib/ue-native-results-contract.mjs',
 ]) expect(files).toContain(file)
})
it('binds actual documentary/adjudication policy, command, native programme and mounted UI sources',()=>{
 const files=protectedWorkflowSourcePaths(root)
 for(const relative of [
  'scripts/bootstrap-v2/protected-workflow-source.ts','scripts/bootstrap-v2/workflow-source-families.ts',
  'db/auth/case-decision-guards.ts','db/auth/case-decision-json-source.ts',
  'db/migrations-platform/0120_case_disposition_adjudicability.sql',
  'lib/procedural-rules/case-workflow.ts','lib/procedural-rules/case-source.ts',
  'lib/procedural-rules/definition-schema.ts','lib/procedural-rules/client/model.ts',
  'lib/deadline-engine/deadline-day.ts','lib/api/crud-factory.ts',
  'app/api/arbitrations/route.ts','app/api/arbitrations/[id]/route.ts','app/api/grievances/[id]/status/route.ts',
  'components/procedure/adjudication-referral-console.tsx','components/procedure/representation-console.tsx',
  'components/procedure/rule-administration-console.tsx','components/procedure/controls.tsx',
  'components/grievances/grievance-detail-console.tsx',
  'components/governed-matters/matter-console.tsx','lib/governed-matters/definitions.ts','lib/governed-matters/rules.ts',
 ])expect(files,relative).toContain('apps/union-eyes/'+relative)
 expect(files).toEqual([...new Set(files)].sort())
 expect(files.filter(file=>file.includes('/__tests__/')||/\.(?:test|spec)\./.test(file))).toEqual(capturedSourceTests)
})

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { createHash } from 'node:crypto'
const prefix='tooling/scripts/lib/'
const fixturePrefix=path.join(os.tmpdir(),'ue-protected-owner-')
const ownedFixtures:string[]=[]
afterEach(()=>{for(const fixture of ownedFixtures.splice(0)){assert(fixture.startsWith(fixturePrefix));fs.rmSync(fixture,{recursive:true})}})
function fixture(files:Record<string,string>){const root=fs.mkdtempSync(fixturePrefix);ownedFixtures.push(root);for(const[name,text]of Object.entries(files)){const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text)}return{root,run:(seeds=[prefix+'union-eyes-root.ts'])=>collect(root,seeds)}}
const code='throw Error("SOURCE_FILES_MUST_NOT_EXECUTE");export const value=1;'

it('binds all17 previously omitted source dependencies and immutable953authority bytes',()=>{
 const current=protectedWorkflowSourcePaths(root)
 for(const file of ["tooling/scripts/lib/ue-deadline-pending-index-retirement.ts", "tooling/scripts/lib/ue-disposable-container-ownership.mjs", "tooling/scripts/lib/ue-guarded-postgres-dump.mjs", "tooling/scripts/lib/ue-historical-protocol-admission-v1.mjs", "tooling/scripts/lib/ue-historical-protocol-definition-v1.json", "tooling/scripts/lib/ue-historical-protocol-source-v1.mjs", "tooling/scripts/lib/ue-historical-qualification.mjs", "tooling/scripts/lib/ue-migration-lineage-certification.mjs", "tooling/scripts/lib/ue-preserving-forward-shape-source.json", "tooling/scripts/lib/ue-preserving-forward-shapes.ts", "tooling/scripts/lib/ue-staging-0017-ownership.mjs", "tooling/scripts/lib/ue-staging-clone-qualification.mjs", "tooling/scripts/lib/ue-staging-historical-lineage.mjs", "tooling/scripts/lib/ue-v2-staging-candidate.json", "tooling/scripts/restore-union-eyes-snapshot.mjs", "tooling/scripts/write-union-eyes-current-catalog.ts", "apps/union-eyes/lib/operations/catalog-authority-contract.json"] as const)assert(current.includes(file),file)
 const bytes=fs.readFileSync(path.join(root,"apps/union-eyes/lib/operations/catalog-authority-contract.json"));assert.equal(createHash('sha256').update(bytes).digest('hex'),"04799e960c0feeaf12afb7462cf856eff4bd2d64762fbe46dc31b6d0e5fcb638");assert.equal(JSON.parse(bytes.toString()).payload.entries.length,953)
 assert.deepEqual(current,[...new Set(current)].sort())
})
it('transitive extensionless source and immutable JSON are captured without executing either module',()=>{
 const f=fixture({[prefix+'union-eyes-root.ts']:"import './ue-nonprefix';"+code,[prefix+'ue-nonprefix.ts']:"import value from './ue-data.json';"+code,[prefix+'ue-data.json']:'{"version":1}'})
 assert.deepEqual(f.run(),[prefix+'ue-data.json',prefix+'ue-nonprefix.ts',prefix+'union-eyes-root.ts'])
})

it('literal exports require dynamicimport importtypes and importmeta JSON all close their owned edges',()=>{
 const f=fixture({[prefix+'union-eyes-root.ts']:"export {value} from './ue-export';import required=require('./ue-require');const later=import('./ue-later.mjs');type X=import('./ue-types').X;const data=new URL('./ue-data.json',import.meta.url);",[prefix+'ue-export.ts']:code,[prefix+'ue-require.ts']:code,[prefix+'ue-later.mjs']:code,[prefix+'ue-types.d.ts']:'export interface X {}',[prefix+'ue-data.json']:'[]'})
 assert.deepEqual(f.run(),Object.keys({[prefix+'union-eyes-root.ts']:1,[prefix+'ue-export.ts']:1,[prefix+'ue-require.ts']:1,[prefix+'ue-later.mjs']:1,[prefix+'ue-types.d.ts']:1,[prefix+'ue-data.json']:1}).sort())
})

it('explicit runtime mjs body and shadow declaration both bind their distinct transitive dependencies',()=>{
 const f=fixture({[prefix+'union-eyes-root.ts']:"import './ue-shadow.mjs';",[prefix+'ue-shadow.mjs']:"import './ue-runtime-child.mjs';"+code,[prefix+'ue-shadow.d.mts']:"import type {X} from './ue-type-child';export interface Y extends X{}",[prefix+'ue-runtime-child.mjs']:code,[prefix+'ue-type-child.d.ts']:'export interface X {}'})
 assert.deepEqual(f.run(),[prefix+'union-eyes-root.ts',prefix+'ue-shadow.mjs',prefix+'ue-shadow.d.mts',prefix+'ue-runtime-child.mjs',prefix+'ue-type-child.d.ts'].sort())
})

it('extensionless value import cannot substitute its declaration for existing javascript runtime body',()=>{
 const f=fixture({[prefix+'union-eyes-root.ts']:"import {value} from './ue-shadow';",[prefix+'ue-shadow.js']:code,[prefix+'ue-shadow.d.ts']:'export declare const value:number;'})
 assert.deepEqual(f.run(),[prefix+'union-eyes-root.ts',prefix+'ue-shadow.js',prefix+'ue-shadow.d.ts'].sort())
})

it('declaration-only runtime imports refuse while explicit and named type-only imports remain type sources',()=>{
 const f=fixture({[prefix+'union-eyes-root.ts']:"import {X} from './ue-types';",[prefix+'ue-types.d.ts']:'export interface X {}'})
 assert.throws(()=>f.run(),/DECLARATION_WITHOUT_RUNTIME_BODY/)
 fs.writeFileSync(f.root+'/'+prefix+'union-eyes-root.ts',"import type {X} from './ue-types';import {type X as Y}from './ue-types';")
 assert.deepEqual(f.run(),[prefix+'union-eyes-root.ts',prefix+'ue-types.d.ts'].sort())
})

it('cycles duplicate edges and unreferenced ue facts do not expand the selected producer family',()=>{
 const f=fixture({[prefix+'union-eyes-root.ts']:"import './ue-child';import './ue-child';",[prefix+'ue-child.ts']:"export *from './union-eyes-root';",[prefix+'ue-unreferenced-facts.mjs']:code})
 assert.deepEqual(f.run(),[prefix+'union-eyes-root.ts',prefix+'ue-child.ts'].sort())
})

it('source-file symlinks fail before binding target bytes',()=>{
 const f=fixture({[prefix+'union-eyes-root.ts']:"import './ue-link.ts';",[prefix+'ue-real.ts']:code});fs.symlinkSync('ue-real.ts',f.root+'/'+prefix+'ue-link.ts')
 assert.throws(()=>f.run(),/SYMLINK_REFUSED/)
})

it('owned lexical import cannot follow a symlinked directory outside its source owner',()=>{
 const f=fixture({[prefix+'union-eyes-root.ts']:"import './link/ue-body.ts';",'outside/ue-body.ts':code});fs.symlinkSync(f.root+'/outside',f.root+'/'+prefix+'link','dir')
 assert.throws(()=>f.run(),/SYMLINK_REFUSED/)
})

it('test and fixture imports are refused instead of absorbed into production commitments',()=>{
 for(const name of ['ue-child.test.ts','__tests__/child.ts','__fixtures__/child.ts']){const f=fixture({[prefix+'union-eyes-root.ts']:"import './"+name+"';",[prefix+name]:code});assert.throws(()=>f.run(),/SCOPE_OR_TEST_REFUSED/)}
})

it('unresolved relative owned module refuses rather than silently omitting its body',()=>{
 const f=fixture({[prefix+'union-eyes-root.ts']:"import './ue-absent';"});assert.throws(()=>f.run(),/UNRESOLVED/)
})

it('malformed owned executable source and invalid immutable JSON each refuse',()=>{
 const broken=fixture({[prefix+'union-eyes-root.ts']:"import './ue-broken';",[prefix+'ue-broken.ts']:'export {;'});assert.throws(()=>broken.run(),/PARSE_REFUSED/)
 const json=fixture({[prefix+'union-eyes-root.ts']:"import data from './ue-broken.json';",[prefix+'ue-broken.json']:'{"'});assert.throws(()=>json.run(),SyntaxError)
})

it('literal directory URLs neither absorb unrelated trees nor bypass symlink protection',()=>{
 const f=fixture({[prefix+'union-eyes-root.ts']:"new URL('./owned/',import.meta.url);",[prefix+'owned/ue-unselected.ts']:code});assert.deepEqual(f.run(),[prefix+'union-eyes-root.ts'])
 fs.writeFileSync(f.root+'/'+prefix+'union-eyes-root.ts',"new URL('./link/nested/',import.meta.url);");fs.mkdirSync(f.root+'/outside/nested',{recursive:true});fs.symlinkSync(f.root+'/outside',f.root+'/'+prefix+'link','dir');assert.throws(()=>f.run(),/SYMLINK_REFUSED/)
})

it('outside-owner and package imports remain separate ownership boundaries',()=>{
 const f=fixture({[prefix+'union-eyes-root.ts']:"import '../../../apps/other-product/invalid.ts';import 'unavailable-external-package';",'apps/other-product/invalid.ts':'export {;'});assert.deepEqual(f.run(),[prefix+'union-eyes-root.ts'])
})


it('same-owner seeds reject traversal aliases empty segments and backslashes before filesystem access',()=>{
 const f=fixture({[prefix+'union-eyes-root.ts']:code,'outside.ts':code})
 for(const seed of ['tooling/scripts/../../outside.ts','tooling/scripts/../../../outside.ts','tooling/scripts/lib/../outside.ts','tooling/scripts//lib/union-eyes-root.ts','tooling/scripts/./lib/union-eyes-root.ts','tooling/scripts/..\\..\\outside.ts'])
  assert.throws(()=>f.run([seed]),/NONCANONICAL_PATH/)
})

it('binds native workflow CLI programmes and immutable inputs while retaining the exact test boundary', async()=>{
 const {parse}=await import('yaml')
 const selected=protectedWorkflowSourcePaths(root)
 for(const name of NATIVE_QUALIFICATION_SOURCE_FILES)assert(selected.includes(name),'Unbound native acceptance source: '+name)
 assert(NATIVE_QUALIFICATION_SOURCE_FILES.includes('tooling/scripts/ue-local-vault-fixture-server.mjs'))
 for(const name of ['tooling/scripts/lib/ue-private-qualification-preload.cjs','tooling/scripts/lib/ue-private-qualification-environment.cjs','tooling/scripts/lib/ue-private-qualification-environment.d.cts'] as const)assert(NATIVE_QUALIFICATION_SOURCE_FILES.includes(name),'Unbound private diagnostic guard owner: '+name)
  for(const name of ['tooling/scripts/qualify-ue-frozen-demo-private.py','tooling/scripts/qualify-ue-frozen-demo-private.mjs','tooling/scripts/lib/ue-frozen-demo-private.mjs','tooling/scripts/lib/ue-frozen-demo-private.d.mts'] as const)assert(NATIVE_QUALIFICATION_SOURCE_FILES.includes(name),'Unbound manual demo privacy owner: '+name)
 for(const name of ['tooling/scripts/lib/union-eyes-view-catalog.mjs','tooling/scripts/lib/ue-proof-recovery-view-source.ts'])assert(selected.includes(name),'Unbound canonical view source: '+name)
 const workflow=parse(fs.readFileSync(path.join(root,'.github/workflows/ue-native-postgres.yml'),'utf8')) as {jobs:Record<string,{steps:Array<{run?:string}>}>}
 const commands=Object.values(workflow.jobs).flatMap(job=>job.steps.map(step=>step.run??''))
 const invoked=[...new Set(commands.flatMap(command=>[...command.matchAll(/tooling\/scripts\/[A-Za-z0-9_./-]+\.(?:json|[cm]?[jt]s)\b/g)].map(match=>match[0])))].filter(name=>!/\.(?:test|spec)\./.test(name))
 assert(invoked.includes('tooling/scripts/provision-ue-native-historical-contexts.mjs'))
 for(const name of invoked)assert(selected.includes(name),'Workflow source entrypoint/input is outside its registered owner: '+name)
 for(const name of ['tooling/scripts/lib/ue-historical-native-bindings.test.mjs','apps/union-eyes/db/__tests__/enhanced-rbac.postgres.test.ts','apps/union-eyes/db/__tests__/fixtures/additional-historical-case.ts'])assert(!selected.includes(name),'Tests must remain outside production source commitments: '+name)
 assert(Object.isFrozen(NATIVE_QUALIFICATION_SOURCE_FILES))
})

it('native CLI ownership is explicit and its selected literal closure neither executes source nor absorbs unrelated ue facts',()=>{
 const entries=Object.fromEntries(NATIVE_QUALIFICATION_SOURCE_FILES.map(name=>[name,name.endsWith('.json')?'{}':name.endsWith('.yml')?'name: fixture\njobs: {}\n':code]))
 entries['tooling/scripts/provision-ue-native-historical-contexts.mjs']="import './lib/ue-native-literal-child.mjs';"+code
 entries['tooling/scripts/lib/ue-native-literal-child.mjs']=code
 entries['tooling/scripts/lib/ue-private-qualification-preload.cjs']="require('./ue-private-qualification-environment.cjs');throw Error('SOURCE_CUSTODY_MUST_NOT_EXECUTE_GUARD');"
 entries['tooling/scripts/lib/ue-private-qualification-environment.cjs']="module.exports={};throw Error('SOURCE_CUSTODY_MUST_NOT_EXECUTE_GUARD');"
 entries['tooling/scripts/lib/ue-private-qualification-environment.d.cts']='export declare function requirePrivateQualificationEnvironment(env:NodeJS.ProcessEnv):void;'
 entries['tooling/scripts/qualify-ue-frozen-demo-private.py']="raise RuntimeError('SOURCE_CUSTODY_MUST_NOT_EXECUTE_BROKER')"
 entries['tooling/scripts/lib/ue-unrelated-native-facts.mjs']='export {;'
 const f=fixture(entries)
 const explicit=protectedNativeQualificationSourcePaths(f.root)
 assert.deepEqual(explicit,[...NATIVE_QUALIFICATION_SOURCE_FILES])
 const actual=collect(f.root,explicit.filter(name=>name.startsWith('tooling/scripts/')&&/\.(?:[cm]?[jt]sx?|json)$/.test(name)))
 assert(actual.includes('tooling/scripts/lib/ue-native-literal-child.mjs'))
 for(const name of ['tooling/scripts/lib/ue-private-qualification-preload.cjs','tooling/scripts/lib/ue-private-qualification-environment.cjs','tooling/scripts/lib/ue-private-qualification-environment.d.cts'])assert(actual.includes(name))
 for(const name of ['tooling/scripts/qualify-ue-frozen-demo-private.py','tooling/scripts/qualify-ue-frozen-demo-private.mjs','tooling/scripts/lib/ue-frozen-demo-private.mjs','tooling/scripts/lib/ue-frozen-demo-private.d.mts'] as const)assert(explicit.includes(name))
 assert(!actual.includes('tooling/scripts/lib/ue-unrelated-native-facts.mjs'))
 assert(actual.every(name=>!/\.(?:test|spec)\./.test(name)))
})

it('missing or symlinked native entrypoints and asset owners refuse before source-plan generation',()=>{
 const entries=Object.fromEntries(NATIVE_QUALIFICATION_SOURCE_FILES.map(name=>[name,name.endsWith('.json')?'{}':code]))
 const f=fixture(entries)
 for(const name of NATIVE_QUALIFICATION_SOURCE_FILES){
  const file=path.join(f.root,name),bytes=fs.readFileSync(file);fs.unlinkSync(file)
  assert.throws(()=>protectedNativeQualificationSourcePaths(f.root),/NATIVE_QUALIFICATION_SOURCE_FILE_REQUIRED/)
  fs.writeFileSync(file,bytes)
 }
 const entry=path.join(f.root,'tooling/scripts/provision-ue-native-historical-contexts.mjs');fs.unlinkSync(entry);fs.writeFileSync(path.join(f.root,'unowned.mjs'),code);fs.symlinkSync(path.join(f.root,'unowned.mjs'),entry)
 assert.throws(()=>protectedNativeQualificationSourcePaths(f.root),/NATIVE_QUALIFICATION_SOURCE_SYMLINK_REFUSED/)
})


it('binds the existing staging operator package workflow image and job without adding tests or unrelated tooling',()=>{
 const selected=protectedWorkflowSourcePaths(root)
 for(const name of STAGING_FORWARD_OPERATOR_SOURCE_FILES)assert(selected.includes(name),'Unbound existing staging operator source:'+name)
 assert.equal(STAGING_FORWARD_OPERATOR_SOURCE_FILES.length,14);assert(Object.isFrozen(STAGING_FORWARD_OPERATOR_SOURCE_FILES))
 assert(!selected.includes('tooling/scripts/test_run_ue_v2_forward_upgrade_job.py'))
 assert(!selected.includes('tooling/scripts/lib/ue-v2-forward-upgrade.test.ts'))
})
it('refuses missing or symlinked staging owner files before constructing a source plan',()=>{
 const f=fixture(Object.fromEntries(STAGING_FORWARD_OPERATOR_SOURCE_FILES.map(name=>[name,code])))
 assert.deepEqual(protectedStagingForwardOperatorSourcePaths(f.root),[...STAGING_FORWARD_OPERATOR_SOURCE_FILES])
 for(const name of STAGING_FORWARD_OPERATOR_SOURCE_FILES){const file=path.join(f.root,name);const bytes=fs.readFileSync(file);fs.unlinkSync(file);assert.throws(()=>protectedStagingForwardOperatorSourcePaths(f.root),/STAGING_OPERATOR_SOURCE_REQUIRED/);fs.writeFileSync(file,bytes)}
 const target=path.join(f.root,STAGING_FORWARD_OPERATOR_SOURCE_FILES[0]);fs.unlinkSync(target);fs.writeFileSync(path.join(f.root,'outside'),code);fs.symlinkSync(path.join(f.root,'outside'),target);assert.throws(()=>protectedStagingForwardOperatorSourcePaths(f.root),/STAGING_OPERATOR_SOURCE_REQUIRED/)
})

function sourcePreparationFixture(){
 const selected=protectedWorkflowSourcePaths(root)
 const f=fixture(Object.fromEntries(selected.map(name=>[name,fs.readFileSync(path.join(root,name),'utf8')])))
 return{...f,selected}
}
it('the actual source collector binds exactly three source-preparation inputs without admitting unrelated tests or widening native ownership',()=>{
 const f=sourcePreparationFixture()
 for(const name of ['apps/union-eyes/scripts/__tests__/unowned-source-gate.test.ts','tooling/scripts/lib/ue-canonical-oracle-unowned.test.mjs','tooling/scripts/lib/ue-canonical-oracle-unowned.mjs']){
  const file=path.join(f.root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'export {;')
 }
 const actual=protectedWorkflowSourcePaths(f.root)
 assert.deepEqual(actual,f.selected)
 assert(Object.isFrozen(SOURCE_PREPARATION_GATE_SOURCE_FILES))
 assert.equal(SOURCE_PREPARATION_GATE_SOURCE_FILES.length,3)
 for(const name of SOURCE_PREPARATION_GATE_SOURCE_FILES){assert(actual.includes(name));expect(NATIVE_QUALIFICATION_SOURCE_FILES).not.toContain(name)}
 assert.deepEqual(actual.filter(name=>name.includes('/__tests__/')||/\.(?:test|spec)\./.test(name)),capturedSourceTests)
})
it('the actual source collector refuses every missing or symlinked source-preparation input before returning commitments',()=>{
 const f=sourcePreparationFixture()
 for(const name of SOURCE_PREPARATION_GATE_SOURCE_FILES){
  const file=path.join(f.root,name),bytes=fs.readFileSync(file);fs.unlinkSync(file)
  assert.throws(()=>protectedWorkflowSourcePaths(f.root),/SOURCE_PREPARATION_GATE_FILE_REQUIRED/)
  fs.writeFileSync(file,bytes)
  const outside=path.join(f.root,'unowned-source');fs.writeFileSync(outside,code);fs.unlinkSync(file);fs.symlinkSync(outside,file)
  assert.throws(()=>protectedWorkflowSourcePaths(f.root),/SOURCE_PREPARATION_GATE_SYMLINK_REFUSED/)
  fs.unlinkSync(file);fs.writeFileSync(file,bytes)
 }
})

it('the actual source collector binds the exact rehearsal and custody source owner without admitting unrelated tests or native cohorts',()=>{
 const f=sourcePreparationFixture()
 for(const name of ['apps/union-eyes/e2e/frozen-demo-rehearsal/unowned.spec.ts','apps/union-eyes/scripts/runtime/__tests__/unowned-evidence.test.ts','tooling/scripts/lib/ue-unowned-evidence.test.mjs','tooling/scripts/lib/ue-unowned-evidence.mjs']){
  const file=path.join(f.root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'export {;')
 }
 const actual=protectedWorkflowSourcePaths(f.root)
 assert.deepEqual(actual,f.selected)
 assert(Object.isFrozen(SOURCE_PREPARATION_DEMO_EVIDENCE_SOURCE_FILES))
 assert.equal(SOURCE_PREPARATION_DEMO_EVIDENCE_SOURCE_FILES.length,15)
 for(const name of SOURCE_PREPARATION_DEMO_EVIDENCE_SOURCE_FILES){assert(actual.includes(name));expect(NATIVE_QUALIFICATION_SOURCE_FILES).not.toContain(name)}
 assert.deepEqual(actual.filter(name=>name.includes('/__tests__/')||/\.(?:test|spec)\./.test(name)),capturedSourceTests)
})
it('the actual source collector refuses each missing or symlinked rehearsal and custody input',()=>{
 const f=sourcePreparationFixture()
 for(const name of SOURCE_PREPARATION_DEMO_EVIDENCE_SOURCE_FILES){
  const file=path.join(f.root,name),bytes=fs.readFileSync(file);fs.unlinkSync(file)
  assert.throws(()=>protectedWorkflowSourcePaths(f.root),/DEMO_EVIDENCE_SOURCE_FILE_REQUIRED/)
  fs.writeFileSync(file,bytes)
  const outside=path.join(f.root,'unowned-evidence-source');fs.writeFileSync(outside,code);fs.unlinkSync(file);fs.symlinkSync(outside,file)
  assert.throws(()=>protectedWorkflowSourcePaths(f.root),/DEMO_EVIDENCE_SOURCE_SYMLINK_REFUSED/)
  fs.unlinkSync(file);fs.writeFileSync(file,bytes)
 }
})
it('cold source capture permits only the absent recipient pair and captures both exact files after adoption',()=>{
 const f=sourcePreparationFixture()
 for(const name of SOURCE_PREPARATION_OPTIONAL_EVIDENCE_RECIPIENT_FILES)fs.rmSync(path.join(f.root,name),{force:true})
 const cold=protectedWorkflowSourcePaths(f.root)
 for(const name of SOURCE_PREPARATION_OPTIONAL_EVIDENCE_RECIPIENT_FILES)assert(!cold.includes(name))
 assert(Object.isFrozen(SOURCE_PREPARATION_OPTIONAL_EVIDENCE_RECIPIENT_FILES));assert.equal(SOURCE_PREPARATION_OPTIONAL_EVIDENCE_RECIPIENT_FILES.length,2)
 for(const [index,name]of SOURCE_PREPARATION_OPTIONAL_EVIDENCE_RECIPIENT_FILES.entries()){
  const file=path.join(f.root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'{"syntheticSourceFixture":true}')
  if(index===0)assert.throws(()=>protectedWorkflowSourcePaths(f.root),/DEMO_EVIDENCE_RECIPIENT_PAIR_REQUIRED/)
 }
 const adopted=protectedWorkflowSourcePaths(f.root)
 assert.deepEqual(adopted,[...cold,...SOURCE_PREPARATION_OPTIONAL_EVIDENCE_RECIPIENT_FILES].sort())
 // Unrelated recipient-like files and malformed JSON never become an owner.
 fs.writeFileSync(path.join(f.root,'tooling/fixtures/union-eyes/step2-evidence-recipient.unowned.json'),'not json')
 assert.deepEqual(protectedWorkflowSourcePaths(f.root),adopted)
})
it('recipient source capture refuses either missing adopted counterpart and dangling or ancestor symlinks',()=>{
 const entries=Object.fromEntries([...SOURCE_PREPARATION_DEMO_EVIDENCE_SOURCE_FILES,...SOURCE_PREPARATION_OPTIONAL_EVIDENCE_RECIPIENT_FILES].map(name=>[name,code]))
 const f=fixture(entries)
 for(const name of SOURCE_PREPARATION_OPTIONAL_EVIDENCE_RECIPIENT_FILES){
  const file=path.join(f.root,name);fs.unlinkSync(file)
  assert.throws(()=>protectedSourcePreparationDemoEvidenceSourcePaths(f.root),/DEMO_EVIDENCE_RECIPIENT_PAIR_REQUIRED/)
  fs.symlinkSync(path.join(f.root,'absent-unowned-recipient'),file)
  assert.throws(()=>protectedSourcePreparationDemoEvidenceSourcePaths(f.root),/DEMO_EVIDENCE_SOURCE_SYMLINK_REFUSED/)
  fs.unlinkSync(file);fs.writeFileSync(file,code)
 }
 const folder=path.join(f.root,'tooling/fixtures/union-eyes'),moved=folder+'-owned-preimage';fs.renameSync(folder,moved);fs.symlinkSync(moved,folder)
 assert.throws(()=>protectedSourcePreparationDemoEvidenceSourcePaths(f.root),/DEMO_EVIDENCE_SOURCE_SYMLINK_REFUSED/)
})
it('owned custody control seeds never permit a production dependency to import any test',()=>{
 const f=sourcePreparationFixture(),file=path.join(f.root,'tooling/scripts/lib/union-eyes-unowned-test-edge.ts')
 for(const name of ['ue-private-evidence-envelope.test.mjs','ue-frozen-demo-evidence.test.mjs','ue-frozen-demo-evidence-reader.test.mjs','ue-c01-private-run.test.mjs']){
  fs.writeFileSync(file,`import './${name}';${code}`)
  assert.throws(()=>protectedWorkflowSourcePaths(f.root),/DEPENDENCY_SCOPE_OR_TEST_REFUSED/)
 }
})
