/**
 * Worksite Management Component
 *
 * The worksites of the organization (physical work locations), over /api/worksites: list, create, edit and archive.
 * Writing needs the steward role and archiving the administrator role. The route decides, and its refusal is shown as the route states it.
 * The route leaves the site manager, the notes and the custom fields out of what it sends, so this screen neither shows nor rewrites them.
 */
"use client";

import { useEffect, useMemo, useState } from "react";
import { useCodeLabel } from '@/lib/client/code-labels';
import { useLocale } from "next-intl";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Archive, Building2, Edit, MapPin, MoreVertical, Plus, RefreshCw, Search } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/use-toast";
import { useProcedureWords } from "@/components/procedure/controls";
import { logger } from "@/lib/logger";
import { failureLanguage, readApiFailure, userFailureText } from "@/lib/client/api-envelope";
import {
  addressFieldsOf,
  EMPTY_ADDRESS_FIELDS,
  formatLocation,
  integerOrNull,
  loadEmployers,
  loadWorksites,
  provinceChoices,
  textOrNull,
  toAddressPayload,
  type Address,
  type EmployerRow,
  type WorksiteRow,
} from "./structure-data";

const WORKSITE_STATUSES: Record<string, readonly [en: string, fr: string]> = {
  active: ['Active', 'Actif'],
  temporarily_closed: ['Temporarily Closed', 'Fermé temporairement'],
  permanently_closed: ['Permanently Closed', 'Fermé définitivement'],
  seasonal: ['Seasonal', 'Saisonnier'],
  archived: ['Archived', 'Archivé'],
};

const WORKSITE_STATUS_CODES = Object.keys(WORKSITE_STATUSES);

type Words = (en: string, fr: string) => string;
const statusWord = (code: string, t: Words) => (WORKSITE_STATUSES[code] ? t(WORKSITE_STATUSES[code][0], WORKSITE_STATUSES[code][1]) : t("Not named here", "Non nommé ici"));

// Only what the form edits and /api/worksites takes from a steward. The count is text here so that a blank field is blank, not zero.
const formSchemaIn = (t: Words) => z.object({
  employerId: z.string().min(1, t('Employer is required', 'L’employeur est requis')),
  name: z.string().trim().min(1, t('Name is required', 'Le nom est requis')).max(255),
  code: z.string().max(50),
  status: z.string().refine((code) => WORKSITE_STATUS_CODES.includes(code), t('Select a status', 'Choisissez un statut')),
  employeeCount: z.string().regex(/^\d{0,9}$/, t('Enter a whole number', 'Entrez un nombre entier')),
  street: z.string().max(255),
  city: z.string().max(255),
  province: z.string().max(50),
  postalCode: z.string().max(20),
});

type WorksiteFormValues = z.infer<ReturnType<typeof formSchemaIn>>;

const EMPTY_FORM: WorksiteFormValues = {
  employerId: "",
  name: "",
  code: "",
  status: "active",
  employeeCount: "",
  ...EMPTY_ADDRESS_FIELDS,
};

function formValuesOf(worksite: WorksiteRow): WorksiteFormValues {
  return {
    employerId: worksite.employerId,
    name: worksite.name,
    code: worksite.code ?? "",
    status: worksite.status,
    employeeCount: worksite.employeeCount === null ? "" : String(worksite.employeeCount),
    ...addressFieldsOf(worksite.address),
  };
}

/** The body POST /api/worksites and PATCH /api/worksites/{id} take: a blank optional field is sent as null, which clears it. */
export function toWorksitePayload(values: WorksiteFormValues, existingAddress: Address | null) {
  return {
    employerId: values.employerId,
    name: values.name,
    code: textOrNull(values.code),
    status: values.status,
    employeeCount: integerOrNull(values.employeeCount),
    address: toAddressPayload(
      { street: values.street, city: values.city, province: values.province, postalCode: values.postalCode },
      existingAddress,
    ),
  };
}

interface WorksiteManagementProps {
  organizationId: string;
  onUpdate?: () => void;
}

export function WorksiteManagement({ organizationId, onUpdate }: WorksiteManagementProps) {
  const locale = useLocale();
  const code = useCodeLabel();
  const t = useProcedureWords();
  const [worksites, setWorksites] = useState<WorksiteRow[]>([]);
  const [employers, setEmployers] = useState<EmployerRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingWorksite, setEditingWorksite] = useState<WorksiteRow | null>(null);
  const { toast } = useToast();

  const form = useForm<WorksiteFormValues>({
    resolver: zodResolver(useMemo(() => formSchemaIn(t), [t])),
    defaultValues: EMPTY_FORM,
  });

  useEffect(() => {
    let current = true;
    Promise.all([loadWorksites(), loadEmployers()]).then(
      ([worksiteRows, employerRows]) => {
        if (!current) return;
        setWorksites(worksiteRows);
        setEmployers(employerRows);
        setLoadError(null);
        setIsLoading(false);
      },
      (error: unknown) => {
        logger.error("Failed to load worksites", error);
        if (!current) return;
        // The employer names and choices come from the second list, so either one failing leaves the screen incomplete: an error, never a partial table.
        setWorksites([]);
        setEmployers([]);
        setLoadError(userFailureText(error, null, failureLanguage(locale)));
        setIsLoading(false);
      },
    );
    return () => {
      current = false;
    };
  }, [organizationId, reloadKey, locale]);

  const reload = () => {
    setIsLoading(true);
    setReloadKey((key) => key + 1);
  };

  const handleCreate = () => {
    setEditingWorksite(null);
    form.reset(EMPTY_FORM);
    setIsDialogOpen(true);
  };

  const handleEdit = (worksite: WorksiteRow) => {
    setEditingWorksite(worksite);
    form.reset(formValuesOf(worksite));
    setIsDialogOpen(true);
  };

  const handleArchive = async (worksite: WorksiteRow) => {
    if (!confirm(t(`Archive worksite '${worksite.name}'? The record is kept, with its status set to archived.`, `Archiver le lieu « ${worksite.name} »? La fiche est conservée, avec le statut archivé.`))) return;

    try {
      const response = await fetch(`/api/worksites/${encodeURIComponent(worksite.id)}`, { method: "DELETE" });
      if (!response.ok) throw await readApiFailure(response, "Failed to archive worksite");

      toast({ title: t('Success', 'Succès'), description: t('Worksite archived', 'Lieu de travail archivé') });
      reload();
      onUpdate?.();
    } catch (error) {
      toast({
        title: t('Error', 'Erreur'),
        description: userFailureText(error, null, failureLanguage(locale)),
        variant: "destructive",
      });
    }
  };

  const onSubmit = async (values: WorksiteFormValues) => {
    try {
      const response = await fetch(
        editingWorksite ? `/api/worksites/${encodeURIComponent(editingWorksite.id)}` : "/api/worksites",
        {
          method: editingWorksite ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(toWorksitePayload(values, editingWorksite?.address ?? null)),
        },
      );
      if (!response.ok) throw await readApiFailure(response, "Failed to save worksite");

      toast({
        title: t('Success', 'Succès'),
        description: editingWorksite ? t("Worksite updated successfully", "Lieu de travail mis à jour") : t("Worksite created successfully", "Lieu de travail créé"),
      });

      setIsDialogOpen(false);
      reload();
      onUpdate?.();
    } catch (error) {
      toast({
        title: t('Error', 'Erreur'),
        description: userFailureText(error, null, failureLanguage(locale)),
        variant: "destructive",
      });
    }
  };

  const employerNameOf = (worksite: WorksiteRow) =>
    employers.find((employer) => employer.id === worksite.employerId)?.name;

  const query = searchQuery.toLowerCase();
  const filteredWorksites = worksites.filter(
    (worksite) =>
      worksite.status !== "archived" &&
      (worksite.name.toLowerCase().includes(query) ||
        worksite.code?.toLowerCase().includes(query) ||
        worksite.address?.city?.toLowerCase().includes(query)),
  );

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex justify-between items-center">
            <div>
              <CardTitle>{t('Worksites', 'Lieux de travail')}</CardTitle>
              <CardDescription>
                {t('Manage physical work locations', 'Gérer les lieux de travail')}
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={reload}>
                <RefreshCw className="h-4 w-4 mr-2" />
                {t('Refresh', 'Actualiser')}
              </Button>
              <Button onClick={handleCreate}>
                <Plus className="h-4 w-4 mr-2" />
                {t('Add Worksite', 'Ajouter un lieu')}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="mb-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder={t('Search worksites...', 'Rechercher un lieu…')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10"
                aria-label={t('Search worksites', 'Rechercher un lieu de travail')}
              />
            </div>
          </div>

          {isLoading ? (
            <div className="text-center py-8 text-sm text-muted-foreground">{t('Loading...', 'Chargement…')}</div>
          ) : loadError !== null ? (
            <div className="flex flex-col items-center gap-3 py-8">
              <p role="alert" className="text-sm text-destructive">
                {t("Failed to load worksites:", "Impossible de charger les lieux de travail :")} {loadError}
              </p>
              <Button variant="outline" onClick={reload}>
                {t('Retry', 'Réessayer')}
              </Button>
            </div>
          ) : (
            <div className="border rounded-lg">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('Name', 'Nom')}</TableHead>
                    <TableHead>{t('Code', 'Code')}</TableHead>
                    <TableHead>{t('Employer', 'Employeur')}</TableHead>
                    <TableHead>{t('Location', 'Lieu')}</TableHead>
                    <TableHead>{t('Employees', 'Employés')}</TableHead>
                    <TableHead>{t('Status', 'Statut')}</TableHead>
                    <TableHead className="w-[50px]"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredWorksites.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                        {searchQuery ? t('No worksites found', 'Aucun lieu trouvé') : t('No worksites yet', 'Aucun lieu pour l’instant')}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredWorksites.map((worksite) => (
                      <TableRow key={worksite.id}>
                        <TableCell className="font-medium">{worksite.name}</TableCell>
                        <TableCell>{worksite.code || "—"}</TableCell>
                        <TableCell>
                          {employerNameOf(worksite) ? (
                            <div className="flex items-center gap-1 text-sm">
                              <Building2 className="h-3 w-3" />
                              {employerNameOf(worksite)}
                            </div>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell>
                          {worksite.address?.city || worksite.address?.province ? (
                            <div className="flex items-center gap-1 text-sm">
                              <MapPin className="h-3 w-3" />
                              {formatLocation(worksite.address)}
                            </div>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell>{worksite.employeeCount === null ? "—" : worksite.employeeCount.toLocaleString(locale)}</TableCell>
                        <TableCell>
                          <Badge variant="secondary">
                            {statusWord(worksite.status, t)}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" aria-label={t(`Actions for ${worksite.name}`, `Actions pour ${worksite.name}`)}>
                                <MoreVertical className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuLabel>{t('Actions', 'Actions')}</DropdownMenuLabel>
                              <DropdownMenuItem onClick={() => handleEdit(worksite)}>
                                <Edit className="h-4 w-4 mr-2" />
                                {t('Edit', 'Modifier')}
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onClick={() => handleArchive(worksite)}
                                className="text-red-700"
                              >
                                <Archive className="h-4 w-4 mr-2" />
                                {t('Archive', 'Archiver')}
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create/Edit Dialog */}
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingWorksite ? t('Edit Worksite', 'Modifier le lieu de travail') : t('Create Worksite', 'Créer un lieu de travail')}
            </DialogTitle>
            <DialogDescription>
              {editingWorksite
                ? t('Update worksite information', 'Mettre à jour les renseignements du lieu')
                : t('Add a new worksite location', 'Ajouter un lieu de travail')}
            </DialogDescription>
          </DialogHeader>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <FormField
                control={form.control}
                name="employerId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Employer *', 'Employeur *')}</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={t('Select employer', 'Choisir un employeur')} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {employers
                          .filter((employer) => employer.status !== "archived" || employer.id === field.value)
                          .map((employer) => (
                            <SelectItem key={employer.id} value={employer.id}>
                              {employer.name}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Worksite Name *', 'Nom du lieu *')}</FormLabel>
                      <FormControl>
                        <Input placeholder={t('Main Plant', 'Usine principale')} {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="code"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Code', 'Code')}</FormLabel>
                      <FormControl>
                        <Input placeholder="WS-001" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="status"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Status', 'Statut')}</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {WORKSITE_STATUS_CODES.map((code) => (
                            <SelectItem key={code} value={code}>
                              {statusWord(code, t)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="employeeCount"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Employee Count', 'Nombre d’employés')}</FormLabel>
                      <FormControl>
                        <Input type="number" min="0" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="street"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Street Address', 'Adresse')}</FormLabel>
                    <FormControl>
                      <Input placeholder={t('123 Main St', '123, rue Principale')} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid grid-cols-3 gap-4">
                <FormField
                  control={form.control}
                  name="city"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('City', 'Ville')}</FormLabel>
                      <FormControl>
                        <Input placeholder={t('Toronto', 'Montréal')} {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="province"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Province', 'Province')}</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder={t('Select', 'Choisir')} />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {provinceChoices(field.value).map((province) => (
                            <SelectItem key={province} value={province}>
                              {code('province', province)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="postalCode"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Postal Code', 'Code postal')}</FormLabel>
                      <FormControl>
                        <Input placeholder={t('M5A 1A1', 'H2X 1Y4')} {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsDialogOpen(false)}
                  disabled={form.formState.isSubmitting}
                >
                  {t('Cancel', 'Annuler')}
                </Button>
                <Button type="submit" disabled={form.formState.isSubmitting}>
                  {form.formState.isSubmitting ? t('Saving...', 'Enregistrement…') : editingWorksite ? t('Update', 'Mettre à jour') : t('Create', 'Créer')}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
