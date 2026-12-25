/**
 * GET /api/governance/bylaws
 * Canonical bylaws feed for the governance dashboard.
 *
 * Sourced from the knowledge base using governance/bylaws document types. A published exit interview is stored as a guide: it is
 * somebody's own account, never a by-law, so it is not listed here at any level. A by-law read from a stored document follows that document:
 * it is listed for whoever may read it.
 */
import { withApi } from '@/lib/api/framework';
import { db } from '@/db/db';
import { knowledgeBase } from '@/db/schema';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { governedSourceCondition } from '@/lib/ai/knowledge-source-governance';
import { boundToRestrictedSource } from '@/lib/knowledge-transfer/governance/kb-visibility';
import { decideRetrievedKnowledge } from '@/lib/ai/retrieval-authorization';

export const dynamic = 'force-dynamic';

const BYLAW_TYPES = ['union_policy', 'guide'] as const;

export const GET = withApi(
  {
    rlsOrgContext: true,
    auth: { required: true, minRole: 'steward' },
    openapi: { tags: ['Governance'], summary: 'List governance bylaws' },
  },
  async ({ organizationId, userId }) => {
    const listed = await db
      .select({
        id: knowledgeBase.id,
        title: knowledgeBase.title,
        content: knowledgeBase.content,
        summary: knowledgeBase.summary,
        version: knowledgeBase.version,
        effectiveDate: knowledgeBase.effectiveDate,
        createdAt: knowledgeBase.createdAt,
        organizationId: knowledgeBase.organizationId,
        sourceType: knowledgeBase.sourceType,
        sourceId: knowledgeBase.sourceId,
        restricted: boundToRestrictedSource,
      })
      .from(knowledgeBase)
      .where(
        and(
          eq(knowledgeBase.organizationId, organizationId!),
          eq(knowledgeBase.isActive, true),
          inArray(knowledgeBase.documentType, BYLAW_TYPES),
          sql`${knowledgeBase.sourceType} IS DISTINCT FROM 'exit_interview'`,
          governedSourceCondition(),
        ),
      )
      .orderBy(desc(knowledgeBase.effectiveDate), desc(knowledgeBase.createdAt))
      .limit(200);
    const bound = listed.filter((row) => row.restricted);
    const decided = bound.length && userId ? await decideRetrievedKnowledge({ organizationId: organizationId!, userId, candidates: bound }) : [];
    const readable = new Set(decided.filter((decision) => decision.allowed).map((decision) => decision.item.id));
    const rows = listed.filter((row) => !row.restricted || readable.has(row.id));

    return rows.map((row, index) => ({
      id: row.id,
      article: `Article ${index + 1}`,
      title: row.title,
      content: row.content ?? row.summary ?? '',
      lastUpdated: (row.effectiveDate ?? row.createdAt)?.toISOString?.() ?? '',
      version: row.version ?? 1,
      status: 'active' as const,
    }));
  },
);
