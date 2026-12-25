/**
 * GET /api/admin/contact-messages — the messages visitors sent through the public contact form, newest first.
 *
 * They are personal data of people outside every organization, so only the platform staff who follow up with prospective
 * organizations read them, and each reading is recorded.
 */
import { z } from 'zod';
import { withApi } from '@/lib/api/framework';
import { listContactMessages } from '@/lib/contact/submissions';
import { requirePlatformStaffAuthority } from '@/lib/platform/platform-staff';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 50;

export const GET = withApi(
  {
    auth: { required: true, minRole: 'platform_lead' },
    rlsOrgContext: false,
    query: z.object({ beforeAt: z.string().datetime({ offset: true }).optional(), beforeId: z.string().uuid().optional() })
      .refine((query) => (query.beforeAt === undefined) === (query.beforeId === undefined), 'beforeAt and beforeId go together'),
    openapi: { tags: ['Admin'], summary: 'List public contact messages' },
  },
  async ({ query, userId, organizationId }) => {
    await requirePlatformStaffAuthority({ userId, organizationId }, 'platform.pilot.manage');
    return listContactMessages({
      limit: PAGE_SIZE,
      before: query.beforeAt && query.beforeId ? { receivedAt: new Date(query.beforeAt), id: query.beforeId } : undefined,
    });
  },
);
