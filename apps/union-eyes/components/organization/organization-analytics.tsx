/**
 * Organization Analytics Dashboard Component
 * Shows an organization's member and claims figures
 *
 * Reads GET /api/organizations/{id}/analytics, which answers plain JSON { data: analytics }. Every member and claims figure can be null: the route
 * withholds a family of figures for a group smaller than its minimum, so that no individual can be identified, and some figures are undefined (the
 * growth of an organization with no members last month, the resolution time when no claim has been resolved). A null is shown as a dash, with the reason
 * the route gave, never as 0, "0%", "null days" or "N/A". A call that failed is an error with a retry.
 */
"use client";

import { useLocale, useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Users, FileText, TrendingUp, AlertCircle, Loader2, Building2, Activity } from "lucide-react";
import { cn } from "@/lib/utils";
import { logger } from "@/lib/logger";
import { isRecord, readApiError } from "@/lib/client/api-envelope";
import { ApiShapeError, asRecord, countOrNull, optionalString, requiredCount, requiredString } from "@/lib/client/row-fields";

interface OrganizationAnalytics {
  organizationName: string;
  organizationType: string | null;
  suppression: { minimumGroupSize: number; members: boolean; claims: boolean };

  // Member metrics
  totalMembers: number | null;
  activeMembers: number | null;
  newMembersThisMonth: number | null;
  memberGrowthRate: number | null;

  // Claims metrics
  totalClaims: number | null;
  activeClaims: number | null;
  resolvedClaims: number | null;
  claimsThisMonth: number | null;
  avgResolutionDays: number | null;

  // Hierarchy metrics
  childOrganizations: number;
}

interface OrganizationAnalyticsProps {
  organizationId: string;
  className?: string;
}

function flag(row: Record<string, unknown>, key: string): boolean {
  const value = row[key];
  if (typeof value !== "boolean") throw new ApiShapeError(`${key} is not a boolean`);
  return value;
}

function toAnalytics(body: unknown): OrganizationAnalytics {
  if (!isRecord(body)) throw new ApiShapeError("no analytics");
  const row = asRecord(body.data, "analytics");
  const suppression = asRecord(row.suppression, "suppression");
  return {
    organizationName: requiredString(row, "organizationName"),
    organizationType: optionalString(row, "organizationType"),
    suppression: {
      minimumGroupSize: requiredCount(suppression, "minimumGroupSize"),
      members: flag(suppression, "members"),
      claims: flag(suppression, "claims"),
    },
    totalMembers: countOrNull(row, "totalMembers"),
    activeMembers: countOrNull(row, "activeMembers"),
    newMembersThisMonth: countOrNull(row, "newMembersThisMonth"),
    memberGrowthRate: countOrNull(row, "memberGrowthRate"),
    totalClaims: countOrNull(row, "totalClaims"),
    activeClaims: countOrNull(row, "activeClaims"),
    resolvedClaims: countOrNull(row, "resolvedClaims"),
    claimsThisMonth: countOrNull(row, "claimsThisMonth"),
    avgResolutionDays: countOrNull(row, "avgResolutionDays"),
    childOrganizations: requiredCount(row, "childOrganizations"),
  };
}

async function loadAnalytics(organizationId: string): Promise<OrganizationAnalytics> {
  const response = await fetch(`/api/organizations/${encodeURIComponent(organizationId)}/analytics`);
  if (!response.ok) throw new Error(await readApiError(response, `The analytics could not be loaded (HTTP ${response.status}).`));
  return toAnalytics(await response.json());
}

const UNKNOWN = "—";

const formatCount = (value: number | null, locale: string) => (value === null ? UNKNOWN : value.toLocaleString(locale));

const formatPercentage = (rate: number | null) => {
  if (rate === null) return UNKNOWN;
  return `${rate > 0 ? "+" : ""}${rate.toFixed(1)}%`;
};

/** A share of a whole, undefined (a dash) when either is unknown or the whole is empty. */
const formatShare = (part: number | null, whole: number | null) =>
  part === null || whole === null || whole === 0 ? UNKNOWN : `${((part / whole) * 100).toFixed(1)}%`;

type LoadState =
  | { status: "loading" }
  | { status: "ready"; analytics: OrganizationAnalytics }
  | { status: "failed"; message: string };

export function OrganizationAnalytics({
  organizationId,
  className
}: OrganizationAnalyticsProps) {
  const tx = useTranslations('screens.organizationAnalytics');
  const uiLocale = useLocale();
  const formatNumber = (value: number | null) => formatCount(value, uiLocale);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; state: LoadState } | null>(null);
  const key = `${organizationId}#${attempt}`;

  const load = useCallback(() => {
    let cancelled = false;
    loadAnalytics(organizationId).then(
      (analytics) => {
        if (!cancelled) setLoaded({ key, state: { status: "ready", analytics } });
      },
      (failure: unknown) => {
        logger.error("Failed to load the organization analytics", failure);
        if (!cancelled) setLoaded({ key, state: { status: "failed", message: failure instanceof Error ? failure.message : tx('theAnalyticsCouldNotBe') } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [organizationId, key, tx]);

  useEffect(() => load(), [load]);

  const state: LoadState = loaded !== null && loaded.key === key ? loaded.state : { status: "loading" };

  if (state.status === "loading") {
    return (
      <Card className={className}>
        <CardContent className="flex items-center justify-center py-12">
          <Loader2 role="status" aria-label={tx('loadingAnalytics')} className="w-8 h-8 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  if (state.status === "failed") {
    return (
      <Card className={className}>
        <CardContent className="flex items-center justify-center py-12">
          <div role="alert" className="text-center space-y-2">
            <AlertCircle className="w-8 h-8 mx-auto text-destructive" />
            <p className="text-sm text-destructive">{state.message}</p>
            <Button variant="outline" size="sm" onClick={() => setAttempt((count) => count + 1)}>{tx('retry')}</Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  const { analytics } = state;
  const { suppression } = analytics;
  const withheld = suppression.members && suppression.claims ? tx('memberAndClaims') : suppression.members ? tx('member') : suppression.claims ? tx('claims2') : null;

  return (
    <div className={cn("space-y-6", className)}>
      {/* Header */}
      <div>
        <h2 className="text-2xl font-bold">{analytics.organizationName}</h2>
        <p className="text-muted-foreground">
          {analytics.organizationType !== null && `${analytics.organizationType.charAt(0).toUpperCase()}${analytics.organizationType.slice(1)} `}{tx('analytics')}</p>
      </div>

      {withheld !== null && (
        <p role="note" className="text-sm text-muted-foreground border rounded-md p-3">{tx('theWithheldFiguresAreNotShown', { withheld, minimumGroupSize: suppression.minimumGroupSize })}</p>
      )}

      {/* Key Metrics Cards */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          title={tx('totalMembers')}
          value={formatNumber(analytics.totalMembers)}
          change={analytics.memberGrowthRate === null ? undefined : formatPercentage(analytics.memberGrowthRate)}
          changeType={analytics.memberGrowthRate !== null && analytics.memberGrowthRate < 0 ? "negative" : "positive"}
          icon={<Users className="w-4 h-4" />}
          description={tx('formatnumberNewThisMonth', { formatNumber: formatNumber(analytics.newMembersThisMonth) })}
        />

        <MetricCard
          title={tx('activeClaims')}
          value={formatNumber(analytics.activeClaims)}
          icon={<FileText className="w-4 h-4" />}
          description={tx('formatnumberTotalClaims', { formatNumber: formatNumber(analytics.totalClaims) })}
        />

        <MetricCard
          title={tx('resolutionTime')}
          value={analytics.avgResolutionDays === null ? UNKNOWN : tx('daysDays', { days: analytics.avgResolutionDays })}
          icon={<Activity className="w-4 h-4" />}
          description={analytics.avgResolutionDays === null && !suppression.claims ? tx('noClaimHasBeenResolvedYet') : tx('averageResolutionTime')}
        />

        <MetricCard
          title={tx('childOrganizations')}
          value={formatNumber(analytics.childOrganizations)}
          icon={<Building2 className="w-4 h-4" />}
          description={tx('directChildrenOnly')}
        />
      </div>

      {/* Detailed Tabs */}
      <Tabs defaultValue="members" className="space-y-4">
        <TabsList>
          <TabsTrigger value="members">{tx('members')}</TabsTrigger>
          <TabsTrigger value="claims">{tx('claims')}</TabsTrigger>
        </TabsList>

        <TabsContent value="members" className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{tx('memberStatus')}</CardTitle>
                <CardDescription>{tx('distributionOfMemberStatuses')}</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm">{tx('active')}</span>
                    <Badge variant="default">{formatNumber(analytics.activeMembers)}</Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm">{tx('total')}</span>
                    <Badge variant="outline">{formatNumber(analytics.totalMembers)}</Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm">{tx('newThisMonth')}</span>
                    <Badge variant="secondary">{formatNumber(analytics.newMembersThisMonth)}</Badge>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{tx('growthMetrics')}</CardTitle>
                <CardDescription>{tx('memberGrowthTrends')}</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm">{tx('growthRate')}</span>
                    <Badge variant={analytics.memberGrowthRate !== null && analytics.memberGrowthRate < 0 ? "destructive" : "default"}>
                      {formatPercentage(analytics.memberGrowthRate)}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm">{tx('activityRate')}</span>
                    <Badge variant="outline">{formatShare(analytics.activeMembers, analytics.totalMembers)}</Badge>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="claims" className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{tx('claimsOverview')}</CardTitle>
                <CardDescription>{tx('currentClaimsStatus')}</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm">{tx('activeClaims')}</span>
                    <Badge variant="default">{formatNumber(analytics.activeClaims)}</Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm">{tx('resolved')}</span>
                    <Badge variant="secondary">{formatNumber(analytics.resolvedClaims)}</Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm">{tx('thisMonth')}</span>
                    <Badge variant="outline">{formatNumber(analytics.claimsThisMonth)}</Badge>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{tx('performance')}</CardTitle>
                <CardDescription>{tx('claimsMetrics')}</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm">{tx('avgResolution')}</span>
                    <Badge variant="outline">{analytics.avgResolutionDays === null ? UNKNOWN : tx('daysDays', { days: analytics.avgResolutionDays })}</Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm">{tx('resolutionRate')}</span>
                    <Badge variant="outline">{formatShare(analytics.resolvedClaims, analytics.totalClaims)}</Badge>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

interface MetricCardProps {
  title: string;
  value: string;
  change?: string;
  changeType?: "positive" | "negative";
  icon: React.ReactNode;
  description?: string;
}

function MetricCard({ title, value, change, changeType, icon, description }: MetricCardProps) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium">{title}</CardTitle>
        {icon}
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold">{value}</div>
        {change && (
          <p className={cn(
            "text-xs flex items-center gap-1 mt-1",
            changeType === "negative" ? "text-red-600" : "text-green-600"
          )}>
            <TrendingUp className="w-3 h-3" />
            {change}
          </p>
        )}
        {description && (
          <p className="text-xs text-muted-foreground mt-1">{description}</p>
        )}
      </CardContent>
    </Card>
  );
}
