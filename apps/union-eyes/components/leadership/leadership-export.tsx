/**
 * Leadership Report Export Utilities
 *
 * PDF board summary and CSV detail export for leadership metrics.
 * Client-side generation for immediate download.
 *
 * @module components/leadership/leadership-export
 */

"use client";

import * as React from "react";
import { Download, FileText, Table2 } from "lucide-react";
import { useTranslations, useLocale } from "next-intl";
import { leadershipCSV, leadershipPrintableSummary, type ExportableMetrics } from "@/lib/exports/leadership-content";
export type { ExportableMetrics } from "@/lib/exports/leadership-content";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// ─── Types ────────────────────────────────────────────────────

export interface LeadershipExportProps {
  metrics: ExportableMetrics;
  onExportStarted?: (format: "pdf" | "csv") => void;
}

// ─── CSV Generation ───────────────────────────────────────────

function downloadBlob(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ─── Component ────────────────────────────────────────────────

export function LeadershipExport({ metrics, onExportStarted }: LeadershipExportProps) {
  const t = useTranslations("leadershipExport");
  const locale = useLocale();
  const handleCSV = () => {
    onExportStarted?.("csv");

    const combined = leadershipCSV(metrics, locale);

    downloadBlob(
      combined,
      `leadership-report-${new Date().toISOString().slice(0, 10)}.csv`,
      "text/csv;charset=utf-8;"
    );
  };

  const handlePDF = () => {
    onExportStarted?.("pdf");
    const html = leadershipPrintableSummary(metrics, locale);
    const printWindow = window.open("", "_blank");
    if (printWindow) {
      printWindow.document.write(html);
      printWindow.document.close();
      printWindow.focus();
      printWindow.print();
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm">
          <Download className="h-3.5 w-3.5 mr-1.5" />
          {t("export")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={handlePDF}>
          <FileText className="h-3.5 w-3.5 mr-2" />
          {t("pdfSummary")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={handleCSV}>
          <Table2 className="h-3.5 w-3.5 mr-2" />
          {t("csvDetail")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
