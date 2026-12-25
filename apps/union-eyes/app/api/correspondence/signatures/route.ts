/**
 * GET  /api/correspondence/signatures — Get current user's signatures
 * POST /api/correspondence/signatures — Save a new signature
 */

import { z } from "zod";
import { withApi } from "@/lib/api/with-api";
import { ApiError } from "@/lib/api/errors";
import { readSignerIdentity, SIGNER_NOT_ON_RECORD, statesTheRecord } from "@/lib/correspondence/signer-identity";
import {
  saveUserSignature,
  getUserSignatures,
} from "@/lib/services/correspondence-service";

const saveSignatureSchema = z.object({
  displayName: z.string().min(1).max(255),
  displayTitle: z.string().max(255).optional(),
  source: z.enum(["drawn", "uploaded", "typed"]),
  imageUrl: z.string().url(),
  imageHash: z.string().length(64),
});

export const GET = withApi(
  {
    rlsOrgContext: true,
    auth: { required: true, minRole: "officer" },
    openapi: { tags: ["Correspondence"], summary: "Get user signatures" },
  },
  async ({ organizationId, userId, user }) => {
    const signatures = await getUserSignatures(userId!, organizationId!);
    const signer = await readSignerIdentity({ organizationId: organizationId!, userId: userId!, role: user?.role });
    // A signature whose name or title is no longer on record cannot sign, so it is not offered.
    return { data: signatures.map((signature) => ({ ...signature, matchesRecord: statesTheRecord(signer, signature) })), signer };
  },
);

export const POST = withApi(
  {
    auth: { required: true, minRole: "officer" },
    body: saveSignatureSchema,
    openapi: { tags: ["Correspondence"], summary: "Save new signature" },
  },
  async ({ organizationId, userId, body, user }) => {
    const signer = await readSignerIdentity({ organizationId: organizationId!, userId: userId!, role: user?.role });
    if (!statesTheRecord(signer, body)) throw ApiError.badRequest(SIGNER_NOT_ON_RECORD);

    const created = await saveUserSignature({
      organizationId: organizationId!,
      userId: userId!,
      displayName: body.displayName,
      displayTitle: body.displayTitle,
      source: body.source,
      imageUrl: body.imageUrl,
      imageHash: body.imageHash,
    });

    return { data: created };
  },
);
