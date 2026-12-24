/**
 * Structure Graph Component
 *
 * The employers of the organization with the worksites and bargaining units that belong to each, counted from the three lists
 * (/api/employers, /api/worksites, /api/units). Archived records are not counted. A list that cannot be read is an error with a retry,
 * never a count of zero.
 */
"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { logger } from "@/lib/logger";
import { useProcedureWords } from "@/components/procedure/controls";
import { Building2, MapPin, Users, ChevronRight } from "lucide-react";
import { failureLanguage, userFailureText } from "@/lib/client/api-envelope";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  loadEmployers,
  loadUnits,
  loadWorksites,
  type EmployerRow,
  type UnitRow,
  type WorksiteRow,
} from "./structure-data";

interface StructureGraphProps {
  organizationId: string;
}

interface Structure {
  employers: EmployerRow[];
  worksites: WorksiteRow[];
  units: UnitRow[];
}

export function StructureGraph({ organizationId }: StructureGraphProps) {
  const locale = useLocale();
  const t = useProcedureWords();
  const [structure, setStructure] = useState<Structure | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let current = true;
    Promise.all([loadEmployers(), loadWorksites(), loadUnits()]).then(
      ([employers, worksites, units]) => {
        if (!current) return;
        setStructure({ employers, worksites, units });
        setLoadError(null);
      },
      (error: unknown) => {
        logger.error("Failed to fetch structure data", error);
        if (!current) return;
        setStructure(null);
        setLoadError(userFailureText(error, null, failureLanguage(locale)));
      },
    );
    return () => {
      current = false;
    };
  }, [organizationId, reloadKey, locale]);

  const retry = () => {
    setLoadError(null);
    setStructure(null);
    setReloadKey((key) => key + 1);
  };

  if (loadError !== null) {
    return (
      <div className="flex flex-col items-center gap-3 py-12">
        <p role="alert" className="text-sm text-destructive">
          {t("Failed to load the organizational structure:", "Impossible de charger la structure de l’organisation :")} {loadError}
        </p>
        <Button variant="outline" onClick={retry}>
          {t('Retry', 'Réessayer')}
        </Button>
      </div>
    );
  }

  if (structure === null) {
    return (
      <div className="text-center py-12 text-muted-foreground">
        {t('Loading organizational structure...', 'Chargement de la structure…')}
      </div>
    );
  }

  const employers = structure.employers.filter((employer) => employer.status !== "archived");

  if (employers.length === 0) {
    return (
      <div className="text-center py-12 text-muted-foreground">
        <Building2 className="h-12 w-12 mx-auto mb-4 opacity-50" />
        <p>{t('No organizational structure data yet', 'Aucune donnée de structure pour l’instant')}</p>
        <p className="text-sm">{t('Add employers and worksites to see the hierarchy', 'Ajoutez des employeurs et des lieux de travail pour voir la hiérarchie')}</p>
      </div>
    );
  }

  const countFor = (rows: Array<WorksiteRow | UnitRow>, employer: EmployerRow) =>
    rows.filter((row) => row.employerId === employer.id && row.status !== "archived").length;

  return (
    <div className="space-y-4">
      <div className="grid gap-4">
        {employers.map((employer) => {
          const worksiteCount = countFor(structure.worksites, employer);
          const unitCount = countFor(structure.units, employer);
          return (
            <Card key={employer.id} className="p-4">
              <div className="flex items-start gap-4">
                <div className="p-2 bg-blue-100 rounded-lg">
                  <Building2 className="h-5 w-5 text-blue-600" />
                </div>

                <div className="flex-1">
                  <h3 className="font-medium">{employer.name}</h3>

                  <div className="flex items-center gap-4 mt-2 text-sm text-muted-foreground">
                    <div className="flex items-center gap-1">
                      <MapPin className="h-4 w-4" />
                      <span>{worksiteCount} {worksiteCount === 1 ? t('worksite', 'lieu de travail') : t('worksites', 'lieux de travail')}</span>
                    </div>

                    <ChevronRight className="h-4 w-4" />

                    <div className="flex items-center gap-1">
                      <Users className="h-4 w-4" />
                      <span>{unitCount} {unitCount === 1 ? t('bargaining unit', 'unité de négociation') : t('bargaining units', 'unités de négociation')}</span>
                    </div>
                  </div>
                </div>

                <Badge variant="secondary">{t('Employer', 'Employeur')}</Badge>
              </div>
            </Card>
          );
        })}
      </div>

      <div className="text-sm text-muted-foreground text-center pt-4">
        <p>{t('Worksites and bargaining units of each employer. Archived records are not counted.', 'Lieux de travail et unités de négociation de chaque employeur. Les éléments archivés ne sont pas comptés.')}</p>
      </div>
    </div>
  );
}
