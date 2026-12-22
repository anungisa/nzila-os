/** Source admission/refusal contracts only. Metadata beyond the immutable96
 * is synthetic validator data, never original native construction evidence. */
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {describe,it,expect} from 'vitest'
import {tableGeometryCatalogQuery,projectManagedTableGeometry,TABLE_GEOMETRY_VERSION} from '../../../../tooling/scripts/lib/union-eyes-table-geometry'
import {ORIGINAL_AUTH_PREDECESSOR_SCOPE,ORIGINAL_PUBLIC_PREDECESSOR_SHA256,originalPublicPredecessor,mergeCompletePredecessorGeometry,
 originalSourceFailureDiagnostic,assertCompletePredecessorGeometry,assertManagedPredecessorForScope,selectCompletePredecessorSource} from '../../../../tooling/scripts/lib/union-eyes-complete-predecessor-geometry'
import {originalPredecessorValidatorFixture as fixture,originalValidatorCatalogue,originalValidatorPhysicalScope} from './fixtures/original-predecessor-validator'
const bytes=readFileSync(new URL('../auth/managed-predecessor-table-geometry-contract.json',import.meta.url),'utf8'),original=originalPublicPredecessor(bytes)
const sha=(value:string)=>createHash('sha256').update(value).digest('hex')
describe('additive pinned original predecessor source',()=>{
 it('preserves all96 old public rows and binds source784 identities without claiming their synthetic metadata was observed',()=>{
  const x=fixture();expect(x.complete.tables).toHaveLength(784);expect(x.complete.tables.filter(row=>original.scope.includes(row.schema+'.'+row.table))).toEqual(original.tables)
  expect(x.complete.scope.filter(name=>name.startsWith('user_management.'))).toEqual([...ORIGINAL_AUTH_PREDECESSOR_SCOPE])
  const sequences=originalValidatorCatalogue.filter((row:{kind:string;definition:{kind:string}})=>row.kind==='relation'&&row.definition.kind==='S')
  expect(sequences).toHaveLength(19);for(const sequence of sequences)expect(x.complete.scope).not.toContain(sequence.id)
  expect(x.complete.scope).toEqual(originalValidatorPhysicalScope)
  expect(x.complete.querySha256).toBe(sha(tableGeometryCatalogQuery(x.complete.scope)))
  expect(assertCompletePredecessorGeometry(x.complete,bytes,['user_management.user_sessions','public.new_source_only_table'])).toBe(x.complete)
  expect(sha(bytes)).toBe(ORIGINAL_PUBLIC_PREDECESSOR_SHA256)
 })
 it('never falls back to old public or fresh-current geometry for an auth-inclusive request',()=>{
  const x=fixture(),encoded=JSON.stringify(x.complete,null,2)+'\n'
  expect(selectCompletePredecessorSource(bytes,encoded,['user_management.user_sessions']).bytes).toBe(encoded)
  expect(()=>selectCompletePredecessorSource(bytes,undefined,['user_management.user_sessions'])).toThrow('COMMITTED_COMPLETE_ORIGINAL_PREDECESSOR_REQUIRED')
  expect(()=>selectCompletePredecessorSource(bytes,bytes,['user_management.user_sessions'])).toThrow()
  expect(selectCompletePredecessorSource(bytes,undefined,['public.audit_logs']).artifact).toEqual(original)
  expect(selectCompletePredecessorSource(bytes,encoded,['public.ab_tests']).bytes).toBe(encoded)
  expect(()=>selectCompletePredecessorSource(bytes,undefined,['public.ab_tests'])).toThrow('COMMITTED_COMPLETE_ORIGINAL_PREDECESSOR_REQUIRED')
  expect(()=>selectCompletePredecessorSource(bytes,bytes,['public.ab_tests'])).toThrow()
  const input={predecessor:x.complete,predecessorSha256:sha(encoded),baseline:{manifestSha256:original.sourceBaselineManifestSha256,sourcePlanDigest:original.sourcePlanDigest,schemaSqlSha256:original.schemaSqlSha256,restoreSqlSha256:original.restoreSqlSha256},before:[],statements:[]}
  expect(()=>assertManagedPredecessorForScope(input,['user_management.user_sessions'])).toThrow('COMMITTED_ORIGINAL_PUBLIC_PREDECESSOR_REQUIRED')
  expect(()=>assertManagedPredecessorForScope({...input,originalPublicArtifactBytes:bytes,originalPublicArtifactSha256:sha(bytes)},['user_management.user_sessions'])).not.toThrow()
  expect(()=>assertManagedPredecessorForScope({...input,predecessorSha256:'f'.repeat(64),originalPublicArtifactBytes:bytes,originalPublicArtifactSha256:sha(bytes)},['user_management.user_sessions'])).toThrow('EXACT_COMPLETE_PREDECESSOR_BYTES_REQUIRED')
  expect(()=>assertManagedPredecessorForScope({predecessor:original,predecessorSha256:sha(bytes),baseline:input.baseline,before:[],statements:[]},['public.ab_tests'])).toThrow('COMMITTED_COMPLETE_ORIGINAL_PREDECESSOR_REQUIRED')
  expect(()=>assertManagedPredecessorForScope({predecessor:original,predecessorSha256:sha(bytes),baseline:input.baseline,before:[],statements:[]},['public.audit_logs'])).not.toThrow()
 })
 for(const changed of ['public-bytes','public-row','missing-auth','duplicate-auth','extra-auth','missing-public','wrong-kind','legacy107','wrong-scope-pin','wrong-kind-pin','wrong-baseline','wrong-plan','wrong-schema','wrong-restore','wrong-query','wrong-public-source','wrong-image','wrong-archive','wrong-metadata','wrong-bootstrap','short-ledger','current-ddl','qualification-promotion'] as const)
  it('refuses false original-predecessor admission: '+changed,()=>{
   const x=fixture(),c=structuredClone(x.complete);let published=bytes
   if(changed==='public-bytes')published+=' '
   if(changed==='public-row')c.tables.find(row=>original.scope.includes(row.schema+'.'+row.table))!.persistence='u'
   if(changed==='missing-auth'){c.tables.pop();c.scope.pop()}
   if(changed==='duplicate-auth')c.tables.push(c.tables.at(-1)!)
   if(changed==='extra-auth'){c.tables.push({...c.tables.at(-1)!,table:'unknown'});c.scope.push('user_management.unknown')}
   if(changed==='missing-public'){c.tables=c.tables.filter(row=>row.table!=='ab_tests');c.scope=c.scope.filter(name=>name!=='public.ab_tests')}
   if(changed==='wrong-kind')c.tables.find(row=>row.table==='ab_tests')!.kind='S'
   if(changed==='legacy107'){c.tables=c.tables.filter(row=>original.scope.includes(row.schema+'.'+row.table)||row.schema==='user_management');c.scope=c.tables.map(row=>row.schema+'.'+row.table)}
   if(changed==='wrong-scope-pin')c.construction.originalPhysicalScopeSha256='e'.repeat(64)
   if(changed==='wrong-kind-pin')c.construction.originalPhysicalIdentitiesSha256='e'.repeat(64)
   if(changed==='wrong-baseline')c.sourceBaselineManifestSha256='e'.repeat(64)
   if(changed==='wrong-plan')c.sourcePlanDigest='e'.repeat(64)
   if(changed==='wrong-schema')c.schemaSqlSha256='e'.repeat(64)
   if(changed==='wrong-restore')c.restoreSqlSha256='e'.repeat(64)
   if(changed==='wrong-query')c.querySha256=original.querySha256
   if(changed==='wrong-public-source')c.construction.originalPublicArtifactSha256='e'.repeat(64)
   if(changed==='wrong-image')c.construction.image='postgres:16'
   if(changed==='wrong-archive')c.construction.archivedCatalogSha256='e'.repeat(64)
   if(changed==='wrong-metadata')c.construction.originalMetadataFileSha256='e'.repeat(64)
   if(changed==='wrong-bootstrap')c.construction.originalBootstrapSha256='e'.repeat(64)
   if(changed==='short-ledger')Object.assign(c.construction,{originalLedgerRows:39})
   if(changed==='current-ddl')Object.assign(c.construction,{currentSourceDdlExecuted:true})
   if(changed==='qualification-promotion')Object.assign(c.construction,{nativeQualificationClaimed:true})
   expect(()=>assertCompletePredecessorGeometry(c,published)).toThrow()
  })
 it('rejects observed public drift before any merge can replace published public rows',()=>{
  const x=fixture();x.rows.find(row=>original.scope.includes(row.schema+'.'+row.table))!.persistence='u'
  expect(()=>mergeCompletePredecessorGeometry(bytes,x.rows,x.construction)).toThrow('REOBSERVED_ORIGINAL_PUBLIC_GEOMETRY_DRIFT')
 })
 it('retains the missing-original-table refusal while the full source profile covers public-only ab_tests',()=>{
  const x=fixture(),id='public.ab_tests',fresh={version:TABLE_GEOMETRY_VERSION,postgresMajor:16 as const,scope:[id],sourceSha256:'d'.repeat(64),tables:[x.complete.tables.find(row=>row.schema+'.'+row.table===id)!]}
  const baseline={manifestSha256:original.sourceBaselineManifestSha256,sourcePlanDigest:original.sourcePlanDigest,schemaSqlSha256:original.schemaSqlSha256,restoreSqlSha256:original.restoreSqlSha256}
  const legacy=structuredClone(x.complete);legacy.tables=legacy.tables.filter(row=>original.scope.includes(row.schema+'.'+row.table)||row.schema==='user_management');legacy.scope=legacy.tables.map(row=>row.schema+'.'+row.table);legacy.querySha256=sha(tableGeometryCatalogQuery(legacy.scope))
  const before=originalValidatorCatalogue.filter((row:{kind:string})=>row.kind==='relation')
  expect(()=>projectManagedTableGeometry(fresh,{predecessor:legacy,predecessorSha256:sha(JSON.stringify(legacy)),baseline,before,statements:[]})).toThrow('PREDECESSOR_TABLE_MISSING:public.ab_tests')
  expect(projectManagedTableGeometry(fresh,{predecessor:x.complete,predecessorSha256:sha(JSON.stringify(x.complete)),baseline,before,statements:[]}).tables).toEqual(fresh.tables)
 })
 it('keeps genuine absent-before public source additions distinct from missing original tables',()=>{
  const x=fixture(),id='public.brand_new_source_table',fresh={version:TABLE_GEOMETRY_VERSION,postgresMajor:16 as const,scope:[id],sourceSha256:'d'.repeat(64),tables:[{...structuredClone(x.complete.tables[0]),table:'brand_new_source_table'}]}
  const baseline={manifestSha256:original.sourceBaselineManifestSha256,sourcePlanDigest:original.sourcePlanDigest,schemaSqlSha256:original.schemaSqlSha256,restoreSqlSha256:original.restoreSqlSha256},before=originalValidatorCatalogue.filter((row:{kind:string})=>row.kind==='relation')
  const inputs={predecessor:x.complete,predecessorSha256:sha(JSON.stringify(x.complete)),baseline,before,statements:[]}
  expect(projectManagedTableGeometry(fresh,inputs).tables).toEqual(fresh.tables)
  expect(()=>projectManagedTableGeometry(fresh,{...inputs,before:[...before,{kind:'relation',id}]})).toThrow('PREDECESSOR_TABLE_MISSING:public.brand_new_source_table')
 })
})


it('retains only a static source-authoring stage and bounded safe server identifiers',()=>{
 const error={code:'23503',schema:'user_management',table:'user_sessions',constraint:'user_sessions_user_id_fkey',message:'private SQL parameters',detail:'never retain',stack:'private stack',query:'SELECT secret',parameters:['private']}
 expect(originalSourceFailureDiagnostic('restore-original-schema',error,['generated-secret'])).toEqual({stage:'restore-original-schema',errorCode:'23503',serverSchema:'user_management',serverTable:'user_sessions',serverConstraint:'user_sessions_user_id_fkey'})
})
it('omits generated passwords and malicious diagnostics even when an error mislabels them as identifiers',()=>{
 const secret='abcdef_generated_private_password',error={code:'ERR_'+secret.toUpperCase(),schema:secret,table:'unsafe table with parameters',constraint:'x'.repeat(64),message:secret,stack:secret}
 const diagnostic=originalSourceFailureDiagnostic('owned-cleanup',error,[secret])
 expect(diagnostic).toEqual({stage:'owned-cleanup',errorCode:undefined,serverSchema:undefined,serverTable:undefined,serverConstraint:undefined})
 expect(JSON.stringify(diagnostic)).not.toContain(secret)
})
