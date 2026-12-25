/**
 * POST /api/correspondence/[id]/sign — Affix the signer's stored signature
 */

import { z } from "zod";
import { withApi } from "@/lib/api/with-api";
import { ApiError } from "@/lib/api/errors";
import {
  getCorrespondenceById,
  signCorrespondence,
} from "@/lib/services/correspondence-service";
import { requireSignatureOnRecord } from "@/lib/correspondence/signer-identity";
import { trustedClientAddress } from "@nzila/platform-auth/client-address";

const signSchema = z.object({
  signatureId: z.guid(),
});

export const POST = withApi(
  {
    rlsOrgContext: true,
    auth: { required: true, minRole: "officer" },
    body: signSchema,
    openapi: { tags: ["Correspondence"], summary: "Sign correspondence" },
  },
  async ({ params, organizationId, userId, body, user, request }) => {
    const id = params?.id as string;
    if (!id) throw ApiError.badRequest("Missing correspondence ID");

    const existing = await getCorrespondenceById(id);
    if (!existing || existing.organizationId !== organizationId) {
      throw ApiError.notFound("Correspondence");
    }

    await requireSignatureOnRecord({ organizationId, userId: userId!, role: user?.role }, body.signatureId);

    const updated = await signCorrespondence(id, {
      signatureId: body.signatureId,
      actorUserId: userId!,
      actorName: user?.name ?? undefined,
      actorRole: user?.role ?? undefined,
      ipAddress: trustedClientAddress(request.headers) ?? undefined,
      userAgent: request.headers.get("user-agent") ?? undefined,
    });

    return { data: updated };
  },
);
