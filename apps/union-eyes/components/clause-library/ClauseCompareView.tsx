"use client";

/**
 * Phase 5B: Clause Compare View Component
 * Side-by-side comparison of 2-10 clauses with analysis
 */

import { useLocale, useTranslations } from 'next-intl';
import { useCodeLabel } from '@/lib/client/code-labels';
import { useState } from "react";
import { recordedDay } from "@/lib/client/day";
import { X, Download, ChevronLeft, ChevronRight } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { ScrollRegion } from '@/components/ui/scroll-region';

interface CompareClause {
  id: string;
  clauseNumber?: string;
  clauseTitle: string;
  clauseText: string;
  clauseType: string;
  sector?: string;
  province?: string;
  effectiveDate?: string;
  expiryDate?: string;
  sharingLevel: string;
  /** Absent when the clause is anonymized and shared by another organization: its source is not disclosed (lib/clause-library/source-projection.ts). */
  sourceOrganization?: {
    id: string;
    organizationName: string | null;
  };
  tags?: Array<{ tagName: string }>;
}

interface ComparisonAnalysis {
  commonKeywords: string[];
  differences: {
    clauseTypes: string[];
    sectors: string[];
    provinces: string[];
    dateRanges: string;
    sharingLevels: string[];
  };
  statistics: {
    totalClauses: number;
    averageTextLength: number;
    uniqueTypes: number;
    uniqueSectors: number;
    uniqueProvinces: number;
  };
}

interface ClauseCompareViewProps {
  clauses: CompareClause[];
  analysis?: ComparisonAnalysis;
  onRemoveClause: (clauseId: string) => void;
  onExport?: () => void;
  comparisonNotes?: string;
  onNotesChange?: (notes: string) => void;
}

export function ClauseCompareView({
  clauses,
  analysis,
  onRemoveClause,
  onExport,
  comparisonNotes,
  onNotesChange,
}: ClauseCompareViewProps) {
  const tx = useTranslations('screens.clauseCompareView');
  const code = useCodeLabel();
  const uiLocale = useLocale();
  const clauseTypeLabels: Record<string, string> = {
    wages: tx('wages'),
    benefits: tx('benefits'),
    hours_of_work: tx('hours'),
    overtime: tx('overtime'),
    vacation: tx('vacation'),
    sick_leave: tx('sickLeave'),
    grievance_procedure: tx('grievance'),
    discipline: tx('discipline'),
    seniority: tx('seniority'),
    health_safety: tx('hS'),
    job_security: tx('jobSecurity'),
    pension: tx('pension'),
    other: tx('other'),
  };
  const [scrollPosition, setScrollPosition] = useState(0);
  const maxScroll = Math.max(0, clauses.length - 2);

  const visibleClauses = clauses.slice(scrollPosition, scrollPosition + 2);

  const handleScrollLeft = () => {
    setScrollPosition(Math.max(0, scrollPosition - 1));
  };

  const handleScrollRight = () => {
    setScrollPosition(Math.min(maxScroll, scrollPosition + 1));
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">{tx('clauseComparison')}</h2>
          <p className="text-sm text-muted-foreground">{tx('comparingCountClauseCount', { count: clauses.length })}
          </p>
        </div>
        {onExport && (
          <Button variant="outline" onClick={onExport}>
            <Download className="mr-2 h-4 w-4" />{tx('exportReport')}</Button>
        )}
      </div>

      {/* Analysis Summary */}
      {analysis && (
        <Card>
          <CardHeader>
            <CardTitle>{tx('analysisSummary')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Statistics */}
            <div className="grid gap-4 md:grid-cols-5">
              <div>
                <div className="text-2xl font-bold">{analysis.statistics.totalClauses}</div>
                <div className="text-xs text-muted-foreground">{tx('clauses')}</div>
              </div>
              <div>
                <div className="text-2xl font-bold">{analysis.statistics.averageTextLength}</div>
                <div className="text-xs text-muted-foreground">{tx('avgLength')}</div>
              </div>
              <div>
                <div className="text-2xl font-bold">{analysis.statistics.uniqueTypes}</div>
                <div className="text-xs text-muted-foreground">{tx('uniqueTypes')}</div>
              </div>
              <div>
                <div className="text-2xl font-bold">{analysis.statistics.uniqueSectors}</div>
                <div className="text-xs text-muted-foreground">{tx('sectors')}</div>
              </div>
              <div>
                <div className="text-2xl font-bold">{analysis.statistics.uniqueProvinces}</div>
                <div className="text-xs text-muted-foreground">{tx('provinces')}</div>
              </div>
            </div>

            <Separator />

            {/* Common Keywords */}
            {analysis.commonKeywords.length > 0 && (
              <div>
                <div className="text-sm font-medium mb-2">{tx('commonKeywords')}</div>
                <div className="flex flex-wrap gap-2">
                  {analysis.commonKeywords.map((keyword) => (
                    <Badge key={keyword} variant="secondary">
                      {keyword}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {/* Differences */}
            <div>
              <div className="text-sm font-medium mb-2">{tx('keyDifferences')}</div>
              <div className="space-y-2 text-sm">
                {analysis.differences.clauseTypes.length > 1 && (
                  <div>
                    <span className="font-medium">{tx('types')}</span>{" "}
                    {analysis.differences.clauseTypes.map((type) => code('clauseType', type)).join(", ")}
                  </div>
                )}
                {analysis.differences.sectors.length > 1 && (
                  <div>
                    <span className="font-medium">{tx('sectors2')}</span>{" "}
                    {analysis.differences.sectors.map((sector) => code('clauseSector', sector)).join(", ")}
                  </div>
                )}
                {analysis.differences.provinces.length > 1 && (
                  <div>
                    <span className="font-medium">{tx('provinces2')}</span>{" "}
                    {analysis.differences.provinces.map((province) => code('province', province)).join(", ")}
                  </div>
                )}
                {analysis.differences.dateRanges && (
                  <div>
                    <span className="font-medium">{tx('dateRange')}</span>{" "}
                    {analysis.differences.dateRanges}
                  </div>
                )}
                {analysis.differences.sharingLevels.length > 1 && (
                  <div>
                    <span className="font-medium">{tx('sharingLevels')}</span>{" "}
                    {analysis.differences.sharingLevels.map((level) => code('sharingLevel', level)).join(", ")}
                  </div>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Comparison Notes */}
      {onNotesChange && (
        <Card>
          <CardHeader>
            <CardTitle>{tx('comparisonNotes')}</CardTitle>
          </CardHeader>
          <CardContent>
            <Textarea aria-label={tx('addNotesAboutThisComparison')}
              value={comparisonNotes || ""}
              onChange={(e) => onNotesChange(e.target.value)}
              placeholder={tx('addNotesAboutThisComparison')}
              rows={3}
            />
          </CardContent>
        </Card>
      )}

      {/* Side-by-Side Comparison */}
      <div className="relative">
        {/* Scroll Controls */}
        {clauses.length > 2 && (
          <div className="flex items-center justify-between mb-4">
            <Button
              variant="outline"
              size="sm"
              onClick={handleScrollLeft}
              disabled={scrollPosition === 0}
            >
              <ChevronLeft className="h-4 w-4" />{tx('previous')}</Button>
            <div className="text-sm text-muted-foreground">{tx('showingScrollpositionCountOfCount2', { scrollPosition: scrollPosition + 1, count: Math.min(scrollPosition + 2, clauses.length), count2: clauses.length })}
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={handleScrollRight}
              disabled={scrollPosition >= maxScroll}
            >{tx('next')}<ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        )}

        {/* Comparison Grid */}
        <div className="grid gap-4 md:grid-cols-2">
          {visibleClauses.map((clause) => (
            <Card key={clause.id} className="relative">
              <Button
                variant="ghost"
                size="icon"
                className="absolute right-2 top-2 h-6 w-6"
                      aria-label={tx('removeClause', { name: clause.clauseTitle })}
                onClick={() => onRemoveClause(clause.id)}
              >
                <X className="h-4 w-4" />
              </Button>

              <CardHeader className="pr-10">
                <div className="space-y-2">
                  <CardTitle className="text-lg">
                    {clause.clauseNumber && (
                      <span className="text-muted-foreground mr-2">
                        {clause.clauseNumber}
                      </span>
                    )}
                    {clause.clauseTitle}
                  </CardTitle>
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="outline">
                      {clauseTypeLabels[clause.clauseType] || clause.clauseType}
                    </Badge>
                    <Badge variant="secondary">{code('sharingLevel', clause.sharingLevel)}</Badge>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-4">
                {/* Organization */}
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-1">{tx('organization')}</div>
                  <div className="text-sm">{clause.sourceOrganization?.organizationName ?? tx('anonymized')}</div>
                </div>

                {/* Details Grid */}
                <div className="grid grid-cols-2 gap-2 text-sm">
                  {clause.sector && (
                    <div>
                      <div className="text-xs text-muted-foreground">{tx('sector')}</div>
                      <div>{code('clauseSector', clause.sector)}</div>
                    </div>
                  )}
                  {clause.province && (
                    <div>
                      <div className="text-xs text-muted-foreground">{tx('province')}</div>
                      <div>{code('province', clause.province)}</div>
                    </div>
                  )}
                  {clause.effectiveDate && (
                    <div>
                      <div className="text-xs text-muted-foreground">{tx('effective')}</div>
                      <div>{recordedDay(clause.effectiveDate).toLocaleDateString(uiLocale, { month: 'short', year: 'numeric' })}</div>
                    </div>
                  )}
                  {clause.expiryDate && (
                    <div>
                      <div className="text-xs text-muted-foreground">{tx('expiry')}</div>
                      <div>{recordedDay(clause.expiryDate).toLocaleDateString(uiLocale, { month: 'short', year: 'numeric' })}</div>
                    </div>
                  )}
                </div>

                <Separator />

                {/* Clause Text */}
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-2">{tx('clauseText')}</div>
                  <ScrollArea className="h-[300px]">
                    <div className="text-sm whitespace-pre-wrap pr-4">
                      {clause.clauseText}
                    </div>
                  </ScrollArea>
                </div>

                {/* Tags */}
                {clause.tags && clause.tags.length > 0 && (
                  <>
                    <Separator />
                    <div>
                      <div className="text-xs font-medium text-muted-foreground mb-2">{tx('tags')}</div>
                      <div className="flex flex-wrap gap-1">
                        {clause.tags.map((tag, idx) => (
                          <Badge key={idx} variant="secondary" className="text-xs">
                            {tag.tagName}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      {/* Comparison Table */}
      <Card>
        <CardHeader>
          <CardTitle>{tx('comparisonTable')}</CardTitle>
        </CardHeader>
        <CardContent>
          <ScrollRegion className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="text-left py-2 font-medium">{tx('attribute')}</th>
                  {clauses.map((clause) => (
                    <th key={clause.id} className="text-left py-2 font-medium">
                      {clause.clauseNumber || clause.clauseTitle.substring(0, 20)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="border-b">
                  <td className="py-2 text-muted-foreground">{tx('type')}</td>
                  {clauses.map((clause) => (
                    <td key={clause.id} className="py-2">
                      {clauseTypeLabels[clause.clauseType] || clause.clauseType}
                    </td>
                  ))}
                </tr>
                <tr className="border-b">
                  <td className="py-2 text-muted-foreground">{tx('organization')}</td>
                  {clauses.map((clause) => (
                    <td key={clause.id} className="py-2">
                      {clause.sourceOrganization?.organizationName ?? tx('anonymized')}
                    </td>
                  ))}
                </tr>
                <tr className="border-b">
                  <td className="py-2 text-muted-foreground">{tx('sector')}</td>
                  {clauses.map((clause) => (
                    <td key={clause.id} className="py-2">
                      {clause.sector ? code('clauseSector', clause.sector) : "-"}
                    </td>
                  ))}
                </tr>
                <tr className="border-b">
                  <td className="py-2 text-muted-foreground">{tx('province')}</td>
                  {clauses.map((clause) => (
                    <td key={clause.id} className="py-2">
                      {clause.province ? code('province', clause.province) : "-"}
                    </td>
                  ))}
                </tr>
                <tr className="border-b">
                  <td className="py-2 text-muted-foreground">{tx('effectiveDate')}</td>
                  {clauses.map((clause) => (
                    <td key={clause.id} className="py-2">
                      {clause.effectiveDate
                        ? new Date(recordedDay(clause.effectiveDate)).toLocaleDateString(uiLocale, { dateStyle: 'medium' })
                        : "-"}
                    </td>
                  ))}
                </tr>
                <tr className="border-b">
                  <td className="py-2 text-muted-foreground">{tx('sharingLevel')}</td>
                  {clauses.map((clause) => (
                    <td key={clause.id} className="py-2">
                      <Badge variant="outline" className="text-xs">
                        {code('sharingLevel', clause.sharingLevel)}
                      </Badge>
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2 text-muted-foreground">{tx('textLength')}</td>
                  {clauses.map((clause) => (
                    <td key={clause.id} className="py-2">
                      {tx('countChars', { count: clause.clauseText.length })}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </ScrollRegion>
        </CardContent>
      </Card>
    </div>
  );
}

