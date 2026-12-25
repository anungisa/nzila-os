"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { ApiShapeError, envelopeData, apiFailureFrom, failureLanguage, userFailureText } from "@/lib/client/api-envelope";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import {
  Database,
  Search,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  HelpCircle,
  ExternalLink,
} from "lucide-react";
import { useCodeLabel } from '@/lib/client/code-labels';

// ---------------------------------------------------------------------------
// Types (matching API response shape)
// ---------------------------------------------------------------------------

interface CbaIntelSource {
  id: string;
  slug: string;
  nameEn: string;
  nameFr?: string;
  sourceType: string;
  collectionMethod: string;
  trustTier: string;
  jurisdictions: string[];
  healthStatus: string;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  consecutiveFailures: number;
  isActive: boolean;
  baseUrl?: string;
  adapterKey?: string;
}

interface SourcePage {
  items: CbaIntelSource[];
  total: number;
  page: number;
  limit: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDate(dateStr: string | null, locale: string): string | null {
  if (!dateStr) return null;
  return new Date(dateStr).toLocaleDateString(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function SourceRegistryTable() {
  const tx = useTranslations('screens.sourceRegistryTable');
  const code = useCodeLabel();
  const healthConfig: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline"; icon: typeof CheckCircle2 }> = {
    healthy: { label: tx('healthy'), variant: "default", icon: CheckCircle2 },
    degraded: { label: tx('degraded'), variant: "secondary", icon: AlertTriangle },
    unreachable: { label: tx('unreachable'), variant: "destructive", icon: XCircle },
    unknown: { label: tx('unknown'), variant: "outline", icon: HelpCircle },
  };
  const trustLabels: Record<string, string> = {
    official: tx('official'),
    authoritative: tx('authoritative'),
    curated: tx('curated'),
    unverified: tx('unverified'),
  };
  const locale = useLocale();
  const sourceName = (source: { nameEn: string; nameFr?: string | null }) => (locale.startsWith('fr') && source.nameFr) || source.nameEn;
  const [page, setPage] = useState(1);
  const [sourceTypeFilter, setSourceTypeFilter] = useState<string>("all");
  const [healthFilter, setHealthFilter] = useState<string>("all");
  const [searchTerm, setSearchTerm] = useState("");

  const queryParams = new URLSearchParams({ page: String(page), limit: "25" });
  if (sourceTypeFilter !== "all") queryParams.set("sourceType", sourceTypeFilter);
  if (healthFilter !== "all") queryParams.set("healthStatus", healthFilter);

  const { data, isLoading, error } = useQuery<SourcePage>({
    queryKey: ["cba-intel-sources", page, sourceTypeFilter, healthFilter],
    retry: false,
    queryFn: async () => {
      const response = await fetch(`/api/cba-intelligence/sources?${queryParams}`);
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw apiFailureFrom(response.status, body, tx('failedToLoadSources'));
      const sources: SourcePage = envelopeData(body) as unknown as SourcePage;
      if (!Array.isArray(sources.items)) throw new ApiShapeError("no sources");
      return sources;
    },
  });

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.ceil(total / 25);

  // Client-side name filter
  const filtered = searchTerm
    ? items.filter(
        (s) =>
          s.nameEn.toLowerCase().includes(searchTerm.toLowerCase()) ||
          s.slug.toLowerCase().includes(searchTerm.toLowerCase()),
      )
    : items;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Database className="h-5 w-5" />{tx('sourceRegistry')}</CardTitle>
            <CardDescription>{tx('registeredCbaDataSourcesWithHealth')}</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {/* Filters */}
        <div className="flex gap-3 mb-4">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input aria-label={tx('searchSources')}
              placeholder={tx('searchSources')}
              className="pl-8"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
          <Select value={sourceTypeFilter} onValueChange={setSourceTypeFilter}>
            <SelectTrigger aria-label={tx('sourceType')} className="w-[180px]">
              <SelectValue placeholder={tx('sourceType')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx('allTypes')}</SelectItem>
              <SelectItem value="federal_labour">{tx('federalLabour')}</SelectItem>
              <SelectItem value="provincial_labour_board">{tx('provincialLrb')}</SelectItem>
              <SelectItem value="provincial_ministry">{tx('provincialMinistry')}</SelectItem>
              <SelectItem value="quebec_labour">{tx('queBecLabour')}</SelectItem>
              <SelectItem value="legal_arbitration">{tx('legalArbitration')}</SelectItem>
              <SelectItem value="stats_benchmark">{tx('statsBenchmark')}</SelectItem>
            </SelectContent>
          </Select>
          <Select value={healthFilter} onValueChange={setHealthFilter}>
            <SelectTrigger aria-label={tx('health')} className="w-[160px]">
              <SelectValue placeholder={tx('health')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx('allHealth')}</SelectItem>
              <SelectItem value="healthy">{tx('healthy')}</SelectItem>
              <SelectItem value="degraded">{tx('degraded')}</SelectItem>
              <SelectItem value="unreachable">{tx('unreachable')}</SelectItem>
              <SelectItem value="unknown">{tx('unknown')}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Table */}
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tx('source')}</TableHead>
                <TableHead>{tx('type')}</TableHead>
                <TableHead>{tx('trust')}</TableHead>
                <TableHead>{tx('health')}</TableHead>
                <TableHead>{tx('lastSuccess')}</TableHead>
                <TableHead>{tx('failures')}</TableHead>
                <TableHead>{tx('status')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">{tx('loadingSources')}</TableCell>
                </TableRow>
              ) : error ? (
                <TableRow>
                  <TableCell colSpan={8} role="alert" className="text-center py-8 text-red-700">
                    {userFailureText(error, tx('failedToLoadSources'), failureLanguage(locale))}
                  </TableCell>
                </TableRow>
              ) : filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">{tx('noSourcesFound')}</TableCell>
                </TableRow>
              ) : (
                filtered.map((source) => {
                  const health = healthConfig[source.healthStatus] ?? healthConfig.unknown;
                  const HealthIcon = health.icon;
                  return (
                    <TableRow key={source.id}>
                      <TableCell>
                        <div>
                          <div className="font-medium">{sourceName(source)}</div>
                          <div className="text-sm text-muted-foreground">
                            {source.jurisdictions?.join(", ") || "—"}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-xs">
                          {code('sourceType', source.sourceType)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm">
                          {trustLabels[source.trustTier] ?? source.trustTier}
                        </span>
                      </TableCell>
                      <TableCell>
                        <Badge variant={health.variant} className="gap-1">
                          <HealthIcon className="h-3 w-3" />
                          {health.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-sm">
                        {formatDate(source.lastSuccessAt, locale) ?? tx('never')}
                      </TableCell>
                      <TableCell>
                        {source.consecutiveFailures > 0 ? (
                          <Badge variant="destructive">{source.consecutiveFailures}</Badge>
                        ) : (
                          <span className="text-sm text-muted-foreground">0</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={source.isActive ? "default" : "secondary"}>
                          {source.isActive ? tx('active') : tx('inactive')}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {source.baseUrl && (
                          <a
                            href={source.baseUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={tx('openSource', { name: sourceName(source) })}
                            className="text-muted-foreground hover:text-foreground"
                          >
                            <ExternalLink className="h-4 w-4" />
                          </a>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between mt-4">
            <span className="text-sm text-muted-foreground">
              {tx('totalSourceTotalTotal', { total })}</span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >{tx('previous')}</Button>
              <span className="text-sm py-1.5">{tx('pagePageOfTotalpages', { page, totalPages })}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >{tx('next')}</Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
