"use client";

import { useLocale, useTranslations } from 'next-intl';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Loader2 } from "lucide-react";
import { useState, useEffect, useCallback } from "react";
import StrategicPlanningBoard, { type StrategicGoalRecord } from "./StrategicPlanningBoard";
import { useProcedureWords } from '@/components/procedure/controls';
import { useCodeLabel } from '@/lib/client/code-labels';

interface ExecutiveDashboardProps {
  organizationId: string;
  userRole: string;
}

interface ExecutiveIndicators {
  totalMembers: number;
  activeGrievances: number;
  /** Null where there is nothing to measure: no grievance filed, no goal or no remittance recorded. */
  grievanceResolutionRate: number | null;
  atRiskStrategicGoals: number | null;
  grievanceMeetingsNext30Days: number;
  duesRemittances: { expectedAmount: number; receivedAmount: number; currency: string } | null;
  provenance?: { generatedAt?: string };
}

type LoadState =
  | { status: "loading" }
  | { status: "unavailable"; httpStatus?: number }
  | { status: "ready"; metrics: ExecutiveIndicators; goals: StrategicGoalRecord[] };

const money = (n: number, currency: string, locale: string) =>
  new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0 }).format(n);

/**
 * Aggregate executive indicators. Values come from /api/executive/dashboard
 * (organization-scoped, aggregate only). When the source cannot be read, the
 * indicators are reported as not available — never as zero. Labels name what
 * each figure actually measures; none of them is an approval queue, a governance
 * meeting count or a budget.
 */
export default function ExecutiveDashboard({ userRole }: ExecutiveDashboardProps) {
  const tx = useTranslations('screens.executiveDashboard');
  const code = useCodeLabel();
  const words = useProcedureWords();
  const uiLocale = useLocale();
  const [state, setState] = useState<LoadState>({ status: "loading" });

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/executive/dashboard");
      if (!res.ok) {
        setState({ status: "unavailable", httpStatus: res.status });
        return;
      }
      const body = (await res.json()) as { data?: { metrics?: ExecutiveIndicators; strategicGoals?: StrategicGoalRecord[] } };
      const data = body.data;
      if (!data?.metrics) {
        setState({ status: "unavailable" });
        return;
      }
      setState({ status: "ready", metrics: data.metrics, goals: Array.isArray(data.strategicGoals) ? data.strategicGoals : [] });
    } catch {
      setState({ status: "unavailable" });
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (state.status === "loading") {
    return <div className="flex items-center justify-center py-12" role="status" aria-label={tx('loadingExecutiveIndicators')}><Loader2 className="h-6 w-6 animate-spin" /></div>;
  }

  if (state.status === "unavailable") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{tx('executiveIndicators')}</CardTitle>
          <CardDescription>{tx('notAvailable')}{state.httpStatus === 403 ? tx('forYourOffice') : ""}{tx('figuresAreNotShownRatherThan')}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const { metrics, goals } = state;
  const nothing = words('Nothing recorded', 'Rien de consigné');
  const remittances = metrics.duesRemittances;
  const cards: Array<{ title: string; value: string; description: string }> = [
    { title: tx('activeMembers'), value: metrics.totalMembers.toLocaleString(uiLocale), description: tx('membersNotMarkedInactiveArchived') },
    { title: tx('openGrievances'), value: metrics.activeGrievances.toLocaleString(uiLocale), description: tx('aggregateCountCaseDetailsAre') },
    { title: tx('grievanceResolutionRate'), value: metrics.grievanceResolutionRate === null ? nothing : (metrics.grievanceResolutionRate / 100).toLocaleString(uiLocale, { style: 'percent' }), description: tx('resolvedShareOfGrievancesFiled') },
    { title: tx('atRiskStrategicGoals'), value: metrics.atRiskStrategicGoals === null ? nothing : metrics.atRiskStrategicGoals.toLocaleString(uiLocale), description: tx('goalsMarkedAtRiskOr') },
    { title: tx('grievanceMeetingsNext30Days'), value: metrics.grievanceMeetingsNext30Days.toLocaleString(uiLocale), description: tx('caseMeetingsOnlyGovernanceMeetings') },
    {
      title: tx('duesRemittancesThisMonth'),
      value: remittances === null ? nothing : tx('receivedOfExpectedExpected', { received: money(remittances.receivedAmount, remittances.currency, uiLocale), expected: money(remittances.expectedAmount, remittances.currency, uiLocale) }),
      description: tx('employerRemittancesReceivedThisIs'),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">{tx('executiveIndicators')}</h2>
          <p className="text-muted-foreground mt-1">{tx('organizationScopedAggregates')}{metrics.provenance?.generatedAt ? tx('generatedGeneratedat', { generatedAt: metrics.provenance.generatedAt }) : ""}
          </p>
        </div>
        <Badge variant="outline" className="text-sm">{code('role', userRole)}</Badge>
      </div>

      <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <li key={card.title}>
            <Card className="h-full">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">{card.title}</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{card.value}</div>
                <p className="text-xs text-muted-foreground mt-1">{card.description}</p>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>

      <StrategicPlanningBoard goals={goals} />
    </div>
  );
}
