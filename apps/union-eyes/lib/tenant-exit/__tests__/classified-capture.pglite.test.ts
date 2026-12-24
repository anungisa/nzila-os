import { compileTenantExitAuthoritySql } from '@/db/auth/tenant-exit-runtime-authority'
import { captureTenantExitBatch } from '../classified-capture'
import { installOfficeStandingFixture, installPrivateGovernanceFixture } from '@/db/__tests__/private-governance-testkit'
/** Actual kernel/store/session-fixture/source integration on disposable PGlite.
 * Synthetic identity/business fixtures remain distinct from nativePG16, served
 * browser, real recipient/provider and production qualification.
 */
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { freshDb, kit, minutesAgo } from '@/db/__tests__/authority-kernel-testkit'
import { ORG, U } from '@/db/__tests__/authority-kernel-harness'
import { compileExitPortabilityPrivacySql, EXIT_PORTABILITY_PRIVATE_EXPRESSION, EXIT_PORTABILITY_PRIVATE_POLICY,
  EXIT_PORTABILITY_PRIVACY_CATALOG_QUERY, exitPortabilityPrivacyViolations, exitPortabilityVersionGuardIn } from '@/db/auth/tenant-exit-portability-privacy'
import { assignCase, revokeCaseAssignment } from '@/lib/authority/store/lifecycle'
import { lockAuthorityReadSet } from '@/lib/authority/store/read-lock'
import { asRlsTx } from '@/lib/authority/store/audit'
import { appendCanonicalAuditLog } from '@/lib/audit/canonical-audit-chain'
import { appendInstrumentVersion, approveInstrumentVersion } from '@/lib/authority/store/governance-instruments'
import { recordApprovalDecision } from '@/lib/authority/store/mutations'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import { DATA_CLASSES, DATA_CLASS_IDS } from '@/lib/retention/data-classes'
import { INFORMATION_INVENTORY_KEY } from '@/lib/retention/information-inventory-contract'
import { proposeTenantExit, authorizeTenantExit, exportTenantExit } from '../programme'
import { EXIT_PORTABILITY_PREFIX, type PortabilityClassification, type PortabilityContent } from '../portability-contract'
import { readPortabilityProfileIn, portabilityProfileCommitment } from '../portability-profiles'
import { admitPortabilityCaptureIn, captureAdmittedPortabilityIn, readCurrentPortabilityClassificationIn } from '../portability-admission'

vi.mock('@/lib/auth/canonical-bootstrap', () => ({ currentStateContextEnabled: () => true }))
let db: PGlite, k: ReturnType<typeof kit>, programmeId: string, relationshipId: string, plan: PortabilityClassification
const caseId = randomUUID(), moreCases = [randomUUID(),randomUUID()], actor = { organizationId: ORG, userId: U.president }, description = 'Synthetic institution-owned fixed case record'
const audit = (exec: SqlExecutor) => (entry: Parameters<typeof appendCanonicalAuditLog>[1]) => appendCanonicalAuditLog(asRlsTx(exec), entry).then(() => undefined)
async function adopt(key: string, content: unknown) {
  const version = await k.as(U.vp)(exec => appendInstrumentVersion(exec, k.deps, { organizationId: ORG,
    authorUserId: U.vp, kind: 'policy', key, content, approval: 'kernel', namedApproverIds: [U.treasurer],
    sourceInstrument: 'Synthetic institution-approved portability fixture' }, audit(exec)))
  await k.as(U.treasurer)(exec => recordApprovalDecision(exec, k.deps, { organizationId: ORG,
    approvalRequestId: version.approvalRequestId!, approverUserId: U.treasurer, decision: 'approved' }))
  await k.as(U.vp)(exec => approveInstrumentVersion(exec, k.deps, { organizationId: ORG, actorUserId: U.vp,
    kind: 'policy', key, versionId: version.versionId, approval: 'kernel' }, audit(exec)))
  return version
}
const admit = () => k.as(U.president)(exec => admitPortabilityCaptureIn(asRlsTx(exec), actor, programmeId))
const assign = async () => {
  const result = await k.as(U.officer)(exec => assignCase(exec, k.deps, { organizationId: ORG, issuerUserId: U.officer,
    caseId, assigneeUserId: U.president, permissions: ['read', 'read_internal'], effectiveAt: minutesAgo() }))
  relationshipId = result
}

beforeAll(async () => {
  if (process.env.UE_AUTHORITY_KERNEL_NATIVE === '1') throw Error('This bounded component suite requires disposable PGlite, not a native container')
  db = await freshDb({ canonicalAudit: true }); k = kit(db)
  await k.asAdmin(async () => {
    await db.exec(`CREATE TABLE organizations(id uuid PRIMARY KEY); INSERT INTO organizations VALUES('${ORG}');`)
    await db.exec(readFileSync(new URL('../../../db/migrations-platform/0093_governance_instrument_versions.sql', import.meta.url), 'utf8'))
    await db.exec(readFileSync(new URL('../../../db/migrations-platform/0129_governed_tenant_exit.sql', import.meta.url), 'utf8'))
    for (const table of ['ue_governance_instrument_versions', 'ue_tenant_exit_programmes', 'ue_tenant_exit_export_parts']) {
      await db.exec(`SELECT ue_create_direct_org_rls_policy('${table}'); GRANT SELECT,INSERT,UPDATE ON ${table} TO union_eyes_runtime`)
    }
    // Existing CR25 closed-reader column prerequisites, mirrored only in this
    // disposable fixture. The portability compiler grants no table/column access.
    await db.exec(`ALTER TABLE ue_governance_instrument_versions OWNER TO ue_v2_owner;
      GRANT SELECT(id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by,approved_by,approved_at,approval_request_id)
        ON ue_governance_instrument_versions TO nzila_auth_org_authority_reader;
      GRANT SELECT(id,organization_id,subject_type,subject_id,status,named_approver_ids,proposed_by,subject_author_id)
        ON ue_authority_approval_requests TO nzila_auth_org_authority_reader;`)
    await db.exec(compileExitPortabilityPrivacySql())
    await installPrivateGovernanceFixture(db)
    await installOfficeStandingFixture(db)
    await db.exec('ALTER TABLE ue_tenant_exit_programmes OWNER TO ue_v2_owner');await db.exec(compileTenantExitAuthoritySql())
    expect(exitPortabilityPrivacyViolations((await db.query<Record<string, unknown>>(EXIT_PORTABILITY_PRIVACY_CATALOG_QUERY)).rows)).toEqual([])
    for(const id of [caseId,...moreCases]) await db.query(`INSERT INTO claims(claim_id,organization_id,member_id,description,metadata)
      VALUES($1,$2,$3,$4,'{"private":"never-portable-metadata"}')`, [id, ORG, U.member, description])
  })
  await k.adoptDefaultRules(ORG, (domain, operation) => (domain === 'supervisory' && operation === 'issue') ||
    (domain === 'case_assignment' && ['issue', 'revoke'].includes(operation)))
  await k.grantMandate('supervisory', U.officer, ['read', 'assign'], { scope: { resourceIds: [caseId,...moreCases] } })
  await assign()
  for(const id of moreCases)await k.as(U.officer)(exec=>assignCase(exec,k.deps,{organizationId:ORG,issuerUserId:U.officer,caseId:id,assigneeUserId:U.president,permissions:['read','read_internal'],effectiveAt:minutesAgo()}))
  const programme = await k.as(U.president)(exec => proposeTenantExit(asRlsTx(exec), actor, { operationId: randomUUID(),
    reason: 'Synthetic institutionally approved bounded portability preparation', effectiveAt: new Date().toISOString(), namedApproverIds: [U.vp, U.treasurer] }))
  programmeId = programme.programme.id
  for (const user of [U.vp, U.treasurer]) await k.as(user)(exec => recordApprovalDecision(exec, k.deps, {
    organizationId: ORG, approvalRequestId: programme.programme.approval_request_id, approverUserId: user, decision: 'approved' }))
  await k.as(U.president)(exec => authorizeTenantExit(asRlsTx(exec), actor, programmeId))
  await adopt('fixture.public-policy',{synthetic:'ordinary public normative rule'})
  const inventory = { schema: 'ue.information-inventory.v1', organizationId: ORG, basis: 'Synthetic institutional continuity inventory',
    controllerReference: 'fixture-controller', classes: DATA_CLASSES.map(entry => ({ dataClass: entry.id,
      purposes: ['Institutional continuity'], retentionBasis: 'Synthetic evidence; no disposal or provider verification',
      copies: [{ copyId: randomUUID(), systemId: 'synthetic-primary', locatorReference: 'fixture:' + entry.id,
        kind: 'primary', classification: 'restricted', custody: 'institution', obligationReference: 'fixture:retention',
        evidenceReference: 'fixture:inventory', evidenceSha256: 'a'.repeat(64) }] })) }
  const adoptedInventory = await adopt(INFORMATION_INVENTORY_KEY, inventory)
  const contents:PortabilityContent[]=[]
  for(const id of [caseId,...moreCases])await k.as(U.president)(async exec=>{
    const scope=await lockAuthorityReadSet(exec,{principalUserId:U.president,organizationId:ORG,resourceIds:[id]})
    const item:PortabilityContent={profile:'case_record_v1',dataClass:'case_file',caseId:id,sourceSha256:'a'.repeat(64),sourceBytes:1}
    const profile=await readPortabilityProfileIn(asRlsTx(exec),actor,item,{exec,scope});if(!profile)throw Error('Real assigned fixture source required')
    const source=portabilityProfileCommitment(profile);contents.push({...item,sourceSha256:source.sha256,sourceBytes:source.bytes.length})
  })
  const now = Number((await k.as(U.president)(exec => exec.query<{ value: string }>('SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS value'))).rows[0].value)
  plan = { schema: 'ue.exit-portability-classification.v1', state: 'active', organizationId: ORG, programmeId, capturePrincipalId: U.president,
    scope: 'explicit_contents_only', organizationComplete: false,
    purpose: { mode: 'requester_copy', statement: 'Exact current requester copy for institutional review', authorityReference: 'fixture:requester-copy' },
    recipient: { principalId: U.president, institutionId: ORG }, destination: { kind: 'requester_download' },
    informationInventory: { versionId: adoptedInventory.versionId, contentSha256: adoptedInventory.contentSha256 }, validFrom: now - 1000, expiresAt: now + 3_600_000,
    classes: DATA_CLASS_IDS.map(dataClass => ({ dataClass, disposition: dataClass === 'case_file' ? 'portable_exact_contents' : 'retain', authorityReference: 'fixture:classification' })),
    contents,
    sourceInstrument: 'Actual kernel-adopted synthetic bounded portability classification' }
  await adopt(EXIT_PORTABILITY_PREFIX + programmeId, plan)
}, 60_000)
afterAll(async () => db?.close())


const secret='fixture-classified-export-key-0123456789abcdef'
const capture=()=>k.as(U.president)(exec=>captureTenantExitBatch(asRlsTx(exec),actor,programmeId,{secret,maxParts:1}))
it('commits one bounded immutable encrypted part per transaction and resumes the exact adopted scope',async()=>{
 expect(await capture()).toMatchObject({phase:'authorized',partsPersisted:1,expectedParts:3,finished:false,organizationComplete:false})
 const first=(await k.asAdmin(()=>db.query('SELECT * FROM ue_tenant_exit_export_parts ORDER BY sequence'))).rows
 expect(first).toHaveLength(1);expect(Buffer.from(first[0].ciphertext as Uint8Array).toString()).not.toContain(description)
 expect(await capture()).toMatchObject({phase:'authorized',partsPersisted:2,finished:false})
 expect((await k.asAdmin(()=>db.query('SELECT * FROM ue_tenant_exit_export_parts WHERE sequence=1'))).rows).toEqual(first)
},60000)
it('refuses changed source while preserving committed checkpoints and the authorized phase',async()=>{
 await k.asAdmin(()=>db.query('UPDATE claims SET description=$2 WHERE claim_id=$1',[moreCases[1],'Changed exact source']))
 await expect(capture()).rejects.toMatchObject({code:'source_commitment_changed'})
 expect((await k.asAdmin(()=>db.query('SELECT sequence FROM ue_tenant_exit_export_parts ORDER BY sequence'))).rows).toEqual([{sequence:1},{sequence:2}])
 await k.asAdmin(()=>db.query('UPDATE claims SET description=$2 WHERE claim_id=$1',[moreCases[1],description]))
},60000)
it('finishes the actual encrypted capture without claiming whole-organization coverage or external transfer',async()=>{
 expect(await capture()).toMatchObject({phase:'exported',partsPersisted:3,finished:true,organizationComplete:false,institutionalTransferAuthorized:false})
 const row=(await k.asAdmin(()=>db.query<{phase:string;manifest:{parts:unknown[];organizationComplete:boolean}}>('SELECT phase,manifest FROM ue_tenant_exit_programmes WHERE id=$1',[programmeId]))).rows[0]
 expect(row.phase).toBe('exported');expect(row.manifest.parts).toHaveLength(3);expect(row.manifest.organizationComplete).toBe(false)
 await expect(capture()).rejects.toMatchObject({code:'capture_phase_invalid'})
},60000)
