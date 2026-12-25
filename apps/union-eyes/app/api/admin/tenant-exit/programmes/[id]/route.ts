import { refusalCodeOf } from '@/lib/api/db-client-errors';
import { PortabilityAdmissionError } from '@/lib/tenant-exit/portability-admission';
import { captureInstitutionBatch } from '@/lib/tenant-exit/institution-capture';
import { captureTenantExitBatch, ClassifiedCaptureError } from '@/lib/tenant-exit/classified-capture';
/**
 * API Route: one governed tenant exit programme (OPS-07)
 * GET  /api/admin/tenant-exit/programmes/[id]   the programme and its post-exit verification (parts decrypted and re-digested,
 *                                               residual tenant-plane access and live holds re-read now)
 * POST /api/admin/tenant-exit/programmes/[id]   authorize | export | deliver | cancel. revoke_access returns a conflict
 *                                               until operator-level exit verification is available.
 */
import { withApi, ApiError, zUUID } from '@/lib/api/framework';
import { db } from '@/db/db';
import type { RLSTx } from '@/lib/db/with-rls-context';
import { readBlobBounded } from '@/lib/blob-client';
import { OrganizationExportError } from '@/lib/tenant-exit/organization-export';
import { inspectDecisionProofExitInventory } from '@/lib/audit/decision-proof-registry-runtime';
import {
  authorizeTenantExit, cancelTenantExit, deliverTenantExit, exportTenantExit, readTenantExit, revokeTenantExitAccess,
  tenantExitActionInput, TenantExitError, verifyTenantExit,
} from '@/lib/tenant-exit/programme';

export const dynamic = 'force-dynamic';

const id = (params: Record<string, string | undefined>) => {
  if (!params.id || !zUUID.safeParse(params.id).success) throw ApiError.badRequest('Programme ID must be a UUID');
  return params.id;
};

function refusal(error: unknown): never {
  if (error instanceof PortabilityAdmissionError) throw ApiError.conflict(error.code);
  const refused = refusalCodeOf(error, /^EXIT_[A-Z_]{1,110}$/);
  if (refused) throw ApiError.conflict(refused);
  if (error instanceof ClassifiedCaptureError) throw ApiError.conflict(error.code);
  if (error instanceof TenantExitError) {
    if (error.code === 'not_found') throw ApiError.notFound('Tenant exit not found');
    throw ApiError.conflict(error.code);
  }
  if (error instanceof OrganizationExportError) {
    if (error.code === 'export_classification_unavailable') throw ApiError.capabilityUnavailable(error.code);
    throw ApiError.conflict(error.code);
  }
  throw error;
}

export const GET = withApi(
  { rlsOrgContext: true, auth: { minRole: 'admin' }, openapi: { tags: ['Admin', 'Tenant exit'], summary: 'Read and verify a tenant exit' } },
  async ({ params, organizationId, userId }) => {
    if (!organizationId || !userId) throw ApiError.badRequest('Organization context required');
    const tx = db as unknown as RLSTx;
    const actor = { organizationId, userId };
    try {
      const programmeId = id(params);
      const programme = await readTenantExit(tx, actor, programmeId);
      const verification = await verifyTenantExit(tx, actor, programmeId);
      const decisionProofs = await inspectDecisionProofExitInventory(organizationId);
      return { programme, verification: { ...verification, decisionProofs } };
    } catch (error) { refusal(error); }
  },
);

export const POST = withApi(
  {
    rlsOrgContext: true,
    auth: { minRole: 'admin' },
    body: tenantExitActionInput,
    openapi: { tags: ['Admin', 'Tenant exit'], summary: 'Take the next step of a tenant exit' },
  },
  async ({ params, body, organizationId, userId }) => {
    if (!organizationId || !userId) throw ApiError.badRequest('Organization context required');
    const tx = db as unknown as RLSTx;
    const actor = { organizationId, userId };
    const programmeId = id(params);
    try {
      switch (body.action) {
        case 'authorize': return await authorizeTenantExit(tx, actor, programmeId);
        case 'capture_institution': return await captureInstitutionBatch(tx, actor, programmeId, { maxParts: body.maxParts });
        case 'capture_classified': return await captureTenantExitBatch(tx, actor, programmeId, { maxParts: body.maxParts });
        case 'export': return await exportTenantExit(tx, actor, programmeId, {
          readAttachment: (container, path, maxBytes) => readBlobBounded(path, maxBytes, container ?? undefined),
        });
        case 'deliver': return await deliverTenantExit(tx, actor, programmeId, body);
        case 'revoke_access': return await revokeTenantExitAccess(tx, actor, programmeId);
        case 'cancel': return await cancelTenantExit(tx, actor, programmeId, body);
      }
    } catch (error) { refusal(error); }
  },
);
