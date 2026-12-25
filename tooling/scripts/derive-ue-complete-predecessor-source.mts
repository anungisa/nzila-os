/** Independently reconstruct only the pinned original baseline on exact PG16.
 * No arbitrary target, current DDL, current geometry fallback or acceptance. */
import assert from 'node:assert/strict'
import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import pg from 'pg'
import type {UpgradeObject} from './lib/ue-v2-forward-upgrade'
import type {CompletePredecessorConstruction,OriginalSourceAuthoringStage} from './lib/union-eyes-complete-predecessor-geometry'
const require=createRequire(import.meta.url)
const {loadObservedForwardBaseline,restoreObservedBootstrap,restoreObservedLedger,assertObservedMetadataPreserved}=require('./lib/ue-observed-forward-baseline') as typeof import('./lib/ue-observed-forward-baseline')
const {PREDECESSOR_GEOMETRY_SOURCE_PATH,tableGeometryCatalogQuery}=require('./lib/union-eyes-table-geometry') as typeof import('./lib/union-eyes-table-geometry')
const {COMPLETE_PREDECESSOR_GEOMETRY_SOURCE_PATH,ORIGINAL_AUTH_PREDECESSOR_SCOPE,ORIGINAL_PUBLIC_PREDECESSOR_SHA256,ORIGINAL_METADATA_READ_PREFIX_SQL,originalSourceFailureDiagnostic,originalPublicPredecessor,mergeCompletePredecessorGeometry}=require('./lib/union-eyes-complete-predecessor-geometry') as typeof import('./lib/union-eyes-complete-predecessor-geometry')
const {nativePostgres16Image}=require('../../apps/union-eyes/scripts/bootstrap-v2/native-postgres-image') as typeof import('../../apps/union-eyes/scripts/bootstrap-v2/native-postgres-image')
const {canonicalCatalogObject}=require('../../apps/union-eyes/scripts/bootstrap-v2/catalog-normalization') as typeof import('../../apps/union-eyes/scripts/bootstrap-v2/catalog-normalization')
const {CATALOG_INSTALLED_PROFILE_CATALOG_QUERY,catalogInstalledProfileViolations}=require('../../apps/union-eyes/db/auth/catalog-installed-profile-source') as typeof import('../../apps/union-eyes/db/auth/catalog-installed-profile-source')
import {MANAGED_PG16_LOGIN_TARGETS,qualifyManagedPg16Catalog} from './lib/ue-managed-pg16-catalog.mjs'
import {sqlFromGuardedDump} from './lib/ue-guarded-postgres-dump.mjs'
import {assertPrivateRestoreParent} from './lib/ue-private-restore-paths.mjs'
import {storageHealth} from './development-storage-health.mjs'
import {VIEW_CATALOG_QUERY} from './lib/union-eyes-view-catalog.mjs'
import {requirePrivateQualificationEnvironment} from './lib/ue-private-qualification-environment.cjs'
import {ORIGINAL_CATALOGUE_FILE_SHA256,ORIGINAL_PHYSICAL_SCOPE_SHA256,ORIGINAL_PHYSICAL_IDENTITIES_SHA256,ORIGINAL_PHYSICAL_GEOMETRY_QUERY_SHA256,originalPhysicalPredecessorScope,assertOriginalPhysicalGeometryIdentity} from './lib/union-eyes-original-physical-scope.mjs'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),sha=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex')
const json=(file:string,value:unknown)=>writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600})
function privateBytes(file:string){assert.ok(path.isAbsolute(file)&&realpathSync(file)===file);const s=lstatSync(file);assert.ok(s.isFile()&&!s.isSymbolicLink()&&!(s.mode&0o077)&&s.size>0&&s.size<128*1024*1024);return readFileSync(file)}
async function main(){
 requirePrivateQualificationEnvironment(process.env)
 const args=process.argv.slice(2);assert.equal(args.length,4);assert.deepEqual([args[0],args[2]],['--baseline-binding','--out'])
 const bindingFile=args[1],out=args[3]
 assert.ok(process.platform==='linux'&&process.arch==='x64'&&process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_REPOSITORY==='anungisa/nzila-os'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.RUNNER_OS==='Linux','OWNED_ANUNGISA_SOURCE_AUTHORING_HOST_REQUIRED')
 assert.ok(path.isAbsolute(out)&&path.resolve(out)===out&&!out.startsWith(root+path.sep)&&!existsSync(out))
 assertPrivateRestoreParent(path.dirname(out),root);assert.equal(realpathSync(root),root)
 const capacity=storageHealth([root,path.dirname(out)],'full-qualification');assert.ok(capacity.admitsWorkload)
 // This constructor intentionally precedes current-plan recollection. Its
 // expectations come solely from the immutable original source, never that
 // stale/missing current plan or a current installation.
 const codeInputs=['tooling/scripts/derive-ue-complete-predecessor-source.mts','tooling/scripts/lib/union-eyes-complete-predecessor-geometry.ts',
  'tooling/scripts/lib/union-eyes-view-catalog.mjs','tooling/scripts/lib/union-eyes-original-physical-scope.mjs','tooling/scripts/lib/union-eyes-original-physical-scope.d.mts','tooling/scripts/lib/union-eyes-table-geometry.ts','tooling/scripts/lib/ue-observed-forward-baseline.ts','tooling/scripts/lib/ue-managed-pg16-catalog.mjs',
  'tooling/scripts/lib/ue-guarded-postgres-dump.mjs','tooling/scripts/lib/ue-private-restore-paths.mjs','tooling/scripts/development-storage-health.mjs',
  'apps/union-eyes/scripts/bootstrap-v2/native-postgres-image.ts','apps/union-eyes/scripts/bootstrap-v2/catalog-normalization.ts',
  'apps/union-eyes/scripts/bootstrap-v2/source-schema-shape.ts','apps/union-eyes/scripts/lib/source-projection-memo.ts',
  'apps/union-eyes/scripts/lib/sql-census/parse.ts','apps/union-eyes/db/auth/catalog-installed-profile-source.ts',
  'tooling/scripts/lib/ue-private-qualification-environment.cjs','tooling/scripts/lib/ue-private-qualification-environment.d.cts','tooling/scripts/lib/ue-private-qualification-preload.cjs']
 const codeHashes=()=>Object.fromEntries(codeInputs.map(file=>[file,sha(readFileSync(path.join(root,file)))])),toolSources=codeHashes()
 const git=(...args:string[])=>execFileSync('git',['--no-optional-locks','-c','core.fsmonitor=false',...args],{cwd:root,encoding:'utf8',timeout:30000,maxBuffer:64*1024*1024})
 const candidate=git('rev-parse','HEAD').trim(),inputGitStatusSha256=sha(git('status','--porcelain','--untracked-files=all')),inputGitDiffSha256=sha(git('diff','--binary','HEAD'))
 assert.match(candidate,/^[a-f0-9]{40}$/)
 const publicFile=path.join(root,PREDECESSOR_GEOMETRY_SOURCE_PATH),publicBytes=readFileSync(publicFile),original=originalPublicPredecessor(publicBytes)
 const binding=JSON.parse(privateBytes(bindingFile).toString());assert.equal(binding.classification,'PREPARED_REVIEWED_SOURCE_INPUT_ONLY_NOT_EXECUTION_WITNESS')
 const baseline=loadObservedForwardBaseline(binding.manifest.path,binding.manifest.sha256,binding.layout)
 const approved=JSON.parse(readFileSync(path.join(root,'apps/union-eyes/db/auth/canonical-managed-forward-provenance.json'),'utf8'))
 assert.equal(approved.version,'UE_REVIEWED_MANAGED_CURRENT_PROVENANCE/1')
 assert.equal(baseline.manifestSha256,original.sourceBaselineManifestSha256);assert.equal(baseline.sourcePlanDigest,original.sourcePlanDigest)
 assert.equal(baseline.manifest.files['schema.sql'].sha256,original.schemaSqlSha256);assert.equal(baseline.manifest.files['schema-restore.sql'].sha256,original.restoreSqlSha256)
 assert.equal(baseline.manifest.applicationSourceSha,'6a60c95c9de17e9343e0414bb51766afbc190054');assert.equal(baseline.manifest.applicationSourceSha,approved.applicationSourceSha)
 assert.equal(baseline.metadataFileSha256,approved.metadataFileSha256);assert.equal(baseline.ledger.length,40);assert.deepEqual(baseline.bootstrap,approved.bootstrap)
 assert.deepEqual(Object.fromEntries(Object.entries(baseline.manifest.files).map(([name,value])=>[name,value.sha256])),approved.files)
 const catalog=baseline.catalog as UpgradeObject[]
  assert.equal(baseline.manifest.files['expected-catalog.json'].sha256,ORIGINAL_CATALOGUE_FILE_SHA256)
  const completeScope=originalPhysicalPredecessorScope(catalog)
 assert.deepEqual(catalog.filter(row=>row.kind==='relation'&&row.id.startsWith('user_management.')).map(row=>row.id).sort(),[...ORIGINAL_AUTH_PREDECESSOR_SCOPE])
 mkdirSync(out,{mode:0o700});json(path.join(out,'capacity-before.json'),capacity)
 const image=nativePostgres16Image(),name='ue-original-source-geometry-'+randomUUID(),owner=randomUUID(),mission='UE_ORIGINAL_SOURCE_PREDECESSOR_AUTHORING',started=Date.now()
 const password=randomBytes(24).toString('hex'),adminPassword=randomBytes(24).toString('hex'),loginPasswords=Object.fromEntries(Object.keys(MANAGED_PG16_LOGIN_TARGETS).map(name=>[name,randomBytes(24).toString('hex')]))
 const docker=(args:string[])=>execFileSync('docker',args,{cwd:root,encoding:'utf8',timeout:180000,maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe'],env:{...process.env,POSTGRES_PASSWORD:password}}).trim()
 let containerId:string|undefined;const clients:pg.Client[]=[];let stage:OriginalSourceAuthoringStage='create-owned-container'
 const privateFailure=(error:unknown)=>{const file=path.join(out,'complete-predecessor-source-authoring-failure.json');if(!existsSync(file))json(file,{schema:'UE_ORIGINAL_PREDECESSOR_SOURCE_AUTHORING_FAILURE/1',candidate,...originalSourceFailureDiagnostic(stage,error,[password,adminPassword,...Object.values(loginPasswords)]),classification:'FAILED_SOURCE_AUTHORING_NOT_QUALIFICATION',acceptance:'NOT_ASSERTED'})}
 const own=()=>{const d=JSON.parse(docker(['inspect',containerId!]))[0];assert.equal(d.Id,containerId);assert.equal(d.Name,'/'+name);assert.equal(d.Config.Image,image);assert.equal(d.Config.Labels['nzila.mission'],mission);assert.equal(d.Config.Labels['nzila.qualification-owner'],owner);return d}
 try{
  containerId=docker(['run','-d','--pull','never','--name',name,'--memory','2g','--cpus','2','--tmpfs','/var/lib/postgresql/data:rw,size=768m','--label','nzila.mission='+mission,'--label','nzila.qualification-owner='+owner,'-p','127.0.0.1::5432','-e','POSTGRES_USER=azuresu','-e','POSTGRES_PASSWORD',image]);assert.match(containerId,/^[a-f0-9]{64}$/)
  const ports=own().NetworkSettings.Ports['5432/tcp'];assert.ok(ports?.length===1&&ports[0].HostIp==='127.0.0.1');const port=Number(ports[0].HostPort);assert.ok(port>1024&&port<65536)
  const open=async(user:string,pass:string,database='ue_v2_staging',role?:string)=>{
   const end=Date.now()+120000
   for(;;){const client=new pg.Client({host:'127.0.0.1',port,user,password:pass,database,connectionTimeoutMillis:1000,query_timeout:180000,...(role?{options:'-c role='+role}:{})})
    try{await client.connect();clients.push(client);return client}catch(error){await client.end().catch(()=>{});if(Date.now()>=end)throw error;await new Promise(resolve=>setTimeout(resolve,250))}}
  }
  stage='connect-bootstrap'
  const su=await open('azuresu',password,'postgres');assert.equal((await su.query('SHOW server_version_num')).rows[0].server_version_num,'160012')
  stage='create-managed-operator'
  await su.query('CREATE ROLE azure_pg_admin NOLOGIN NOSUPERUSER');await su.query(`CREATE ROLE uev2admin LOGIN CREATEDB CREATEROLE NOSUPERUSER NOBYPASSRLS PASSWORD '${adminPassword}'`)
  await su.query('GRANT azure_pg_admin TO uev2admin');stage='create-original-database';await su.query('CREATE DATABASE ue_v2_staging OWNER uev2admin')
  const provider=await open('azuresu',password);await provider.query('ALTER SCHEMA public OWNER TO azure_pg_admin')
  const operator=await open('uev2admin',adminPassword)
  await operator.query('BEGIN')
  try{
   await operator.query('ALTER SCHEMA public OWNER TO pg_database_owner');stage='restore-original-roles';await operator.query(baseline.roles)
   await operator.query('GRANT ue_v2_owner TO uev2admin WITH ADMIN FALSE, INHERIT FALSE, SET TRUE');await operator.query('ALTER DATABASE ue_v2_staging OWNER TO ue_v2_owner')
   stage='restore-original-schema';await operator.query(sqlFromGuardedDump(baseline.schemaRestore));stage='restore-original-bootstrap';await restoreObservedBootstrap(operator,baseline);await operator.query('RESET ROLE; RESET ALL')
   stage='create-original-logins'
   for(const [login,role]of Object.entries(MANAGED_PG16_LOGIN_TARGETS)){
    await operator.query(`CREATE ROLE ${login} LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '${loginPasswords[login]}'`)
    await operator.query(`GRANT ${role} TO ${login} WITH ADMIN FALSE, INHERIT FALSE, SET TRUE`);await operator.query(`GRANT CONNECT ON DATABASE ue_v2_staging TO ${login}`)
   }
   await operator.query('REVOKE ue_v2_owner FROM uev2admin GRANTED BY uev2admin');await operator.query('COMMIT')
  }catch(error){await operator.query('ROLLBACK');throw error}
  stage='archived-source-catalogue'
  const observer=await open('ue_staging_runtime',loginPasswords.ue_staging_runtime,'ue_v2_staging','union_eyes_runtime'),archivedActual:UpgradeObject[]=[]
  await observer.query('BEGIN READ ONLY');try{for(const query of baseline.queries)archivedActual.push(...(await observer.query(query)).rows)}finally{await observer.query('ROLLBACK')}
  const logins=Object.keys(MANAGED_PG16_LOGIN_TARGETS)
  const roles=(await provider.query(`SELECT rolname name,rolsuper superuser,rolbypassrls bypassrls,rolcreatedb createdb,rolcreaterole createrole,rolreplication replication,rolinherit inherit,rolcanlogin login FROM pg_roles WHERE rolname=ANY($1::text[])`,[[...logins,'uev2admin','azuresu']])).rows
  const memberships=(await provider.query(`SELECT parent.rolname role,member.rolname member,grantor.rolname grantor,m.admin_option admin,m.inherit_option inherit,m.set_option set FROM pg_auth_members m JOIN pg_roles parent ON parent.oid=m.roleid JOIN pg_roles member ON member.oid=m.member JOIN pg_roles grantor ON grantor.oid=m.grantor WHERE parent.rolname=ANY($1::text[]) OR member.rolname=ANY($1::text[])`,[logins])).rows
  stage='qualify-original-catalogue'
  const catalogProof=qualifyManagedPg16Catalog({reference:catalog.map(canonicalCatalogObject),actual:archivedActual.map(canonicalCatalogObject),operator:roles.find(row=>row.name==='uev2admin'),bootstrap:roles.find(row=>row.name==='azuresu'),loginRoles:roles.filter(row=>logins.includes(row.name)),loginMemberships:memberships,phase:'FINAL'})
  stage='restore-original-ledger'
  await restoreObservedLedger(provider,operator,baseline);await assertObservedMetadataPreserved(provider,baseline)
  // Execute only the already published exact fixed metadata-read prefix. This
  // creates no current function and changes no original receipt/ledger row.
  stage='restore-fixed-metadata-read-prefix'
  assert.ok(original.managedMetadataSource);assert.equal(sha(ORIGINAL_METADATA_READ_PREFIX_SQL),original.managedMetadataSource.prefixSqlSha256)
  assert.equal(sha(CATALOG_INSTALLED_PROFILE_CATALOG_QUERY),original.managedMetadataSource.querySha256)
  await operator.query(ORIGINAL_METADATA_READ_PREFIX_SQL)
  const metadata=(await provider.query(CATALOG_INSTALLED_PROFILE_CATALOG_QUERY)).rows
  assert.deepEqual(metadata,original.managedMetadataSource.privileges);assert.equal(catalogInstalledProfileViolations(metadata).length,0)
  stage='reobserve-public-geometry'
  // Observe actual original views independently of the table-only geometry.
   const originalViews=(await provider.query(VIEW_CATALOG_QUERY)).rows
   assert.deepEqual(originalViews,[],'ORIGINAL_SOURCE_VIEW_FREE_PREDECESSOR_REQUIRED')
   const publicRows=(await provider.query(tableGeometryCatalogQuery(original.scope))).rows
  assert.deepEqual(publicRows,original.tables,'PUBLISHED_PUBLIC_PREDECESSOR_REOBSERVATION_REQUIRED')
  stage='construct-complete-geometry'
   const scope=completeScope,query=tableGeometryCatalogQuery(scope)
   assert.equal(sha(query),ORIGINAL_PHYSICAL_GEOMETRY_QUERY_SHA256)
   const combined=(await provider.query(query)).rows,counts=assertOriginalPhysicalGeometryIdentity(scope,combined)
   const construction:CompletePredecessorConstruction={schema:'UE_ACTUAL_ORIGINAL_SOURCE_COMPLETE_PREDECESSOR/2',classification:'ORIGINAL_SOURCE_CONSTRUCTION_ONLY_NOT_QUALIFICATION',
   originalPublicArtifactSha256:ORIGINAL_PUBLIC_PREDECESSOR_SHA256,originalPublicQuerySha256:original.querySha256,originalPublicRowsSha256:sha(JSON.stringify(original.tables)),image,
    originalPhysicalScopeSha256:ORIGINAL_PHYSICAL_SCOPE_SHA256,originalPhysicalIdentitiesSha256:ORIGINAL_PHYSICAL_IDENTITIES_SHA256,originalPhysicalTables:counts.totalTables,
   originalApplicationSourceSha:'6a60c95c9de17e9343e0414bb51766afbc190054',archivedCatalogSha256:baseline.manifest.files['expected-catalog.json'].sha256,archivedSourceCatalogProofSha256:sha(JSON.stringify(catalogProof)),
   originalMetadataFileSha256:baseline.metadataFileSha256,originalBootstrapSha256:sha(JSON.stringify({contract_version:baseline.bootstrap.contract_version,source_digest:baseline.bootstrap.source_digest,catalog_digest:baseline.bootstrap.catalog_digest})),originalLedgerSha256:sha(JSON.stringify(baseline.ledger)),originalLedgerRows:40,
   businessRecordsRestored:false,currentSourceDdlExecuted:false,nativeQualificationClaimed:false,servedQualificationClaimed:false,providerQualificationClaimed:false,acceptance:'NOT_ASSERTED'}
  const complete=mergeCompletePredecessorGeometry(publicBytes,combined,construction)
  stage='recheck-source-bindings'
  await assertObservedMetadataPreserved(provider,baseline);loadObservedForwardBaseline(binding.manifest.path,binding.manifest.sha256,binding.layout)
  assert.ok(readFileSync(publicFile).equals(publicBytes));assert.deepEqual(codeHashes(),toolSources,'ORIGINAL_SOURCE_AUTHOR_CODE_CHANGED')
  assert.equal(git('rev-parse','HEAD').trim(),candidate)
  assert.equal(sha(git('status','--porcelain','--untracked-files=all')),inputGitStatusSha256,'SOURCE_AUTHORING_CHECKOUT_CHANGED')
  assert.equal(sha(git('diff','--binary','HEAD')),inputGitDiffSha256,'SOURCE_AUTHORING_DIFF_CHANGED')
  const actual=own();assert.ok(actual.State.Running&&!actual.State.OOMKilled)
  stage='publish-source-artifact'
  const bytes=Buffer.from(JSON.stringify(complete,null,2)+'\n');writeFileSync(path.join(out,path.basename(COMPLETE_PREDECESSOR_GEOMETRY_SOURCE_PATH)),bytes,{flag:'wx',mode:0o600})
   json(path.join(out,'complete-predecessor-source-authoring-receipt.json'),{schema:'UE_ACTUAL_ORIGINAL_PREDECESSOR_SOURCE_AUTHORING/2',candidate,image,containerId,sourceBaselineManifestSha256:baseline.manifestSha256,toolSources,inputGitStatusSha256,inputGitDiffSha256,currentPlanRead:false,requiresCurrentSourcePlan:false,
    originalPublicArtifactSha256:ORIGINAL_PUBLIC_PREDECESSOR_SHA256,combinedQuerySha256:complete.querySha256,publishedPublicTables:original.tables.length,...counts,originalPhysicalScopeSha256:ORIGINAL_PHYSICAL_SCOPE_SHA256,originalPhysicalIdentitiesSha256:ORIGINAL_PHYSICAL_IDENTITIES_SHA256,restoredLedgerRows:40,
   originalViewAbsence:{querySha256:sha(VIEW_CATALOG_QUERY),count:originalViews.length,rows:originalViews},
    generatedSourcePath:COMPLETE_PREDECESSOR_GEOMETRY_SOURCE_PATH,generatedSourceSha256:sha(bytes),classification:'ORIGINAL_SOURCE_CONSTRUCTION_ONLY_NOT_QUALIFICATION',
   nativeQualificationClaimed:false,servedQualificationClaimed:false,providerQualificationClaimed:false,acceptance:'NOT_ASSERTED',requiresSourcePlanRecollection:true})
 }catch(error){
  privateFailure(error)
  throw Error('ORIGINAL_PREDECESSOR_SOURCE_CONSTRUCTION_FAILED')
 }finally{
  stage='owned-cleanup'
  try{
  const ended=await Promise.allSettled(clients.map(client=>client.end()))
  if(!containerId){const found=docker(['ps','--all','--quiet','--no-trunc','--filter','name=^/'+name+'$','--filter','label=nzila.mission='+mission,'--filter','label=nzila.qualification-owner='+owner]);if(found){assert.match(found,/^[a-f0-9]{64}$/);containerId=found}}
  if(containerId){const actual=own();assert.ok(Date.parse(actual.Created)>=started-1000);docker(['rm','-f',containerId]);json(path.join(out,'complete-predecessor-owned-cleanup.json'),{exactContainerId:containerId,ownedLabelsVerified:true,removed:true})}
  assert.ok(ended.every(row=>row.status==='fulfilled'),'ORIGINAL_SOURCE_CLIENT_CLEANUP_REQUIRED')
  }catch(error){privateFailure(error);throw Error('ORIGINAL_PREDECESSOR_OWNED_CLEANUP_FAILED')}
 }
}
void main().catch(()=>{process.stderr.write('UE_COMPLETE_ORIGINAL_PREDECESSOR_SOURCE_AUTHORING_REFUSED_OR_FAILED\n');process.exitCode=1})
