/** Source-only cycle regression: synthetic file/producer/baseline ports; real public
 * recipe/prepare/bind and whole geometry/proof validators. No installed/native qualification. */
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {expect,it,vi} from 'vitest'
import type pg from 'pg'
import type {V2Plan} from '../../scripts/bootstrap-v2/source'
const state=vi.hoisted(()=>({files:new Map<string,string>(),baseline:null as unknown,producer:null as unknown,fresh:null as unknown,before:[] as unknown[],target:[] as unknown[],statements:[] as unknown[],recipeReads:0}))
vi.mock('node:fs',async original=>{const actual=await original<typeof import('node:fs')>();return {...actual,readFileSync:(file:string|URL|number,encoding?:BufferEncoding)=>{
 const key=[...state.files.keys()].find(key=>String(file).endsWith('/'+key));if(key){if(key.endsWith('managed-installed-profile-contract.json'))state.recipeReads++;const data=state.files.get(key)!;return encoding?data:Buffer.from(data)}return actual.readFileSync(file,encoding)
}}})
vi.mock('../../scripts/bootstrap-v2/source',async()=>{const {createHash}=await import('node:crypto'),hash=(s:string)=>createHash('sha256').update(s).digest('hex');return{hash,assertCurrentSourceCommitments:(plan:{sourceCommitments:Record<string,string>})=>{for(const [name,sha] of Object.entries(plan.sourceCommitments))if(state.files.has(name)&&hash(state.files.get(name)!)!==sha)throw Error('SYNTHETIC_SOURCE_COMMITMENT_DRIFT')}}})
vi.mock('../../scripts/bootstrap-v2/installer',()=>({catalogDigest:()=> '0'.repeat(64),inspectCatalog:async(c:{query:(sql:string)=>Promise<unknown>})=>{await c.query('SOURCE_FIXED_CATALOGUE_QUERY');return []},applyV2:()=>{throw Error('No target installer in source-only fixture')}}))
vi.mock('../../../../tooling/scripts/lib/ue-observed-forward-baseline',()=>({loadObservedForwardBaseline:()=>state.baseline,observedLedgerNamespaceCatalog:()=>state.before.slice(-1)}))
vi.mock('../../../../tooling/scripts/lib/ue-v2-forward-upgrade',()=>({retainedForwardProfile:()=>({prefix:[],suffix:[],target:state.target,dump:'source-only-dump'}),planCanonicalForwardUpgrade:async()=>state.statements,managedCatalogMetadataReadStatement:()=>({role:'uev2admin',sql:'GRANT USAGE ON SCHEMA "drizzle" TO "ue_v2_owner";\nGRANT SELECT ("id","hash","created_at") ON TABLE "drizzle"."__drizzle_migrations" TO "ue_v2_owner";'})}))
vi.mock('../../../../tooling/scripts/lib/ue-v2-forward-upgrade-runtime',async()=>{const {createHash}=await import('node:crypto');return{forwardDigest:(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex'),normalizeForwardCatalog:(v:unknown)=>v,FORWARD_EVENT_CATALOG_QUERY:'SOURCE_FIXED_EVENT_QUERY'}})
vi.mock('../../../../tooling/scripts/lib/ue-v2-retained-audit-acl',()=>({RETAINED_AUDIT_CATALOG_QUERY:'SOURCE_FIXED_AUDIT_QUERY'}))
vi.mock('../../../../tooling/scripts/lib/ue-managed-pg16-catalog.mjs',()=>({projectManagedPg16SourceCatalog:()=>state.before.slice(0,-1)}))
vi.mock('../../../../tooling/scripts/lib/union-eyes-current-security-programs',()=>({currentSecuritySourceInputs:async()=>state.producer,currentSecurityProjection:async()=>({completeCompanionSource:state.fresh}),currentSecurityInspectionSource:()=>({completeCompanionSource:state.fresh})}))
import {createManagedInstalledProfileSourceRecipe,prepareCanonicalManagedForwardSource,bindCanonicalManagedForwardSource,currentAdmissionObservationQueries,CURRENT_ADMISSION_SOURCE_VERSION,CURRENT_ADMISSION_SOURCE_PATH,MANAGED_PROVENANCE_SOURCE_PATH,type ManagedForwardSourceContext} from '../../../../tooling/scripts/lib/union-eyes-current-admission-source'
import {COMPANION_SOURCE_CONTEXT_VERSION,completeCompanionContextInputs,attachInstalledCompanionSourceProof,type CompleteCompanionSourceContext,type InstalledCompanionSourceProof} from '../../../../tooling/scripts/lib/union-eyes-companion-source-context'
import {policySourceInputs,CURRENT_POLICY_SOURCE_VERSION} from '../../../../tooling/scripts/lib/union-eyes-policy-source-contract'
import {TABLE_GEOMETRY_VERSION,tableGeometrySourceIdentity,projectManagedTableGeometry,PREDECESSOR_GEOMETRY_SOURCE_PATH,MANAGED_INSTALLED_PROFILE_SOURCE_PATH,type TableGeometry,type TableGeometrySourceArtifact,type IndependentPredecessorGeometry,type ManagedInstalledProfileRecipe} from '../../../../tooling/scripts/lib/union-eyes-table-geometry'
import {originalPublicPredecessor,ORIGINAL_METADATA_READ_PREFIX_SQL,ORIGINAL_PUBLIC_PREDECESSOR_SHA256,COMPLETE_PREDECESSOR_GEOMETRY_SOURCE_PATH,type CompleteManagedGeometrySourceInputs} from '../../../../tooling/scripts/lib/union-eyes-complete-predecessor-geometry'
import {originalPredecessorValidatorFixture} from './fixtures/original-predecessor-validator'
const sha = (value: string) => createHash('sha256').update(value).digest('hex')
const bytes = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
const scope = ['public.profile_a', 'public.profile_b']
const programmes = scope.map(name => `CREATE TABLE ${name}(id uuid PRIMARY KEY,new_value text,legacy_value text);`)

function row(table: string, fresh: boolean): TableGeometry {
  const columns = [
    { name: 'id', ordinal: 1, dropped: false, type: { schema: 'pg_catalog', name: 'uuid' }, notNull: true, default: null },
    { name: 'legacy_value', ordinal: 2, dropped: false, type: { schema: 'pg_catalog', name: 'text' }, notNull: false, default: null },
  ]
  if (fresh) {
    columns[1].ordinal = 3
    columns.splice(1, 0, { name: 'new_value', ordinal: 2, dropped: false, type: { schema: 'pg_catalog', name: 'text' }, notNull: false, default: null })
  }
  return { schema: 'public', table, kind: 'r', persistence: 'p', partition: false, partitionBound: null, parents: [],
    databaseCollation: { encoding: 'UTF8', provider: 'c', collate: 'C', ctype: 'C' }, columns,
    constraints: [{ name: `${table}_pkey`, kind: 'p', columns: ['id'], validated: true, deferrable: false, deferred: false, nullsNotDistinct: false }],
    indexes: [{ name: `public.${table}_pkey`, method: 'btree', primary: true, unique: true, keys: [{ column: 'id', include: false }], predicate: null, options: [] },
      ...(!fresh ? [{ name: `public.${table}_legacy_lookup`, method: 'btree', primary: false, unique: false, keys: [{ column: 'legacy_value', include: false }], predicate: 'legacy_value IS NOT NULL', options: [] }] : [])],
  }
}
const publicPredecessorBytes = readFileSync(new URL('../../../../'+PREDECESSOR_GEOMETRY_SOURCE_PATH, import.meta.url), 'utf8')
const publicPredecessor = originalPublicPredecessor(publicPredecessorBytes)
async function geometryFixture() {
  const fresh: TableGeometrySourceArtifact = { version: TABLE_GEOMETRY_VERSION, postgresMajor: 16,
    ...await tableGeometrySourceIdentity(programmes, scope), tables: [row('profile_a', true), row('profile_b', true)] }
  const predecessor: IndependentPredecessorGeometry = originalPredecessorValidatorFixture().complete
  const baseline = { manifestSha256: predecessor.sourceBaselineManifestSha256, sourcePlanDigest: predecessor.sourcePlanDigest,
    schemaSqlSha256: predecessor.schemaSqlSha256, restoreSqlSha256: predecessor.restoreSqlSha256 }
  const inputs: CompleteManagedGeometrySourceInputs = { predecessor, predecessorSha256: sha(bytes(predecessor)), baseline,
    originalPublicArtifactBytes:publicPredecessorBytes,originalPublicArtifactSha256:sha(publicPredecessorBytes),
    before: [], statements: scope.map((id, index) => ({ phase: 'create-table', object: id, sql: programmes[index] })),
  }
  const profile = projectManagedTableGeometry(fresh, inputs)
  const tables = scope.map(name => ({ name, columns: [{ name: 'id', type: 'uuid', notNull: true }, { name: 'new_value', type: 'text', notNull: false }, { name: 'legacy_value', type: 'text', notNull: false }] }))
  const policies = await policySourceInputs(programmes, scope, tables)
  const policyArtifactBytes = bytes({ version: CURRENT_POLICY_SOURCE_VERSION, postgresMajor: 16, sourceSha256: policies.sourceSha256, schemaTypesSha256: policies.schemaTypesSha256, policies: [] })
  const context: CompleteCompanionSourceContext = { version: COMPANION_SOURCE_CONTEXT_VERSION, sourcePlanDigest: 'a'.repeat(64), programmes, physicalProgrammes: programmes, tables,
    policyArtifactBytes, policyArtifactSha256: sha(policyArtifactBytes), geometryArtifactBytes: bytes(fresh), geometryArtifactSha256: sha(bytes(fresh)),
    ownerTopology: { databaseOwner: 'ue_v2_owner', schemaOwner: 'pg_database_owner', ownerPublicCreate: true, acl: [] },
  }
  const recipe: ManagedInstalledProfileRecipe = { version: 'UE_SOURCE_MANAGED_INSTALLED_PROFILE_PG16/1', postgresMajor: 16,
    currentInputs: await completeCompanionContextInputs({ tables }, programmes, programmes, scope),
    freshGeometryArtifactSha256: context.geometryArtifactSha256, predecessorGeometryArtifactSha256: inputs.predecessorSha256,
    geometryInputs: { baseline, before: inputs.before, statements: inputs.statements.map(({ phase, object, sql }) => ({ phase, object, sqlSha256: sha(sql!) })) },
    managedGeometryArtifactSha256: sha(bytes(profile)), originalMetadata: { receiptDigest: '1'.repeat(64), metadataDigest: '2'.repeat(64), metadataSourceSha256: '3'.repeat(64), ledgerRows: 40 },
    metadataPrivileges: predecessor.managedMetadataSource!.privileges,
  }
  const proof: InstalledCompanionSourceProof = { sourcePlanDigest: context.sourcePlanDigest, freshReceiptDigest: '4'.repeat(64), managed: {
    recipeArtifactBytes: bytes(recipe), recipeArtifactSha256: sha(bytes(recipe)), predecessorArtifactBytes: bytes(predecessor), predecessorArtifactSha256: inputs.predecessorSha256,
    originalPublicArtifactBytes:publicPredecessorBytes,originalPublicArtifactSha256:sha(publicPredecessorBytes),
    approvedOriginalSource: { ...baseline, receiptDigest: recipe.originalMetadata.receiptDigest, metadataSourceSha256: recipe.originalMetadata.metadataSourceSha256, ledgerRows: 40 },
  } }
  const packaged = await attachInstalledCompanionSourceProof(context, proof)
  return { fresh, predecessor, inputs, profile, context, recipe, proof, packaged }
}
async function sourceFixture(stale:string|null){
 state.files.clear();state.recipeReads=0
 const g=await geometryFixture(),directory=mkdtempSync(path.join(tmpdir(),'ue-managed-authoring-')),baselineFile=path.join(directory,'baseline.json'),dumpFile=path.join(directory,'dump.sql'),bundleFile=path.join(directory,'bundle.json')
 writeFileSync(baselineFile,'synthetic-reviewed-baseline');writeFileSync(dumpFile,'source-only-dump')
 const original=g.inputs.baseline,oldFiles={'schema.sql':{sha256:original.schemaSqlSha256},'schema-restore.sql':{sha256:original.restoreSqlSha256}},receipt={contract_version:'2.0',source_digest:'c'.repeat(64),catalog_digest:'b'.repeat(64)}
 state.before=[...g.inputs.before,{kind:'schema',id:'drizzle',definition:{owner:'uev2admin',acl:null}}];state.target=[{kind:'relation',id:'public.profile_a',definition:{owner:'ue_v2_owner'}}];state.statements=[...g.inputs.statements]
 state.baseline={manifestSha256:original.manifestSha256,sourcePlanDigest:original.sourcePlanDigest,metadataFileSha256:'3'.repeat(64),bootstrap:receipt,ledger:Array.from({length:40},(_,i)=>({id:i+1,hash:'a'.repeat(64),created_at:String(i+1)})),catalog:state.before.slice(0,-1),manifest:{applicationSourceSha:'a'.repeat(40),artifactManifest:{sha256:'b'.repeat(64)},sourcePlan:{sha256:'c'.repeat(64)},files:oldFiles}}
 if(g.predecessor.managedMetadataSource!.prefixSqlSha256!==sha(ORIGINAL_METADATA_READ_PREFIX_SQL))throw Error('PUBLISHED_METADATA_PREFIX_REQUIRED')
 state.fresh=g.context;state.producer={sourcePrograms:programmes,physicalProgrammes:programmes,policyTables:scope,functions:[],requiredPhysicalTriggers:[]}
 const plan={tables:g.context.tables,sourceCommitments:{}} as unknown as V2Plan
 const asset={version:CURRENT_ADMISSION_SOURCE_VERSION,postgresMajor:16,inputs:await completeCompanionContextInputs(plan,programmes,programmes,scope),scope:{tables:scope,functions:[],triggers:[]},catalogue:state.target,observations:currentAdmissionObservationQueries(scope).map(q=>({...q,rows:[]}))}
  state.files.set(CURRENT_ADMISSION_SOURCE_PATH,bytes(asset));state.files.set(PREDECESSOR_GEOMETRY_SOURCE_PATH,publicPredecessorBytes);state.files.set(COMPLETE_PREDECESSOR_GEOMETRY_SOURCE_PATH,bytes(g.predecessor));state.files.set(MANAGED_PROVENANCE_SOURCE_PATH,bytes({version:'UE_REVIEWED_MANAGED_CURRENT_PROVENANCE/1',ledgerRows:40,applicationSourceSha:'a'.repeat(40),artifactManifestSha256:'b'.repeat(64),sourcePlanFileSha256:'c'.repeat(64),sourcePlanDigest:original.sourcePlanDigest,metadataFileSha256:'3'.repeat(64),files:Object.fromEntries(Object.entries(oldFiles).map(([name,file])=>[name,file.sha256])),bootstrap:receipt}))
 if(stale!==null)state.files.set(MANAGED_INSTALLED_PROFILE_SOURCE_PATH,stale)
 for(const [name,data] of state.files)plan.sourceCommitments[name]=sha(data)
 state.fresh={...g.context,sourcePlanDigest:sha(JSON.stringify(plan))}
 const bundle={version:1,sourcePlanDigest:sha(JSON.stringify(plan)),before:state.before,target:state.target,statements:state.statements,catalogQueries:['SOURCE_FIXED_CATALOGUE_QUERY','SOURCE_FIXED_EVENT_QUERY','SOURCE_FIXED_AUDIT_QUERY']};writeFileSync(bundleFile,bytes(bundle))
 const inputs={baselineManifest:{path:baselineFile,sha256:sha('synthetic-reviewed-baseline')},currentDump:{path:dumpFile,sha256:sha('source-only-dump')},forwardBundle:{path:bundleFile,sha256:sha(bytes(bundle))}}
 return {plan,inputs,bundle,directory,close:()=>rmSync(directory,{recursive:true,force:true})}
}
it('authors the same pure recipe while different stale committed outputs both block execution preparation',async()=>{
 let first:unknown
 for(const stale of ['{"version":"STALE_RECIPE_A"}','{"version":"STALE_RECIPE_B","untrusted":true}']){
  const f=await sourceFixture(stale);try{const recipe=await createManagedInstalledProfileSourceRecipe(f.plan,f.inputs)
   expect(state.recipeReads).toBe(0);expect(recipe.version).toBe('UE_SOURCE_MANAGED_INSTALLED_PROFILE_PG16/1');expect(JSON.stringify(recipe)).not.toContain(f.directory)
   if(first)expect(recipe).toEqual(first);else first=recipe
   await expect(prepareCanonicalManagedForwardSource(f.plan,f.inputs)).rejects.toThrow();expect(state.recipeReads).toBeGreaterThan(0)
  }finally{f.close()}
 }
})
it('does not turn authoring output or absent publication into an executable source context',async()=>{
 const f=await sourceFixture(null);try{const recipe=await createManagedInstalledProfileSourceRecipe(f.plan,f.inputs),source=await prepareCanonicalManagedForwardSource(f.plan,f.inputs)
  const query=vi.fn(async()=>({rows:[]})),client={query} as unknown as pg.Client,clients={catalog:client,receipt:client,ledger:client}
  await expect(bindCanonicalManagedForwardSource(recipe as unknown as ManagedForwardSourceContext,clients,f.bundle as never)).rejects.toThrow('OPAQUE_MANAGED_FORWARD_SOURCE_REQUIRED')
  await expect(bindCanonicalManagedForwardSource(source,clients,f.bundle as never)).rejects.toThrow('PUBLISHED_INSTALLED_RECIPE_REQUIRED_BEFORE_EXECUTION');expect(query).not.toHaveBeenCalled()
 }finally{f.close()}
})
it('retains reviewed input hash checks in the private authoring path',async()=>{
 const f=await sourceFixture('{"version":"STALE"}');try{writeFileSync(f.inputs.baselineManifest.path,'changed baseline');await expect(createManagedInstalledProfileSourceRecipe(f.plan,f.inputs)).rejects.toThrow('REVIEWED_SOURCE_FILE_CHANGED')}finally{f.close()}
})

it('keeps the immutable published predecessor guard active in the source-only authoring fixture',async()=>{
 expect(sha(publicPredecessorBytes)).toBe(ORIGINAL_PUBLIC_PREDECESSOR_SHA256)
 const f=await sourceFixture(null)
 try{
  const changed=bytes({...publicPredecessor,sourcePlanDigest:'0'.repeat(64)})
  state.files.set(PREDECESSOR_GEOMETRY_SOURCE_PATH,changed)
  f.plan.sourceCommitments[PREDECESSOR_GEOMETRY_SOURCE_PATH]=sha(changed)
  // Rebind the synthetic current bundle so refusal comes from the independent
  // immutable predecessor, rather than a different stale commitment.
  const digest=sha(JSON.stringify(f.plan))
  const bundle={...f.bundle,sourcePlanDigest:digest}
  writeFileSync(f.inputs.forwardBundle.path,bytes(bundle))
  f.inputs.forwardBundle.sha256=sha(bytes(bundle))
  state.fresh={...(state.fresh as CompleteCompanionSourceContext),sourcePlanDigest:digest}
  await expect(createManagedInstalledProfileSourceRecipe(f.plan,f.inputs)).rejects.toThrow('IMMUTABLE_PUBLISHED_PUBLIC_PREDECESSOR_REQUIRED')
 }finally{f.close()}
})
