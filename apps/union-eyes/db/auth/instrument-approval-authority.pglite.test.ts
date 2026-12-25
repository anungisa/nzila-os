/** Genuine kernel decisions and canonical fixture sessions on an owned SQL component.
 * Native contention, current constructor and institutional acceptance remain separate.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { freshDb, kit, minutesAgo, daysAhead } from '../__tests__/authority-kernel-testkit'
import { ORG, ORG_B, U } from '../__tests__/authority-kernel-harness'
import { appendInstrumentVersion, approveInstrumentVersion, readInstrumentHistory, instrumentContentHash } from '../../lib/authority/store/governance-instruments'
import { insertRecusal, openApprovalRequest, recordApprovalDecision } from '../../lib/authority/store/mutations'
import { acceptInstrument, changeMandate, issueDelegation, revokeDelegationGoverned } from '../../lib/authority/store/lifecycle'
import { appendCanonicalAuditLog } from '../../lib/audit/canonical-audit-chain'
import { asRlsTx } from '../../lib/authority/store/audit'
import type { SqlExecutor } from '../../lib/authority/store/executor'
import { compileInstrumentApprovalInstallationSql, INSTRUMENT_APPROVAL_AUTHORITY_CATALOG_QUERY, instrumentApprovalAuthorityViolations } from './instrument-approval-authority'

vi.mock('@/lib/auth/canonical-bootstrap', () => ({ currentStateContextEnabled: () => true }))
let db: Awaited<ReturnType<typeof freshDb>>, k: ReturnType<typeof kit>
const key = () => 'fixture.current-approval.' + randomUUID()
const audit = (tx: SqlExecutor) => (entry: Parameters<typeof appendCanonicalAuditLog>[1]) => appendCanonicalAuditLog(asRlsTx(tx), entry).then(() => undefined)
const append = (name: string, named: string[] = [U.treasurer]) => k.as(U.vp)(tx => appendInstrumentVersion(tx, k.deps,
  { organizationId: ORG, authorUserId: U.vp, kind: 'policy', key: name, content: { synthetic: 'Pending policy authority challenge' }, approval: 'kernel', namedApproverIds: named }, audit(tx)))
type Version = Awaited<ReturnType<typeof append>>
const adopt = (name: string, v: Version) => k.as(U.vp)(tx => approveInstrumentVersion(tx, k.deps,
  { organizationId: ORG, actorUserId: U.vp, kind: 'policy', key: name, versionId: v.versionId, approval: 'kernel' }, audit(tx)))
const vote = (v: Version, user: string = U.treasurer, delegationId?: string) => k.as(user)(tx => recordApprovalDecision(tx, k.deps,
  { organizationId: ORG, approvalRequestId: v.approvalRequestId!, approverUserId: user, decision: 'approved', delegationId }))
/** Explicit critical request through the source kernel writer; ordinary generic append always asks for one medium-risk vote. */
const critical = (name: string, reviewer?: string): Promise<Version> => k.as(U.vp)(async tx => {
  const versionId = randomUUID(), approvalRequestId = randomUUID(), content = { synthetic: 'Critical fixture policy requiring two current lines' }
  const contentSha256 = instrumentContentHash(content)
  await tx.query(`INSERT INTO ue_governance_instrument_versions(id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by,approval_request_id)
    VALUES($1,$2,'policy',$3,1,$4,$5,$6,$7)`, [versionId, ORG, name, content, contentSha256, U.vp, approvalRequestId])
  await openApprovalRequest(tx, { id: approvalRequestId, organizationId: ORG, subjectType: 'instrument_version', subjectId: versionId,
    proposedBy: U.vp, subjectAuthorId: U.vp, requiredApprovals: reviewer ? 1 : 2, riskClass: reviewer ? 'medium' : 'critical',
    namedApproverIds: reviewer ? [reviewer] : [U.president, U.treasurer], eligibleCapacities: reviewer ? ['governance_reviewer'] : ['executive'] })
  return { versionId, approvalRequestId, contentSha256, version: 1 }
})
const rows = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => k.asAdmin(() => db.query<T>(sql, params)).then(r => r.rows)
const office = async () => {
  await k.adoptDefaultRules(ORG, (domain, operation) => (domain === 'executive_office' && ['issue', 'revoke'].includes(operation)) || (domain === 'delegation' && ['issue', 'revoke'].includes(operation)))
  return k.grantOffice(U.treasurer, U.president, U.vp)
}
const delegate = async () => {
  await office()
  const d = await k.as(U.treasurer)(tx => issueDelegation(tx, k.deps, { organizationId: ORG, delegatorUserId: U.treasurer, delegateUserId: U.officer,
    office: 'Synthetic independent policy office', actions: ['governance:approve'], resourceTypes: ['approval_request'], effectiveAt: minutesAgo(), expiresAt: daysAhead(1) }))
  await k.as(U.officer)(tx => acceptInstrument(tx, { organizationId: ORG, instrumentType: 'delegation', instrumentId: d.delegationId, holderUserId: U.officer }))
  return d.delegationId
}
beforeEach(async () => {
  db = await freshDb({ canonicalAudit: true }); k = kit(db)
  await k.asAdmin(async () => {
    await db.exec(`CREATE TABLE organizations(id uuid PRIMARY KEY); INSERT INTO organizations VALUES('${ORG}'),('${ORG_B}')`)
    await db.exec(readFileSync(new URL('../migrations-platform/0093_governance_instrument_versions.sql', import.meta.url), 'utf8'))
    await db.exec(`SELECT ue_create_direct_org_rls_policy('ue_governance_instrument_versions');
      GRANT SELECT,INSERT,UPDATE ON ue_governance_instrument_versions TO union_eyes_runtime`)
    for (const table of ['ue_governance_instrument_versions','ue_authority_approval_requests','ue_authority_approval_decisions','ue_authority_mandates','ue_authority_delegations','ue_authority_acceptances','ue_authority_recusals'])
      await db.exec(`ALTER TABLE ${table} OWNER TO ue_v2_owner; ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`)
    await db.exec(compileInstrumentApprovalInstallationSql())
  })
}, 60_000)
afterEach(async () => db?.close())

it('adopts a real named vote, retains the exact approving line and leaves that adopted history in force after later membership loss', async () => {
  const name = key(), v = await append(name); await vote(v)
  expect(await adopt(name, v)).toMatchObject({ versionId: v.versionId, approvedBy: U.treasurer })
  await k.asAdmin(() => db.query('UPDATE user_management.organization_users SET is_active=false WHERE user_id=$1 AND organization_id=$2', [U.treasurer, ORG]))
  expect((await k.as(U.vp)(tx => readInstrumentHistory(tx, { organizationId: ORG, kind: 'policy', key: name }))).current?.id).toBe(v.versionId)
})

it('refuses a subsequent real recusal even when runtime SELECT hides it and preserves the pending version and its recorded vote', async () => {
  const name = key(), v = await append(name); await vote(v)
  await k.as(U.treasurer)(tx => insertRecusal(tx, { organizationId: ORG, principalUserId: U.treasurer, resourceType: 'approval_request', resourceId: v.approvalRequestId!, reason: 'Synthetic later policy conflict' }))
  await k.asAdmin(() => db.exec('CREATE POLICY fixture_hide_recusals ON ue_authority_recusals AS RESTRICTIVE FOR SELECT TO union_eyes_runtime USING(false)'))
  expect((await k.as(U.vp)(tx => tx.query('SELECT id FROM ue_authority_recusals'))).rows).toEqual([])
  await expect(adopt(name, v)).rejects.toThrow(/APPROVAL_NOT_SATISFIED/)
  expect(await rows('SELECT approved_at FROM ue_governance_instrument_versions WHERE id=$1', [v.versionId])).toEqual([{ approved_at: null }])
  expect(await rows('SELECT decision FROM ue_authority_approval_decisions WHERE approval_request_id=$1', [v.approvalRequestId])).toEqual([{ decision: 'approved' }])
})

it('refuses an unnamed vote after the accepted office is revoked, though the voter remains an active member', async () => {
  const id = await office(), name = key(), v = await append(name, []); await vote(v)
  await k.as(U.president)(tx => changeMandate(tx, k.deps, { organizationId: ORG, issuerUserId: U.president, mandateId: id, change: 'revoke' }))
  await expect(adopt(name, v)).rejects.toThrow(/APPROVAL_NOT_SATISFIED/)
}, 60_000)

it('preserves a live accepted medium delegation and records its original authority line', async () => {
  const id = await delegate(), name = key(), v = await append(name); await vote(v, U.officer, id)
  expect(await adopt(name, v)).toMatchObject({ approvedBy: U.treasurer })
}, 60_000)

it('refuses a delegated vote after real revocation while retaining the satisfied request', async () => {
  const id = await delegate(), name = key(), v = await append(name); await vote(v, U.officer, id)
  await k.as(U.treasurer)(tx => revokeDelegationGoverned(tx, k.deps, { organizationId: ORG, issuerUserId: U.treasurer, delegationId: id }))
  await expect(adopt(name, v)).rejects.toThrow(/APPROVAL_NOT_SATISFIED/)
  expect(await rows('SELECT status FROM ue_authority_approval_requests WHERE id=$1', [v.approvalRequestId])).toEqual([{ status: 'satisfied' }])
}, 60_000)

it('refuses a delegated vote after the delegate membership ends despite an active delegator', async () => {
  const id = await delegate(), name = key(), v = await append(name); await vote(v, U.officer, id)
  await k.asAdmin(() => db.query('UPDATE user_management.organization_users SET is_active=false WHERE user_id=$1 AND organization_id=$2', [U.officer, ORG]))
  await expect(adopt(name, v)).rejects.toThrow(/APPROVAL_NOT_SATISFIED/)
}, 60_000)

it('blocks direct runtime approval and independent-actor mode substitution after the approving line is recused', async () => {
  const name = key(), v = await append(name); await vote(v)
  await k.as(U.treasurer)(tx => insertRecusal(tx, { organizationId: ORG, principalUserId: U.treasurer, resourceType: 'approval_request', resourceId: v.approvalRequestId!, reason: 'Synthetic policy conflict' }))
  await expect(k.as(U.vp)(tx => tx.query('UPDATE ue_governance_instrument_versions SET approved_by=$2,approved_at=clock_timestamp() WHERE id=$1', [v.versionId, U.treasurer]))).rejects.toThrow(/APPROVAL_NOT_SATISFIED/)
  await expect(k.as(U.president)(tx => approveInstrumentVersion(tx, k.deps, { organizationId: ORG, actorUserId: U.president, kind: 'policy', key: name, versionId: v.versionId, approval: 'independent_actor' }, audit(tx)))).rejects.toThrow(/APPROVAL_NOT_SATISFIED/)
})

it('restores reader settings, denies wrong tenants and exposes no reader role to an ordinary session', async () => {
  const v = await append(key()); await vote(v)
  await k.as(U.vp)(async tx => {
    await tx.query("SELECT set_config('ue.instrument_approval_org','original',true),set_config('ue.instrument_approval_request','original-request',true)")
    expect((await tx.query<{ allowed: boolean }>('SELECT ue_instrument_approval_current($1,$2,NULL) allowed', [ORG, v.versionId])).rows[0].allowed).toBe(true)
    expect((await tx.query<{ allowed: boolean }>('SELECT ue_instrument_approval_current($1,$2,NULL) allowed', [ORG_B, v.versionId])).rows[0].allowed).toBe(false)
    expect((await tx.query("SELECT current_setting('ue.instrument_approval_org') org,current_setting('ue.instrument_approval_request') request")).rows).toEqual([{ org: 'original', request: 'original-request' }])
    expect((await tx.query<{ member: boolean }>("SELECT pg_has_role(current_user,'nzila_auth_org_authority_reader','MEMBER') member")).rows[0].member).toBe(false)
  })
})

it('detects exact function metadata drift before changing pending source or audit state', async () => {
  const name = key(), v = await append(name); await vote(v)
  expect(instrumentApprovalAuthorityViolations(await rows(INSTRUMENT_APPROVAL_AUTHORITY_CATALOG_QUERY))).toEqual([])
  await k.asAdmin(() => db.exec('ALTER FUNCTION ue_instrument_approval_current(uuid,uuid,text) IMMUTABLE'))
  await expect(adopt(name, v)).rejects.toThrow(/STORE_UNAPPLIED/)
  expect(await rows('SELECT approved_at FROM ue_governance_instrument_versions WHERE id=$1', [v.versionId])).toEqual([{ approved_at: null }])
})

it('requires the complete critical quorum at consumption and retains the independent remaining vote when another voter becomes ineligible', async () => {
  const name = key(), v = await critical(name); await vote(v)
  await expect(adopt(name, v)).rejects.toThrow(/APPROVAL_NOT_SATISFIED/)
  await vote(v, U.president)
  await k.asAdmin(() => db.query("UPDATE user_management.organization_users SET role='member' WHERE user_id=$1 AND organization_id=$2", [U.treasurer, ORG]))
  await expect(adopt(name, v)).rejects.toThrow(/APPROVAL_NOT_SATISFIED/)
  expect(await rows('SELECT decision FROM ue_authority_approval_decisions WHERE approval_request_id=$1', [v.approvalRequestId])).toHaveLength(2)
})

it('consumes two genuinely current critical votes and detects a disabled physical admission guard', async () => {
  const name = key(), v = await critical(name); await vote(v); await vote(v, U.president)
  await k.asAdmin(() => db.exec('ALTER TABLE ue_governance_instrument_versions DISABLE TRIGGER ue_instrument_adoption_current_guard'))
  await expect(adopt(name, v)).rejects.toThrow(/STORE_UNAPPLIED/)
  await k.asAdmin(() => db.exec('ALTER TABLE ue_governance_instrument_versions ENABLE TRIGGER ue_instrument_adoption_current_guard'))
  expect(await adopt(name, v)).toMatchObject({ approvedBy: [U.president, U.treasurer].sort()[0] })
})

it('preserves the kernel appointment-derived reviewer capacity, then refuses its current loss while keeping the adopted predecessor', async () => {
  await k.adoptDefaultRules(ORG, (domain, operation) => domain === 'governance_review' && ['issue', 'revoke'].includes(operation))
  const mandateId = await k.grantMandate('governance_review', U.reviewer, ['monitor'], { scope: { resourceIds: [randomUUID()] } })
  const priorKey = key(), prior = await critical(priorKey, U.reviewer); await vote(prior, U.reviewer)
  expect(await adopt(priorKey, prior)).toMatchObject({ approvedBy: U.reviewer })
  const pendingKey = key(), pending = await critical(pendingKey, U.reviewer); await vote(pending, U.reviewer)
  await k.as(U.president)(tx => changeMandate(tx, k.deps, { organizationId: ORG, issuerUserId: U.president, mandateId, change: 'revoke' }))
  await expect(adopt(pendingKey, pending)).rejects.toThrow(/APPROVAL_NOT_SATISFIED/)
  expect((await k.as(U.vp)(tx => readInstrumentHistory(tx, { organizationId: ORG, kind: 'policy', key: priorKey }))).current?.id).toBe(prior.versionId)
}, 60_000)

it('rolls adoption and canonical audit back together when the audit writer fails', async () => {
  const name = key(), v = await append(name); await vote(v)
  await expect(k.as(U.vp)(tx => approveInstrumentVersion(tx, k.deps, { organizationId: ORG, actorUserId: U.vp, kind: 'policy', key: name, versionId: v.versionId, approval: 'kernel' }, async () => { throw Error('SYNTHETIC_ADOPTION_AUDIT_FAILURE') }))).rejects.toThrow('SYNTHETIC_ADOPTION_AUDIT_FAILURE')
  expect(await rows('SELECT approved_at FROM ue_governance_instrument_versions WHERE id=$1', [v.versionId])).toEqual([{ approved_at: null }])
})
