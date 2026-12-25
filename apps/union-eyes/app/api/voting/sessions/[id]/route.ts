import { votingSessionTitleSchema } from '@/lib/voting/session-input';
/**
 * Single voting session route
 * GET   /api/voting/sessions/[id] — get session with options
 * PATCH /api/voting/sessions/[id] — update session
 * DELETE /api/voting/sessions/[id] — delete session
 */
import { withApi, z } from '@/lib/api/framework';
import { ApiError } from '@/lib/api/errors';
import {
  getVotingSessionById,
  updateVotingSession,
  deleteVotingSession,
} from '@/lib/services/voting-service';
import { buildUnionEvidencePack } from '@/lib/evidence';
import { settleUnionEvidencePack } from '@/lib/evidence-settlement';
import { logger } from '@/lib/logger';
import { withRLSContext } from '@/lib/db/with-rls-context';
import { persistAtomicAudit } from '@/lib/audit/atomic-audit';
import { requireSessionChange } from '@/lib/voting/session-change';
import { checkSessionDeletion } from '@/lib/voting/session-lifecycle';
import { sessionView } from '@/lib/voting/session-view';

export const dynamic = 'force-dynamic';

// A session outside the caller's organization is indistinguishable from a
// missing one, so cross-union callers cannot probe for session ids.
async function getOwnedSession(id: string, organizationId: string | null, includeOptions = false) {
  const session = await getVotingSessionById(id, includeOptions);
  if (!session || !organizationId || session.organizationId !== organizationId) {
    throw ApiError.notFound('Voting session');
  }
  return session;
}

export const GET = withApi(
  {
    rlsOrgContext: true,
    auth: { required: true, minRole: 'member' },
    openapi: {
      tags: ['Governance'],
      summary: 'Get voting session',
      description: 'Returns a single voting session with its options.',
    },
  },
  async ({ params, organizationId }) => {
    const session = await getOwnedSession(params.id, organizationId, true);
    return sessionView(session);
  }
);

export const PATCH = withApi(
  {
    auth: { required: true, minRole: 'steward' },
    body: z.object({
      title: votingSessionTitleSchema.optional(),
      description: z.string().max(5000).optional(),
      status: z.enum(['draft', 'active', 'paused', 'closed', 'cancelled']).optional(),
      startTime: z.string().datetime().optional(),
      endTime: z.string().datetime().optional(),
    }),
    openapi: {
      tags: ['Governance'],
      summary: 'Update voting session',
      description: 'Update a voting session. Requires steward role. Opened sessions cannot change terms or reopen once closed.',
    },
  },
  async ({ params, body, organizationId, userId }) => {
    const updated = await withRLSContext({ organizationId: organizationId! }, async (tx) => {
      const session = await getOwnedSession(params.id, organizationId);
      await requireSessionChange(tx, session, body);
      const row = await updateVotingSession(params.id, organizationId!, {
        ...body,
        startTime: body.startTime ? new Date(body.startTime) : undefined,
        endTime: body.endTime ? new Date(body.endTime) : undefined,
      });
      if (!row) throw ApiError.notFound('Voting session');
      await persistAtomicAudit(tx, {
        organizationId: organizationId!,
        userId: userId!,
        action: 'voting_session.update',
        resourceType: 'voting_sessions',
        resourceId: params.id,
        details: { fields: Object.keys(body), from: session.status, to: row.status },
      });
      return row;
    });

    await settleUnionEvidencePack(buildUnionEvidencePack({
      actionType: 'VOTING_SESSION_UPDATED',
      orgId: organizationId!,
      actorId: userId!,
      artifacts: [{ type: 'voting_session', data: { sessionId: params.id, changes: body } }],
    }), 'VOTING_SESSION_UPDATED');

    return sessionView(updated);
  }
);

export const DELETE = withApi(
  {
    auth: { required: true, minRole: 'steward' },
    openapi: {
      tags: ['Governance'],
      summary: 'Delete voting session',
      description: 'Delete a draft voting session with no ballots. Requires steward role.',
    },
  },
  async ({ params, organizationId, userId }) => {
    await withRLSContext({ organizationId: organizationId! }, async (tx) => {
      const session = await getOwnedSession(params.id, organizationId, true);
      const decision = checkSessionDeletion(session.status, session.voteCount ?? 0);
      if (!decision.ok) throw ApiError.conflict(decision.message, { code: decision.code });
      await deleteVotingSession(params.id, organizationId!);
      await persistAtomicAudit(tx, {
        organizationId: organizationId!,
        userId: userId!,
        action: 'voting_session.delete',
        resourceType: 'voting_sessions',
        resourceId: params.id,
        details: { status: session.status },
      });
    });

    await settleUnionEvidencePack(buildUnionEvidencePack({
      actionType: 'VOTING_SESSION_DELETED',
      orgId: organizationId!,
      actorId: userId!,
      artifacts: [{ type: 'voting_session', data: { sessionId: params.id } }],
    }), 'VOTING_SESSION_DELETED');

    return { deleted: true };
  }
);
