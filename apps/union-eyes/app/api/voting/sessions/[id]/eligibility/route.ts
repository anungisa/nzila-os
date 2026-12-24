/**
 * GET   /api/voting/sessions/[id]/eligibility — the voter list by state, with the reasons the snapshot recorded.
 * PATCH /api/voting/sessions/[id]/eligibility — decide a voter the snapshot left undecided or refused, on evidence (lib/voting/eligibility-resolution.ts).
 * POST  /api/voting/sessions/[id]/eligibility — take the draft session's eligibility snapshot from the membership facts at a
 * cut-off instant, by bargaining unit, under the rights policy adopted at that instant (lib/voting/eligibility-snapshot.ts).
 * Members whose determination needs review are listed as escalations and recorded undecided. Once per session; locked
 * when the session opens. The snapshot and its audit record commit together.
 */
import { withApi, z } from '@/lib/api/framework'
import { withRLSContext } from '@/lib/db/with-rls-context'
import { eligibilityResolutionInput, readVoterListIn, resolveVoterIn, VOTER_LIST_STATES } from '@/lib/voting/eligibility-resolution'
import { deriveEligibilitySnapshotIn, eligibilitySnapshotInput } from '@/lib/voting/eligibility-snapshot'

export const dynamic = 'force-dynamic'

const listQuery = z.object({ state: z.enum(VOTER_LIST_STATES).default('undecided'), page: z.coerce.number().int().min(1).max(400).default(1) })

export const GET = withApi(
  {
    auth: { required: true, minRole: 'officer' },
    openapi: { tags: ['Governance'], summary: 'Read a voting session voter list', description: 'Membership administrators only.' },
  },
  async ({ request, params, organizationId }) => {
    const { searchParams } = new URL(request.url)
    const query = listQuery.parse({ state: searchParams.get('state') ?? undefined, page: searchParams.get('page') ?? undefined })
    return withRLSContext({ organizationId: organizationId! }, (tx) => readVoterListIn(tx, organizationId!, params.id, query))
  },
)

export const PATCH = withApi(
  {
    auth: { required: true, minRole: 'officer' },
    body: eligibilityResolutionInput,
    openapi: { tags: ['Governance'], summary: 'Decide one voter on a draft session voter list', description: 'Membership administrators only. Draft sessions only; never one’s own entry.' },
  },
  async ({ params, body, organizationId, userId }) =>
    withRLSContext({ organizationId: organizationId! }, (tx) =>
      resolveVoterIn(tx, { organizationId: organizationId!, userId: userId! }, params.id, body)),
)

export const POST = withApi(
  {
    auth: { required: true, minRole: 'officer' },
    body: eligibilitySnapshotInput,
    openapi: { tags: ['Governance'], summary: 'Derive a voting session eligibility snapshot', description: 'Officer-level. Draft sessions only.' },
    successStatus: 201,
  },
  async ({ params, body, organizationId, userId }) =>
    withRLSContext({ organizationId: organizationId! }, (tx) =>
      deriveEligibilitySnapshotIn(tx, { organizationId: organizationId!, userId: userId! }, params.id, body)),
)
