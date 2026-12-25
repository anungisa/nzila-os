/**
 * Employer Management Component
 *
 * The employers of the organization (companies that employ union members), over /api/employers: list, create, edit and archive.
 * Writing needs the steward role and archiving the administrator role. The route decides, and its refusal is shown as the route states it.
 * Archiving keeps the record and sets its status to archived, which takes it off this list.
 */
"use client";

import { useEffect, useMemo, useState } from "react";
import { useCodeLabel } from '@/lib/client/code-labels';
import { useLocale } from "next-intl";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Archive, Edit, MapPin, MoreVertical, Plus, RefreshCw, Search } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
  provinceChoices,
  textOrNull,
  toAddressPayload,
  type Address,
  type EmployerRow,
} from "./structure-data";

const EMPLOYER_TYPES: Record<string, readonly [en: string, fr: string]> = {
  private: ['Private', 'Privé'],
  public: ['Public', 'Public'],
  non_profit: ['Non-Profit', 'Sans but lucratif'],
  crown_corporation: ['Crown Corporation', 'Société d’État'],
  municipal: ['Municipal', 'Municipal'],
  provincial: ['Provincial', 'Provincial'],
  federal: ['Federal', 'Fédéral'],
  educational: ['Educational', 'Éducation'],
  healthcare: ['Healthcare', 'Santé'],
};

const EMPLOYER_STATUSES: Record<string, readonly [en: string, fr: string]> = {
  active: ['Active', 'Actif'],
  inactive: ['Inactive', 'Inactif'],
  contract_expired: ['Contract Expired', 'Convention expirée'],
  in_bargaining: ['In Bargaining', 'En négociation'],
  dispute: ['Dispute', 'En conflit'],
  archived: ['Archived', 'Archivé'],
};

const STATUS_STYLES: Record<string, string> = {
  active: "bg-green-100 text-green-800",
  inactive: "bg-gray-100 text-gray-800",
  contract_expired: "bg-amber-100 text-amber-800",
  in_bargaining: "bg-blue-100 text-blue-800",
  dispute: "bg-red-100 text-red-800",
  archived: "bg-gray-100 text-gray-800",
};

type Words = (en: string, fr: string) => string;
const labelOf = (labels: Record<string, readonly [en: string, fr: string]>, code: string, t: Words) =>
  labels[code] ? t(labels[code][0], labels[code][1]) : t("Not named here", "Non nommé ici");

const EMPLOYER_TYPE_CODES = Object.keys(EMPLOYER_TYPES);
const EMPLOYER_STATUS_CODES = Object.keys(EMPLOYER_STATUSES);

// Only what the form edits and /api/employers takes from a steward. Counts are text here so that a blank field is blank, not zero.
const formSchemaIn = (t: Words) => {
  const wholeNumber = z.string().regex(/^\d{0,9}$/, t('Enter a whole number', 'Entrez un nombre entier'));
  return z.object({
  name: z.string().trim().min(1, t('Name is required', 'Le nom est requis')).max(255),
  legalName: z.string().max(255),
  businessNumber: z.string().max(50),
  employerType: z.string().refine((code) => EMPLOYER_TYPE_CODES.includes(code), t('Select an employer type', 'Choisissez un type d’employeur')),
  status: z.string().refine((code) => EMPLOYER_STATUS_CODES.includes(code), t('Select a status', 'Choisissez un statut')),
  totalEmployees: wholeNumber,
  unionizedEmployees: wholeNumber,
  email: z
    .string()
    .max(255)
    .refine((value) => value === "" || z.email().safeParse(value).success, t('Enter a valid email address', 'Entrez une adresse courriel valide')),
  phone: z.string().max(50).regex(/^[\d\s\-+().ext]*$/, t('Invalid phone number format', 'Numéro de téléphone non valide')),
  website: z
    .string()
    .max(500)
    .refine((value) => value === "" || z.url().safeParse(value).success, t('Enter a valid URL', 'Entrez une adresse Web valide')),
  street: z.string().max(255),
  city: z.string().max(255),
  province: z.string().max(50),
  postalCode: z.string().max(20),
  notes: z.string(),
  });
};

type EmployerFormValues = z.infer<ReturnType<typeof formSchemaIn>>;

const EMPTY_FORM: EmployerFormValues = {
  name: "",
  legalName: "",
  businessNumber: "",
  employerType: "",
  status: "active",
  totalEmployees: "",
  unionizedEmployees: "",
  email: "",
  phone: "",
  website: "",
  ...EMPTY_ADDRESS_FIELDS,
  notes: "",
};

function formValuesOf(employer: EmployerRow): EmployerFormValues {
  return {
    name: employer.name,
    legalName: employer.legalName ?? "",
    businessNumber: employer.businessNumber ?? "",
    employerType: employer.employerType,
    status: employer.status,
    totalEmployees: employer.totalEmployees === null ? "" : String(employer.totalEmployees),
    unionizedEmployees: employer.unionizedEmployees === null ? "" : String(employer.unionizedEmployees),
    email: employer.email ?? "",
    phone: employer.phone ?? "",
    website: employer.website ?? "",
    ...addressFieldsOf(employer.mainAddress),
    notes: employer.notes ?? "",
  };
}

/** The body POST /api/employers and PATCH /api/employers/{id} take: a blank optional field is sent as null, which clears it. */
export function toEmployerPayload(values: EmployerFormValues, existingAddress: Address | null) {
  return {
    name: values.name,
    legalName: textOrNull(values.legalName),
    businessNumber: textOrNull(values.businessNumber),
    employerType: values.employerType,
    status: values.status,
    totalEmployees: integerOrNull(values.totalEmployees),
    unionizedEmployees: integerOrNull(values.unionizedEmployees),
    email: textOrNull(values.email),
    phone: textOrNull(values.phone),
    website: textOrNull(values.website),
    mainAddress: toAddressPayload(
      { street: values.street, city: values.city, province: values.province, postalCode: values.postalCode },
      existingAddress,
    ),
    notes: textOrNull(values.notes),
  };
}

function EmployeeCounts({ employer }: { employer: EmployerRow }) {
  const locale = useLocale();
  const t = useProcedureWords();
  const { unionizedEmployees, totalEmployees } = employer;
  if (unionizedEmployees === null && totalEmployees === null) return <>—</>;
  return (
    <div className="text-sm">
      {unionizedEmployees !== null && <div>{unionizedEmployees.toLocaleString(locale)} {t("union", "syndiqués")}</div>}
      {totalEmployees !== null && (
        <div className="text-muted-foreground">{totalEmployees.toLocaleString(locale)} {t("total", "au total")}</div>
      )}
    </div>
  );
}

interface EmployerManagementProps {
  organizationId: string;
  onUpdate?: () => void;
}

export function EmployerManagement({ organizationId, onUpdate }: EmployerManagementProps) {
  const locale = useLocale();
  const code = useCodeLabel();
  const t = useProcedureWords();
  const [employers, setEmployers] = useState<EmployerRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingEmployer, setEditingEmployer] = useState<EmployerRow | null>(null);
  const { toast } = useToast();

  const form = useForm<EmployerFormValues>({
    resolver: zodResolver(useMemo(() => formSchemaIn(t), [t])),
    defaultValues: EMPTY_FORM,
  });

  useEffect(() => {
    let current = true;
    loadEmployers().then(
      (rows) => {
        if (!current) return;
        setEmployers(rows);
        setLoadError(null);
        setIsLoading(false);
      },
      (error: unknown) => {
        logger.error("Failed to load employers", error);
        if (!current) return;
        // A list that did not load is an error on the page, never an empty list.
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
    setEditingEmployer(null);
    form.reset(EMPTY_FORM);
    setIsDialogOpen(true);
  };

  const handleEdit = (employer: EmployerRow) => {
    setEditingEmployer(employer);
    form.reset(formValuesOf(employer));
    setIsDialogOpen(true);
  };

  const handleArchive = async (employer: EmployerRow) => {
    if (!confirm(t(`Archive employer '${employer.name}'? The record is kept, with its status set to archived.`, `Archiver l’employeur « ${employer.name} »? La fiche est conservée, avec le statut archivé.`))) {
      return;
    }

    try {
      const response = await fetch(`/api/employers/${encodeURIComponent(employer.id)}`, { method: "DELETE" });
      if (!response.ok) throw await readApiFailure(response, "Failed to archive employer");

      toast({ title: t('Success', 'Succès'), description: t('Employer archived', 'Employeur archivé') });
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

  const onSubmit = async (values: EmployerFormValues) => {
    try {
      const response = await fetch(
        editingEmployer ? `/api/employers/${encodeURIComponent(editingEmployer.id)}` : "/api/employers",
        {
          method: editingEmployer ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(toEmployerPayload(values, editingEmployer?.mainAddress ?? null)),
        },
      );
      if (!response.ok) throw await readApiFailure(response, "Failed to save employer");

      toast({
        title: t('Success', 'Succès'),
        description: editingEmployer ? t("Employer updated successfully", "Employeur mis à jour") : t("Employer created successfully", "Employeur créé"),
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

  const query = searchQuery.toLowerCase();
  const filteredEmployers = employers.filter(
    (employer) =>
      employer.status !== "archived" &&
      (employer.name.toLowerCase().includes(query) || employer.legalName?.toLowerCase().includes(query)),
  );

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex justify-between items-center">
            <div>
              <CardTitle>{t('Employers', 'Employeurs')}</CardTitle>
              <CardDescription>
                {t('Manage companies that employ union members', 'Gérer les employeurs des membres du syndicat')}
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={reload}>
                <RefreshCw className="h-4 w-4 mr-2" />
                {t('Refresh', 'Actualiser')}
              </Button>
              <Button onClick={handleCreate}>
                <Plus className="h-4 w-4 mr-2" />
                {t('Add Employer', 'Ajouter un employeur')}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="mb-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder={t('Search employers...', 'Rechercher un employeur…')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10"
                aria-label={t('Search employers', 'Rechercher un employeur')}
              />
            </div>
          </div>

          {isLoading ? (
            <div className="text-center py-8 text-sm text-muted-foreground">{t('Loading...', 'Chargement…')}</div>
          ) : loadError !== null ? (
            <div className="flex flex-col items-center gap-3 py-8">
              <p role="alert" className="text-sm text-destructive">
                {t("Failed to load employers:", "Impossible de charger les employeurs :")} {loadError}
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
                    <TableHead>{t('Type', 'Type')}</TableHead>
                    <TableHead>{t('Employees', 'Employés')}</TableHead>
                    <TableHead>{t('Location', 'Lieu')}</TableHead>
                    <TableHead>{t('Status', 'Statut')}</TableHead>
                    <TableHead className="w-[50px]"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredEmployers.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                        {searchQuery ? t('No employers found', 'Aucun employeur trouvé') : t('No employers yet', 'Aucun employeur pour l’instant')}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredEmployers.map((employer) => (
                      <TableRow key={employer.id}>
                        <TableCell>
                          <div>
                            <div className="font-medium">{employer.name}</div>
                            {employer.legalName && employer.legalName !== employer.name && (
                              <div className="text-sm text-muted-foreground">
                                {employer.legalName}
                              </div>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>{labelOf(EMPLOYER_TYPES, employer.employerType, t)}</TableCell>
                        <TableCell>
                          <EmployeeCounts employer={employer} />
                        </TableCell>
                        <TableCell>
                          {employer.mainAddress?.city || employer.mainAddress?.province ? (
                            <div className="flex items-center gap-1 text-sm">
                              <MapPin className="h-3 w-3" />
                              {formatLocation(employer.mainAddress)}
                            </div>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="secondary"
                            className={STATUS_STYLES[employer.status] ?? "bg-gray-100 text-gray-800"}
                          >
                            {labelOf(EMPLOYER_STATUSES, employer.status, t)}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" aria-label={t(`Actions for ${employer.name}`, `Actions pour ${employer.name}`)}>
                                <MoreVertical className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuLabel>{t('Actions', 'Actions')}</DropdownMenuLabel>
                              <DropdownMenuItem onClick={() => handleEdit(employer)}>
                                <Edit className="h-4 w-4 mr-2" />
                                {t('Edit', 'Modifier')}
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onClick={() => handleArchive(employer)}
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
              {editingEmployer ? t('Edit Employer', 'Modifier l’employeur') : t('Create Employer', 'Créer un employeur')}
            </DialogTitle>
            <DialogDescription>
              {editingEmployer
                ? t('Update employer information', 'Mettre à jour les renseignements de l’employeur')
                : t('Add a new employer to your organization', 'Ajouter un employeur à votre organisation')}
            </DialogDescription>
          </DialogHeader>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              {/* Basic Information */}
              <div className="space-y-4">
                <h3 className="font-medium">{t('Basic Information', 'Renseignements de base')}</h3>

                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Employer Name *', 'Nom de l’employeur *')}</FormLabel>
                      <FormControl>
                        <Input placeholder={t('ABC Corporation', 'Société ABC')} {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="legalName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Legal Name', 'Dénomination sociale')}</FormLabel>
                      <FormControl>
                        <Input placeholder={t('ABC Corporation Inc.', 'Société ABC inc.')} {...field} />
                      </FormControl>
                      <FormDescription>
                        {t('Full legal name if different from employer name', 'Dénomination sociale complète si elle diffère du nom de l’employeur')}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className="grid grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="businessNumber"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Business Number', 'Numéro d’entreprise')}</FormLabel>
                        <FormControl>
                          <Input placeholder="123456789RC0001" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="employerType"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Employer Type *', 'Type d’employeur *')}</FormLabel>
                        <Select onValueChange={field.onChange} value={field.value}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder={t('Select type', 'Choisir un type')} />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {Object.keys(EMPLOYER_TYPES).map((code) => (
                              <SelectItem key={code} value={code}>
                                {labelOf(EMPLOYER_TYPES, code, t)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="totalEmployees"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Total Employees', 'Total des employés')}</FormLabel>
                        <FormControl>
                          <Input type="number" min="0" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="unionizedEmployees"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Unionized Employees', 'Employés syndiqués')}</FormLabel>
                        <FormControl>
                          <Input type="number" min="0" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              </div>

              {/* Contact Information */}
              <div className="space-y-4">
                <h3 className="font-medium">{t('Contact Information', 'Coordonnées')}</h3>

                <div className="grid grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="email"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Email', 'Courriel')}</FormLabel>
                        <FormControl>
                          <Input type="email" placeholder="hr@company.com" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="phone"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Phone', 'Téléphone')}</FormLabel>
                        <FormControl>
                          <Input type="tel" placeholder="(555) 123-4567" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <FormField
                  control={form.control}
                  name="website"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Website', 'Site Web')}</FormLabel>
                      <FormControl>
                        <Input type="url" placeholder="https://company.com" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Address */}
              <div className="space-y-4">
                <h3 className="font-medium">{t('Address', 'Adresse')}</h3>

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
              </div>

              {/* Status & Notes */}
              <div className="space-y-4">
                <h3 className="font-medium">{t('Status & Notes', 'Statut et notes')}</h3>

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
                          {Object.keys(EMPLOYER_STATUSES).map((code) => (
                            <SelectItem key={code} value={code}>
                              {labelOf(EMPLOYER_STATUSES, code, t)}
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
                  name="notes"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Notes', 'Notes')}</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder={t('Additional notes about this employer...', 'Notes sur cet employeur…')}
                          rows={3}
                          {...field}
                        />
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
                  {form.formState.isSubmitting ? t('Saving...', 'Enregistrement…') : editingEmployer ? t('Update', 'Mettre à jour') : t('Create', 'Créer')}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
