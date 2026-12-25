import { and, eq, not, or, sql, type SQL } from 'drizzle-orm';
import { knowledgeBase } from '@/db/schema';
import { governedSourceCondition } from '@/lib/ai/knowledge-source-governance';

/**
 * Which knowledge-base rows an organization may read. Its own rows are its own. A parent organization's row is visible only when that
 * row is public or names the reading organization in its allowed list: the access columns of the table decide, so a row the parent kept
 * private is not served to its children just because the parent is in the lookup.
 */
export function knowledgeBaseOrganizationCondition(orgId: string, parentId: string | undefined): SQL {
  const own = eq(knowledgeBase.organizationId, orgId);
  if (!parentId) return own;
  return or(own, knowledgeBaseParentSharedCondition(orgId, parentId))!;
}

/**
 * A row made from a case or from a stored document follows its source: its text is released only on that source's own decision
 * (lib/ai/retrieval-authorization.ts), never because the reader belongs to the organization. The general library therefore does not hold it.
 */
export const boundToRestrictedSource: SQL<boolean> = sql<boolean>`(lower(btrim(coalesce(${knowledgeBase.sourceType}, ''))) IN ('case', 'grievance', 'document', 'ai_ingest'))`;

/**
 * The parent's governed rows (licensed and not revoked) that were shared with the organization, and only those: public, or naming the organization in the allowed list. A row made from
 * an exit interview, a case or a stored document is never one of them: it stays with the organization that owns its source.
 *
 * Row-level security shows a tenant only its own organization's rows, so a child reads these through a gated system read (the knowledge suite
 * entitlement and the hierarchy's own record of the parent), not in its tenant transaction.
 */
export function knowledgeBaseParentSharedCondition(orgId: string, parentId: string): SQL {
  return and(
    eq(knowledgeBase.organizationId, parentId),
    or(eq(knowledgeBase.isPublic, true), sql`${knowledgeBase.allowedOrganizations} @> ${JSON.stringify([orgId])}::jsonb`),
    sql`coalesce(${knowledgeBase.sourceType}, '') <> 'exit_interview'`,
    not(boundToRestrictedSource),
    governedSourceCondition(),
  )!;
}

