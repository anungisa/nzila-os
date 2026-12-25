/**
 * Process Notifications Cron — the notification queue worker (C17).
 *
 * Sends the queued and deferred notifications whose instant has come (quiet-hours deferrals wait in the queue, never
 * dropped), then combines the due digest items into one delivery per member, channel and digest instant. Every database
 * step runs as the system role in its own short transaction; no transaction is open while a provider is called. The
 * delivery ledger keys make a rerun or an overlapping run send nothing twice.
 *
 * Capability: UE-CRON-PROCESS-NOTIFICATIONS.
 * Auth: `withApi({ auth: { cron: true } })` requires `x-cron-secret` or a `Bearer <CRON_SECRET_KEY>` header.
 */
import { NextResponse } from 'next/server';
import { withApi } from '@/lib/api/framework';
import { runNotificationQueue } from '@/lib/services/notification-service';

export const dynamic = 'force-dynamic';
export const maxDuration = 100;

export const POST = withApi(
  {
    auth: { cron: true },
    openapi: {
      tags: ['Cron'],
      summary: 'Send due queued, deferred and digest notifications',
    },
  },
  async () => NextResponse.json(await runNotificationQueue()),
);
