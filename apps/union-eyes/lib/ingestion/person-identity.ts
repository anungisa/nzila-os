/**
 * Governed identity for imported people (MIG-06; platform 0098).
 *
 * An imported case links a member (the represented grievant) and a representative only through governed identity:
 *   - a directory user id the source gives (grievant_user_id, representative_user_id), confirmed as an active member of the
 *     organization by the verified membership source (lib/authority/store/active-membership-source, the reader-owned
 *     path under canonical V2); or
 *   - a source person id (grievant_external_id, representative_external_id) that an administrator declared in the
 *     crosswalk, which must name exactly one directory user, itself an active member.
 * A representative is current only on a governed instrument they hold in this organization today (platform 0127): an active
 * steward appointment approved through the authority kernel and in term, or a live executive-office mandate. Membership
 * capacity, a historical position, the import data or an administrator's role never makes one; the storage guard checks the
 * named instrument again at insert.
 * Names, e-mail addresses and a raw assigned_to are never used to find anyone. A person who does not resolve to exactly
 * one active member is not guessed: the record is quarantined with the reason. A raw assigned_to without a governed
 * representative identity is quarantined too (REPRESENTATIVE_UNGOVERNED). A record that names no member identity at all
 * is imported with no linked member (its grievant name stays display text only).
 */
import { sql } from 'drizzle-orm';
import { db } from '@/db/db';
import type { RLSTx } from '@/lib/db/with-rls-context';
import { persistAtomicAudit } from '@/lib/audit/atomic-audit';
import { activeMembershipSource } from '@/lib/authority/store/active-membership-source';
import { drizzleExecutor } from '@/lib/authority/store/route-adapter';
import type { IngestionGrievanceRecord } from './validation-pipeline';

export type PersonRole = 'member' | 'representative';
export type PersonQuarantineReason = 'PERSON_UNRESOLVED' | 'PERSON_AMBIGUOUS' | 'PERSON_CONFLICT' | 'NOT_A_REPRESENTATIVE' | 'REPRESENTATIVE_UNGOVERNED';

/**
 * How a linked representative stands today. `current_mandate`: a governed instrument they hold now (`authority`).
 * `historical_only`: the source names them as the case's representative, a reviewer decided that is history only, and they
 * hold no such instrument now. Neither assigns the case or grants anything: an import confers no authority.
 */
export type RepresentativeAuthorityBasis = 'current_mandate' | 'historical_only';
export interface RepresentativeAuthority { kind: 'steward_appointment' | 'office_mandate'; ref: string }

export type PersonResolution =
  | { status: 'resolved'; role: PersonRole; userId: string; method: 'directory' | 'crosswalk'; authorityBasis?: RepresentativeAuthorityBasis; authority?: RepresentativeAuthority }
  | { status: 'historical'; role: 'representative'; sourceValue: string }
  | { status: 'absent'; role: PersonRole }
  | { status: 'quarantined'; role: PersonRole; reason: PersonQuarantineReason };

/**
 * The governed instrument that makes this person a current representative in this organization today, or null. Read in the
 * caller's tenant transaction; the same conditions are the storage guard's (platform 0127).
 */
export async function currentRepresentativeAuthority(organizationId: string, userId: string): Promise<RepresentativeAuthority | null> {
  const appointments = (await db.execute(sql`
    SELECT s.id::text AS id FROM steward_assignments s
      JOIN ue_authority_approval_requests r
        ON r.organization_id = s.organization_id AND r.subject_type = 'steward_appointment' AND r.subject_id = s.id
       AND r.status = 'satisfied' AND s.appointed_by = 'approval_request:' || r.id::text
     WHERE s.organization_id = ${organizationId}::uuid AND s.steward_id = ${userId} AND s.status = 'active'
       AND s.start_date <= current_date AND (s.end_date IS NULL OR s.end_date >= current_date)
     ORDER BY s.start_date DESC, s.id LIMIT 1
  `)) as unknown as Array<{ id: string }>;
  if (appointments[0]) return { kind: 'steward_appointment', ref: appointments[0].id };
  const offices = (await db.execute(sql`
    SELECT m.id::text AS id FROM ue_authority_mandates m
     WHERE m.organization_id = ${organizationId}::uuid AND m.principal_user_id = ${userId} AND m.kind = 'executive_office'
       AND m.status = 'active' AND m.revoked_at IS NULL AND m.effective_at <= clock_timestamp()
       AND (m.expires_at IS NULL OR m.expires_at > clock_timestamp())
       AND (NOT m.requires_acceptance OR EXISTS (SELECT 1 FROM ue_authority_acceptances a
         WHERE a.organization_id = m.organization_id AND a.instrument_type = 'mandate' AND a.instrument_id = m.id))
     ORDER BY m.effective_at DESC, m.id LIMIT 1
  `)) as unknown as Array<{ id: string }>;
  return offices[0] ? { kind: 'office_mandate', ref: offices[0].id } : null;
}

async function activeCapacities(organizationId: string, userId: string): Promise<readonly string[] | null> {
  const memberships = await activeMembershipSource(drizzleExecutor(db as unknown as RLSTx), organizationId, [userId]);
  const live = memberships.filter((m) => m.userId === userId && m.organizationId === organizationId && m.status === 'active');
  return live.length === 1 ? live[0].capacities : null;
}

async function crosswalk(organizationId: string, sourceSystem: string, externalId: string): Promise<string[]> {
  const rows = (await db.execute(sql`
    SELECT DISTINCT user_id FROM ue_ingestion_person_crosswalk
    WHERE organization_id = ${organizationId}::uuid AND source_system = ${sourceSystem} AND external_person_id = ${externalId}
  `)) as unknown as Array<{ user_id: string }>;
  return rows.map((row) => row.user_id);
}

async function resolveOne(
  organizationId: string,
  sourceSystem: string,
  role: PersonRole,
  userId: string | undefined,
  externalId: string | undefined,
  historicalOnly = false,
): Promise<PersonResolution> {
  const direct = userId?.trim() || undefined;
  const external = externalId?.trim() || undefined;
  if (!direct && !external) return { status: 'absent', role };
  let candidate = direct;
  let method: 'directory' | 'crosswalk' = 'directory';
  if (external) {
    const declared = await crosswalk(organizationId, sourceSystem, external);
    if (declared.length === 0) return { status: 'quarantined', role, reason: 'PERSON_UNRESOLVED' };
    if (declared.length > 1) return { status: 'quarantined', role, reason: 'PERSON_AMBIGUOUS' };
    // The source's own directory id and its declared crosswalk must agree; a disagreement is never settled by choosing one.
    if (direct && declared[0] !== direct) return { status: 'quarantined', role, reason: 'PERSON_CONFLICT' };
    candidate = declared[0];
    method = direct ? 'directory' : 'crosswalk';
  }
  const capacities = await activeCapacities(organizationId, candidate!);
  if (!capacities) return { status: 'quarantined', role, reason: 'PERSON_UNRESOLVED' };
  if (role === 'member') return { status: 'resolved', role, userId: candidate!, method };
  const authority = await currentRepresentativeAuthority(organizationId, candidate!);
  if (!authority) {
    if (historicalOnly) return { status: 'resolved', role, userId: candidate!, method, authorityBasis: 'historical_only' };
    return { status: 'quarantined', role, reason: 'NOT_A_REPRESENTATIVE' };
  }
  return { status: 'resolved', role, userId: candidate!, method, authorityBasis: 'current_mandate', authority };
}

/**
 * Resolves a record's member and representative; never writes. `representativeHistoricalOnly` is a reviewer's reconciliation
 * decision (never an importer's default): a representative without a current capacity, or a raw assigned_to, is then kept as
 * history instead of holding the record.
 */
export async function resolveRecordPeople(
  organizationId: string,
  sourceSystem: string,
  record: IngestionGrievanceRecord,
  options: { representativeHistoricalOnly?: boolean } = {},
): Promise<{ member: PersonResolution; representative: PersonResolution }> {
  const historicalOnly = options.representativeHistoricalOnly === true;
  const member = await resolveOne(organizationId, sourceSystem, 'member', record.grievant_user_id, record.grievant_external_id);
  let representative = await resolveOne(organizationId, sourceSystem, 'representative', record.representative_user_id, record.representative_external_id, historicalOnly);
  if (representative.status === 'absent' && record.assigned_to?.trim()) {
    representative = historicalOnly
      ? { status: 'historical', role: 'representative', sourceValue: record.assigned_to.trim() }
      : { status: 'quarantined', role: 'representative', reason: 'REPRESENTATIVE_UNGOVERNED' };
  }
  return { member, representative };
}

/** An administrator's declaration that a source person id is a directory user. Audited in the same transaction. */
export async function declarePersonCrosswalk(input: {
  organizationId: string;
  sourceSystem: string;
  externalPersonId: string;
  userId: string;
  declaredBy: string;
}): Promise<{ declared: boolean }> {
  if (!input.sourceSystem.trim() || !input.externalPersonId.trim() || !input.userId.trim()) throw new Error('PERSON_CROSSWALK_FIELDS_REQUIRED');
  const rows = (await db.execute(sql`
    INSERT INTO ue_ingestion_person_crosswalk (organization_id, source_system, external_person_id, user_id, declared_by)
    VALUES (${input.organizationId}::uuid, ${input.sourceSystem}, ${input.externalPersonId.trim()}, ${input.userId.trim()}, ${input.declaredBy})
    ON CONFLICT (organization_id, source_system, external_person_id, user_id) DO NOTHING
    RETURNING id::text
  `)) as unknown as Array<{ id: string }>;
  if (!rows[0]) return { declared: false };
  await persistAtomicAudit(db, {
    organizationId: input.organizationId, action: 'ingestion.person_crosswalk.declared', resourceType: 'ingestion_person_crosswalk',
    resourceId: rows[0].id, userId: input.declaredBy, details: { sourceSystem: input.sourceSystem },
  });
  return { declared: true };
}
