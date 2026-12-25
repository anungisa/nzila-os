"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useCodeLabel } from '@/lib/client/code-labels';
import {
  ArrowLeft,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Clock,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { envelopeData, failureLanguage, readApiFailure, userFailureText } from "@/lib/client/api-envelope";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ImportReview } from "./import-review";

// ─── Types ───────────────────────────────────────────────────────────────────

interface RecordSummary {
  id: string;
  recordIndex: number;
  recordType: string;
  externalId: string | null;
  status: string;
  resolvedId: string | null;
  errorMessage: string | null;
  fingerprint: string | null;
  processedAt: string | null;
}

interface WarningEntry {
  id: string;
  severity: string;
  category: string;
  fieldName: string | null;
  message: string;
  resolved: boolean;
  createdAt: string;
}

interface BatchDetail {
  id: string;
  sourceSystem: string;
  status: string;
  totalRecords: number;
  succeeded: number;
  failed: number;
  skipped: number;
  createdBy: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  durationMs: number | null;
  errorSummary: unknown;
  metadata: unknown;
  records: RecordSummary[];
  warnings: WarningEntry[];
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

// ─── Component ──────────────────────────────────────────────────────────────

interface Props {
  batchId: string;
  userId: string;
  organizationId: string;
}

export default function MigrationDetailConsole({ batchId, userId, organizationId }: Props) {
  const router = useRouter();
  const locale = useLocale();
  const t = useTranslations("adminMigrationDetailPage.console");
  const code = useCodeLabel();
function recordStatusBadge(status: string) {
  switch (status) {
    case "succeeded":
      return <Badge className="bg-green-100 text-green-800 hover:bg-green-100"><CheckCircle2 className="mr-1 h-3 w-3" />{t("succeeded")}</Badge>;
    case "failed":
      return <Badge className="bg-red-100 text-red-800 hover:bg-red-100"><XCircle className="mr-1 h-3 w-3" />{t("failed")}</Badge>;
    case "skipped":
      return <Badge className="bg-gray-100 text-gray-800 hover:bg-gray-100">{t("skipped")}</Badge>;
    case "pending":
      return <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100"><Clock className="mr-1 h-3 w-3" />{t("pending")}</Badge>;
    case "completed":
      return <Badge variant="outline">{t("completed")}</Badge>;
    case "partial":
      return <Badge variant="outline">{t("partial")}</Badge>;
    default:
      return <Badge variant="outline">{status}</Badge>;
  }
}

function warningSeverityBadge(severity: string) {
  switch (severity) {
    case "error":
      return <Badge className="bg-red-100 text-red-800 hover:bg-red-100">{t("error")}</Badge>;
    case "warning":
      return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">{t("warning")}</Badge>;
    case "info":
      return <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100">{t("info")}</Badge>;
    default:
      return <Badge variant="outline">{severity}</Badge>;
  }
}


  const [batch, setBatch] = useState<BatchDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);

  const fetchDetail = useCallback(async () => {
    setLoading(true);
    setProblem(null);
    try {
      const res = await fetch(`/api/admin/ingest/batches/${batchId}`);
      if (res.status === 404) {
        setBatch(null);
        return;
      }
      if (!res.ok) throw await readApiFailure(res, t("loadFailed"));
      // The batch is what the framework wraps as { success, data, timestamp }.
      setBatch(envelopeData(await res.json()) as unknown as BatchDetail);
    } catch (error) {
      setBatch(null);
      setProblem(userFailureText(error, t("loadFailed"), failureLanguage(locale)));
    } finally {
      setLoading(false);
    }
  }, [batchId, t, locale]);

  useEffect(() => { fetchDetail(); }, [fetchDetail]);

  const failedRecords = batch?.records.filter((r) => r.status === "failed") ?? [];

  if (loading && !batch) {
    return <div className="p-6 text-muted-foreground" role="status">{t("loading")}</div>;
  }

  if (!batch) {
    return (
      <div className={problem ? "p-6 text-red-800" : "p-6 text-muted-foreground"} role={problem ? "alert" : undefined}>
        {problem ?? t("notFound")}
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => router.push(`/${locale}/dashboard/admin/migrations`)}>
            <ArrowLeft className="h-4 w-4 mr-1" /> {t("back")}
          </Button>
          <div>
            <h1 className="break-all text-2xl font-bold tracking-tight">
              {t("batch", { source: batch.sourceSystem })}
            </h1>
            <p className="break-all text-muted-foreground text-sm font-mono">{batch.id}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={fetchDetail} disabled={loading}>
            <RefreshCw className={`mr-1 h-4 w-4 ${loading ? "animate-spin" : ""}`} /> {t("refresh")}
          </Button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid gap-4 md:grid-cols-5">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">{t("status")}</CardTitle></CardHeader>
          <CardContent>{recordStatusBadge(batch.status)}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">{t("total")}</CardTitle></CardHeader>
          <CardContent><div className="text-2xl font-bold">{batch.totalRecords}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">{t("succeeded")}</CardTitle></CardHeader>
          <CardContent><div className="text-2xl font-bold text-green-600">{batch.succeeded}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">{t("failed")}</CardTitle></CardHeader>
          <CardContent><div className="text-2xl font-bold text-red-600">{batch.failed}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">{t("duration")}</CardTitle></CardHeader>
          <CardContent><div className="text-2xl font-bold">{batch.durationMs !== null ? `${(batch.durationMs / 1000).toFixed(1)}s` : "—"}</div></CardContent>
        </Card>
      </div>

      {/* Tabs */}
      <Tabs defaultValue="records">
        <TabsList className="max-w-full justify-start overflow-x-auto">
          <TabsTrigger value="records">
            {t("recordsCount", { count: batch.records.length })}
          </TabsTrigger>
          <TabsTrigger value="failed">
            {t("failedCount", { count: failedRecords.length })}
          </TabsTrigger>
          <TabsTrigger value="warnings">
            {t("warningsCount", { count: batch.warnings.length })}
          </TabsTrigger>
        </TabsList>

        {/* All Records */}
        <TabsContent value="records">
          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>{t("externalId")}</TableHead>
                    <TableHead>{t("type")}</TableHead>
                    <TableHead>{t("status")}</TableHead>
                    <TableHead>{t("resolvedId")}</TableHead>
                    <TableHead>{t("processed")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {batch.records.map((rec) => (
                    <TableRow key={rec.id}>
                      <TableCell>{rec.recordIndex}</TableCell>
                      <TableCell className="font-mono text-xs">{rec.externalId ?? "—"}</TableCell>
                      <TableCell>{code('importRecordType', rec.recordType)}</TableCell>
                      <TableCell>{recordStatusBadge(rec.status)}</TableCell>
                      <TableCell className="font-mono text-xs">{rec.resolvedId?.slice(0, 8) ?? "—"}</TableCell>
                      <TableCell>{rec.processedAt ? new Date(rec.processedAt).toLocaleString(locale) : "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Failed Records (§2 detail) */}
        <TabsContent value="failed">
          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>{t("externalId")}</TableHead>
                    <TableHead>{t("error")}</TableHead>
                    <TableHead>{t("fingerprint")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {failedRecords.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4} className="text-center text-muted-foreground py-8">
                        {t("noFailed")}
                      </TableCell>
                    </TableRow>
                  )}
                  {failedRecords.map((rec) => (
                    <TableRow key={rec.id}>
                      <TableCell>{rec.recordIndex}</TableCell>
                      <TableCell className="font-mono text-xs">{rec.externalId ?? "—"}</TableCell>
                      <TableCell className="text-red-700 max-w-md truncate">{rec.errorMessage ?? t("unknownError")}</TableCell>
                      <TableCell className="font-mono text-xs">{rec.fingerprint?.slice(0, 12) ?? "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Data Quality Warnings (§9) */}
        <TabsContent value="warnings">
          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("severity")}</TableHead>
                    <TableHead>{t("category")}</TableHead>
                    <TableHead>{t("field")}</TableHead>
                    <TableHead>{t("message")}</TableHead>
                    <TableHead>{t("resolved")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {batch.warnings.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-muted-foreground py-8">
                        {t("noWarnings")}
                      </TableCell>
                    </TableRow>
                  )}
                  {batch.warnings.map((w) => (
                    <TableRow key={w.id}>
                      <TableCell>{warningSeverityBadge(w.severity)}</TableCell>
                      <TableCell>{code('importWarning', w.category)}</TableCell>
                      <TableCell>{w.fieldName ?? "—"}</TableCell>
                      <TableCell className="max-w-md truncate">{w.message}</TableCell>
                      <TableCell>
                        {w.resolved ? (
                          <Badge className="bg-green-100 text-green-800 hover:bg-green-100">{t("resolved")}</Badge>
                        ) : (
                          <Badge variant="outline">{t("open")}</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <ImportReview batch={batch} userId={userId} organizationId={organizationId} onChanged={fetchDetail} />
    </div>
  );
}
