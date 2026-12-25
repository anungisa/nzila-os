/**
 * What an independent approval of a mandate approves.
 *
 * An approver decides on the whole mandate: who holds it, which powers, over what, up to which amount, for how long and under which
 * instrument. The id of the approval request is derived from those terms, so one request can only ever be about one set of terms: the terms
 * the approver is shown are the ones that produce the id, and a mandate issued with anything changed produces another id and is refused.
 * The terms are kept in the audit entry that opened the request, in the organization's hash-chained record.
 */
import { createHash } from 'node:crypto'
import type { MandateScope } from '../ontology'
import { AuthorityStoreError, type SqlExecutor } from './executor'

export interface MandateApprovalTerms {
  mandateId: string
  organizationId: string
  issuerUserId: string
  holderUserId: string
  kind: string
  powers: string[]
  scope: Record<string, string | string[]>
  monetaryLimitMinor: number | null
  currency: string | null
  sourceInstrument: string
  justification: string | null
  effectiveAt: string
  expiresAt: string
  supersedesId: string | null
}

const SCOPE_KEYS = ['unitIds', 'territoryIds', 'resourceIds', 'accountIds', 'classificationCeiling'] as const

function scopeTerms(scope: MandateScope | undefined): MandateApprovalTerms['scope'] {
  const out: MandateApprovalTerms['scope'] = {}
  for (const key of SCOPE_KEYS) {
    const value = scope?.[key]
    if (typeof value === 'string') out[key] = value
    else if (value && value.length > 0) out[key] = [...value].map((id) => id.toLowerCase()).sort()
  }
  return out
}

export function mandateApprovalTerms(i: {
  mandateId: string
  organizationId: string
  issuerUserId: string
  holderUserId: string
  kind: string
  powers: readonly string[]
  scope?: MandateScope
  monetaryLimitMinor?: number | null
  currency?: string | null
  sourceInstrument: string
  justification?: string | null
  effectiveAt: Date
  expiresAt: Date
  supersedesId?: string | null
}): MandateApprovalTerms {
  return {
    mandateId: i.mandateId.toLowerCase(),
    organizationId: i.organizationId.toLowerCase(),
    issuerUserId: i.issuerUserId,
    holderUserId: i.holderUserId,
    kind: i.kind,
    powers: [...new Set(i.powers)].sort(),
    scope: scopeTerms(i.scope),
    monetaryLimitMinor: i.monetaryLimitMinor ?? null,
    currency: i.currency ?? null,
    sourceInstrument: i.sourceInstrument,
    justification: i.justification || null,
    effectiveAt: i.effectiveAt.toISOString(),
    expiresAt: i.expiresAt.toISOString(),
    supersedesId: i.supersedesId?.toLowerCase() ?? null,
  }
}

const TERM_KEYS = ['mandateId', 'organizationId', 'issuerUserId', 'holderUserId', 'kind', 'powers', 'scope', 'monetaryLimitMinor', 'currency',
  'sourceInstrument', 'justification', 'effectiveAt', 'expiresAt', 'supersedesId'] as const

/** The one approval request id these terms produce. The key order is fixed here, not taken from the stored copy. */
export function approvalIdOfTerms(terms: MandateApprovalTerms): string {
  const scope = Object.fromEntries(SCOPE_KEYS.filter((key) => key in terms.scope).map((key) => [key, terms.scope[key]]))
  const canonical = JSON.stringify(['ue-mandate-approval-v1', ...TERM_KEYS.map((key) => (key === 'scope' ? scope : terms[key]))])
  const hex = createHash('sha256').update(canonical, 'utf8').digest('hex')
  // A version 8 (application-defined) UUID holding 122 bits of the digest.
  const variant = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** The subject types whose approval is about a mandate's terms. */
export const isMandateApproval = (subjectType: string): boolean => /^issuance:(?!delegation$|case_assignment$|recusal$)/.test(subjectType)

/**
 * The recorded terms of the given mandate approval requests, each only if it still produces the id of its request. A request whose terms are
 * not on record, or do not match, has no entry: nobody can be asked to approve it.
 */
export async function loadApprovalTerms(exec: SqlExecutor, organizationId: string, requestIds: readonly string[]): Promise<Map<string, MandateApprovalTerms>> {
  const found = new Map<string, MandateApprovalTerms>()
  if (requestIds.length === 0) return found
  // Every column of the requests is worked out first, as plain text and times. The audit record can then be narrowed to the one entry of each
  // request before its access rules are asked; compared with the request's own uuid, the rules ran once for every pair of request and entry.
  const { rows } = await exec.query<{ request_id: string; terms: MandateApprovalTerms | string | null }>(
    `WITH q AS MATERIALIZED (
       SELECT id::text AS id, created_at - interval '1 hour' AS opened_after, created_at + interval '1 hour' AS opened_before
         FROM public.ue_authority_approval_requests WHERE organization_id = $1::uuid AND id = ANY($2::uuid[]))
     SELECT q.id AS request_id, a.details -> 'terms' AS terms
       FROM q
       JOIN public.audit_logs a ON a.organization_id = $1::uuid AND a.created_at >= q.opened_after AND a.created_at <= q.opened_before
        AND a.action = 'authority.approval.open' AND a.resource_type = 'ue_authority_approval_requests' AND a.resource_id = q.id`,
    [organizationId, [...requestIds]],
  )
  for (const row of rows) {
    const terms = typeof row.terms === 'string' ? (JSON.parse(row.terms) as MandateApprovalTerms) : row.terms
    if (terms && approvalIdOfTerms(terms) === row.request_id) found.set(row.request_id, terms)
  }
  return found
}

/** An approver approves terms that are on record, or nothing. */
export async function requireRecordedTerms(exec: SqlExecutor, organizationId: string, requestId: string): Promise<void> {
  if (!(await loadApprovalTerms(exec, organizationId, [requestId])).has(requestId.toLowerCase()))
    throw new AuthorityStoreError('PRECONDITION', 'APPROVAL_TERMS_UNRECORDED: the terms of this mandate are not on record, so it cannot be approved; ask for a new request')
}
