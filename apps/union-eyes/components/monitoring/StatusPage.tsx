/**
 * System Status Page Component
 * 
 * Public-facing status page showing service health
 */

'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { codeKey, useCodeLabel } from '@/lib/client/code-labels';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { RefreshCw } from 'lucide-react';
import type { SystemStatus, ServiceHealth, ServiceStatus } from '@/lib/monitoring';
import { getStatusColor, getStatusEmoji, formatUptime } from '@/lib/monitoring';

export interface StatusLabels {
  systemStatus: string;
  statusDescription: string;
  allOperational: string;
  someDegraded: string;
  systemIssues: string;
  systemInformation: string;
  uptime: string;
  version: string;
  timestamp: string;
  services: string;
  monitored: string;
  responseTime: string;
  statusLabel: string;
  lastChecked: string;
  loadError: string;
}

export function StatusPage({ labels: labelsProp }: { labels?: StatusLabels } = {}) {
  const tx = useTranslations('screens.statusPage');
  const uiLocale = useLocale();
  const defaultStatusLabels: StatusLabels = {
    systemStatus: tx('systemStatus'),
    statusDescription: tx('currentOperationalStatusOfAll'),
    allOperational: tx('noDegradationReported'),
    someDegraded: tx('degradedPerformance'),
    systemIssues: tx('systemIssues'),
    systemInformation: tx('systemInformation'),
    uptime: tx('uptime'),
    version: tx('version'),
    timestamp: tx('timestamp'),
    services: tx('services'),
    monitored: tx('monitored'),
    responseTime: tx('responseTime'),
    statusLabel: tx('status'),
    lastChecked: tx('lastChecked'),
    loadError: tx('failedToLoadSystemStatus'),
  };
  const l = labelsProp ?? defaultStatusLabels;
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [lastUpdate, setLastUpdate] = useState<Date>(new Date());

  // A degraded system may answer with its status and an error code, so the body decides, not the code; a body that is not a status is a failed check.
  const fetchStatus = async () => {
    try {
      const response = await fetch('/api/status');
      const data = (await response.json()) as Partial<SystemStatus> | null;
      if (!data || typeof data.status !== 'string' || !Array.isArray(data.services)) throw new Error('The status answer is not a system status');
      setStatus(data as SystemStatus);
      setFailed(false);
      setLastUpdate(new Date());
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();

    // Auto-refresh every 30 seconds
    const interval = setInterval(fetchStatus, 30000);

    return () => clearInterval(interval);
  }, []);

  if (loading) {
    return <StatusPageSkeleton />;
  }

  if (!status) {
    return (
      <div className="container mx-auto max-w-4xl py-8">
        <Card>
          <CardContent className="pt-6">
            <p className="text-center text-muted-foreground">
              {l.loadError}
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-4xl space-y-6 py-8">
      {failed && (
        <Card role="alert" data-testid="status-check-failed">
          <CardContent className="pt-6">
            <p className="text-center text-sm font-medium text-destructive">{l.loadError}</p>
          </CardContent>
        </Card>
      )}

      {/* Overall Status */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-2xl">{l.systemStatus}</CardTitle>
              <CardDescription>
                {l.statusDescription}
              </CardDescription>
            </div>
            <button
              onClick={fetchStatus}
              className="rounded-lg p-2 hover:bg-gray-100 dark:hover:bg-gray-800"
              aria-label={tx('refreshStatus')}
            >
              <RefreshCw className="h-5 w-5" />
            </button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="text-4xl">{getStatusEmoji(status.status)}</span>
              <div>
                <h3 className="text-xl font-semibold capitalize">
                  {status.status === 'healthy' ? l.allOperational : 
                   status.status === 'degraded' ? l.someDegraded :
                   l.systemIssues}
                </h3>
                <p className="text-sm text-muted-foreground">{tx('lastUpdatedTolocaletimestring', { toLocaleTimeString: lastUpdate.toLocaleTimeString(uiLocale) })}
                </p>
              </div>
            </div>
            <StatusBadge status={status.status} />
          </div>
        </CardContent>
      </Card>

      {/* Service Details */}
      <div className="grid gap-4 md:grid-cols-2">
        {status.services.map((service) => (
          <ServiceCard key={service.name} service={service} labels={l} />
        ))}
      </div>

      {/* System Info */}
      <Card>
        <CardHeader>
          <CardTitle>{l.systemInformation}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="font-medium text-muted-foreground">{l.uptime}</dt>
              <dd className="mt-1">{formatUptime(status.uptime, uiLocale)}</dd>
            </div>
            <div>
              <dt className="font-medium text-muted-foreground">{l.version}</dt>
              <dd className="mt-1">{status.version === 'unknown' ? tx('unknownVersion') : status.version}</dd>
            </div>
            <div>
              <dt className="font-medium text-muted-foreground">{l.timestamp}</dt>
              <dd className="mt-1">
                {new Date(status.timestamp).toLocaleString(uiLocale)}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-muted-foreground">{l.services}</dt>
              <dd className="mt-1">{status.services.length} {l.monitored}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}

/** The service and its state in the reader's words. The answer of /api/status carries them in English, for the programs that read it. */
function useServiceWords() {
  const tx = useTranslations('screens.statusPage');
  return {
    name: (service: ServiceHealth) => {
      const key = `serviceNames.${codeKey(service.name)}`;
      return tx.has(key) ? tx(key) : service.name;
    },
    message: (service: ServiceHealth) => {
      const key = `serviceMessages.${codeKey(service.name)}.${service.status}`;
      return tx.has(key) ? tx(key) : tx(`serviceStates.${service.status}`);
    },
  };
}

function ServiceCard({ service, labels }: { service: ServiceHealth; labels: StatusLabels }) {
  const tx = useTranslations('screens.statusPage');
  const uiLocale = useLocale();
  const words = useServiceWords();
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="text-lg">{words.name(service)}</CardTitle>
          <StatusBadge status={service.status} />
        </div>
      </CardHeader>
      <CardContent>
        <div className="space-y-2 text-sm">
          {service.responseTime && (
            <div className="flex justify-between">
              <span className="text-muted-foreground">{labels.responseTime}</span>
              <span className="font-medium">{tx('responsetimeMs', { responseTime: service.responseTime })}</span>
            </div>
          )}
          <div className="flex justify-between gap-4">
            <span className="text-muted-foreground">{labels.statusLabel}</span>
            <span className="font-medium text-right">{words.message(service)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">{labels.lastChecked}</span>
            <span className="font-medium">
              {new Date(service.lastChecked).toLocaleTimeString(uiLocale)}
            </span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function StatusBadge({ status }: { status: ServiceStatus }) {
  const code = useCodeLabel();
  const color = getStatusColor(status);
  const emoji = getStatusEmoji(status);

  const variants: Record<string, 'default' | 'secondary' | 'destructive'> = {
    green: 'default',
    yellow: 'secondary',
    red: 'destructive',
  };

  return (
    <Badge variant={variants[color] || 'secondary'}>
      {emoji} {code('serviceStatus', status)}
    </Badge>
  );
}

function StatusPageSkeleton() {
  return (
    <div className="container mx-auto max-w-4xl space-y-6 py-8">
      <Card>
        <CardHeader>
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-4 w-64" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-16 w-full" />
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {[1, 2, 3, 4].map((i) => (
          <Card key={i}>
            <CardHeader>
              <Skeleton className="h-6 w-32" />
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

