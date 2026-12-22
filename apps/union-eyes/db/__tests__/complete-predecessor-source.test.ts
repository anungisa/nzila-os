/** Source admission/refusal contracts only. Auth rows are synthetic validator
 * fixtures and are never emitted as an original native construction artifact. */
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {describe,it,expect} from 'vitest'
import {nativePostgres16Image} from '../../scripts/bootstrap-v2/native-postgres-image'
import {tableGeometryCatalogQuery,type TableGeometry} from '../../../../tooling/scripts/lib/union-eyes-table-geometry'
import {ORIGINAL_AUTH_PREDECESSOR_SCOPE,ORIGINAL_PUBLIC_PREDECESSOR_SHA256,originalPublicPredecessor,mergeCompletePredecessorGeometry,
 originalSourceFailureDiagnostic,assertCompletePredecessorGeometry,assertManagedPredecessorForScope,selectCompletePredecessorSource,type CompletePredecessorConstruction} from '../../../../tooling/scripts/lib/union-eyes-complete-predecessor-geometry'
const bytes=readFileSync(new URL('../auth/managed-predecessor-table-geometry-contract.json',import.meta.url),'utf8'),original=originalPublicPredecessor(bytes)
const sha=(value:string)=>createHash('sha256').update(value).digest('hex')
function fixture(){
 const auth=ORIGINAL_AUTH_PREDECESSOR_SCOPE.map(name=>({...structuredClone(original.tables[0]),schema:'user_management',table:name.split('.')[1]}))
 const rows:TableGeometry[]=[...structuredClone(original.tables),...auth]
 const construction:CompletePredecessorConstruction={schema:'UE_ACTUAL_ORIGINAL_SOURCE_COMPLETE_PREDECESSOR/1',classification:'ORIGINAL_SOURCE_CONSTRUCTION_ONLY_NOT_QUALIFICATION',
  originalPublicArtifactSha256:ORIGINAL_PUBLIC_PREDECESSOR_SHA256,originalPublicQuerySha256:original.querySha256,originalPublicRowsSha256:sha(JSON.stringify(original.tables)),
  image:nativePostgres16Image('x64'),originalApplicationSourceSha:'6a60c95c9de17e9343e0414bb51766afbc190054',archivedCatalogSha256:'eea17405f39d8e2ff7ff617b27bbfbd6a9b0ead2df64949a6dde45274a1c1bbb',
  archivedSourceCatalogProofSha256:'a'.repeat(64),originalMetadataFileSha256:'b2b68ee7233be6c3ea1b268c457731b8493e9a09e02d6258f74a8244b4f155c6',originalBootstrapSha256:'89dc4e1f31622b387b674cb2325c595592e347261811f4cd63dc77cab4fcc772',originalLedgerSha256:'b'.repeat(64),originalLedgerRows:40,
  businessRecordsRestored:false,currentSourceDdlExecuted:false,nativeQualificationClaimed:false,servedQualificationClaimed:false,providerQualificationClaimed:false,acceptance:'NOT_ASSERTED'}
 return {rows,construction,complete:mergeCompletePredecessorGeometry(bytes,rows,construction)}
}
describe('additive pinned original predecessor source',()=>{
 it('preserves all96 old public rows exactly and requires the complete107-table combined query commitment',()=>{
  const x=fixture();expect(x.complete.tables).toHaveLength(107);expect(x.complete.tables.slice(0,96)).toEqual(original.tables)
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
  const input={predecessor:x.complete,predecessorSha256:sha(encoded),baseline:{manifestSha256:original.sourceBaselineManifestSha256,sourcePlanDigest:original.sourcePlanDigest,schemaSqlSha256:original.schemaSqlSha256,restoreSqlSha256:original.restoreSqlSha256},before:[],statements:[]}
  expect(()=>assertManagedPredecessorForScope(input,['user_management.user_sessions'])).toThrow('COMMITTED_ORIGINAL_PUBLIC_PREDECESSOR_REQUIRED')
  expect(()=>assertManagedPredecessorForScope({...input,originalPublicArtifactBytes:bytes,originalPublicArtifactSha256:sha(bytes)},['user_management.user_sessions'])).not.toThrow()
  expect(()=>assertManagedPredecessorForScope({...input,predecessorSha256:'f'.repeat(64),originalPublicArtifactBytes:bytes,originalPublicArtifactSha256:sha(bytes)},['user_management.user_sessions'])).toThrow('EXACT_COMPLETE_PREDECESSOR_BYTES_REQUIRED')
 })
 for(const changed of ['public-bytes','public-row','missing-auth','duplicate-auth','extra-auth','wrong-baseline','wrong-plan','wrong-schema','wrong-restore','wrong-query','wrong-public-source','wrong-image','wrong-archive','wrong-metadata','wrong-bootstrap','short-ledger','current-ddl','qualification-promotion'] as const)
  it('refuses false original-predecessor admission: '+changed,()=>{
   const x=fixture(),c=structuredClone(x.complete);let published=bytes
   if(changed==='public-bytes')published+=' '
   if(changed==='public-row')c.tables[0].persistence='u'
   if(changed==='missing-auth'){c.tables.pop();c.scope.pop()}
   if(changed==='duplicate-auth')c.tables.push(c.tables.at(-1)!)
   if(changed==='extra-auth'){c.tables.push({...c.tables.at(-1)!,table:'unknown'});c.scope.push('user_management.unknown')}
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
  const x=fixture();x.rows[0].persistence='u'
  expect(()=>mergeCompletePredecessorGeometry(bytes,x.rows,x.construction)).toThrow('REOBSERVED_ORIGINAL_PUBLIC_GEOMETRY_DRIFT')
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
