/**
 * Negotiation Dashboard Component
 * 
 * Displays active negotiations overview for bargaining committee members.
 * Shows status, deadlines, proposals, and team information.
 */

"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Plus, Calendar, Users, FileText, AlertTriangle, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { MayOpen, useMayOpen } from "@/components/dashboard/dashboard-role";
import { recordedDay } from "@/lib/client/day";
import { failureLanguage, userFailureText, ApiShapeError, readApiFailure } from "@/lib/client/api-envelope";

interface Negotiation {
  id: string;
  title: string;
  status: string;
  unionName: string;
  employerName: string;
  firstSessionDate: string | null;
  targetCompletionDate: string | null;
  currentRound: number;
  totalSessions: number;
  createdAt: string;
}

interface NegotiationDashboardProps {
  organizationId: string;
}

/** What GET /api/bargaining/negotiations answers: the framework's `data` holds the generic writer's own { data: rows, pagination } (most recent first). */
interface NegotiationsAnswer {
  data?: { data?: Negotiation[]; pagination?: { total?: number } };
}

/** How many of the most recent negotiations the dashboard loads (the route allows at most 100 a page). */
const PAGE_SIZE = 50;

const statusColors: Record<string, string> = {
  scheduled: "bg-gray-600",
  active: "bg-blue-700",
  impasse: "bg-orange-700",
  conciliation: "bg-yellow-700",
  tentative: "bg-purple-700",
  ratified: "bg-emerald-700",
  rejected: "bg-red-700",
  strike_lockout: "bg-red-800",
  completed: "bg-green-700",
  abandoned: "bg-gray-700",
};

export function NegotiationDashboard({ organizationId }: NegotiationDashboardProps) {
  const locale = useLocale();
  const t = useTranslations("negotiationDashboard");
  const [negotiations, setNegotiations] = useState<Negotiation[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchNegotiations();
  }, [organizationId]);

  const fetchNegotiations = async () => {
    try {
      setLoading(true);
      const response = await fetch(`/api/bargaining/negotiations?limit=${PAGE_SIZE}`);
      
      if (!response.ok) throw await readApiFailure(response);
      
      const answer = (await response.json()) as NegotiationsAnswer;
      const rows = answer.data?.data;
      if (!Array.isArray(rows)) {
        throw new ApiShapeError("no negotiation list");
      }
      setNegotiations(rows);
      setTotal(answer.data?.pagination?.total ?? rows.length);
    } catch (err) {
      setError(userFailureText(err, t('loadFailed'), failureLanguage(locale)));
    } finally {
      setLoading(false);
    }
  };

  const heading = <h1 className="text-3xl font-bold tracking-tight">{t("title")}</h1>;

  if (loading) {
    return (
      <div className="space-y-4">
        {heading}
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-4">
        {heading}
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </div>
    );
  }

  const activeNegotiations = negotiations.filter(n => 
    ["active", "impasse", "conciliation", "tentative"].includes(n.status)
  );

  const upcomingDeadlines = negotiations
    .filter(n => n.targetCompletionDate)
    .sort((a, b) => 
      new Date(a.targetCompletionDate!).getTime() - new Date(b.targetCompletionDate!).getTime()
    )
    .slice(0, 5);

  return (
    <div className="space-y-6">
      {/* Header with Create Button */}
      <div className="flex justify-between items-center">
        <div>
          {heading}
          <p className="text-muted-foreground">
            {t("subtitle")}
          </p>
        </div>
        <MayOpen page="/dashboard/bargaining/new">
          <Button asChild>
            <Link href={`/${locale}/dashboard/bargaining/new`}>
              <Plus className="mr-2 h-4 w-4" />
              {t("newNegotiation")}
            </Link>
          </Button>
        </MayOpen>
      </div>

      {/* Only the most recent negotiations are loaded: say so rather than let the counts pass for the whole */}
      {total > negotiations.length && (
        <Alert>
          <AlertDescription>{t("partialNote", { shown: negotiations.length, total })}</AlertDescription>
        </Alert>
      )}

      {/* Summary Cards */}
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t("summary.total")}</CardTitle>
            <FileText className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{total}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t("summary.active")}</CardTitle>
            <AlertTriangle className="h-4 w-4 text-blue-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{activeNegotiations.length}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t("summary.completed")}</CardTitle>
            <CheckCircle2 className="h-4 w-4 text-green-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {negotiations.filter(n => n.status === "completed").length}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t("summary.upcomingDeadlines")}</CardTitle>
            <Calendar className="h-4 w-4 text-orange-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{upcomingDeadlines.length}</div>
          </CardContent>
        </Card>
      </div>

      {/* Active Negotiations List */}
      <Card>
        <CardHeader>
          <CardTitle>{t("activeSection.title")}</CardTitle>
          <CardDescription>
            {t("activeSection.description")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {activeNegotiations.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">
              {t("activeSection.empty")}
            </p>
          ) : (
            <div className="space-y-4">
              {activeNegotiations.map((negotiation) => (
                <div
                  key={negotiation.id}
                  className="flex items-center justify-between p-4 border rounded-lg hover:bg-accent transition-colors"
                >
                  <div className="space-y-1 flex-1">
                    <div className="flex items-center gap-2">
                      <NegotiationTitle id={negotiation.id} title={negotiation.title} className="font-semibold" />
                      <Badge className={statusColors[negotiation.status]}>
                        {t(`statuses.${negotiation.status}`)}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-4 text-sm text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Users className="h-3 w-3" />
                        {t("vsLabel", { union: negotiation.unionName, employer: negotiation.employerName })}
                      </span>
                      {negotiation.firstSessionDate && (
                        <span className="flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          {t("started", { date: new Date(recordedDay(negotiation.firstSessionDate)).toLocaleDateString(locale, { dateStyle: 'medium' }) })}
                        </span>
                      )}
                      <span>{t("round", { round: negotiation.currentRound, sessions: negotiation.totalSessions })}</span>
                    </div>
                  </div>
                  <MayOpen page={`/dashboard/bargaining/negotiations/${negotiation.id}`}>
                    <Button variant="outline" size="sm" asChild>
                      <Link href={`/${locale}/dashboard/bargaining/negotiations/${negotiation.id}`}>
                        {t("viewDetails")}
                      </Link>
                    </Button>
                  </MayOpen>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* All Negotiations Table */}
      <Card>
        <CardHeader>
          <CardTitle>{t("allSection.title")}</CardTitle>
          <CardDescription>{t("allSection.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          {negotiations.length === 0 ? (
            <div className="text-center py-12">
              <FileText className="mx-auto h-12 w-12 text-muted-foreground" />
              <h3 className="mt-4 text-lg font-semibold">{t("allSection.emptyTitle")}</h3>
              <p className="text-sm text-muted-foreground mt-2">
                {t("allSection.emptyBody")}
              </p>
              <MayOpen page="/dashboard/bargaining/new">
                <Button className="mt-4" asChild>
                  <Link href={`/${locale}/dashboard/bargaining/new`}>
                    <Plus className="mr-2 h-4 w-4" />
                    {t("createNegotiation")}
                  </Link>
                </Button>
              </MayOpen>
            </div>
          ) : (
            <div className="space-y-2">
              {negotiations.map((negotiation) => (
                <div
                  key={negotiation.id}
                  className="flex items-center justify-between p-3 border-b last:border-b-0 hover:bg-accent transition-colors"
                >
                  <div>
                    <NegotiationTitle id={negotiation.id} title={negotiation.title} className="font-medium" />
                    <p className="text-sm text-muted-foreground">
                      {negotiation.unionName} • {negotiation.employerName}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge className={statusColors[negotiation.status]}>
                      {t(`statuses.${negotiation.status}`)}
                    </Badge>
                    {negotiation.targetCompletionDate && (
                      <span className="text-sm text-muted-foreground">
                        {t("target", { date: new Date(recordedDay(negotiation.targetCompletionDate)).toLocaleDateString(locale, { dateStyle: 'medium' }) })}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** The title leads to the negotiation for those who may open it; an administrator, who comes here for the rule sets, reads the title alone. */
function NegotiationTitle({ id, title, className }: { id: string; title: string; className: string }) {
  const locale = useLocale();
  const mayOpen = useMayOpen();
  return mayOpen(`/dashboard/bargaining/negotiations/${id}`)
    ? <Link href={`/${locale}/dashboard/bargaining/negotiations/${id}`} className={`${className} hover:underline`}>{title}</Link>
    : <span className={className}>{title}</span>;
}
