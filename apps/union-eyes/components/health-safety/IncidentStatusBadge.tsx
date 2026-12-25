/**
 * Incident Status Badge Component
 * 
 * Visual status indicator for incidents with:
 * - Color-coded badges
 * - Status labels
 * - Dark mode support
 * 
 * @module components/health-safety/IncidentStatusBadge
 */

"use client";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useLocale } from "next-intl";
import { INCIDENT_STATUS_WORDS, incidentWord } from "@/lib/health-safety/incident-words";

export interface IncidentStatusBadgeProps {
  /** The incident status as stored: reported, investigating or closed (resolved and open are read too). */
  status: string;
  className?: string;
}

const STATUS_CONFIG: Record<string, { className: string }> = {
  reported: {
    className: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300"
  },
  open: {
    className: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300"
  },
  investigating: {
    className: "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300"
  },
  resolved: {
    className: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300"
  },
  closed: {
    className: "bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300"
  }
};

export function IncidentStatusBadge({ status, className }: IncidentStatusBadgeProps) {
  const french = useLocale().startsWith("fr");
  const config = STATUS_CONFIG[status];

  // A status this screen does not know is said to be unknown, never relabelled "Pending" and never shown as a code.
  if (!config) {
    return (
      <Badge className={cn("bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300", className)}>
        {french ? "Statut inconnu" : "Unknown status"}
      </Badge>
    );
  }

  return (
    <Badge className={cn(config.className, className)}>
      {incidentWord(INCIDENT_STATUS_WORDS, status, french)}
    </Badge>
  );
}
