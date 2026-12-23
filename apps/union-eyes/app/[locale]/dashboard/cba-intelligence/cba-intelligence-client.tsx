"use client";

import { useTranslations } from 'next-intl';
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { SourceRegistryTable } from "@/components/cba-intelligence/source-registry-table";
import { IngestionMonitor } from "@/components/cba-intelligence/ingestion-monitor";
import { AgreementExplorer } from "@/components/cba-intelligence/agreement-explorer";
import { ReviewQueue } from "@/components/cba-intelligence/review-queue";
import { BenchmarkView } from "@/components/cba-intelligence/benchmark-view";
import { FreshnessDashboard } from "@/components/cba-intelligence/freshness-dashboard";
import { OperationalHealthPanel } from "@/components/cba-intelligence/operational-health-panel";
import { useOperationalHealth } from "@/components/cba-intelligence/use-operational-health";
import { Database } from "lucide-react";

type HealthLevel = "healthy" | "warning" | "critical";

interface HealthCheck {
  name: string;
  level: HealthLevel;
}

export interface CbaTabHealth {
  ingestion: HealthLevel;
  review: HealthLevel;
  freshness: HealthLevel;
}

function maxLevel(levels: HealthLevel[]): HealthLevel {
  if (levels.includes("critical")) return "critical";
  if (levels.includes("warning")) return "warning";
  return "healthy";
}

export function deriveCbaTabHealth(checks: HealthCheck[]): CbaTabHealth {
  const byName = new Map(checks.map((check) => [check.name, check.level]));
  return {
    ingestion: maxLevel([
      byName.get("ingestion_success_rate") ?? "healthy",
      byName.get("extraction_success_rate") ?? "healthy",
    ]),
    review: maxLevel([byName.get("review_backlog") ?? "healthy"]),
    freshness: maxLevel([byName.get("source_freshness") ?? "healthy"]),
  };
}

function TabSeverityBadge({ level }: { level: HealthLevel }) {
  const tx = useTranslations('screens.cbaIntelligenceClient');
  if (level === "healthy") return null;
  if (level === "critical") {
    return (
      <Badge variant="destructive" className="ml-1 text-[10px] leading-4 px-1.5 py-0.5">{tx('crit')}</Badge>
    );
  }

  return (
    <Badge variant="secondary" className="ml-1 text-[10px] leading-4 px-1.5 py-0.5">{tx('warn')}</Badge>
  );
}

/**
 * `canCurate`: the viewer holds the platform authority that curates the dataset (every organization reads the one shared dataset). Reviewing it, saving its
 * benchmark snapshots and naming a review status to list are that authority's; the controls are offered to those who hold it, not to everyone who may read.
 */
export function CbaIntelligenceClient({ canCurate = false }: { canCurate?: boolean }) {
  const tx = useTranslations('screens.cbaIntelligenceClient');
  const { data: health } = useOperationalHealth();

  const tabHealth = deriveCbaTabHealth(health?.checks ?? []);

  return (
    <div className="container mx-auto py-8 space-y-6">
      <div className="flex items-center gap-3">
        <Database className="h-8 w-8 text-primary" />
        <div>
          <h1 className="text-3xl font-bold">{tx('institutionalLaborContinuityIntelligence')}</h1>
          <p className="text-muted-foreground">{tx('governanceSafeContinuityOperationsForAgreement')}</p>
        </div>
      </div>

      <div className="rounded-lg border bg-muted/20 p-4 text-sm text-muted-foreground">{tx('thisSurfaceSupportsContinuityInterpretationAnd')}</div>

      <OperationalHealthPanel />

      <Tabs defaultValue="sources" className="w-full">
        <TabsList className={`grid w-full ${canCurate ? "grid-cols-6" : "grid-cols-5"}`}>
          <TabsTrigger value="sources">{tx('sources')}</TabsTrigger>
          <TabsTrigger value="ingestion">{tx('ingestion')}<TabSeverityBadge level={tabHealth.ingestion} />
          </TabsTrigger>
          <TabsTrigger value="agreements">{tx('agreements')}</TabsTrigger>
          {canCurate && (
            <TabsTrigger value="review">{tx('review')}<TabSeverityBadge level={tabHealth.review} />
            </TabsTrigger>
          )}
          <TabsTrigger value="benchmark">{tx('benchmark')}</TabsTrigger>
          <TabsTrigger value="freshness">{tx('freshness')}<TabSeverityBadge level={tabHealth.freshness} />
          </TabsTrigger>
        </TabsList>
        <TabsContent value="sources">
          <SourceRegistryTable />
        </TabsContent>
        <TabsContent value="ingestion">
          <IngestionMonitor />
        </TabsContent>
        <TabsContent value="agreements">
          <AgreementExplorer canCurate={canCurate} />
        </TabsContent>
        {canCurate && (
          <TabsContent value="review">
            <ReviewQueue />
          </TabsContent>
        )}
        <TabsContent value="benchmark">
          <BenchmarkView canSaveSnapshot={canCurate} />
        </TabsContent>
        <TabsContent value="freshness">
          <FreshnessDashboard />
        </TabsContent>
      </Tabs>
    </div>
  );
}
