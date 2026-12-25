/** Pure host-contract negatives; these execute no browser, HTTP, Docker or PG.
 * A passing discovery/contract cohort is never a served acceptance receipt.
 */
import {randomUUID} from 'node:crypto'
import {chmodSync,existsSync,mkdtempSync,readFileSync,rmSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {afterEach,expect,it} from 'vitest'
import {assertEnabledOrigin,assertOwnedContainer,assertCurrentBindings,assertRetainedProducerBinding,assertApplicationTransports,manifestShape,ORG} from '../../../e2e/proof-recovery-enabled/contract'
import {requireViewportProfile,claimFreshProfileNamespace} from '../../../e2e/proof-recovery-enabled/viewport-profile'
const producer=()=>({decisionId:randomUUID(),claimId:randomUUID(),envelopeDigest:'a'.repeat(64),producerAuditId:randomUUID(),producerEvidencePath:'/private/owned-producer.json',producerEvidenceSha256:'b'.repeat(64)})
const manifest=()=>manifestShape.parse({schema:'ue.proof-recovery-served-fixture.v1',viewportProfile:'desktop',gitSha:'a'.repeat(40),buildId:'frozen-build',artifactId:'owned-artifact',sourcePlanSha256:'c'.repeat(64),databaseFingerprint:'d'.repeat(64),containerId:'e'.repeat(64),ownerTokenPath:'/private/runtime-owner.txt',producerFixtures:{en:producer(),fr:producer(),revoked:producer(),foreign:producer()}})
const token='f'.repeat(32),id='e'.repeat(64),operator='postgresql://uev2admin:owned-fixture@127.0.0.1:54321/ue_v2_clean_runtime'
const container=()=>({Id:id,State:{Running:true},Config:{Labels:{'nzila.mission':'UE_DISPOSABLE_LOCAL_RUNTIME','nzila.qualification-owner':token}},NetworkSettings:{Ports:{'5432/tcp':[{HostIp:'127.0.0.1',HostPort:'54321'}]}}})
it('accepts the explicit loopback origin and exact owned container contract',()=>{
 expect(assertEnabledOrigin('http://127.0.0.1:3002').origin).toBe('http://127.0.0.1:3002')
 expect(()=>assertOwnedContainer(container(),id,token,operator)).not.toThrow()
})
it.each(['https://127.0.0.1:3002','http://example.com:3002','http://127.0.0.2:3002','http://localhost:3002','http://127.0.0.1:80','http://user:password@127.0.0.1:3002','http://127.0.0.1:3002/other','http://127.0.0.1:3002/?target=remote'])('refuses a non-exact owned application origin %s',origin=>{
 expect(()=>assertEnabledOrigin(origin)).toThrow()
})
it.each(['wrong_id','wrong_owner','wrong_mission','stopped','remote_binding','wrong_port']as const)('refuses container identity/ownership/port substitution: %s',defect=>{
 const actual=container()
 if(defect==='wrong_id')actual.Id='a'.repeat(64)
 if(defect==='wrong_owner')actual.Config.Labels['nzila.qualification-owner']='0'.repeat(32)
 if(defect==='wrong_mission')actual.Config.Labels['nzila.mission']='production'
 if(defect==='stopped')actual.State.Running=false
 if(defect==='remote_binding')actual.NetworkSettings.Ports['5432/tcp'][0].HostIp='0.0.0.0'
 if(defect==='wrong_port')actual.NetworkSettings.Ports['5432/tcp'][0].HostPort='54322'
 expect(()=>assertOwnedContainer(actual,id,token,operator)).toThrow()
})
it.each(['postgresql://uev2admin:x@remote.example:54321/ue_v2_clean_runtime','postgresql://ue_runtime_web:x@127.0.0.1:54321/ue_v2_clean_runtime','postgresql://uev2admin:x@127.0.0.1:54321/production'])('refuses remote, differently privileged or non-owned DB targets %s',url=>{
 expect(()=>assertOwnedContainer(container(),id,token,url)).toThrow()
})
it.each(['operator','foreign_host','other_database','missing_password'])('refuses privileged or unbound application transports: %s',defect=>{
 const values={DATABASE_URL:operator.replace('uev2admin','ue_runtime_web'),SYSTEM_DATABASE_URL:operator.replace('uev2admin','ue_runtime_system'),AUTH_DATABASE_URL:operator.replace('uev2admin','ue_runtime_auth'),AUTH_SYSTEM_DATABASE_URL:operator.replace('uev2admin','ue_runtime_auth_system')}
 expect(()=>assertApplicationTransports(values,operator)).not.toThrow()
 if(defect==='operator')values.SYSTEM_DATABASE_URL=operator
 if(defect==='foreign_host')values.SYSTEM_DATABASE_URL=values.SYSTEM_DATABASE_URL.replace('127.0.0.1','remote.example')
 if(defect==='other_database')values.SYSTEM_DATABASE_URL=values.SYSTEM_DATABASE_URL.replace('ue_v2_clean_runtime','ue_runtime')
 if(defect==='missing_password')values.SYSTEM_DATABASE_URL=values.SYSTEM_DATABASE_URL.replace(':owned-fixture','')
 expect(()=>assertApplicationTransports(values,operator)).toThrow()
})
it.each(['viewportProfile','gitSha','buildId','artifactId','sourcePlanSha256','databaseFingerprint']as const)('refuses stale or substituted %s independently of caller claims',field=>{
 const saved=manifest(),actual={viewportProfile:saved.viewportProfile,gitSha:saved.gitSha,buildId:saved.buildId,artifactId:saved.artifactId,sourcePlanSha256:saved.sourcePlanSha256,databaseFingerprint:saved.databaseFingerprint}
 expect(()=>assertCurrentBindings(saved,actual)).not.toThrow()
 expect(()=>assertCurrentBindings(saved,{...actual,[field]:'substituted'})).toThrow()
})
it('refuses malformed source hashes, a caller organization field and reused producer identities',()=>{
 const saved=manifest()
 expect(manifestShape.safeParse({...saved,gitSha:'short'}).success).toBe(false)
 expect(manifestShape.safeParse({...saved,sourcePlanSha256:'not-a-hash'}).success).toBe(false)
 expect(manifestShape.safeParse({...saved,organizationId:randomUUID()}).success).toBe(false)
 saved.producerFixtures.fr=saved.producerFixtures.en
 expect(()=>assertCurrentBindings(saved,{viewportProfile:saved.viewportProfile,gitSha:saved.gitSha,buildId:saved.buildId,artifactId:saved.artifactId,sourcePlanSha256:saved.sourcePlanSha256,databaseFingerprint:saved.databaseFingerprint})).toThrow()
})
it.each(['desktop','tablet','mobile'])('selects exactly one explicit viewport profile: %s',profile=>{
 expect(requireViewportProfile(profile)).toBe(profile)
 expect(manifestShape.safeParse({...manifest(),viewportProfile:profile}).success).toBe(true)
})
it.each([undefined,null,'','Desktop','desktop,mobile','all',['desktop']].map(value=>({value})))('refuses missing, invalid or multiple viewport selections: $value',({value:profile})=>{
 expect(()=>requireViewportProfile(profile)).toThrow(/explicitly select exactly one/)
 expect(manifestShape.safeParse({...manifest(),viewportProfile:profile}).success).toBe(false)
})
it('refuses an otherwise valid manifest bound to another profile before any authority operation',()=>{
 const saved=manifest()
 expect(()=>assertCurrentBindings(saved,{viewportProfile:'mobile',gitSha:saved.gitSha,buildId:saved.buildId,artifactId:saved.artifactId,sourcePlanSha256:saved.sourcePlanSha256,databaseFingerprint:saved.databaseFingerprint})).toThrow(/viewportProfile/)
})

// These directories contain only dummy local unit data, never a genuine runtime
// namespace or producer evidence. The production claim helper has no deletion API.
const temporaryUnitFolders:string[]=[]
afterEach(()=>{for(const folder of temporaryUnitFolders.splice(0))rmSync(folder,{recursive:true})})
const unitFolder=()=>{const folder=mkdtempSync(path.join(tmpdir(),'ue-proof-profile-unit-'));chmodSync(folder,0o700);temporaryUnitFolders.push(folder);return folder}
it('claims a private immutable namespace once and refuses same-profile and cross-profile reuse without changing evidence',()=>{
 const input={stateDirectory:unitFolder(),viewportProfile:'desktop' as const,containerId:'a'.repeat(64),databaseFingerprint:'b'.repeat(64),manifestSha256:'c'.repeat(64)}
 const file=claimFreshProfileNamespace(input),before=readFileSync(file)
 expect(statSync(file).mode&0o077).toBe(0)
 expect(JSON.parse(before.toString())).toMatchObject({...input,executionStatus:'STARTED_NOT_A_PASS_RECEIPT'})
 expect(()=>claimFreshProfileNamespace(input)).toThrow()
 expect(()=>claimFreshProfileNamespace({...input,viewportProfile:'tablet',manifestSha256:'d'.repeat(64)})).toThrow()
 expect(readFileSync(file)).toEqual(before)
})
it('refuses to claim a publicly readable state directory',()=>{
 const folder=unitFolder();chmodSync(folder,0o755)
 expect(()=>claimFreshProfileNamespace({stateDirectory:folder,viewportProfile:'mobile',containerId:'a'.repeat(64),databaseFingerprint:'b'.repeat(64),manifestSha256:'c'.repeat(64)})).toThrow(/PRIVATE_EXISTING_RUNTIME_STATE_REQUIRED/)
})
it.each(['decisionId','organizationId','claimId','digest','status','attempts','failure_code']as const)('refuses retained source substitution in %s before any recovery ceremony',field=>{
 const p=producer(),row={decisionId:p.decisionId,organizationId:ORG,claimId:p.claimId,digest:p.envelopeDigest,status:'quarantined',attempts:12,failure_code:'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED'}
 expect(()=>assertRetainedProducerBinding(p,row)).not.toThrow()
 expect(()=>assertRetainedProducerBinding(p,{...row,[field]:field==='attempts'?0:'substituted'})).toThrow()
})

it('hands the browser runner only files it can compile: no dynamic import of our sources, and nothing that uses import.meta',()=>{
 const app=path.resolve(__dirname,'../../..'),seen=new Set<string>()
 const visit=(file:string)=>{
  if(seen.has(file))return
  seen.add(file)
  const text=readFileSync(file,'utf8')
  expect(text,`${path.relative(app,file)} imports a source file dynamically`).not.toMatch(/\bimport\(\s*['"]\./)
  expect(text,`${path.relative(app,file)} uses import.meta`).not.toContain('import.meta.')
  // Only the folder the specification lives in, and what it names in the constructor's own folders: the modules that failed there.
  for(const [,name]of text.matchAll(/from ['"](\.[^'"]+)['"]/g)){
   const next=path.resolve(path.dirname(file),name)
   const found=[next,`${next}.ts`].find(candidate=>/\.ts$/.test(candidate)&&existsSync(candidate))
   if(found&&(found.includes('/e2e/')||found.includes('/scripts/')))visit(found)
  }
 }
 visit(path.join(app,'e2e/proof-recovery-enabled/authorized-recovery.spec.ts'))
 expect([...seen].map(file=>path.basename(file))).toEqual(expect.arrayContaining(['fixture.ts','producer-lineage-host.ts','producer-lineage-contract.ts']))
})
