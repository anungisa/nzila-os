"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useCodeLabel } from '@/lib/client/code-labels';
import { useQuery } from "@tanstack/react-query";
import { ApiShapeError, envelopeData, apiFailureFrom, failureLanguage, userFailureText } from "@/lib/client/api-envelope";
import { useOperationalHealth } from "./use-operational-health";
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
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Loader2,
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface IngestionJob {
  id: string;
  sourceId: string;
  status: string;
  failureClass: string | null;
  documentsFound: number;
  documentsNew: number;
  documentsUpdated: number;
  documentsUnchanged: number;
  documentsFailed: number;
  startedAt: string | null;
  completedAt: string | null;
  triggerType: string;
  adapterVersion: string | null;
  errorMessage: string | null;
  createdAt: string;
}

interface JobPage {
  items: IngestionJob[];
  total: number;
  page: number;
  limit: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDuration(start: string | null, end: string | null): string {
  if (!start) return "—";
  const s = new Date(start).getTime();
  const e = end ? new Date(end).getTime() : Date.now();
  const seconds = Math.round((e - s) / 1000);
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}m ${secs}s`;
}

function formatTime(dateStr: string | null, locale: string): string {
  if (!dateStr) return "—";
  return new Date(dateStr).toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function IngestionMonitor() {
  const tx = useTranslations('screens.ingestionMonitor');
  const code = useCodeLabel();
  const statusConfig: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline"; icon: typeof CheckCircle2 }> = {
    pending: { label: tx('pending'), variant: "outline", icon: Clock },
    running: { label: tx('running'), variant: "secondary", icon: Loader2 },
    completed: { label: tx('completed'), variant: "default", icon: CheckCircle2 },
    partial: { label: tx('partial'), variant: "secondary", icon: AlertTriangle },
    failed: { label: tx('failed'), variant: "destructive", icon: XCircle },
    cancelled: { label: tx('cancelled'), variant: "outline", icon: XCircle },
  };
  const locale = useLocale();
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [page, setPage] = useState(1);

  const queryParams = new URLSearchParams({ page: String(page), limit: "20" });
  if (statusFilter !== "all") queryParams.set("status", statusFilter);

  const { data, isLoading, error } = useQuery<JobPage>({
    queryKey: ["cba-intel-ingestion", page, statusFilter],
    retry: false,
    queryFn: async () => {
      const response = await fetch(`/api/cba-intelligence/ingestion?${queryParams}`);
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw apiFailureFrom(response.status, body, tx('failedToLoadIngestionJobs'));
      const jobs: JobPage = envelopeData(body) as unknown as JobPage;
      if (!Array.isArray(jobs.items)) throw new ApiShapeError("no ingestion jobs");
      return jobs;
    },
    refetchInterval: 10_000, // Poll every 10s for running jobs
  });

  const { data: health } = useOperationalHealth();

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.ceil(total / 20);

  // Summary counts
  const running = items.filter((j) => j.status === "running").length;
  const failed = items.filter((j) => j.status === "failed").length;
  const ingestionHealth = health?.checks.find((c) => c.name === "ingestion_success_rate");
  const showIngestionAlert = ingestionHealth && ingestionHealth.level !== "healthy";

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <RefreshCw className="h-5 w-5" />{tx('ingestionMonitor')}</CardTitle>
            <CardDescription>{tx('trackIngestionJobsDocumentDiscoveryAnd')}</CardDescription>
          </div>
          <div className="flex items-center gap-3">
            {running > 0 && (
              <Badge variant="secondary" className="gap-1">
                <Loader2 className="h-3 w-3 animate-spin" />
                {tx('runningRunning', { running })}</Badge>
            )}
            {failed > 0 && (
              <Badge variant="destructive">{tx('failedFailed', { failed })}</Badge>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {showIngestionAlert && (
          <Alert
            className={`mb-4 ${ingestionHealth.level === "critical" ? "border-red-300 text-red-700" : "border-yellow-300 text-yellow-700"}`}
            variant={ingestionHealth.level === "critical" ? "destructive" : "default"}
          >
            <AlertDescription>
              {tx('detailPrioritizeAdapterDiagnosticsForFailed', { detail: ingestionHealth.detail })}</AlertDescription>
          </Alert>
        )}

        {/* Filters */}
        <div className="flex gap-3 mb-4">
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger aria-label={tx('status')} className="w-40">
              <SelectValue placeholder={tx('status')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx('allStatuses')}</SelectItem>
              <SelectItem value="pending">{tx('pending')}</SelectItem>
              <SelectItem value="running">{tx('running')}</SelectItem>
              <SelectItem value="completed">{tx('completed')}</SelectItem>
              <SelectItem value="partial">{tx('partial')}</SelectItem>
              <SelectItem value="failed">{tx('failed')}</SelectItem>
              <SelectItem value="cancelled">{tx('cancelled')}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Table */}
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tx('jobId')}</TableHead>
                <TableHead>{tx('status')}</TableHead>
                <TableHead>{tx('trigger')}</TableHead>
                <TableHead>{tx('documents')}</TableHead>
                <TableHead>{tx('duration')}</TableHead>
                <TableHead>{tx('started')}</TableHead>
                <TableHead>{tx('error')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">{tx('loadingJobs')}</TableCell>
                </TableRow>
              ) : error ? (
                <TableRow>
                  <TableCell colSpan={7} role="alert" className="text-center py-8 text-red-700">
                    {userFailureText(error, tx('failedToLoadIngestionJobs'), failureLanguage(locale))}
                  </TableCell>
                </TableRow>
              ) : items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">{tx('noIngestionJobsFound')}</TableCell>
                </TableRow>
              ) : (
                items.map((job) => {
                  const status = statusConfig[job.status] ?? statusConfig.pending;
                  const StatusIcon = status.icon;
                  const totalDocs =
                    job.documentsNew + job.documentsUpdated + job.documentsUnchanged;
                  return (
                    <TableRow key={job.id}>
                      <TableCell className="font-mono text-xs">
                        {job.id.slice(0, 8)}
                      </TableCell>
                      <TableCell>
                        <Badge variant={status.variant} className="gap-1">
                          <StatusIcon
                            className={`h-3 w-3 ${job.status === "running" ? "animate-spin" : ""}`}
                          />
                          {status.label}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-xs">
                          {code('ingestionTrigger', job.triggerType)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="text-sm">
                          <span className="font-medium">{job.documentsFound}</span>{' '}{tx('found')}{totalDocs > 0 && (
                            <span className="text-muted-foreground ml-1">{tx('documentsnewNewDocumentsupdatedUpdated', { documentsNew: job.documentsNew, documentsUpdated: job.documentsUpdated })}</span>
                          )}
                          {job.documentsFailed > 0 && (
                            <span className="text-red-700 ml-1">
                              {tx('documentsfailedFailed', { documentsFailed: job.documentsFailed })}</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-sm">
                        {formatDuration(job.startedAt, job.completedAt)}
                      </TableCell>
                      <TableCell className="text-sm">
                        {formatTime(job.startedAt, locale)}
                      </TableCell>
                      <TableCell>
                        {job.errorMessage && (
                          <span
                            className="text-xs text-red-700 truncate block max-w-50"
                            title={job.errorMessage}
                          >
                            {job.errorMessage}
                          </span>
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
              {tx('totalJobTotalTotal', { total })}</span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >{tx('previous')}</Button>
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
