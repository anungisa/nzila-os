"use client";

import { useLocale, useTranslations } from 'next-intl';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, CheckCircle2, Siren, ShieldCheck } from "lucide-react";
import type { CbaIntelOperationalHealth, HealthLevel } from "@/lib/services/cba-intelligence/health-service";
import { failureLanguage, userFailureText } from "@/lib/client/api-envelope";
import { useOperationalHealth } from "./use-operational-health";
import { useCodeLabel } from '@/lib/client/code-labels';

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
  const locale = useLocale();
  const code = useCodeLabel();
  const { data: health, isLoading, error } = useOperationalHealth();
  /** The figure behind a check, in the reader's language; the server words it in English only. */
  const detailOf = (check: CbaIntelOperationalHealth['checks'][number], snapshot: CbaIntelOperationalHealth): string => {
    const rate = (value: number | null) => tx('checkRate', { rate: value === null ? tx('notMeasured') : value.toLocaleString(locale, { style: 'percent', maximumFractionDigits: 1 }) });
    if (check.name === 'ingestion_success_rate') return rate(snapshot.throughput.ingestionSuccessRate);
    if (check.name === 'extraction_success_rate') return rate(snapshot.throughput.extractionSuccessRate);
    if (check.name === 'review_backlog') return tx('checkBacklog', { count: snapshot.quality.reviewBacklog });
    return tx('checkFreshness', { stale: snapshot.quality.staleSources, expired: snapshot.quality.expiredSources });
  };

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
          <div role="alert" className="text-sm text-red-600">{userFailureText(error, tx('failedToLoadHealthSnapshot'), failureLanguage(locale))}</div>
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
                    <div className="font-medium">{code('healthCheck', check.name)}</div>
                    <div className="text-muted-foreground">{detailOf(check, health)}</div>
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
