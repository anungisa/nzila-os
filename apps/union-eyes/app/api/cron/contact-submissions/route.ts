/** Cron: delete public contact messages past their retention date and retry the copies to the CRM that failed. */
import { withApi } from '@/lib/api/framework';
import { settleContactMessages } from '@/lib/contact/submissions';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const POST = withApi(
  { auth: { cron: true }, openapi: { tags: ['Cron'], summary: 'Settle public contact messages: retention and CRM retry' } },
  async () => settleContactMessages(),
);
