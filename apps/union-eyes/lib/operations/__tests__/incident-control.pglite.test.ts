import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { compileAuthOrgBindingSql } from '@nzila/db/auth-storage-authority'
import { compileAuthorityMembershipReaderSql } from '@/lib/authority/store/platform-identity'
import { RETENTION_PRIMARY_EXECUTOR } from '@/db/auth/retention-primary-roles'
import { compilePrivateGovernanceAuthoritySql, PRIVATE_GOVERNANCE_CATALOG_QUERY,
  PRIVATE_GOVERNANCE_SCOPE, privateGovernanceAuthorityViolations } from '@/db/auth/private-governance-authority'
import type { RLSTx } from '@/lib/db/with-rls-context'
const state = vi.hoisted(() => ({
  failAudit: false,
  roles: new Map<string, string>(),
  audit: vi.fn(),
}))
vi.mock('@/lib/authority/store/live-membership-role', () => ({
  liveMembershipRoleIn: async (_tx: unknown, _org: string, userId: string) =>
    state.roles.get(userId) ?? null,
}))
vi.mock('@/lib/audit/atomic-audit', () => ({
  persistAtomicAudit: async (...args: unknown[]) => {
    if (state.failAudit) {
      state.failAudit = false
      throw new Error('forced audit failure')
    }
    state.audit(...args)
  },
}))
const service = await import('../incident-control')
const noticesService = await import('../privacy-notices')
const { instrumentContentHash } = await import('@/lib/authority/store/governance-instruments')
const org = '11111111-1111-4111-8111-111111111111',
  actor = { organizationId: org, userId: 'admin-one' }
let pg: PGlite, db: ReturnType<typeof drizzle>
const sessions = new Map<string, string>()
const run = <T>(work: (tx: RLSTx) => Promise<T>, userId = actor.userId) =>
  db.transaction(async (tx) => {
    await tx.execute((await import('drizzle-orm')).sql`SET LOCAL ROLE union_eyes_runtime`)
    await tx.execute(
      (await import('drizzle-orm')).sql`SELECT set_config('app.current_user_id',${userId},true),
        set_config('app.current_org_id',${org},true),set_config('app.current_session_token',${sessions.get(userId) ?? ''},true)`,
    )
    return work(tx as unknown as RLSTx)
  })
const create = (kind: 'operational' | 'privacy' = 'operational', nonce = randomUUID()) =>
  run((tx) =>
    service.createOperationalIncident(tx, actor, {
      kind,
      clientRequestId: nonce,
      summary: 'Synthetic controlled incident',
      severity: 'high',
    }),
  )
async function adoptAssessment(id: string, requiredRecipients: Array<{ recipientKind: string; recipientScope: string }>) {
  const incident = (await pg.query<{ privacy_review: unknown }>('SELECT privacy_review FROM ue_operational_incidents WHERE id=$1', [id])).rows[0]
  const content = { schema: 'ue.privacy-notification.v1', incidentId: id, review: incident.privacy_review, requiredRecipients }
  const versionId = randomUUID(), requestId = randomUUID()
  await pg.query(`INSERT INTO ue_governance_instrument_versions VALUES ($1,$2,'policy',$3,
    (SELECT coalesce(max(version),0)+1 FROM ue_governance_instrument_versions WHERE instrument_key=$3),
    $4::jsonb,$5,'admin-one','admin-two',clock_timestamp(),$6)`,
    [versionId, org, `privacy-notification.${id}`, JSON.stringify(content), instrumentContentHash(content), requestId])
  await pg.query("INSERT INTO ue_authority_approval_requests(id,organization_id,subject_type,subject_id,status) VALUES ($1,$2,'instrument_version',$3,'satisfied')", [requestId, org, versionId])
  await pg.query("INSERT INTO ue_authority_approval_decisions(organization_id,approval_request_id,decision,authority_line_user_id,approver_user_id) VALUES ($1,$2,'approved','admin-two','admin-two')", [org, requestId])
  return versionId
}
async function preparedIncident() {
  const { incident } = await create('privacy')
  for (const [index, input] of [
    { action: 'contain', evidence: 'Synthetic containment' },
    { action: 'remediate', evidence: 'Synthetic remediation' },
    { action: 'review_privacy', decision: 'notification_required', applicableLaw: 'Human supplied law', evidence: 'Reviewed documentary facts' },
  ].entries()) await run(tx => service.changeOperationalIncident(tx, actor, incident.id, { ...input, expectedVersion: index + 1 } as never))
  return incident.id
}
beforeAll(async () => {
  pg = new PGlite()
  db = drizzle(pg)
  await pg.exec('CREATE ROLE ue_v2_owner; CREATE TABLE organizations(id uuid PRIMARY KEY);')
  await pg.query('INSERT INTO organizations VALUES ($1)', [org])
  const source = readFileSync(
    resolve(__dirname, '../../../db/migrations-platform/0109_operational_controls.sql'),
    'utf8',
  )
  const table = source.slice(
    source.indexOf('CREATE TABLE public.ue_operational_incidents'),
    source.indexOf('-- BEGIN OPERATIONAL_DIAGNOSTIC_AUTHORITY_PROGRAM'),
  )
  await pg.exec(table)
  // The notices a required privacy notification is completed through (platform 0128), which decide whether such an incident closes.
  const notices = readFileSync(
    resolve(__dirname, '../../../db/migrations-platform/0128_governed_retention_and_privacy_notices.sql'),
    'utf8',
  )
  const start = notices.indexOf('CREATE TABLE IF NOT EXISTS public.ue_privacy_incident_notices')
  await pg.exec(notices.slice(start, notices.indexOf('--> statement-breakpoint', start)))
  // Controlled assessment/approval rows remain component inputs, not proof of
  // institutional adoption or kernel issuance. The current private-read boundary
  // below is genuine compiled source, including its catalog and session checks.
  const principalDomain = readFileSync(resolve(__dirname, '../../../db/migrations-platform/0013_authority_kernel_storage.sql'), 'utf8')
    .split('--> statement-breakpoint').filter(statement => statement.includes('CREATE DOMAIN ue_authority_principal AS text'))
  expect(principalDomain).toHaveLength(1)
  await pg.exec(principalDomain[0])
  await pg.exec(`CREATE ROLE union_eyes_runtime; CREATE ROLE union_eyes_system;
    CREATE ROLE nzila_auth_org_authority_reader NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    CREATE ROLE ${RETENTION_PRIMARY_EXECUTOR} NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    CREATE TABLE ue_governance_instrument_versions(id uuid PRIMARY KEY, organization_id uuid, instrument_kind text, instrument_key text,
      version int, content jsonb, content_sha256 text, authored_by text, approved_by text, approved_at timestamptz, approval_request_id uuid);
    CREATE TABLE ue_authority_approval_requests(id uuid PRIMARY KEY, organization_id uuid, subject_type text, subject_id uuid, status text,
      named_approver_ids text[] DEFAULT '{}', proposed_by text, subject_author_id text, risk_class text);
    CREATE TABLE ue_authority_approval_decisions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid, approval_request_id uuid, decision text, authority_line_user_id text, approver_user_id text);
    CREATE TABLE ue_authority_mandates(id uuid,organization_id uuid,principal_user_id ue_authority_principal,kind text,powers text[],status text,
      revoked_at timestamptz,effective_at timestamptz,expires_at timestamptz,requires_acceptance boolean);
    CREATE TABLE ue_authority_delegations(id uuid,organization_id uuid,delegator_user_id ue_authority_principal,delegate_user_id ue_authority_principal,status text,
      revoked_at timestamptz,actions text[],resource_types text[],effective_at timestamptz,expires_at timestamptz,requires_acceptance boolean);
    CREATE TABLE ue_authority_acceptances(organization_id uuid,instrument_type text,instrument_id uuid,accepted_by ue_authority_principal,accepted_at timestamptz);
    CREATE TABLE ue_authority_events(id uuid,organization_id uuid,source_table text,source_id uuid);
    CREATE TABLE audit_logs(organization_id uuid,resource_type varchar(255),resource_id varchar(255),details jsonb);
    CREATE SCHEMA user_management;
    CREATE TABLE user_management.users(user_id text PRIMARY KEY,is_active boolean,lifecycle_state text);
    CREATE TABLE user_management.organization_users(user_id text,organization_id uuid,role text,is_active boolean);
    CREATE TABLE user_management.user_sessions(session_id uuid DEFAULT gen_random_uuid(),user_id text,organization_id uuid,
      session_token_hash text,is_active boolean,expires_at timestamptz,device_info jsonb DEFAULT '{}');
    ALTER TABLE user_management.users ENABLE ROW LEVEL SECURITY; ALTER TABLE user_management.users FORCE ROW LEVEL SECURITY;
    ALTER TABLE user_management.organization_users ENABLE ROW LEVEL SECURITY; ALTER TABLE user_management.organization_users FORCE ROW LEVEL SECURITY;
    ALTER TABLE user_management.user_sessions ENABLE ROW LEVEL SECURITY; ALTER TABLE user_management.user_sessions FORCE ROW LEVEL SECURITY;
    ${compileAuthOrgBindingSql()}
    ${compileAuthorityMembershipReaderSql()}
    ALTER TABLE ue_operational_incidents DROP CONSTRAINT ue_operational_incidents_privacy_close_check;
    ALTER TABLE ue_operational_incidents ADD CONSTRAINT ue_operational_incidents_privacy_close_check CHECK
      (status <> 'closed' OR kind <> 'privacy' OR privacy_review->>'decision' IN ('notification_required','notification_not_required'));`)
  await pg.exec(readFileSync(resolve(__dirname, '../../../db/migrations-platform/0131_privacy_notification_inventory.sql'), 'utf8'))
  await pg.exec(`CREATE TRIGGER ue_privacy_incident_closure_guard BEFORE UPDATE ON ue_operational_incidents
    FOR EACH ROW EXECUTE FUNCTION ue_privacy_incident_closure_guard()`)
  for (const relation of PRIVATE_GOVERNANCE_SCOPE) {
    await pg.exec(`ALTER TABLE ${relation} OWNER TO ue_v2_owner;
      ALTER TABLE ${relation} ENABLE ROW LEVEL SECURITY; ALTER TABLE ${relation} FORCE ROW LEVEL SECURITY;
      CREATE POLICY incident_component_tenant ON ${relation} TO union_eyes_runtime
        USING(organization_id::text=current_setting('app.current_org_id',true));
      GRANT SELECT,INSERT,UPDATE ON ${relation} TO union_eyes_runtime`)
  }
  await pg.exec('GRANT SELECT,INSERT,UPDATE ON ue_operational_incidents,ue_privacy_incident_notices TO union_eyes_runtime')
  await pg.exec(compilePrivateGovernanceAuthoritySql())
  const violations = privateGovernanceAuthorityViolations((await pg.query(PRIVATE_GOVERNANCE_CATALOG_QUERY)).rows)
  expect(violations, JSON.stringify(violations)).toEqual([])
  for (const userId of ['admin-one', 'admin-two']) {
    const token = randomUUID()
    sessions.set(userId, token)
    await pg.query("INSERT INTO user_management.users VALUES($1,true,'active')", [userId])
    await pg.query("INSERT INTO user_management.organization_users VALUES($1,$2,'admin',true)", [userId, org])
    await pg.query("INSERT INTO user_management.user_sessions(user_id,organization_id,session_token_hash,is_active,expires_at) VALUES($1,$2,$3,true,now()+interval '1 hour')", [userId, org, createHash('sha256').update(token).digest('hex')])
  }
})
afterAll(async () => pg.close())
beforeEach(async () => {
  await pg.exec('TRUNCATE ue_privacy_incident_notices, ue_operational_incidents, ue_governance_instrument_versions, ue_authority_approval_requests, ue_authority_approval_decisions')
  state.roles = new Map([
    ['admin-one', 'admin'],
    ['admin-two', 'admin'],
  ])
  await pg.query("SELECT set_config('app.current_user_id',$1,false)", [actor.userId])
  state.failAudit = false
  state.audit.mockClear()
})
describe('actual incident service SQL and transition controls', () => {
  it('records ownership, replays identical create without a second effect, and rejects changed payload', async () => {
    const nonce = randomUUID(),
      first = await create('operational', nonce),
      again = await create('operational', nonce)
    expect(first.incident).toMatchObject({
      owner_user_id: actor.userId,
      status: 'open',
      version: 1,
      externalNotificationDispatched: false,
    })
    expect(again).toMatchObject({ duplicate: true, incident: { id: first.incident.id } })
    await expect(
      run((tx) =>
        service.createOperationalIncident(tx, actor, {
          kind: 'privacy',
          clientRequestId: nonce,
          summary: 'Different controlled incident',
          severity: 'high',
        }),
      ),
    ).rejects.toMatchObject({ code: 'conflict' })
    expect(state.audit).toHaveBeenCalledTimes(1)
  })
  it('requires containment then remediation evidence before closure; retained closed records cannot change', async () => {
    const { incident } = await create(),
      id = incident.id
    await expect(
      run((tx) =>
        service.changeOperationalIncident(tx, actor, id, {
          action: 'close',
          expectedVersion: 1,
          evidence: 'A closure reference',
        }),
      ),
    ).rejects.toMatchObject({ code: 'invalid_transition' })
    await run((tx) =>
      service.changeOperationalIncident(tx, actor, id, {
        action: 'contain',
        expectedVersion: 1,
        evidence: 'Containment reference',
      }),
    )
    await run((tx) =>
      service.changeOperationalIncident(tx, actor, id, {
        action: 'remediate',
        expectedVersion: 2,
        evidence: 'Remediation verified locally',
      }),
    )
    const closed = await run((tx) =>
      service.changeOperationalIncident(tx, actor, id, {
        action: 'close',
        expectedVersion: 3,
        evidence: 'Final synthetic review',
      }),
    )
    expect(closed).toMatchObject({ status: 'closed', version: 4 })
    await expect(
      run((tx) =>
        service.changeOperationalIncident(tx, actor, id, {
          action: 'contain',
          expectedVersion: 4,
          evidence: 'Replayed containment',
        }),
      ),
    ).rejects.toMatchObject({ code: 'invalid_transition' })
  })
  it('refuses stale versions, inactive/foreign owner targets and non-owner transitions', async () => {
    const { incident } = await create(),
      id = incident.id
    await expect(
      run((tx) =>
        service.changeOperationalIncident(tx, actor, id, {
          action: 'assign',
          expectedVersion: 1,
          ownerUserId: 'foreign-person',
        }),
      ),
    ).rejects.toMatchObject({ code: 'owner_unavailable' })
    await run((tx) =>
      service.changeOperationalIncident(tx, actor, id, {
        action: 'assign',
        expectedVersion: 1,
        ownerUserId: 'admin-two',
      }),
    )
    await expect(
      run((tx) =>
        service.changeOperationalIncident(tx, actor, id, {
          action: 'contain',
          expectedVersion: 1,
          evidence: 'Synthetic evidence reference',
        }),
      ),
    ).rejects.toMatchObject({ code: 'conflict' })
    await expect(
      run((tx) =>
        service.changeOperationalIncident(tx, actor, id, {
          action: 'contain',
          expectedVersion: 2,
          evidence: 'Synthetic evidence reference',
        }),
      ),
    ).rejects.toMatchObject({ code: 'forbidden' })
  })
  it('never closes required/undetermined privacy notices; manual non-required decision is retained with applicable-law basis', async () => {
    const { incident } = await create('privacy'),
      id = incident.id
    await run((tx) =>
      service.changeOperationalIncident(tx, actor, id, {
        action: 'contain',
        expectedVersion: 1,
        evidence: 'Privacy containment reference',
      }),
    )
    await run((tx) =>
      service.changeOperationalIncident(tx, actor, id, {
        action: 'remediate',
        expectedVersion: 2,
        evidence: 'Privacy remediation reference',
      }),
    )
    await expect(
      run((tx) =>
        service.changeOperationalIncident(tx, actor, id, {
          action: 'close',
          expectedVersion: 3,
          evidence: 'Attempt premature closure',
        }),
      ),
    ).rejects.toMatchObject({ code: 'privacy_review_required' })
    await run((tx) =>
      service.changeOperationalIncident(tx, actor, id, {
        action: 'review_privacy',
        expectedVersion: 3,
        decision: 'notification_required',
        applicableLaw: 'Human supplied review basis',
        evidence: 'Controlled review reference',
      }),
    )
    await expect(
      run((tx) =>
        service.changeOperationalIncident(tx, actor, id, {
          action: 'close',
          expectedVersion: 4,
          evidence: 'Notice not dispatched here',
        }),
      ),
    ).rejects.toMatchObject({ code: 'privacy_notices_unresolved' })
    await run((tx) =>
      service.changeOperationalIncident(tx, actor, id, {
        action: 'review_privacy',
        expectedVersion: 4,
        decision: 'notification_not_required',
        applicableLaw: 'Corrected human review basis',
        evidence: 'Corrected review reference',
      }),
    )
    await expect(run(tx => service.changeOperationalIncident(tx, actor, id, {
      action: 'close', expectedVersion: 5, evidence: 'Owner assertion cannot close',
    }))).rejects.toMatchObject({ code: 'privacy_notices_unresolved' })
    await adoptAssessment(id, [])
    expect(
      await run((tx) =>
        service.changeOperationalIncident(tx, actor, id, {
          action: 'close',
          expectedVersion: 5,
          evidence: 'Human review retained',
        }),
      ),
    ).toMatchObject({
      status: 'closed',
      externalNotificationDispatched: false,
      legalDeadlineCalculated: false,
    })
  })
  it('requires independently adopted exact scopes, including multiple scopes of one kind', async () => {
    const id = await preparedIncident()
    const versionId = await adoptAssessment(id, [{ recipientKind: 'affected_individuals', recipientScope: 'cohort alpha' }, { recipientKind: 'affected_individuals', recipientScope: 'cohort beta' }])
    const deliver = async (scope: string) => pg.query(`INSERT INTO ue_privacy_incident_notices
      (organization_id,incident_id,assessment_version_id,recipient_kind,recipient_scope,content_digest,prepared_by,approved_by,approved_at,delivered_by,delivered_at,delivery_method,delivery_evidence)
      VALUES ($1,$2,$5,'affected_individuals',$3,$4,'admin-one','admin-two',clock_timestamp(),'admin-two',clock_timestamp(),'recorded channel','Human recorded delivery reference')`, [org, id, scope, 'a'.repeat(64), versionId])
    await deliver('cohort alpha')
    expect(await run(tx => noticesService.privacyNoticesResolved(tx, org, id))).toBe(false)
    expect(await run(tx => noticesService.listPrivacyNotices(tx, actor, id))).toMatchObject({ internalClosureEligible: false, closureEligible: false })
    await expect(pg.query("UPDATE ue_operational_incidents SET status='closed', version=version+1 WHERE id=$1", [id])).rejects.toThrow('UNRESOLVED')
    await deliver('cohort beta')
    expect(await run(tx => noticesService.listPrivacyNotices(tx, actor, id))).toMatchObject({ internalClosureEligible: true, closureEligible: false, externalDeliveryVerified: false })
    await pg.query('UPDATE user_management.user_sessions SET is_active=false WHERE user_id=$1 AND organization_id=$2', [actor.userId, org])
    try {
      expect(await run(tx => noticesService.listPrivacyNotices(tx, actor, id))).toMatchObject({ internalClosureEligible: false, closureEligible: false })
    } finally {
      await pg.query('UPDATE user_management.user_sessions SET is_active=true WHERE user_id=$1 AND organization_id=$2', [actor.userId, org])
    }
    expect(await run(tx => noticesService.listPrivacyNotices(tx, actor, id))).toMatchObject({ internalClosureEligible: true, closureEligible: false })
    expect(await run(tx => noticesService.privacyNoticesResolved(tx, org, id))).toBe(false)
    await expect(run(tx => noticesService.preparePrivacyNotice(tx, actor, id, { recipientKind: 'other_organization', recipientScope: 'unapproved recipient', content: 'Notice content for unrelated recipient' }))).rejects.toMatchObject({ code: 'invalid_transition' })
    // Human delivery text reconciles the internal inventory. It cannot substitute
    // for an adopted delivery plan and independently verified provider receipts.
    await expect(run(tx => service.changeOperationalIncident(tx, actor, id, { action: 'close', expectedVersion: 4, evidence: 'Exact inventory reconciled' }))).rejects.toMatchObject({ code: 'privacy_notices_unresolved' })
  })
  it.each(['superseded', 'historical'])('does not reuse %s notice delivery for a later exact assessment', async scenario => {
    const id = await preparedIncident()
    const population = [{ recipientKind: 'affected_individuals', recipientScope: 'all impacted people' }]
    const first = await adoptAssessment(id, population)
    const deliver = async (versionId: string | null) => pg.query(`INSERT INTO ue_privacy_incident_notices
      (organization_id,incident_id,assessment_version_id,recipient_kind,recipient_scope,content_digest,prepared_by,approved_by,approved_at,delivered_by,delivered_at,delivery_method,delivery_evidence)
      VALUES ($1,$2,$3,'affected_individuals','all impacted people',$4,'admin-one','admin-two',clock_timestamp(),'admin-two',clock_timestamp(),'recorded channel','Human recorded delivery reference')`, [org, id, versionId, 'd'.repeat(64)])
    await deliver(scenario === 'historical' ? null : first)
    const current = await adoptAssessment(id, population)
    expect(await run(tx => noticesService.privacyNoticesResolved(tx, org, id))).toBe(false)
    expect(await run(tx => noticesService.listPrivacyNotices(tx, actor, id))).toMatchObject({ internalClosureEligible: false, closureEligible: false })
    await expect(pg.query("UPDATE ue_operational_incidents SET status='closed', version=version+1 WHERE id=$1", [id])).rejects.toThrow('UNRESOLVED')
    await deliver(current)
    expect(await run(tx => noticesService.listPrivacyNotices(tx, actor, id))).toMatchObject({ internalClosureEligible: true, closureEligible: false, externalDeliveryVerified: false })
    expect(await run(tx => noticesService.privacyNoticesResolved(tx, org, id))).toBe(false)
  })
  it.each(['approve', 'deliver'] as const)('refuses %s of a notice bound to a superseded assessment', async action => {
    const id = await preparedIncident()
    const population = [{ recipientKind: 'affected_individuals', recipientScope: 'all impacted people' }]
    await adoptAssessment(id, population)
    const notice = await run(tx => noticesService.preparePrivacyNotice(tx, actor, id, {
      ...population[0], recipientKind: 'affected_individuals', content: 'Synthetic required notification content',
    }))
    const reviewer = { ...actor, userId: 'admin-two' }
    if (action === 'deliver') await run(tx => noticesService.changePrivacyNotice(tx, reviewer, id, notice.id, { action: 'approve' }), reviewer.userId)
    await adoptAssessment(id, population)
    const input = action === 'approve' ? { action } : { action, method: 'recorded channel', evidence: 'Human recorded delivery reference' }
    await expect(run(tx => noticesService.changePrivacyNotice(tx, reviewer, id, notice.id, input), reviewer.userId)).rejects.toMatchObject({ code: 'privacy_review_required' })
  })
  it.each(['missing approval', 'changed review', 'failed required notice', 'pending extra attempt'])('refuses closure for %s', async scenario => {
    const id = await preparedIncident()
    const versionId = await adoptAssessment(id, [{ recipientKind: 'affected_individuals', recipientScope: 'all impacted people' }])
    await pg.query(`INSERT INTO ue_privacy_incident_notices
      (organization_id,incident_id,assessment_version_id,recipient_kind,recipient_scope,content_digest,prepared_by,approved_by,approved_at,delivered_by,delivered_at,delivery_method,delivery_evidence)
      VALUES ($1,$2,$4,'affected_individuals','all impacted people',$3,'admin-one','admin-two',clock_timestamp(),'admin-two',clock_timestamp(),'recorded channel','Human recorded delivery reference')`, [org,id,'b'.repeat(64),versionId])
    if (scenario === 'missing approval') await pg.exec('DELETE FROM ue_authority_approval_decisions')
    if (scenario === 'changed review') await pg.query(`UPDATE ue_operational_incidents SET version=version+1, privacy_review = privacy_review || '{"evidence":"Changed evidence invalidates approval"}'::jsonb WHERE id=$1`,[id])
    if (scenario === 'failed required notice') await pg.exec("UPDATE ue_privacy_incident_notices SET delivered_at=NULL,delivered_by=NULL,delivery_method=NULL,delivery_evidence=NULL,failed_at=clock_timestamp(),failure_reason='Provider refused this attempt'")
    if (scenario === 'pending extra attempt') await pg.query(`INSERT INTO ue_privacy_incident_notices (organization_id,incident_id,recipient_kind,recipient_scope,content_digest,prepared_by) VALUES ($1,$2,'affected_individuals','all impacted people',$3,'admin-one')`,[org,id,'c'.repeat(64)])
    expect(await run(tx => noticesService.privacyNoticesResolved(tx,org,id))).toBe(false)
    await expect(pg.query("UPDATE ue_operational_incidents SET status='closed', version=version+1 WHERE id=$1",[id])).rejects.toBeTruthy()
  })
  it('denies customer platform titles as actors or incident owners even when canonical profile eligibility would pass a numeric floor', async () => {
    const { incident } = await create()
    for (const role of ['system_admin', 'platform_lead']) {
      state.roles.set('non-customer-title', role)
      await expect(
        run(
          (tx) => service.listOperationalIncidents(tx, { ...actor, userId: 'non-customer-title' }),
          'non-customer-title',
        ),
      ).rejects.toMatchObject({ code: 'forbidden' })
      await expect(
        run((tx) =>
          service.changeOperationalIncident(tx, actor, incident.id, {
            action: 'assign',
            expectedVersion: 1,
            ownerUserId: 'non-customer-title',
          }),
        ),
      ).rejects.toMatchObject({ code: 'owner_unavailable' })
    }
  })
  it('permits the canonical platform executive to own platform operations without inventing an independent reviewer', async () => {
    state.roles.set(actor.userId, 'executive')
    await expect(run((tx) => service.listOperationalIncidents(tx, actor))).rejects.toMatchObject({
      code: 'forbidden',
    })
    expect(
      await run((tx) =>
        service.listOperationalIncidents(tx, {
          ...actor,
          organizationId: '00000000-0000-0000-0000-000000000000',
        }),
      ),
    ).toEqual([])
  })
  it('rolls back creation and transition when mandatory audit fails', async () => {
    state.failAudit = true
    await expect(create()).rejects.toThrow('forced audit failure')
    expect((await pg.query('SELECT * FROM ue_operational_incidents')).rows).toHaveLength(0)
    const { incident } = await create()
    state.failAudit = true
    await expect(
      run((tx) =>
        service.changeOperationalIncident(tx, actor, incident.id, {
          action: 'contain',
          expectedVersion: 1,
          evidence: 'Synthetic containment reference',
        }),
      ),
    ).rejects.toThrow('forced audit failure')
    expect((await pg.query('SELECT status,version FROM ue_operational_incidents')).rows).toEqual([
      { status: 'open', version: 1 },
    ])
  })
  it('rejects forged actor binding and revoked administrator membership; database constraints reject null remediation and privacy closure', async () => {
    await expect(
      run((tx) => service.listOperationalIncidents(tx, actor), 'another-user'),
    ).rejects.toMatchObject({ code: 'forbidden' })
    state.roles.delete(actor.userId)
    await expect(create()).rejects.toMatchObject({ code: 'forbidden' })
    state.roles.set(actor.userId, 'admin')
    const { incident } = await create('privacy')
    await expect(
      pg.query("UPDATE ue_operational_incidents SET status='remediated' WHERE id=$1", [
        incident.id,
      ]),
    ).rejects.toBeTruthy()
    await expect(
      pg.query(
        "UPDATE ue_operational_incidents SET status='closed',remediation_evidence='Synthetic evidence' WHERE id=$1",
        [incident.id],
      ),
    ).rejects.toBeTruthy()
  })
})
