/**
 * AI Usage Admin Page
 *
 * Displays all AI invocation audit log entries so administrators can review
 * every AI call made within the platform — who triggered it, which model,
 * what data class, and the corresponding audit reference ID.
 *
 * Part of: NZILAOS AI UX + Audit Completion — Part 6
 */

"use client";

export const dynamic = 'force-dynamic';

import { useLocale, useTranslations } from 'next-intl';
import { generateCSV } from '@/lib/csv-export';
import { localizedExportColumns } from '@/lib/export-locale';
import { useState, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import {
  Bot,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { ScrollRegion } from '@/components/ui/scroll-region';

interface AIUsageEntry {
  id: string;
  userId: string | null;
  organizationId: string | null;
  origin: string | null;
  timestamp: string;
  model: string | null;
  dataClass: string | null;
  auditRefId: string | null;
}

const DATA_CLASS_COLORS: Record<string, string> = {
  internal: 'bg-blue-100 text-blue-800',
  confidential: 'bg-orange-100 text-orange-800',
  public: 'bg-green-100 text-green-800',
  restricted: 'bg-red-100 text-red-800',
};

export default function AIUsagePage() {
  const tx = useTranslations('screens.aiUsagePage');
  const locale = useLocale();
  const [entries, setEntries] = useState<AIUsageEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const LIMIT = 50;

  const fetchEntries = useCallback(async (p: number) => {
    try {
      setLoading(true);
      const res = await fetch(`/api/admin/ai-usage?page=${p}&limit=${LIMIT}`);
      if (!res.ok) throw new Error('Failed to fetch AI usage data');
      const json = (await res.json()) as { data?: { entries?: AIUsageEntry[]; total?: number } };
      const data = json.data;
      if (!data || !Array.isArray(data.entries) || typeof data.total !== 'number') throw new Error('Unexpected AI usage response');
      setEntries(data.entries);
      setTotal(data.total);
    } catch {
      toast.error(tx('failedToLoadAiUsageLog'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchEntries(page);
  }, [page, fetchEntries]);

  const totalPages = Math.max(1, Math.ceil(total / LIMIT));

  const handleExportCSV = () => {
    const columns = localizedExportColumns<AIUsageEntry>([
      { header: 'Timestamp', accessor: e => e.timestamp }, { header: 'Origin', accessor: e => e.origin },
      { header: 'Model', accessor: e => e.model }, { header: 'DataClass', accessor: e => e.dataClass },
      { header: 'UserId', accessor: e => e.userId }, { header: 'OrganizationId', accessor: e => e.organizationId },
      { header: 'AuditRefId', accessor: e => e.auditRefId },
    ], locale);
    const csv = generateCSV(entries, columns);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-usage-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-purple-100 flex items-center justify-center">
            <Bot className="w-5 h-5 text-purple-600" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{tx('aiUsageLog')}</h1>
            <p className="text-sm text-gray-500">{tx('allAiInvocationsTotalTotalEntries', { total: total.toLocaleString(locale) })}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchEntries(page)}
            disabled={loading}
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
            <span className="ml-1">{tx('refresh')}</span>
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportCSV} disabled={entries.length === 0}>
            <Download className="w-4 h-4 mr-1" />
            {locale.toLowerCase().startsWith("fr") ? "Exporter en CSV" : "Export CSV"}
          </Button>
        </div>
      </div>

      {/* Policy notice */}
      <div className="flex items-start gap-2 p-3 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-sm">
        <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
        <span>{tx('aiGeneratedOutputsOnThisPlatform')}{' '}<strong>{tx('nonAuthoritative')}</strong>{tx('allEntriesBelowAreSubjectTo')}</span>
      </div>

      {/* Table */}
      <Card className="overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center h-48">
            <Loader2 className="w-8 h-8 animate-spin text-gray-400" />
          </div>
        ) : entries.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-48 text-gray-500">
            <Bot className="w-10 h-10 mb-2 opacity-30" />
            <p>{tx('noAiInvocationsRecordedYet')}</p>
          </div>
        ) : (
          <ScrollRegion className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-gray-50 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">
                  <th className="px-4 py-3">{tx('timestamp')}</th>
                  <th className="px-4 py-3">{tx('origin')}</th>
                  <th className="px-4 py-3">{tx('model')}</th>
                  <th className="px-4 py-3">{tx('dataClass')}</th>
                  <th className="px-4 py-3">{tx('userId')}</th>
                  <th className="px-4 py-3">{tx('orgId')}</th>
                  <th className="px-4 py-3">{tx('auditRef')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {entries.map((entry, i) => (
                  <motion.tr
                    key={entry.id}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.01 }}
                    className="hover:bg-gray-50 transition-colors"
                  >
                    <td className="px-4 py-3 whitespace-nowrap text-gray-600 font-mono text-xs">
                      {new Date(entry.timestamp).toLocaleString(locale)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-800 max-w-[220px] truncate" title={entry.origin ?? ''}>
                      {entry.origin ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-gray-700">
                      {entry.model ?? <span className="text-gray-500">—</span>}
                    </td>
                    <td className="px-4 py-3">
                      {entry.dataClass ? (
                        <Badge
                          className={`text-xs ${DATA_CLASS_COLORS[entry.dataClass] ?? 'bg-gray-100 text-gray-700'}`}
                        >
                          {entry.dataClass}
                        </Badge>
                      ) : (
                        <span className="text-gray-500">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-500 max-w-[120px] truncate" title={entry.userId ?? ''}>
                      {entry.userId ?? <span className="text-gray-500">{tx('anonymous')}</span>}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-500 max-w-[120px] truncate" title={entry.organizationId ?? ''}>
                      {entry.organizationId ?? <span className="text-gray-500">—</span>}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-500 max-w-[160px] truncate" title={entry.auditRefId ?? ''}>
                      {entry.auditRefId ?? <span className="text-gray-500">—</span>}
                    </td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </Card>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-gray-600">
          <span>{tx('pagePageOfTotalpagesTotalEntries', { page, totalPages, total: total.toLocaleString(locale) })}</span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page === 1 || loading}
            >
              <ChevronLeft className="w-4 h-4" />{tx('previous')}</Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page === totalPages || loading}
            >{tx('next')}<ChevronRight className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
