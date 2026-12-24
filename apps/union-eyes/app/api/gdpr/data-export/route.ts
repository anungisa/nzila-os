/**
 * GDPR Data Export API (Article 15)
 * POST /api/gdpr/data-export - Not available; personal data is requested through /api/privacy/dsar
 * GET /api/gdpr/data-export - Download exported data
 */

import { NextResponse } from "next/server";
import { withApi } from '@/lib/api/framework';
import { ApiError } from '@/lib/api/errors';
import { withRLSContext } from '@/lib/db/with-rls-context';
import { GdprRequestManager } from "@/lib/gdpr/consent-manager";
import { logger } from "@/lib/logger";
import fs from "fs";
import path from "path";

import {
  ErrorCode,
  standardErrorResponse,
  standardSuccessResponse,
} from '@/lib/api/standardized-responses';

/**
 * Request data export: not available here. Nothing in this deployment processes such a request, so none is recorded, notified or
 * given a deadline. A person's own data is requested, exported and answered through the privacy requests (POST /api/privacy/dsar).
 */
export const POST = withApi(
  {
    auth: { required: true },
    openapi: { tags: ['GDPR'], summary: 'Request a data export: NOT_IMPLEMENTED; use the privacy requests' },
  },
  () => {
    throw ApiError.notImplemented('This export is not available. Ask for a copy of your personal data from the Privacy page (POST /api/privacy/dsar).');
  },
);

/** What each state of an earlier request means; only a completed one has a file. */
const EXPORT_STATUS_WORDS: Record<string, string> = {
  pending: 'This export request has not been processed. Ask for your data from the Privacy page.',
  in_progress: 'This export request was not completed. Ask for your data from the Privacy page.',
  rejected: 'This export request was rejected; no export was produced. Ask for your data from the Privacy page.',
  cancelled: 'This export request was cancelled; no export was produced.',
};

/**
 * Download exported data
 */
// The request is read in the caller's own organization (the one the wrapper resolved); a client-supplied organization may only repeat it.
export const GET = withApi(
  {
    auth: { required: true },
    openapi: { tags: ['GDPR'], summary: 'Download a completed personal data export' },
  },
  async ({ request, userId: actor, organizationId: activeOrganizationId }) => {
  try {
    const userId = actor!;
    const organizationId = activeOrganizationId!;
    const { searchParams } = new URL(request.url);
    const requestId = searchParams.get("requestId");
    const organizationIdFromQuery = searchParams.get("organizationId") ?? searchParams.get("orgId") ?? searchParams.get("organization_id") ?? searchParams.get("org_id");

    if (!requestId) {
      return standardErrorResponse(
      ErrorCode.MISSING_REQUIRED_FIELD,
      'Request ID required'
    );
    }
    if (organizationIdFromQuery && organizationIdFromQuery !== organizationId) {
      return NextResponse.json({ error: 'Forbidden: organization does not match the active organization' }, { status: 403 });
    }

    // Get request status
    const requests = await withRLSContext({ organizationId }, () => GdprRequestManager.getUserRequests(userId, organizationId));
    const gdprRequest = requests.find((r) => r.id === requestId);

    if (!gdprRequest) {
      return standardErrorResponse(
      ErrorCode.RESOURCE_NOT_FOUND,
      'Request not found'
    );
    }

    if (gdprRequest.status !== "completed") {
      return standardSuccessResponse(
      { status: gdprRequest.status, message: EXPORT_STATUS_WORDS[gdprRequest.status] ?? EXPORT_STATUS_WORDS.pending }
    );
    }

    const responseData = gdprRequest.responseData as Record<string, unknown>;
    const fileName = responseData?.fileName as string | undefined;
    const expiresAt = responseData?.expiresAt ? new Date(responseData.expiresAt as string | number) : null;

    if (expiresAt && expiresAt.getTime() < Date.now()) {
      return NextResponse.json(
        { error: "Export link has expired" },
        { status: 410 }
      );
    }

    if (!fileName) {
      return NextResponse.json(
        { error: "Export file not available" },
        { status: 404 }
      );
    }

    if (!process.env.REPORTS_DIR) {
      return standardErrorResponse(ErrorCode.INTERNAL_ERROR, 'REPORTS_DIR is not configured');
    }
    const reportsDir = process.env.REPORTS_DIR;
    // Sanitize fileName to prevent path traversal
    const sanitizedFileName = path.basename(fileName);
    const filePath = path.join(reportsDir, sanitizedFileName);
    // Verify the resolved path stays within the reports directory
    const resolvedReportsDir = path.resolve(reportsDir);
    const resolvedFilePath = path.resolve(filePath);
    if (!resolvedFilePath.startsWith(resolvedReportsDir + path.sep)) {
      return standardErrorResponse(
        ErrorCode.VALIDATION_ERROR,
        'Invalid file path'
      );
    }

    const stat = await fs.promises.stat(filePath).catch(() => null);
    if (!stat) {
      return standardErrorResponse(
      ErrorCode.RESOURCE_NOT_FOUND,
      'Export file not found'
    );
    }

    const requestDetails = gdprRequest.requestDetails as Record<string, unknown> | null;
    const format = (requestDetails?.preferredFormat as string) || "json";
    const contentType = format === "csv"
      ? "text/csv"
      : format === "xml"
      ? "application/xml"
      : "application/json";

    const stream = fs.createReadStream(filePath);

    return new NextResponse(stream as any as ReadableStream, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(sanitizedFileName)}`,
        "Content-Length": stat.size.toString(),
      },
    });
  } catch (error) {
    logger.error('Data export request error', error as Error);
    return standardErrorResponse(
      ErrorCode.INTERNAL_ERROR,
      'Failed to download data export',
      error
    );
  }
  },
);

