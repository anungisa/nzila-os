/**
 * Analytics Admin Dashboard
 * For Data Analytics Manager & Data Analysts - Platform-wide analytics
 *
 * The organizations the platform serves are read from its own directory. Members, cases and agreements are each organization's own content and are not
 * read here, not even as totals (lib/queries/platform-stats.ts, issue #1118). Usage telemetry (page views, sign-ins, feature adoption) is not collected, so the page says so
 * instead of reading relations that do not exist (capability UE-PLATFORM-USAGE-TELEMETRY, lib/reality/capability-registry.ts).
 *
 * @role data_analytics_manager, data_analyst
 * @dashboard_path /dashboard/analytics-admin
 */

export const dynamic = 'force-dynamic';

import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { hasMinRole } from '@/lib/api-auth-guard';
import { Building2, FileText } from 'lucide-react';
import { sql } from 'drizzle-orm';
import { readPlatformPage } from '@/lib/platform/platform-page';
import type { RLSTx } from '@/lib/db/with-rls-context';
import { getLocale, getTranslations } from 'next-intl/server';
import { TenantContentNotice } from '@/components/platform/tenant-content-notice';
import { UsageTelemetryNotice } from '@/components/platform/usage-telemetry-notice';

/* ─── types ─── */
interface OrgInsight {
  id: string;
  name: string;
  slug: string;
  organization_type: string;
  status: string;
}

interface AnalyticsStats {
  total_organizations: number;
  active_organizations: number;
}

const TABS = ['overview', 'organizations'] as const;

/* ─── data loaders ─── */
async function loadStats(tx: RLSTx): Promise<AnalyticsStats> {
  const result = await tx.execute(sql`
    SELECT COUNT(*)::int AS total_organizations, COUNT(*) FILTER (WHERE status = 'active')::int AS active_organizations
    FROM organizations
    WHERE organization_type <> 'platform'
  `);
  const r = Array.from(result)[0] as Record<string, unknown>;
  return {
    total_organizations: Number(r.total_organizations),
    active_organizations: Number(r.active_organizations),
  };
}

async function loadOrgInsights(tx: RLSTx): Promise<OrgInsight[]> {
  const result = await tx.execute(sql`
    SELECT o.id, o.name, o.slug, o.organization_type, o.status
    FROM organizations o
    WHERE o.organization_type <> 'platform'
    ORDER BY o.name
  `);
  return Array.from(result).map((r: Record<string, unknown>) => ({
    id: String(r.id),
    name: String(r.name),
    slug: String(r.slug),
    organization_type: String(r.organization_type),
    status: String(r.status),
  }));
}

function formatCount(value: number, locale: string) {
  return new Intl.NumberFormat(locale).format(value);
}

/* ─── page ─── */
export default async function AnalyticsAdminDashboard({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const locale = await getLocale();
  const t = await getTranslations('analyticsAdminPage');
  const hasAccess = await hasMinRole('data_analyst');
  if (!hasAccess) redirect(`/${locale}/dashboard`);

  const params = await searchParams;
  const activeTab = TABS.find((tab) => tab === params.tab) ?? 'overview';

  const [stats, orgInsights] = await readPlatformPage({ name: 'analytics_admin', capability: 'platform.stats.read', locale }, (tx) =>
    Promise.all([loadStats(tx), loadOrgInsights(tx)])
  );

  return (
    <div className="container mx-auto p-6 space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">{t('title')}</h1>
        <p className="text-muted-foreground mt-1">
          {t('subtitle')}
        </p>
      </div>
      <TenantContentNotice />

      <Tabs defaultValue={activeTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="overview" asChild>
            <Link href="?tab=overview">{t('tabs.overview')}</Link>
          </TabsTrigger>
          <TabsTrigger value="organizations" asChild>
            <Link href="?tab=organizations">{t('tabs.organizations')}</Link>
          </TabsTrigger>
        </TabsList>

        {/* ── Overview ── */}
        <TabsContent value="overview" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileText className="h-5 w-5" />
                {t('platformSummary.title')}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-2 text-center">
                <div>
                  <div className="text-2xl font-bold">{formatCount(stats.total_organizations, locale)}</div>
                  <div className="text-xs text-muted-foreground">{t('platformSummary.organizations')}</div>
                </div>
                <div>
                  <div className="text-2xl font-bold">{formatCount(stats.active_organizations, locale)}</div>
                  <div className="text-xs text-muted-foreground">{t('platformSummary.activeOrganizations')}</div>
                </div>
              </div>
            </CardContent>
          </Card>

          <UsageTelemetryNotice />
        </TabsContent>

        {/* ── Organizations ── */}
        <TabsContent value="organizations" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Building2 className="h-5 w-5" />
                {t('organizations.title')}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left">
                      <th className="pb-2 font-medium">{t('organizations.table.organization')}</th>
                      <th className="pb-2 font-medium">{t('organizations.table.type')}</th>
                      <th className="pb-2 font-medium">{t('organizations.table.status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orgInsights.map((org) => (
                      <tr key={org.id} className="border-b last:border-0">
                        <td className="py-3">
                          <div className="font-medium">{org.name}</div>
                          <div className="text-xs text-muted-foreground">{org.slug}</div>
                        </td>
                        <td className="py-3">
                          <span className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium bg-secondary text-secondary-foreground capitalize">
                            {org.organization_type}
                          </span>
                        </td>
                        <td className="py-3 capitalize">{org.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <UsageTelemetryNotice />
        </TabsContent>
      </Tabs>
    </div>
  );
}
