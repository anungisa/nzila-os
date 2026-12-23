"use client";

import { useTranslations } from 'next-intl';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, CheckCircle2, Siren, ShieldCheck } from "lucide-react";
import type { HealthLevel } from "@/lib/services/cba-intelligence/health-service";
import { failureText } from "@/lib/client/api-envelope";
import { useOperationalHealth } from "./use-operational-health";

function toPct(value: number | null): string {
  if (value == null) return "n/a";
  return `${(value * 100).toFixed(1)}%`;
}

function LevelBadge({ level }: { level: HealthLevel }) {
  const t = useTranslations('screens.recordStatus');
  if (level === "healthy") return <Badge className="bg-green-600">{t('healthy')}</Badge>;
  if (level === "warning") return <Badge variant="secondary">{t('warning')}</Badge>;
  return <Badge variant="destructive">{t('critical')}</Badge>;
}

function levelIcon(level: HealthLevel) {
  if (level === "healthy") return <CheckCircle2 className="h-4 w-4 text-green-600" />;
  if (level === "warning") return <AlertTriangle className="h-4 w-4 text-yellow-600" />;
  return <Siren className="h-4 w-4 text-red-600" />;
}

export function OperationalHealthPanel() {
  const tx = useTranslations('screens.operationalHealthPanel');
  const { data: health, isLoading, error } = useOperationalHealth();

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="h-5 w-5" />{tx('operationalHealth')}{health && <LevelBadge level={health.level} />}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="text-sm text-muted-foreground">{tx('loadingHealthSnapshot')}</div>
        ) : error ? (
          <div role="alert" className="text-sm text-red-600">{failureText(error, "Failed to load health snapshot.")}</div>
        ) : !health ? (
          <div className="text-sm text-muted-foreground">{tx('noHealthSnapshotAvailable')}</div>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="rounded border p-3">
                <div className="text-xs text-muted-foreground">{tx('ingestionSuccess')}</div>
                <div className="text-lg font-semibold">{toPct(health.throughput.ingestionSuccessRate)}</div>
              </div>
              <div className="rounded border p-3">
                <div className="text-xs text-muted-foreground">{tx('extractionSuccess')}</div>
                <div className="text-lg font-semibold">{toPct(health.throughput.extractionSuccessRate)}</div>
              </div>
              <div className="rounded border p-3">
                <div className="text-xs text-muted-foreground">{tx('reviewBacklog')}</div>
                <div className="text-lg font-semibold">{health.quality.reviewBacklog}</div>
              </div>
              <div className="rounded border p-3">
                <div className="text-xs text-muted-foreground">{tx('staleExpiredSources')}</div>
                <div className="text-lg font-semibold">
                  {health.quality.staleSources}/{health.quality.expiredSources}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              {health.checks.map((check) => (
                <div key={check.name} className="flex items-start gap-2 rounded border p-2 text-sm">
                  {levelIcon(check.level)}
                  <div>
                    <div className="font-medium">{check.name.replace(/_/g, " ")}</div>
                    <div className="text-muted-foreground">{check.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
