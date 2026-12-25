"use client";

/**
 * Phase 5B: Shared Clause Library Console (client component)
 * Integrates search, view, compare, share, and tag management
 */

import { useLocale, useTranslations } from 'next-intl';
import { useCodeLabel } from '@/lib/client/code-labels';
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { Plus, BookOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Checkbox } from "@/components/ui/checkbox";
import { ClauseLibrarySearch } from "@/components/clause-library/ClauseLibrarySearch";
import { ClauseViewer } from "@/components/clause-library/ClauseViewer";
import { ClauseCompareView } from "@/components/clause-library/ClauseCompareView";
import { ClauseSharingControls, sharingLevelOf } from "@/components/clause-library/ClauseSharingControls";
import { ClauseTagManager } from "@/components/clause-library/ClauseTagManager";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/use-toast";
import { envelopeData, readApiFailure } from "@/lib/client/api-envelope";
import type { ClauseDetailWire } from "@/lib/clause-library/clause-detail";
import { ClauseEditorDialog } from "@/components/clause-library/ClauseEditorDialog";

interface SearchFilters {
  query: string;
  clauseTypes: string[];
  sectors: string[];
  provinces: string[];
  sharingLevels: string[];
  includeExpired: boolean;
}

interface ClauseListItem {
  id: string;
  clauseNumber?: string | null;
  clauseTitle?: string;
  clauseText?: string;
  clauseType?: string;
  sharingLevel?: string;
  sector?: string | null;
  sourceOrganization?: { organizationName?: string } | null;
}

interface ClausesData {
  clauses?: ClauseListItem[];
  total?: number;
  page?: number;
  limit?: number;
  pagination?: { totalPages: number };
}

type SelectedClause = ClauseDetailWire;

interface ComparisonData {
  clauses: React.ComponentProps<typeof ClauseCompareView>['clauses'];
  analysis?: React.ComponentProps<typeof ClauseCompareView>['analysis'];
}

export function ClauseLibraryConsole({ initialQuery = "" }: { initialQuery?: string }) {
  const tx = useTranslations('screens.clauseLibraryConsole')
  const code = useCodeLabel();
  const uiLocale = useLocale();
  const { toast } = useToast();
  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<"browse" | "view" | "compare">("browse");
  const [searchFilters, setSearchFilters] = useState<SearchFilters>({
    query: initialQuery,
    clauseTypes: [],
    sectors: [],
    provinces: [],
    sharingLevels: [],
    includeExpired: false,
  });
  const [selectedClauseId, setSelectedClauseId] = useState<string | null>(null);
  const [selectedClauseIds, setSelectedClauseIds] = useState<string[]>([]);
  const [comparisonNotes, setComparisonNotes] = useState("");
  const [sharingDialogOpen, setSharingDialogOpen] = useState(false);
  // The clause editor: closed, adding a clause (no clause), or changing the selected one.
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorClause, setEditorClause] = useState<SelectedClause | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [clausesData, setClausesData] = useState<ClausesData | null>(null);
  const [isLoadingClauses, setIsLoadingClauses] = useState(false);
  const [selectedClause, setSelectedClause] = useState<SelectedClause | null>(null);
  const [comparisonData, setComparisonData] = useState<ComparisonData | null>(null);
  const [isLoadingClause, setIsLoadingClause] = useState(false);
  const [isLoadingComparison, setIsLoadingComparison] = useState(false);
  const pageSize = 20;
  
  // Use ref to track if we're currently fetching to prevent race conditions
  const isFetchingRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const lastFetchParamsRef = useRef<string>("");

  // Create stable filter key for dependency tracking
  const filterKey = useMemo(() => 
    JSON.stringify({
      query: searchFilters.query,
      clauseTypes: searchFilters.clauseTypes,
      sectors: searchFilters.sectors,
      provinces: searchFilters.provinces,
      sharingLevels: searchFilters.sharingLevels,
      includeExpired: searchFilters.includeExpired,
      page: currentPage,
    }),
    [searchFilters.query, searchFilters.clauseTypes, searchFilters.sectors, 
     searchFilters.provinces, searchFilters.sharingLevels, searchFilters.includeExpired, currentPage]
  );

  // Prevent hydration issues
  useEffect(() => {
    setMounted(true);
  }, []);

  // Fetch clause list
  useEffect(() => {
    const fetchClauses = async () => {
      const params = new URLSearchParams({
        page: currentPage.toString(),
        limit: pageSize.toString(),
        ...(searchFilters.query && { search: searchFilters.query }),
        ...(searchFilters.clauseTypes.length > 0 && {
          clauseTypes: searchFilters.clauseTypes.join(","),
        }),
        ...(searchFilters.sectors.length > 0 && {
          sectors: searchFilters.sectors.join(","),
        }),
        ...(searchFilters.provinces.length > 0 && {
          provinces: searchFilters.provinces.join(","),
        }),
        ...(searchFilters.sharingLevels.length > 0 && {
          sharingLevels: searchFilters.sharingLevels.join(","),
        }),
        includeExpired: searchFilters.includeExpired.toString(),
      });
      
      const paramsString = params.toString();
      
      // Prevent duplicate fetches with same parameters
      if (isFetchingRef.current || lastFetchParamsRef.current === paramsString) {
        return;
      }
      
      lastFetchParamsRef.current = paramsString;
      
      // Cancel any previous fetch
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      
      abortControllerRef.current = new AbortController();
      isFetchingRef.current = true;
      setIsLoadingClauses(true);
      
      try {
        const response = await fetch(`/api/clause-library?${params}`, {
          signal: abortControllerRef.current.signal,
        });
        
        if (response.ok) {
          // The route's { clauses, total, page, limit } is what the framework wraps as { success, data, timestamp }.
          setClausesData(envelopeData(await response.json()) as unknown as ClausesData);
        } else if (response.status === 401) {
          setClausesData({ clauses: [], total: 0, page: currentPage, limit: pageSize });
        } else {
          setClausesData({ clauses: [], total: 0, page: currentPage, limit: pageSize });
        }
      } catch (error) {
        if (error instanceof Error && error.name !== 'AbortError') {
          setClausesData({ clauses: [], total: 0, page: currentPage, limit: pageSize });
        }
      } finally {
        isFetchingRef.current = false;
        setIsLoadingClauses(false);
      }
    };

    if (mounted) {
      fetchClauses();
    }
    
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, mounted, pageSize]);

  const handleSearch = useCallback((filters: SearchFilters) => {
    setSearchFilters(filters);
    setCurrentPage(1);
  }, []);

  // The clause as the route sends it: the framework wraps what it returns as { success, data, timestamp }.
  const loadClause = async (clauseId: string): Promise<SelectedClause> => {
    const response = await fetch(`/api/clause-library/${clauseId}`);
    if (!response.ok) throw await readApiFailure(response, "The clause could not be loaded");
    return envelopeData(await response.json()) as unknown as SelectedClause;
  };

  const handleViewClause = async (clauseId: string) => {
    setSelectedClauseId(clauseId);
    setActiveTab("view");
    setIsLoadingClause(true);
    
    try {
      setSelectedClause(await loadClause(clauseId));
    } catch (_error) {
      toast({
        title: tx('error'),
        description: tx('failedToLoadClauseDetails'),
        variant: "destructive",
      });
      setSelectedClause(null);
    } finally {
      setIsLoadingClause(false);
    }
  };

  const reloadClause = async (clauseId: string) => {
    setSelectedClause(await loadClause(clauseId));
  };

  const handleToggleCompare = (clauseId: string) => {
    setSelectedClauseIds((prev) => {
      if (prev.includes(clauseId)) {
        return prev.filter((id) => id !== clauseId);
      }
      if (prev.length >= 10) {
        toast({
          title: tx('maximumReached'),
          description: tx('youCanCompareUpTo10'),
          variant: "destructive",
        });
        return prev;
      }
      return [...prev, clauseId];
    });
  };

  const fetchComparison = async () => {
    if (selectedClauseIds.length < 2) return;
    
    setIsLoadingComparison(true);
    try {
      const response = await fetch("/api/clause-library/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clauseIds: selectedClauseIds, comparisonNotes }),
      });
      
      if (response.ok) {
        // The route's { clauses, analysis } is what the framework wraps as { success, data, timestamp }.
        setComparisonData(envelopeData(await response.json()) as unknown as ComparisonData);
      } else {
        toast({
          title: tx('error'),
          description: tx('failedToLoadComparison'),
          variant: "destructive",
        });
        setComparisonData(null);
      }
    } catch (_error) {
      toast({
        title: tx('error'),
        description: tx('failedToLoadComparison'),
        variant: "destructive",
      });
      setComparisonData(null);
    } finally {
      setIsLoadingComparison(false);
    }
  };

  const handleStartComparison = () => {
    if (selectedClauseIds.length < 2) {
      toast({
        title: tx('selectMoreClauses'),
        description: tx('pleaseSelectAtLeast2Clauses'),
        variant: "destructive",
      });
      return;
    }
    setActiveTab("compare");
    fetchComparison();
  };

  const handleRemoveFromComparison = (clauseId: string) => {
    setSelectedClauseIds((prev) => {
      const newIds = prev.filter((id) => id !== clauseId);
      if (newIds.length >= 2) {
        return newIds;
      } else {
        setComparisonData(null);
        if (newIds.length < 2 && activeTab === "compare") {
          setActiveTab("browse");
        }
        return newIds;
      }
    });
  };

  // Re-fetch comparison when clause IDs change and we're on compare tab
  useEffect(() => {
    if (activeTab === "compare" && selectedClauseIds.length >= 2) {
      fetchComparison();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedClauseIds, activeTab]);

  if (!mounted) {
    return (
      <div className="container mx-auto py-6">
        <div className="flex items-center justify-center h-96">
          <div className="text-muted-foreground">{tx('loading')}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="container mx-auto py-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
            <BookOpen className="h-8 w-8" />{tx('sharedClauseLibrary')}</h1>
          <p className="text-muted-foreground">{tx('searchAndCompareCollectiveAgreementClauses')}</p>
        </div>
        <Button
          onClick={() => {
            setEditorClause(null);
            setEditorOpen(true);
          }}
        >
          <Plus className="mr-2 h-4 w-4" />{tx('addClause')}</Button>
      </div>

      {/* Search */}
      <ClauseLibrarySearch onSearch={handleSearch} isLoading={isLoadingClauses} initialQuery={initialQuery} />

      {/* Comparison Bar */}
      {selectedClauseIds.length > 0 && (
        <Card>
          <CardContent className="flex items-center justify-between py-4">
            <div className="flex items-center gap-2">
              <Badge variant="secondary">{tx('countSelected', { count: selectedClauseIds.length })}</Badge>
              <span className="text-sm text-muted-foreground">{tx('forComparison')}</span>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setSelectedClauseIds([])}>{tx('clear')}</Button>
              <Button onClick={handleStartComparison} disabled={selectedClauseIds.length < 2}>{tx('compare')}</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Main Content */}
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as "browse" | "view" | "compare")}>
        <TabsList>
          <TabsTrigger value="browse">{tx('browse')}</TabsTrigger>
          <TabsTrigger value="view" disabled={!selectedClauseId}>{tx('view')}</TabsTrigger>
          <TabsTrigger value="compare" disabled={selectedClauseIds.length < 2}>{tx('compareCount', { count: selectedClauseIds.length })}</TabsTrigger>
        </TabsList>

        {/* Browse Tab */}
        <TabsContent value="browse" className="space-y-4">
          {isLoadingClauses ? (
            <div className="text-center py-12 text-muted-foreground">{tx('loadingClauses')}</div>
          ) : !clausesData?.clauses?.length ? (
            <div className="text-center py-12 text-muted-foreground">{tx('noClausesFoundTryAdjustingYour')}</div>
          ) : (
            <>
              <div className="grid gap-4 md:grid-cols-2">
                {clausesData?.clauses?.map((clause: ClauseListItem) => (
                  <Card key={clause.id} className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => handleViewClause(clause.id)}>
                    <CardHeader>
                      <div className="flex items-start justify-between">
                        <div className="flex-1">
                          <CardTitle className="text-lg">
                            {clause.clauseNumber && (
                              <span className="text-muted-foreground mr-2">
                                {clause.clauseNumber}
                              </span>
                            )}
                            <button type="button" className="text-left hover:underline" onClick={(e) => { e.stopPropagation(); void handleViewClause(clause.id); }}>{clause.clauseTitle}</button>
                          </CardTitle>
                          <CardDescription className="mt-1">
                            {clause.sourceOrganization?.organizationName}
                          </CardDescription>
                        </div>
                        <Checkbox
                          aria-label={tx('compareClause', { title: clause.clauseTitle ?? '' })}
                          checked={selectedClauseIds.includes(clause.id)}
                          onCheckedChange={() => handleToggleCompare(clause.id)}
                          onClick={(e) => e.stopPropagation()}
                        />
                      </div>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-2">
                        <p className="text-sm text-muted-foreground line-clamp-2">
                          {clause.clauseText}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {clause.clauseType && <Badge variant="outline">{code('clauseType', clause.clauseType)}</Badge>}
                          {clause.sharingLevel && <Badge variant="secondary">{code('sharingLevel', clause.sharingLevel)}</Badge>}
                          {clause.sector && <Badge variant="outline">{code('clauseSector', clause.sector)}</Badge>}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>

              {/* Pagination */}
              {clausesData?.pagination && (
                <div className="flex justify-center gap-2">
                  <Button
                    variant="outline"
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                  >{tx('previous')}</Button>
                  <div className="flex items-center px-4 text-sm text-muted-foreground">{tx('pageCurrentpageOfTotalpages', { currentPage, totalPages: clausesData.pagination.totalPages })}
                  </div>
                  <Button
                    variant="outline"
                    onClick={() => setCurrentPage((p) => p + 1)}
                    disabled={currentPage >= clausesData.pagination.totalPages}
                  >{tx('next')}</Button>
                </div>
              )}
            </>
          )}
        </TabsContent>

        {/* View Tab */}
        <TabsContent value="view" className="space-y-6">
          {isLoadingClause ? (
            <div className="text-center py-12 text-muted-foreground">{tx('loadingClauseDetails')}</div>
          ) : selectedClause ? (
            <>
              <ClauseViewer
                clause={selectedClause}
                isOwner={selectedClause.isOwner}
                onEdit={() => {
                  setEditorClause(selectedClause);
                  setEditorOpen(true);
                }}
                onDelete={async () => {
                  try {
                    const response = await fetch(`/api/clause-library/${selectedClause.id}`, {
                      method: "DELETE",
                    });
                    
                    if (response.ok) {
                      toast({
                        title: tx('clauseDeleted'),
                        description: tx('theClauseHasBeenRemovedFrom'),
                      });
                      setActiveTab("browse");
                      setSelectedClauseId(null);
                      setSelectedClause(null);
                      setSearchFilters({ ...searchFilters });
                    } else {
                      throw new Error("Failed to delete");
                    }
                  } catch (_error) {
                    toast({
                      title: tx('error'),
                      description: tx('failedToDeleteClause'),
                      variant: "destructive",
                    });
                  }
                }}
                onCompare={() => {
                  handleToggleCompare(selectedClause.id);
                  handleStartComparison();
                }}
                onShare={() => setSharingDialogOpen(true)}
              />

              {selectedClause.isOwner && (
                <ClauseTagManager
                  clauseId={selectedClause.id}
                  tags={selectedClause.tags}
                  isOwner={selectedClause.isOwner}
                  onAddTag={async (tagName) => {
                    try {
                      const response = await fetch(`/api/clause-library/${selectedClause.id}/tags`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ tagName }),
                      });
                      
                      if (response.ok) {
                        await reloadClause(selectedClause.id);
                        toast({
                          title: tx('tagAdded'),
                          description: tx('tagTagnameHasBeenAddedTo', { tagName }),
                        });
                      } else {
                        throw new Error("Failed to add tag");
                      }
                    } catch (_error) {
                      toast({
                        title: tx('error'),
                        description: tx('failedToAddTag'),
                        variant: "destructive",
                      });
                    }
                  }}
                  onRemoveTag={async (tagName) => {
                    try {
                      const response = await fetch(`/api/clause-library/${selectedClause.id}/tags`, {
                        method: "DELETE",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ tagName }),
                      });
                      
                      if (response.ok) {
                        await reloadClause(selectedClause.id);
                        toast({
                          title: tx('tagRemoved'),
                          description: tx('tagTagnameHasBeenRemoved', { tagName }),
                        });
                      } else {
                        throw new Error("Failed to remove tag");
                      }
                    } catch (_error) {
                      toast({
                        title: tx('error'),
                        description: tx('failedToRemoveTag'),
                        variant: "destructive",
                      });
                    }
                  }}
                />
              )}

              <ClauseSharingControls
                open={sharingDialogOpen}
                onOpenChange={setSharingDialogOpen}
                clauseId={selectedClause.id}
                currentSettings={{
                  sharingLevel: sharingLevelOf(selectedClause.sharingLevel),
                  sharedWithOrgIds: selectedClause.sharedWithOrgIds ?? undefined,
                  isAnonymized: selectedClause.isAnonymized === true,
                  originalEmployerName: selectedClause.originalEmployerName ?? undefined,
                  anonymizedEmployerName: selectedClause.anonymizedEmployerName ?? undefined,
                }}
                onSave={async (settings) => {
                  // A refusal is thrown to the dialog, which shows it and stays open; the dialog closes only for a change the server accepted.
                  const response = await fetch(`/api/clause-library/${selectedClause.id}/share`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(settings),
                  });
                  if (!response.ok) throw await readApiFailure(response, tx('theSharingSettingsCouldNot'));
                  try {
                    await reloadClause(selectedClause.id);
                  } catch {
                    toast({
                      title: tx('sharingUpdated'),
                      description: tx('theChangeWasSavedButThe'),
                      variant: "destructive",
                    });
                    return;
                  }
                  toast({
                    title: tx('sharingUpdated'),
                    description: tx('clauseSharingSettingsHaveBeenUpdated'),
                  });
                }}
              />
            </>
          ) : (
            <div className="text-center py-12 text-muted-foreground">{tx('noClauseSelectedClickOnA')}</div>
          )}
        </TabsContent>

        {/* Compare Tab */}
        <TabsContent value="compare">
          {isLoadingComparison ? (
            <div className="text-center py-12 text-muted-foreground">{tx('loadingComparison')}</div>
          ) : comparisonData ? (
            <ClauseCompareView
              clauses={comparisonData.clauses}
              analysis={comparisonData.analysis}
              onRemoveClause={handleRemoveFromComparison}
              onExport={() => {
                let report = tx('clauseComparisonReport') + "\n";
                report += "=".repeat(80) + "\n\n";
                report += tx('generatedDate', { date: new Date().toLocaleString(uiLocale) }) + "\n";
                report += tx('comparingCountClauses', { count: comparisonData.clauses.length }) + "\n\n";
                
                if (comparisonNotes) {
                  report += tx('notes') + "\n";
                  report += comparisonNotes + "\n\n";
                }
                
                report += tx('analysisSummary') + "\n";
                report += "-".repeat(80) + "\n";
                report += tx('totalClausesCount', { count: String(comparisonData.analysis?.statistics.totalClauses || 0) }) + "\n";
                report += tx('averageLengthCountCharacters', { count: String(comparisonData.analysis?.statistics.averageTextLength || 0) }) + "\n";
                report += tx('uniqueTypesCount', { count: String(comparisonData.analysis?.statistics.uniqueTypes || 0) }) + "\n";
                report += tx('uniqueSectorsCount', { count: String(comparisonData.analysis?.statistics.uniqueSectors || 0) }) + "\n";
                report += tx('uniqueProvincesCount', { count: String(comparisonData.analysis?.statistics.uniqueProvinces || 0) }) + "\n";
                if (comparisonData.analysis?.differences.dateRanges) report += tx('dateRangeRange', { range: comparisonData.analysis.differences.dateRanges }) + "\n";
                report += "\n";
                
                if ((comparisonData.analysis?.commonKeywords?.length ?? 0) > 0) {
                  report += tx('commonKeywordsKeywords', { keywords: comparisonData.analysis?.commonKeywords?.join(", ") ?? "" }) + "\n\n";
                }
                
                report += tx('clauses') + "\n";
                report += "=".repeat(80) + "\n\n";
                
                comparisonData.clauses.forEach((clause, index: number) => {
                  report += `${index + 1}. ${clause.clauseTitle}\n`;
                  report += "-".repeat(80) + "\n";
                  report += tx('organizationName', { name: clause.sourceOrganization?.organizationName || tx('anonymized') }) + "\n";
                  report += tx('typeValue', { value: code('clauseType', clause.clauseType ?? 'other') }) + "\n";
                  report += tx('sharingLevelValue', { value: code('sharingLevel', clause.sharingLevel) }) + "\n";
                  if (clause.sector) report += tx('sectorValue', { value: code('clauseSector', clause.sector) }) + "\n";
                  if (clause.province) report += tx('provinceValue', { value: code('province', clause.province) }) + "\n";
                  if (clause.effectiveDate) report += tx('effectiveValue', { value: clause.effectiveDate }) + "\n";
                  report += "\n" + tx('clauseText') + `\n${clause.clauseText}\n\n`;
                  if (clause.tags?.length) {
                    report += tx('tagsTags', { tags: clause.tags.map((t) => t.tagName).join(", ") }) + "\n";
                  }
                  report += "\n";
                });
                
                const blob = new Blob([report], { type: "text/plain" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `clause-comparison-${new Date().toISOString().split("T")[0]}.txt`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
                
                toast({
                  title: tx('reportExported'),
                  description: tx('comparisonReportHasBeenDownloaded'),
                });
              }}
              comparisonNotes={comparisonNotes}
              onNotesChange={setComparisonNotes}
            />
          ) : (
            <div className="text-center py-12 text-muted-foreground">{tx('selectAtLeast2ClausesTo')}</div>
          )}
        </TabsContent>
      </Tabs>

      <ClauseEditorDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        clause={editorClause}
        onSaved={async (clauseId) => {
          // The list is read again so a new or changed clause shows; the open clause is reloaded so its wording is the saved one.
          setSearchFilters((filters) => ({ ...filters }));
          if (clauseId && selectedClauseId === clauseId) {
            try {
              await reloadClause(clauseId);
            } catch {
              toast({ title: tx('clauseSaved'), description: tx('theClauseCouldNotBeReloaded'), variant: "destructive" });
            }
          }
          toast({ title: editorClause ? tx('clauseUpdated') : tx('clauseAdded'), description: tx('theClauseLibraryHasBeenUpdated') });
        }}
      />
    </div>
  );
}
