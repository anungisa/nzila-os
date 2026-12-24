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
const caseId = randomUUID(), actor = { organizationId: ORG, userId: U.president }, description = 'Synthetic institution-owned fixed case record'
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
    expect(exitPortabilityPrivacyViolations((await db.query<Record<string, unknown>>(EXIT_PORTABILITY_PRIVACY_CATALOG_QUERY)).rows)).toEqual([])
    await db.query(`INSERT INTO claims(claim_id,organization_id,member_id,description,metadata)
      VALUES($1,$2,$3,$4,'{"private":"never-portable-metadata"}')`, [caseId, ORG, U.member, description])
  })
  await k.adoptDefaultRules(ORG, (domain, operation) => (domain === 'supervisory' && operation === 'issue') ||
    (domain === 'case_assignment' && ['issue', 'revoke'].includes(operation)))
  await k.grantMandate('supervisory', U.officer, ['read', 'assign'], { scope: { resourceIds: [caseId] } })
  await assign()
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
  const source = await k.as(U.president)(async exec => {
    const scope = await lockAuthorityReadSet(exec, { principalUserId: U.president, organizationId: ORG, resourceIds: [caseId] })
    const item: PortabilityContent = { profile: 'case_record_v1', dataClass: 'case_file', caseId, sourceSha256: 'a'.repeat(64), sourceBytes: 1 }
    const profile = await readPortabilityProfileIn(asRlsTx(exec), actor, item, { exec, scope })
    if (!profile) throw Error('Real kernel must admit the assigned synthetic source')
    return portabilityProfileCommitment(profile)
  })
  const now = Number((await k.as(U.president)(exec => exec.query<{ value: string }>('SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS value'))).rows[0].value)
  plan = { schema: 'ue.exit-portability-classification.v1', state: 'active', organizationId: ORG, programmeId, capturePrincipalId: U.president,
    scope: 'explicit_contents_only', organizationComplete: false,
    purpose: { mode: 'requester_copy', statement: 'Exact current requester copy for institutional review', authorityReference: 'fixture:requester-copy' },
    recipient: { principalId: U.president, institutionId: ORG }, destination: { kind: 'requester_download' },
    informationInventory: { versionId: adoptedInventory.versionId, contentSha256: adoptedInventory.contentSha256 }, validFrom: now - 1000, expiresAt: now + 3_600_000,
    classes: DATA_CLASS_IDS.map(dataClass => ({ dataClass, disposition: dataClass === 'case_file' ? 'portable_exact_contents' : 'retain', authorityReference: 'fixture:classification' })),
    contents: [{ profile: 'case_record_v1', dataClass: 'case_file', caseId, sourceSha256: source.sha256, sourceBytes: source.bytes.length }],
    sourceInstrument: 'Actual kernel-adopted synthetic bounded portability classification' }
  await adopt(EXIT_PORTABILITY_PREFIX + programmeId, plan)
}, 60_000)
afterAll(async () => db?.close())

it('uses real adopted inventory, independent kernel votes, exact current source authority and canonical audit for a bounded requester copy', async () => {
  await k.as(U.president)(async exec => {
    const tx = asRlsTx(exec), admission = await admitPortabilityCaptureIn(tx, actor, programmeId)
    expect(admission).toMatchObject({ contentCount: 1, captureAuthorizedFor: 'requester_copy_only', organizationComplete: false, institutionalTransferAuthorized: false })
    const stream = captureAdmittedPortabilityIn(tx, actor, admission), part = await stream.next(), complete = await stream.next()
    expect(part.done).toBe(false); expect(complete.done).toBe(true)
    if (part.done || !complete.done) throw Error('Expected a single bounded part and completion')
    const payload = part.value.plaintext.toString('utf8')
    expect(payload).toContain(description); expect(payload).not.toContain('never-portable-metadata')
    expect(complete.value).toMatchObject({ contentCount: 1, bytes: part.value.plaintext.length, organizationComplete: false, institutionalTransferAuthorized: false })
  })
  await k.as(U.president)(async exec => {
    const audits = await exec.query<{ action: string }>(`SELECT action FROM audit_logs WHERE organization_id=$1 AND resource_id=$2`, [ORG, programmeId])
    expect(audits.rows.map(row => row.action)).toContain('tenant_exit.authorized')
    expect(audits.rows.map(row => row.action)).not.toContain('tenant_exit.exported')
    expect((await exec.query('SELECT id FROM ue_tenant_exit_export_parts WHERE programme_id=$1', [programmeId])).rows).toHaveLength(0)
  })
  await expect(k.as(U.president)(exec => exportTenantExit(asRlsTx(exec), actor, programmeId)))
    .rejects.toMatchObject({ code: 'export_classification_unavailable' })
})

it('refuses a real canonical membership suspension despite unchanged adopted metadata and primary assignment', async () => {
  await k.asAdmin(() => db.query('UPDATE user_management.organization_users SET is_active=false WHERE organization_id=$1 AND user_id=$2', [ORG, U.president]))
  try { await expect(admit()).rejects.toThrow() }
  finally { await k.asAdmin(() => db.query('UPDATE user_management.organization_users SET is_active=true WHERE organization_id=$1 AND user_id=$2', [ORG, U.president])) }
})

it('refuses a genuine governed primary-assignment revocation without manufacturing case authority from administrator rank', async () => {
  await k.as(U.officer)(exec => revokeCaseAssignment(exec, k.deps, { organizationId: ORG, issuerUserId: U.officer, caseId, relationshipId }))
  try { await expect(admit()).rejects.toMatchObject({ code: 'source_authority_unavailable' }) }
  finally { await assign() }
})

it('rejects changed source content and actual SQL-byte overflow instead of truncating an adopted record', async () => {
  await k.asAdmin(() => db.query('UPDATE claims SET description=$1 WHERE claim_id=$2', ['different synthetic source', caseId]))
  try { await expect(admit()).rejects.toMatchObject({ code: 'source_commitment_changed' }) }
  finally { await k.asAdmin(() => db.query('UPDATE claims SET description=$1 WHERE claim_id=$2', [description, caseId])) }
  await k.asAdmin(() => db.query('UPDATE claims SET description=$1 WHERE claim_id=$2', ['界'.repeat(50_000), caseId]))
  try { await expect(admit()).rejects.toMatchObject({ code: 'source_authority_unavailable' }) }
  finally { await k.asAdmin(() => db.query('UPDATE claims SET description=$1 WHERE claim_id=$2', [description, caseId])) }
})

it('hides private history from unrelated live members and SYSTEM even beside a broad permissive tenant policy', async () => {
  await k.asAdmin(() => db.exec(`CREATE POLICY fixture_portability_broad ON ue_governance_instrument_versions FOR SELECT TO union_eyes_runtime USING(true);
    GRANT SELECT ON ue_governance_instrument_versions TO union_eyes_system`))
  try {
    expect((await k.as(U.member)(exec => exec.query('SELECT content FROM ue_governance_instrument_versions WHERE instrument_key=$1', [EXIT_PORTABILITY_PREFIX + programmeId]))).rows).toHaveLength(0)
    for (const who of [U.president, U.vp, U.treasurer]) expect((await k.as(who)(exec => exec.query('SELECT id FROM ue_governance_instrument_versions WHERE instrument_key=$1', [EXIT_PORTABILITY_PREFIX + programmeId]))).rows.length).toBeGreaterThan(0)
    expect((await k.as(U.member)(exec => exec.query('SELECT id FROM ue_governance_instrument_versions WHERE instrument_key=$1', [INFORMATION_INVENTORY_KEY]))).rows).toEqual([])
    expect((await k.as(U.member)(exec => exec.query('SELECT id FROM ue_governance_instrument_versions WHERE instrument_key=$1', ['fixture.public-policy']))).rows.length).toBeGreaterThan(0)
    await k.asAdmin(async () => {
      await db.exec('SET ROLE union_eyes_system')
      expect((await db.query('SELECT content FROM ue_governance_instrument_versions WHERE instrument_key=$1', [EXIT_PORTABILITY_PREFIX + programmeId])).rows).toHaveLength(0)
      expect((await db.query('SELECT id FROM ue_governance_instrument_versions WHERE instrument_key=$1', [INFORMATION_INVENTORY_KEY])).rows).toEqual([])
      expect((await db.query('SELECT id FROM ue_governance_instrument_versions WHERE instrument_key=$1', ['fixture.public-policy'])).rows.length).toBeGreaterThan(0)
      expect((await db.query<{ permitted: boolean }>("SELECT has_function_privilege(current_user,'public.ue_exit_portability_version_guard(uuid,uuid,uuid,text,text)','EXECUTE') AS permitted")).rows[0].permitted).toBe(false)
      await db.exec('RESET ROLE')
    })
  } finally { await k.asAdmin(() => db.exec('DROP POLICY fixture_portability_broad ON ue_governance_instrument_versions')) }
})

it('fails private admission and raw storage writes when the exact restrictive privacy policy is replaced', async () => {
  await k.asAdmin(() => db.exec(`ALTER POLICY ${EXIT_PORTABILITY_PRIVATE_POLICY} ON ue_governance_instrument_versions USING(true)`))
  try {
    await expect(admit()).rejects.toThrow('EXIT_PORTABILITY_PRIVATE_STORAGE_REQUIRED')
    await expect(k.as(U.vp)(exec => exec.query(`INSERT INTO ue_governance_instrument_versions
      (organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by,approval_request_id)
      VALUES($1,'policy',$2,999,$3::jsonb,$4,$5,$6)`, [ORG, EXIT_PORTABILITY_PREFIX + programmeId, JSON.stringify(plan), 'f'.repeat(64), U.vp, randomUUID()])))
      .rejects.toThrow('EXIT_PORTABILITY_PRIVATE_STORAGE_REQUIRED')
  } finally { await k.asAdmin(() => db.exec(`ALTER POLICY ${EXIT_PORTABILITY_PRIVATE_POLICY} ON ue_governance_instrument_versions USING(${EXIT_PORTABILITY_PRIVATE_EXPRESSION})`)) }
})

it('does not expose metadata-only guard data or accept older visible authority after a hidden approved successor', async () => {
  const before = await k.as(U.president)(exec => readCurrentPortabilityClassificationIn(asRlsTx(exec), actor, programmeId))
  // This author already sees the previous version as its independent approver.
  const content = { ...plan, capturePrincipalId: U.officer, recipient: { principalId: U.officer, institutionId: ORG } }
  const version = await k.as(U.treasurer)(exec => appendInstrumentVersion(exec, k.deps, { organizationId: ORG,
    authorUserId: U.treasurer, kind: 'policy', key: EXIT_PORTABILITY_PREFIX + programmeId, content,
    approval: 'kernel', namedApproverIds: [U.vp] }, audit(exec)))
  // A hidden pending row has approved_by=NULL. SQL UNKNOWN must not make the
  // visible-history allocator ignore it and reuse its version number.
  expect((await k.as(U.president)(exec => exec.query('SELECT id FROM ue_governance_instrument_versions WHERE id=$1', [version.versionId]))).rows).toHaveLength(0)
  expect(await k.as(U.president)(exec => exitPortabilityVersionGuardIn(exec, ORG, EXIT_PORTABILITY_PREFIX + programmeId, null, 'append_visible_history'))).toBe(false)
  await expect(k.as(U.president)(exec => appendInstrumentVersion(exec, k.deps, { organizationId: ORG,
    authorUserId: U.president, kind: 'policy', key: EXIT_PORTABILITY_PREFIX + programmeId, content: plan,
    approval: 'kernel', namedApproverIds: [U.treasurer] }, audit(exec)))).rejects.toThrow('EXIT_PORTABILITY_AUTHOR_TRANSITION_UNSUPPORTED')
  await k.as(U.vp)(exec => recordApprovalDecision(exec, k.deps, { organizationId: ORG, approvalRequestId: version.approvalRequestId!, approverUserId: U.vp, decision: 'approved' }))
  await k.as(U.treasurer)(exec => approveInstrumentVersion(exec, k.deps, { organizationId: ORG, actorUserId: U.treasurer,
    kind: 'policy', key: EXIT_PORTABILITY_PREFIX + programmeId, versionId: version.versionId, approval: 'kernel' }, audit(exec)))
  expect((await k.as(U.president)(exec => exec.query('SELECT id FROM ue_governance_instrument_versions WHERE id=$1', [version.versionId]))).rows).toHaveLength(0)
  expect(await k.as(U.president)(exec => exitPortabilityVersionGuardIn(exec, ORG, EXIT_PORTABILITY_PREFIX + programmeId,
    { id: before.classificationVersionId, contentSha256: before.classificationSha256 }, 'current'))).toBe(false)
  expect(await k.as(U.president)(exec => exitPortabilityVersionGuardIn(exec, ORG, EXIT_PORTABILITY_PREFIX + programmeId, null, 'current'))).toBe(false)
  expect(await k.as(U.president)(exec => exitPortabilityVersionGuardIn(exec, ORG, EXIT_PORTABILITY_PREFIX + programmeId, null, 'append_visible_history'))).toBe(false)
  await expect(k.as(U.president)(exec => appendInstrumentVersion(exec, k.deps, { organizationId: ORG,
    authorUserId: U.president, kind: 'policy', key: EXIT_PORTABILITY_PREFIX + programmeId, content: plan,
    approval: 'kernel', namedApproverIds: [U.treasurer] }, audit(exec)))).rejects.toThrow('EXIT_PORTABILITY_AUTHOR_TRANSITION_UNSUPPORTED')
  await expect(admit()).rejects.toThrow()
  await adopt(EXIT_PORTABILITY_PREFIX + programmeId, plan)
})

it('does not let forged reader-scope settings or a known commitment reveal private content to another real member', async () => {
  const current = await k.as(U.president)(exec => readCurrentPortabilityClassificationIn(asRlsTx(exec), actor, programmeId))
  await k.as(U.member)(async exec => {
    await exec.query("SELECT set_config('ue.exit_portability_private_org',$1,true),set_config('ue.exit_portability_private_key',$2,true)", [ORG, EXIT_PORTABILITY_PREFIX + programmeId])
    expect((await exec.query('SELECT content FROM ue_governance_instrument_versions WHERE instrument_key=$1', [EXIT_PORTABILITY_PREFIX + programmeId])).rows).toHaveLength(0)
    expect(await exitPortabilityVersionGuardIn(exec, ORG, EXIT_PORTABILITY_PREFIX + programmeId,
      { id: current.classificationVersionId, contentSha256: current.classificationSha256 }, 'current')).toBe(false)
    expect((await exec.query<{ scope: string }>("SELECT current_setting('ue.exit_portability_private_key',true) AS scope")).rows[0].scope).toBe(EXIT_PORTABILITY_PREFIX + programmeId)
  })
})

it('refuses a broadened reader membership before using private history instead of treating role attributes alone as closure', async () => {
  await k.asAdmin(() => db.exec('GRANT nzila_auth_org_authority_reader TO union_eyes_runtime'))
  try { await expect(admit()).rejects.toThrow('EXIT_PORTABILITY_PRIVATE_STORAGE_REQUIRED') }
  finally { await k.asAdmin(() => db.exec('REVOKE nzila_auth_org_authority_reader FROM union_eyes_runtime')) }
})

it('rejects changed private-reader execution cost, function kind, support metadata and argument names', async () => {
  await k.asAdmin(async () => {
    const rows = (await db.query<Record<string, unknown>>(EXIT_PORTABILITY_PRIVACY_CATALOG_QUERY)).rows
    expect(exitPortabilityPrivacyViolations(rows)).toEqual([])
    for (const [key, value] of [['kind', 'p'], ['cost', 1], ['rows', 1], ['support', 'unreviewed'], ['argnames', ['other']]]) {
      const mutated = structuredClone(rows)
      const functions = mutated[0].functions as Record<string, unknown>[]
      functions[0][String(key)] = value
      expect(exitPortabilityPrivacyViolations(mutated)).not.toEqual([])
    }
    await db.exec('BEGIN')
    try {
      await db.exec('ALTER FUNCTION public.ue_exit_portability_version_guard(uuid,uuid,uuid,text,text) COST 1')
      expect(exitPortabilityPrivacyViolations((await db.query<Record<string, unknown>>(EXIT_PORTABILITY_PRIVACY_CATALOG_QUERY)).rows)).not.toEqual([])
    } finally { await db.exec('ROLLBACK') }
    expect(exitPortabilityPrivacyViolations((await db.query<Record<string, unknown>>(EXIT_PORTABILITY_PRIVACY_CATALOG_QUERY)).rows)).toEqual([])
  })
})

it('refuses independent-actor adoption and fake or unsatisfied kernel links at actual storage commit', async () => {
  const key = EXIT_PORTABILITY_PREFIX + programmeId
  await expect(k.as(U.vp)(exec => appendInstrumentVersion(exec, k.deps, { organizationId: ORG,
    authorUserId: U.vp, kind: 'policy', key, content: plan, approval: 'independent_actor' }, audit(exec)))).rejects.toThrow()
  const next = Number((await k.as(U.vp)(exec => exec.query<{ next: number }>('SELECT coalesce(max(version),0)+1 AS next FROM ue_governance_instrument_versions WHERE organization_id=$1 AND instrument_key=$2', [ORG, key]))).rows[0].next)
  await expect(k.as(U.vp)(exec => exec.query(`INSERT INTO ue_governance_instrument_versions
    (organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by,approval_request_id)
    VALUES($1,'policy',$2,$3,$4::jsonb,$5,$6,$7)`, [ORG, key, next, JSON.stringify(plan), 'f'.repeat(64), U.vp, randomUUID()])))
    .rejects.toThrow('EXIT_PORTABILITY_BOUND_NAMED_KERNEL_APPROVAL_REQUIRED')
  const pending = await k.as(U.vp)(exec => appendInstrumentVersion(exec, k.deps, { organizationId: ORG,
    authorUserId: U.vp, kind: 'policy', key, content: plan, approval: 'kernel', namedApproverIds: [U.treasurer] }, audit(exec)))
  expect((await k.as(U.treasurer)(exec => exec.query('SELECT id FROM ue_governance_instrument_versions WHERE id=$1', [pending.versionId]))).rows).toHaveLength(1)
  expect((await k.as(U.member)(exec => exec.query('SELECT content FROM ue_governance_instrument_versions WHERE id=$1', [pending.versionId]))).rows).toHaveLength(0)
  await expect(k.as(U.vp)(exec => exec.query('UPDATE ue_governance_instrument_versions SET approved_by=$1,approved_at=clock_timestamp() WHERE id=$2', [U.treasurer, pending.versionId])))
    // The new generic current-quorum trigger runs before the portability-specific trigger.
    .rejects.toThrow('APPROVAL_NOT_SATISFIED: a complete current independent quorum is required')
})

it('rechecks the current real adopted version and never falls back after governed revocation', async () => {
  await adopt(EXIT_PORTABILITY_PREFIX + programmeId, { ...plan, state: 'revoked' })
  await expect(k.as(U.president)(exec => readCurrentPortabilityClassificationIn(asRlsTx(exec), actor, programmeId)))
    .rejects.toMatchObject({ code: 'classification_invalid' })
  await expect(admit()).rejects.toMatchObject({ code: 'classification_invalid' })
})
