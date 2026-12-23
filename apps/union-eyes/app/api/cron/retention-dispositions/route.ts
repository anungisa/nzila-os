/**
 * Cron: run the retention plans organizations have adopted, inside their approved windows.
 * Every disposal is admitted, audited and receipted by the database routine; a refused or unconfirmed run is a failed job.
 */
import { withApi } from '@/lib/api/framework';
import { jobResponse } from '@/lib/operations/job-result';
import { dispatchAdoptedRetentionPlans } from '@/lib/retention/scheduled-retention-dispatch';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const POST = withApi(
  { auth: { cron: true }, openapi: { tags: ['Cron'], summary: 'Run adopted retention plans inside their approved windows' } },
  async () => {
    const { attempted, recorded, failures, ...details } = await dispatchAdoptedRetentionPlans();
    return jobResponse({ job: 'retention-dispositions', attempted, succeeded: recorded, failures, details });
  },
);
