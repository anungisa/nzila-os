"use client";

import { useLocale, useTranslations } from 'next-intl';
import { useCodeLabel } from '@/lib/client/code-labels';
import { useState, useEffect, useCallback } from "react";
import {
  Copy,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Merge,
  AlertTriangle,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { envelopeData, failureLanguage, readApiFailure, readUserFailure, userFailureText } from "@/lib/client/api-envelope";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

// ─── Types ───────────────────────────────────────────────────────────────────

interface DuplicateMember {
  id: string;
  recordType: string;
  recordId: string;
  similarityScore: number | null;
  isAnchor: boolean;
}

interface DuplicateGroup {
  id: string;
  groupType: string;
  status: string;
  autoScore: number | null;
  matchReasons: Array<{ reason: string; score: number; detail?: string }>;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  members: DuplicateMember[];
}

interface DuplicatesResponse {
  groups: DuplicateGroup[];
  total: number;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: string }) {
  const t = useTranslations('screens.recordStatus');
  switch (status) {
    case "pending":
      return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100"><AlertTriangle className="mr-1 h-3 w-3" />{t('pending')}</Badge>;
    case "confirmed":
      return <Badge className="bg-red-100 text-red-800 hover:bg-red-100"><CheckCircle2 className="mr-1 h-3 w-3" />{t('confirmed')}</Badge>;
    case "dismissed":
      return <Badge className="bg-gray-100 text-gray-800 hover:bg-gray-100"><XCircle className="mr-1 h-3 w-3" />{t('dismissed')}</Badge>;
    case "merged":
      return <Badge className="bg-green-100 text-green-800 hover:bg-green-100"><Merge className="mr-1 h-3 w-3" />{t('merged')}</Badge>;
    default:
      return <Badge variant="outline">{status}</Badge>;
  }
}

function scoreColor(score: number | null): string {
  if (score === null) return "text-muted-foreground";
  if (score >= 0.9) return "text-red-700 font-bold";
  if (score >= 0.8) return "text-amber-700 font-semibold";
  return "text-yellow-700";
}

// ─── Component ──────────────────────────────────────────────────────────────

export default function DuplicateReviewConsole() {
  const tx = useTranslations('screens.duplicateReviewConsole');
  const code = useCodeLabel();
  const uiLocale = useLocale();
  const [data, setData] = useState<DuplicatesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("pending");
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setProblem(null);
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set("status", statusFilter);
      const res = await fetch(`/api/admin/duplicates?${params.toString()}`);
      if (!res.ok) throw await readApiFailure(res, tx('theDuplicateGroupsCouldNot'));
      // The route's own { groups, total } is what the framework wraps as { success, data, timestamp }.
      setData(envelopeData(await res.json()) as unknown as DuplicatesResponse);
    } catch (error) {
      setData(null);
      setProblem(userFailureText(error, tx('theDuplicateGroupsCouldNot'), failureLanguage(uiLocale)));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, tx, uiLocale]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const handleAction = async (groupId: string, action: "confirm" | "dismiss" | "merge") => {
    setActionLoading(groupId);
    setProblem(null);
    try {
      const res = await fetch("/api/admin/duplicates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ group_id: groupId, action }),
      });
      if (!res.ok) {
        setProblem(await readUserFailure(res, tx('theChangeCouldNotBe'), failureLanguage(uiLocale)));
        return;
      }
      await fetchData();
    } catch (error) {
      setProblem(userFailureText(error, tx('theChangeCouldNotBe'), failureLanguage(uiLocale)));
    } finally {
      setActionLoading(null);
    }
  };

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Copy className="h-6 w-6" />{tx('duplicateReview')}</h1>
          <p className="text-muted-foreground mt-1">{tx('reviewAndResolveDetectedDuplicateRecords')}</p>
        </div>
        <Button variant="outline" size="sm" onClick={fetchData} disabled={loading}>
          <RefreshCw className={`mr-1 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{' '}{tx('refresh')}</Button>
      </div>

      {/* Status Filter */}
      <div className="flex gap-2">
        {["pending", "confirmed", "dismissed", "merged", ""].map((s) => (
          <Button
            key={s}
            variant={statusFilter === s ? "default" : "outline"}
            size="sm"
            onClick={() => setStatusFilter(s)}
          >
            {s || tx('all')}
          </Button>
        ))}
      </div>

      {problem && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {problem}
        </p>
      )}

      {/* Groups */}
      {data?.groups.map((group) => (
        <Card key={group.id}>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <CardTitle className="text-base">
                  {tx('charatDuplicate', { charAt: group.groupType.charAt(0).toUpperCase() + group.groupType.slice(1) })}</CardTitle>
                <StatusBadge status={group.status} />
                <span className={`text-sm ${scoreColor(group.autoScore)}`}>{tx('score')}{' '}{group.autoScore !== null ? (group.autoScore * 100).toFixed(0) + "%" : "—"}
                </span>
              </div>
              {group.status === "pending" && (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleAction(group.id, "dismiss")}
                    disabled={actionLoading === group.id}
                  >
                    <XCircle className="mr-1 h-3 w-3" />{' '}{tx('dismiss')}</Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-red-700 border-red-200 hover:bg-red-50"
                    onClick={() => handleAction(group.id, "confirm")}
                    disabled={actionLoading === group.id}
                  >
                    <CheckCircle2 className="mr-1 h-3 w-3" />{' '}{tx('confirm')}</Button>
                  <Button
                    size="sm"
                    variant="default"
                    onClick={() => handleAction(group.id, "merge")}
                    disabled={actionLoading === group.id}
                  >
                    <Merge className="mr-1 h-3 w-3" />{' '}{tx('merge')}</Button>
                </div>
              )}
            </div>
          </CardHeader>
          <CardContent>
            {/* Match Reasons */}
            <div className="mb-3 flex flex-wrap gap-2">
              {group.matchReasons.map((r, i) => (
                <Badge key={i} variant="outline" className="text-xs">
                  {r.reason}: {(r.score * 100).toFixed(0)}%
                  {r.detail && <span className="ml-1 text-muted-foreground">{r.detail}</span>}
                </Badge>
              ))}
            </div>

            {/* Members Table */}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tx('role')}</TableHead>
                  <TableHead>{tx('type')}</TableHead>
                  <TableHead>{tx('recordId')}</TableHead>
                  <TableHead>{tx('similarity')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {group.members.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell>
                      {m.isAnchor ? (
                        <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100">{tx('anchor')}</Badge>
                      ) : (
                        <Badge variant="outline">{tx('duplicate')}</Badge>
                      )}
                    </TableCell>
                    <TableCell>{code('importRecordType', m.recordType)}</TableCell>
                    <TableCell className="font-mono text-xs">{m.recordId}</TableCell>
                    <TableCell className={scoreColor(m.similarityScore)}>
                      {m.similarityScore !== null ? (m.similarityScore * 100).toFixed(0) + "%" : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            {/* Reviewed info */}
            {group.reviewedBy && (
              <p className="text-xs text-muted-foreground mt-2">{tx('reviewedBy')}{' '}{group.reviewedBy}{' '}{tx('on')}{' '}{group.reviewedAt ? new Date(group.reviewedAt).toLocaleString(uiLocale) : "—"}
              </p>
            )}
          </CardContent>
        </Card>
      ))}

      {!loading && !problem && (!data?.groups || data.groups.length === 0) && (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">{tx('noDuplicateGroupsFound')}</CardContent>
        </Card>
      )}
    </div>
  );
}
