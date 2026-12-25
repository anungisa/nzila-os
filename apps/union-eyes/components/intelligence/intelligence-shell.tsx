"use client";

/**
 * IntelligenceShell — tabbed research / analysis surface.
 *
 * Tabs:
 *   Executive    → Strategic Context (executive briefing surface — secretary_treasurer+)
 *   Local        → Organization Trends (says that no overview is computed in this release)
 * A movement-wide tab returns when a read computes its insights; it was a fixed empty list.
 *
 * All outputs are assistive and human-reviewed; no autonomous governance.
 * Tab visibility is driven by userRole so lower-tier users only see tabs
 * they can access.  The ?scope= query param pre-selects a tab.
 */

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Card, CardContent } from "@/components/ui/card";
import { AnalyticsOverviewConsole } from "@/components/analytics/analytics-overview-console";
import ExecutiveDashboard from "@/components/executive/ExecutiveDashboard";
import { useOrganization } from "@/contexts/organization-context";
import { Briefcase, BookOpen } from "lucide-react";
import { useLocale } from "next-intl";
import Link from "next/link";
import { ActionHint } from "@/components/onboarding/action-hint";
import { MayOpen } from "@/components/dashboard/dashboard-role";

// Roles that can see executive tab
const EXEC_ROLES = new Set([
  "president", "vice_president", "secretary_treasurer",
  "national_officer", "admin", "system_admin", "app_owner",
]);

interface IntelligenceShellProps {
  userRole: string;
}

export function IntelligenceShell({ userRole }: IntelligenceShellProps) {
  const tx = useTranslations('screens.intelligenceShell');
  const t = useTranslations();
  const locale = useLocale();
  const params = useSearchParams();
  const { organizationId } = useOrganization();

  const canSeeExec = EXEC_ROLES.has(userRole);

  // The executive indicators are the one tab with figures to read, so whoever may see them starts there; ?scope=local asks for the other one.
  const defaultTab = canSeeExec && params.get("scope") !== "local" ? "executive" : "local";

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{t("sidebar.intelligence")}</h1>
        <p className="text-sm text-gray-500 mt-1">{tx('researchAnalysisAndInsightsUnderstandTrends')}</p>
        <MayOpen page="/dashboard/organizational-memory">
        <Link
          href={`/${locale}/dashboard/organizational-memory?tab=knowledge`}
          className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline mt-1"
        >
          <BookOpen size={12} />{' '}{tx('supportingReferencesInOrganizationalMemory')}</Link>
        </MayOpen>
        <ActionHint hintKey="intelligence-first" text={tx('focusOnTheTopSignals')} />
      </div>

      <Tabs defaultValue={defaultTab} className="w-full">
        <TabsList>
          {canSeeExec && (
            <TabsTrigger value="executive">{tx('strategicContext')}</TabsTrigger>
          )}
          <TabsTrigger value="local">{tx('organizationTrends')}</TabsTrigger>
        </TabsList>

        <TabsContent value="local" className="mt-4">
          <AnalyticsOverviewConsole />
        </TabsContent>

        {canSeeExec && (
          <TabsContent value="executive" className="mt-4">
            <div className="space-y-8">
              {/* Executive Briefing */}
              <Card className="border-l-4 border-l-blue-600">
                <CardContent className="py-5 px-5">
                  <div className="flex items-center gap-2 mb-2">
                    <Briefcase size={18} className="text-blue-600" />
                    <h2 className="text-lg font-bold text-gray-900">{tx('strategicBriefing')}</h2>
                  </div>
                  <p className="text-sm text-gray-700 leading-relaxed">{tx('assistiveContextForHumanReviewThe')}</p>
                </CardContent>
              </Card>

              <ExecutiveDashboard
                organizationId={organizationId ?? "default"}
                userRole={userRole}
              />
            </div>
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
