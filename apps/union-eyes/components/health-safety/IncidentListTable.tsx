/**
 * Incident List Table Component
 * 
 * Displays incidents in a paginated table with:
 * - Filtering by status and severity, and search
 * - A link to the record only where the host screen names one
 * 
 * Filters use the values the incident routes store and accept: an incident is reported, investigating or closed (resolved is read too), and
 * its severity is near miss, minor, moderate, serious, critical or fatal. A list that could not be loaded is an error with a way to try
 * again, never an empty table.
 * 
 * @module components/health-safety/IncidentListTable
 */

"use client";

import * as React from "react";
import { IncidentScopeNotice } from "./IncidentCaseContext";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { 
  AlertCircle,
  Search, 
  Filter, 
  ChevronLeft, 
  ChevronRight, 
  FileText,
  Calendar
} from "lucide-react";
import { IncidentStatusBadge } from "./IncidentStatusBadge";
import { useLocale } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useProcedureWords } from "@/components/procedure/controls";
import { INCIDENT_SEVERITY_WORDS, INCIDENT_STATUS_WORDS, INCIDENT_TYPE_WORDS, incidentWord } from "@/lib/health-safety/incident-words";
import { cn } from "@/lib/utils";
import { logger } from "@/lib/logger";
import { ApiShapeError, envelopeData, failureLanguage, isRecord, readApiFailure, userFailureText } from "@/lib/client/api-envelope";
import { asRecord, optionalString, requiredDate, requiredString } from "@/lib/client/row-fields";

export interface Incident {
  id: string;
  incidentNumber: string;
  incidentDate: Date;
  /** As stored (near_miss, injury, property_damage ...). */
  type: string;
  /** As stored: near_miss, minor, moderate, serious, critical or fatal. */
  severity: string;
  /** As stored: reported, investigating or closed. */
  status: string;
  location: string;
  /** null when the report is anonymous or names nobody. */
  reportedBy: string | null;
  isAnonymous: boolean;
}

export interface IncidentListTableProps {
  organizationId: string;
  /** The page of one incident. Without it an incident is listed but cannot be opened. */
  recordHref?: (incidentId: string) => string;
}

const PAGE_SIZE = 10;

const STATUS_OPTIONS = ["reported", "investigating", "resolved", "closed"] as const;
const SEVERITY_OPTIONS = ["near_miss", "minor", "moderate", "serious", "critical", "fatal"] as const;

function toIncident(value: unknown): Incident {
  const row = asRecord(value, "incident");
  return {
    id: requiredString(row, "id"),
    incidentNumber: requiredString(row, "incidentNumber"),
    incidentDate: requiredDate(row, "incidentDate"),
    type: requiredString(row, "incidentType"),
    severity: requiredString(row, "severity"),
    status: requiredString(row, "status"),
    location: requiredString(row, "locationDescription"),
    reportedBy: optionalString(row, "reportedByName"),
    isAnonymous: row.isAnonymous === true,
  };
}

async function readIncidents(params: URLSearchParams): Promise<{ incidents: Incident[]; totalPages: number }> {
  const response = await fetch(`/api/health-safety/incidents?${params}`);
  if (!response.ok) throw await readApiFailure(response, "The incidents could not be loaded.");
  const payload = envelopeData(await response.json());
  if (payload.scope !== "current_restricted_case_authority" || !Array.isArray(payload.data)) throw new ApiShapeError("no scoped list");
  const totalPages = isRecord(payload.pagination) ? Number(payload.pagination.totalPages) : Number.NaN;
  if (!Number.isInteger(totalPages) || totalPages < 0) throw new ApiShapeError("no pagination");
  return { incidents: payload.data.map(toIncident), totalPages };
}

type Outcome =
  | { kind: "ready"; incidents: Incident[]; totalPages: number }
  | { kind: "error"; message: string };

const getSeverityColor = (severity: string) => {
  switch (severity) {
    case "fatal":
    case "critical":
      return "text-red-600 bg-red-50 dark:bg-red-950/30";
    case "serious":
      return "text-orange-600 bg-orange-50 dark:bg-orange-950/30";
    case "moderate":
      return "text-yellow-700 bg-yellow-50 dark:bg-yellow-950/30";
    case "minor":
      return "text-green-600 bg-green-50 dark:bg-green-950/30";
    default:
      return "text-gray-600 bg-gray-50 dark:bg-gray-950/30";
  }
};

export function IncidentListTable({
  organizationId,
  recordHref
}: IncidentListTableProps) {
  const t = useProcedureWords();
  const locale = useLocale();
  const french = locale.startsWith("fr");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<string>("all");
  const [severityFilter, setSeverityFilter] = React.useState<string>("all");
  const [currentPage, setCurrentPage] = React.useState(1);
  const [attempt, setAttempt] = React.useState(0);
  // The answer belongs to the organization, filters and page it was read for: another one's is never shown while this one loads.
  const [loaded, setLoaded] = React.useState<{ key: string; outcome: Outcome } | null>(null);

  const search = searchQuery.trim();
  const key = JSON.stringify([organizationId, statusFilter, severityFilter, search, currentPage, attempt]);

  React.useEffect(() => {
    let current = true;
    const params = new URLSearchParams({ page: String(currentPage), limit: String(PAGE_SIZE) });
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (severityFilter !== "all") params.set("severity", severityFilter);
    if (search !== "") params.set("search", search);
    readIncidents(params).then(
      (result) => {
        if (current) setLoaded({ key, outcome: { kind: "ready", ...result } });
      },
      (error: unknown) => {
        logger.error("Failed to load incidents", error);
        if (current) setLoaded({ key, outcome: { kind: "error", message: userFailureText(error, t("The incidents could not be loaded.", "Les incidents n’ont pas pu être chargés."), failureLanguage(locale)) } });
      },
    );
    return () => {
      current = false;
    };
  }, [key, currentPage, statusFilter, severityFilter, search, t, locale]);

  const outcome = loaded?.key === key ? loaded.outcome : null;

  function changeFilter(update: () => void) {
    update();
    setCurrentPage(1);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FileText className="h-5 w-5" />
          {t("Incident reports", "Signalements d’incidents")}
        </CardTitle>
        <CardDescription>
          {t("Only reports linked to cases you currently handle", "Seulement les signalements liés aux dossiers que vous traitez actuellement")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <IncidentScopeNotice/>
        {/* Filters */}
        <div className="flex flex-col gap-4 mb-6 md:flex-row">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder={t("Search incidents...", "Rechercher des incidents…")}
              aria-label={t("Search incidents", "Rechercher des incidents")}
              value={searchQuery}
              onChange={(e) => changeFilter(() => setSearchQuery(e.target.value))}
              className="pl-9"
            />
          </div>
          <Select value={statusFilter} onValueChange={(value) => changeFilter(() => setStatusFilter(value))}>
            <SelectTrigger className="w-full md:w-[180px]" aria-label={t("Status", "État")}>
              <Filter className="h-4 w-4 mr-2" />
              <SelectValue placeholder={t("Status", "État")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("All statuses", "Tous les états")}</SelectItem>
              {STATUS_OPTIONS.map((option) => (
                <SelectItem key={option} value={option}>{incidentWord(INCIDENT_STATUS_WORDS, option, french)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={severityFilter} onValueChange={(value) => changeFilter(() => setSeverityFilter(value))}>
            <SelectTrigger className="w-full md:w-[180px]" aria-label={t("Severity", "Gravité")}>
              <Filter className="h-4 w-4 mr-2" />
              <SelectValue placeholder={t("Severity", "Gravité")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("All severities", "Toutes les gravités")}</SelectItem>
              {SEVERITY_OPTIONS.map((option) => (
                <SelectItem key={option} value={option}>{incidentWord(INCIDENT_SEVERITY_WORDS, option, french)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Table */}
        {outcome === null ? (
          <div className="space-y-3">
            {[...Array(5)].map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : outcome.kind === "error" ? (
          <div role="alert" className="flex flex-col items-center gap-3 py-12 text-center">
            <AlertCircle className="h-10 w-10 text-destructive" />
            <p className="font-medium">{t("The incidents could not be loaded.", "Les incidents n’ont pas pu être chargés.")}</p>
            <p className="text-sm text-muted-foreground">{outcome.message}</p>
            <Button variant="outline" size="sm" onClick={() => setAttempt((count) => count + 1)}>
              {t("Try again", "Réessayer")}
            </Button>
          </div>
        ) : outcome.incidents.length === 0 ? (
          <div className="text-center py-12">
            <FileText className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
            <p className="text-muted-foreground">{t("No incidents found", "Aucun incident trouvé")}</p>
          </div>
        ) : (
          <>
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("Incident number", "Numéro d’incident")}</TableHead>
                    <TableHead>{t("Date", "Date")}</TableHead>
                    <TableHead>{t("Type", "Type")}</TableHead>
                    <TableHead>{t("Severity", "Gravité")}</TableHead>
                    <TableHead>{t("Status", "État")}</TableHead>
                    <TableHead>{t("Location", "Lieu")}</TableHead>
                    <TableHead>{t("Reported by", "Signalé par")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {outcome.incidents.map((incident) => (
                    <TableRow key={incident.id}>
                      <TableCell className="font-medium">
                        {recordHref ? <Link className="underline underline-offset-2" href={recordHref(incident.id)}>{incident.incidentNumber}</Link> : incident.incidentNumber}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2 text-sm">
                          <Calendar className="h-3 w-3 text-muted-foreground" />
                          {incident.incidentDate.toLocaleDateString(locale, { dateStyle: "medium" })}
                        </div>
                      </TableCell>
                      <TableCell>{incidentWord(INCIDENT_TYPE_WORDS, incident.type, french)}</TableCell>
                      <TableCell>
                        <Badge className={cn(getSeverityColor(incident.severity))}>
                          {incidentWord(INCIDENT_SEVERITY_WORDS, incident.severity, french)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <IncidentStatusBadge status={incident.status} />
                      </TableCell>
                      <TableCell>{incident.location}</TableCell>
                      <TableCell>{incident.isAnonymous ? t("Anonymous", "Anonyme") : incident.reportedBy ?? "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {/* Pagination */}
            <div className="flex items-center justify-between mt-4">
              <p className="text-sm text-muted-foreground">
                {t("Page", "Page")} {currentPage} {t("of", "sur")} {outcome.totalPages}
              </p>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                >
                  <ChevronLeft className="h-4 w-4" />
                  {t("Previous", "Précédent")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setCurrentPage(p => Math.min(outcome.totalPages, p + 1))}
                  disabled={currentPage >= outcome.totalPages}
                >
                  {t("Next", "Suivant")}
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
