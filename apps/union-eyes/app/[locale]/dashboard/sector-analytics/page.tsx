/**
 * Sector Analytics Page
 * The sectors, types and status of the organizations the platform serves, from the platform's own directory. Members, cases and agreements are
 * each organization's own content and are not read here (lib/queries/platform-stats.ts, issue #1118).
 *
 * @role platform_lead
 * @dashboard_path /dashboard/sector-analytics
 */

export const dynamic = 'force-dynamic';

import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { sql } from 'drizzle-orm';
import { readPlatformPage } from '@/lib/platform/platform-page';
import type { RLSTx } from '@/lib/db/with-rls-context';
import { getLocale, getTranslations } from 'next-intl/server';
import { TenantContentNotice } from '@/components/platform/tenant-content-notice';
import { UsageTelemetryNotice } from '@/components/platform/usage-telemetry-notice';

/* ── Types ── */
interface OrgRow {
  id: string;
  name: string;
  organizationType: string;
  sectors: string[];
  status: string;
  clcAffiliated: boolean;
  subscriptionTier: string | null;
  ticketCount: number;
}

interface SectorSummary {
  sector: string;
  orgCount: number;
}

interface Overview {
  totalOrgs: number;
  activeOrgs: number;
  sectorCount: number;
}

/* ── Data loaders ── */
async function loadOverview(tx: RLSTx): Promise<Overview> {
  const rows = Array.from(
    await tx.execute(sql`
      SELECT COUNT(*)::int as total_orgs,
        COUNT(*) FILTER (WHERE status = 'active')::int as active_orgs
      FROM organizations
      WHERE organization_type NOT IN ('platform', 'congress')
    `)
  );
  const r = rows[0] as Record<string, unknown>;
  // Get distinct sectors
  const sectorRows = Array.from(
    await tx.execute(sql`
      SELECT COUNT(DISTINCT s)::int as cnt
      FROM organizations, unnest(sectors) s
      WHERE organization_type NOT IN ('platform', 'congress')
    `)
  );
  const sc = sectorRows[0] as Record<string, unknown>;
  return {
    totalOrgs: Number(r.total_orgs),
    activeOrgs: Number(r.active_orgs),
    sectorCount: Number(sc.cnt),
  };
}

async function loadOrganizations(tx: RLSTx): Promise<OrgRow[]> {
  return Array.from(
    await tx.execute(sql`
      SELECT o.id, o.name, o.organization_type, o.sectors, o.status,
        COALESCE(o.clc_affiliated, false) as clc_affiliated,
        o.subscription_tier,
        COALESCE(st.ticket_count, 0)::int as ticket_count
      FROM organizations o
      LEFT JOIN (
        SELECT organization_id, COUNT(*)::int as ticket_count
        FROM support_tickets GROUP BY organization_id
      ) st ON st.organization_id = o.id
      WHERE o.organization_type NOT IN ('platform', 'congress')
      ORDER BY o.name
    `)
  ).map((r: Record<string, unknown>) => ({
    id: String(r.id),
    name: String(r.name),
    organizationType: String(r.organization_type),
    sectors: Array.isArray(r.sectors) ? (r.sectors as string[]) : [],
    status: String(r.status),
    clcAffiliated: Boolean(r.clc_affiliated),
    subscriptionTier: r.subscription_tier ? String(r.subscription_tier) : null,
    ticketCount: Number(r.ticket_count),
  }));
}

async function loadSectorBreakdown(tx: RLSTx): Promise<SectorSummary[]> {
  return Array.from(
    await tx.execute(sql`
      SELECT s as sector,
        COUNT(DISTINCT o.id)::int as org_count
      FROM organizations o, unnest(o.sectors) s
      WHERE o.organization_type NOT IN ('platform', 'congress')
      GROUP BY s
      ORDER BY org_count DESC, s
    `)
  ).map((r: Record<string, unknown>) => ({
    sector: String(r.sector),
    orgCount: Number(r.org_count),
  }));
}

/* ── Helpers ── */
function formatSector(s: string) {
  return s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

/* ── Page ── */
export default async function SectorAnalyticsPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const tx = await getTranslations('screens.sectorAnalyticsPage');
  const locale = await getLocale();
  const t = await getTranslations('sectorAnalyticsPage');
  const searchParams = await props.searchParams;
  const tab = typeof searchParams.tab === 'string' ? searchParams.tab : 'overview';

  const [overview, orgs, sectors] = await readPlatformPage({ name: 'sector_analytics', capability: 'platform.stats.read', locale }, (tx) =>
    Promise.all([
      loadOverview(tx),
      loadOrganizations(tx),
      loadSectorBreakdown(tx),
    ])
  );

  const tabs = ['overview', 'sectors', 'organizations'] as const;
  const tabLabels: Record<string, string> = {
    overview: t('tabs.overview'),
    sectors: t('tabs.sectors'),
    organizations: t('tabs.organizations'),
  };

  return (
    <div className="container mx-auto p-6 space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">{t('title')}</h1>
        <p className="text-muted-foreground mt-1">
          {t('subtitle')}
        </p>
      </div>
      <TenantContentNotice />

      {/* Tabs */}
      <div className="flex gap-2 border-b pb-2">
        {tabs.map(t => (
          <Link
            key={t}
            href={`?tab=${t}`}
            className={`px-3 py-1.5 text-sm rounded-md transition-colors ${
              tab === t ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'
            }`}
          >
            {tabLabels[t]}
          </Link>
        ))}
      </div>

      {/* ── Overview Tab ── */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">{t('overview.activeSectorsTitle')}</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{overview.sectorCount}</div>
                <p className="text-xs text-muted-foreground">{t('overview.organizationsTotal', { count: overview.totalOrgs })}</p>
              </CardContent>
            </Card>

          </div>

          {/* Sector cards */}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {sectors.length > 0 ? sectors.map(s => (
              <Card key={s.sector}>
                <CardHeader>
                  <CardTitle className="text-lg">{formatSector(s.sector)}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">{t('labels.organizations')}</span>
                    <span className="font-medium">{s.orgCount}</span>
                  </div>
                </CardContent>
              </Card>
            )) : (
              <div className="col-span-3 border rounded-lg p-8 text-center">
                <p className="text-muted-foreground">{t('empty.overview')}</p>
              </div>
            )}
          </div>

        </div>
      )}

      {/* ── Sectors Tab ── */}
      {tab === 'sectors' && (
        <div className="space-y-4">
          {sectors.length > 0 ? sectors.map(s => {
            const sectorOrgs = orgs.filter(o => o.sectors.includes(s.sector));
            return (
              <Card key={s.sector}>
                <CardHeader>
                  <CardTitle className="text-lg">{formatSector(s.sector)}</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="mb-4 text-sm text-muted-foreground">
                    {t('labels.organizations')}: <span className="font-medium text-foreground">{s.orgCount}</span>
                  </p>
                  {sectorOrgs.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b text-left">
                            <th className="pb-2 font-medium">{t('table.organization')}</th>
                            <th className="pb-2 font-medium">{t('table.type')}</th>
                            <th className="pb-2 font-medium">{tx('clc')}</th>
                            <th className="pb-2 font-medium">{t('table.tickets')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sectorOrgs.map(o => (
                            <tr key={o.id} className="border-b last:border-0">
                              <td className="py-2 font-medium">{o.name}</td>
                              <td className="py-2">
                                <Badge variant="outline">{o.organizationType}</Badge>
                              </td>
                              <td className="py-2">{o.clcAffiliated ? '✓' : '—'}</td>
                              <td className="py-2">{o.ticketCount}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          }) : (
            <Card>
              <CardContent className="py-8 text-center">
                <p className="text-muted-foreground">{t('empty.sectors')}</p>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* ── Organizations Tab ── */}
      {tab === 'organizations' && (
        <div className="space-y-4">
        <UsageTelemetryNotice />
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{t('organizationsTab.title')}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left">
                    <th className="pb-2 font-medium">{t('table.organization')}</th>
                    <th className="pb-2 font-medium">{t('table.type')}</th>
                    <th className="pb-2 font-medium">{t('table.sectors')}</th>
                    <th className="pb-2 font-medium">{t('table.status')}</th>
                    <th className="pb-2 font-medium">{tx('clc')}</th>
                    <th className="pb-2 font-medium">{t('table.tickets')}</th>
                  </tr>
                </thead>
                <tbody>
                  {orgs.map(o => (
                    <tr key={o.id} className="border-b last:border-0">
                      <td className="py-2 font-medium">{o.name}</td>
                      <td className="py-2">
                        <Badge variant="outline">{o.organizationType}</Badge>
                      </td>
                      <td className="py-2">
                        {o.sectors.length > 0
                          ? o.sectors.map(s => formatSector(s)).join(', ')
                          : <span className="text-muted-foreground">{t('empty.none')}</span>}
                      </td>
                      <td className="py-2">
                        <Badge variant={o.status === 'active' ? 'default' : 'secondary'}>{o.status}</Badge>
                      </td>
                      <td className="py-2">{o.clcAffiliated ? '✓' : '—'}</td>
                      <td className="py-2">{o.ticketCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
        </div>
      )}

    </div>
  );
}
