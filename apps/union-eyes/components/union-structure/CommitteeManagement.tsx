"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useMayOpen } from "@/components/dashboard/dashboard-role";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import {
  Plus,
  MoreHorizontal,
  Pencil,
  Archive,
  Search,
  Users,
  Eye,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { logger } from "@/lib/logger";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/use-toast";
import { failureLanguage, readApiFailure, userFailureText } from "@/lib/client/api-envelope";
import { humanize } from "@/lib/client/row-fields";
import {
  integerOrNull,
  loadCommittees,
  loadUnits,
  loadWorksites,
  textOrNull,
  type CommitteeRow,
  type UnitRow,
  type WorksiteRow,
} from "./structure-data";

const COMMITTEE_TYPE_CODES = ["bargaining", "grievance", "health_safety", "political_action", "equity", "education", "organizing", "steward", "executive", "finance", "communications", "social", "pension_benefits", "other"];

const COMMITTEE_STATUS_CODES = ["active", "inactive", "archived"];

const STATUS_COLORS: Record<string, string> = {
  active: "bg-green-700",
  inactive: "bg-gray-600",
  archived: "bg-gray-700",
};

const labelOf = (labels: Record<string, string>, code: string) => labels[code] ?? humanize(code);

/** The statuses to choose from, plus the stored one when it is none of them (the column is free text, so a record can hold another). */
function statusChoices(current: string): string[] {
  const known = COMMITTEE_STATUS_CODES;
  return current === "" || known.includes(current) ? known : [...known, current];
}

// Counts are text in the form so that a blank field is blank, not zero.
const wholeNumber = (message: string) => z.string().regex(/^\d{0,9}$/, message);
const atLeastOne = (value: string) => value === "" || Number(value) >= 1;

// Only what the form edits and /api/committees takes from a steward. The chair and the secretary are people, set where people are chosen.
interface FormMessages {
  wholeNumber: string;
  nameRequired: string;
  typeRequired: string;
  statusRequired: string;
  emailInvalid: string;
  atLeastOne: string;
}

const formSchemaWith = (message: FormMessages) => z.object({
  name: z.string().trim().min(1, message.nameRequired).max(255),
  committeeType: z.string().refine((code) => COMMITTEE_TYPE_CODES.includes(code), message.typeRequired),
  status: z.string().min(1, message.statusRequired),
  contactEmail: z
    .string()
    .max(255)
    .refine((value) => value === "" || z.email().safeParse(value).success, message.emailInvalid),
  isOrganizationWide: z.boolean(),
  unitId: z.string(),
  worksiteId: z.string(),
  meetingFrequency: z.string().max(100),
  meetingDay: z.string().max(50),
  meetingTime: z.string().max(50),
  meetingLocation: z.string(),
  maxMembers: wholeNumber(message.wholeNumber).refine(atLeastOne, message.atLeastOne),
  currentMemberCount: wholeNumber(message.wholeNumber),
  requiresAppointment: z.boolean(),
  requiresElection: z.boolean(),
  termLength: wholeNumber(message.wholeNumber).refine(atLeastOne, message.atLeastOne),
  mandate: z.string(),
  description: z.string(),
  notes: z.string(),
});

type CommitteeFormValues = z.infer<ReturnType<typeof formSchemaWith>>;

const EMPTY_FORM: CommitteeFormValues = {
  name: "",
  committeeType: "",
  status: "active",
  contactEmail: "",
  isOrganizationWide: false,
  unitId: "",
  worksiteId: "",
  meetingFrequency: "",
  meetingDay: "",
  meetingTime: "",
  meetingLocation: "",
  maxMembers: "",
  currentMemberCount: "",
  requiresAppointment: false,
  requiresElection: false,
  termLength: "",
  mandate: "",
  description: "",
  notes: "",
};

const countText = (value: number | null) => (value === null ? "" : String(value));

// The route leaves the notes out of what it sends, so an edit has nothing to show there: the field is for a new committee only.
function formValuesOf(committee: CommitteeRow): CommitteeFormValues {
  return {
    name: committee.name,
    committeeType: committee.committeeType,
    status: committee.status,
    contactEmail: committee.contactEmail ?? "",
    isOrganizationWide: committee.isOrganizationWide,
    unitId: committee.unitId ?? "",
    worksiteId: committee.worksiteId ?? "",
    meetingFrequency: committee.meetingFrequency ?? "",
    meetingDay: committee.meetingDay ?? "",
    meetingTime: committee.meetingTime ?? "",
    meetingLocation: committee.meetingLocation ?? "",
    maxMembers: countText(committee.maxMembers),
    currentMemberCount: countText(committee.currentMemberCount),
    requiresAppointment: committee.requiresAppointment,
    requiresElection: committee.requiresElection,
    termLength: countText(committee.termLength),
    mandate: committee.mandate ?? "",
    description: committee.description ?? "",
    notes: "",
  };
}

/**
 * The body POST /api/committees and PATCH /api/committees/{id} take: a blank optional field is sent as null, which clears it, and an
 * organization-wide committee has no unit or worksite. The notes go with a new committee only: an edit cannot show them, so it must not rewrite them.
 */
export function toCommitteePayload(values: CommitteeFormValues, editing: boolean) {
  return {
    name: values.name,
    committeeType: values.committeeType,
    status: values.status,
    contactEmail: textOrNull(values.contactEmail),
    isOrganizationWide: values.isOrganizationWide,
    unitId: values.isOrganizationWide ? null : textOrNull(values.unitId),
    worksiteId: values.isOrganizationWide ? null : textOrNull(values.worksiteId),
    meetingFrequency: textOrNull(values.meetingFrequency),
    meetingDay: textOrNull(values.meetingDay),
    meetingTime: textOrNull(values.meetingTime),
    meetingLocation: textOrNull(values.meetingLocation),
    maxMembers: integerOrNull(values.maxMembers),
    currentMemberCount: integerOrNull(values.currentMemberCount),
    requiresAppointment: values.requiresAppointment,
    requiresElection: values.requiresElection,
    termLength: integerOrNull(values.termLength),
    mandate: textOrNull(values.mandate),
    description: textOrNull(values.description),
    ...(editing ? {} : { notes: textOrNull(values.notes) }),
  };
}

interface CommitteeManagementProps {
  organizationId: string;
  onUpdate?: () => void;
  readOnly?: boolean;
}

export function CommitteeManagement({
  organizationId,
  onUpdate,
  readOnly = false,
}: CommitteeManagementProps) {
  const tx = useTranslations('screens.committeeManagement');
  const committeeTypes: Record<string, string> = {
    bargaining: tx('bargaining'),
    grievance: tx('grievance'),
    health_safety: tx('healthSafety'),
    political_action: tx('politicalAction'),
    equity: tx('equity'),
    education: tx('education'),
    organizing: tx('organizing'),
    steward: tx('steward'),
    executive: tx('executive'),
    finance: tx('finance'),
    communications: tx('communications'),
    social: tx('social'),
    pension_benefits: tx('pensionBenefits'),
    other: tx('other'),
  };
  const committeeStatuses: Record<string, string> = {
    active: tx('active'),
    inactive: tx('inactive'),
    archived: tx('archived'),
  };
  const [committees, setCommittees] = useState<CommitteeRow[]>([]);
  const [units, setUnits] = useState<UnitRow[]>([]);
  const [worksites, setWorksites] = useState<WorksiteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingCommittee, setEditingCommittee] = useState<CommitteeRow | null>(
    null
  );
  const [searchQuery, setSearchQuery] = useState("");
  const { toast } = useToast();
  const router = useRouter();
  const locale = useLocale();
  const mayOpen = useMayOpen();

  const form = useForm<CommitteeFormValues>({
    resolver: zodResolver(formSchemaWith({
      wholeNumber: tx('enterAWholeNumber'),
      nameRequired: tx('nameIsRequired'),
      typeRequired: tx('selectACommitteeType'),
      statusRequired: tx('selectAStatus'),
      emailInvalid: tx('enterAValidEmailAddress'),
      atLeastOne: tx('mustBeAtLeast1'),
    })),
    defaultValues: EMPTY_FORM,
  });
  const isOrganizationWide = useWatch({ control: form.control, name: "isOrganizationWide" });

  useEffect(() => {
    let current = true;
    Promise.all([loadCommittees(), loadUnits(), loadWorksites()]).then(
      ([committeeRows, unitRows, worksiteRows]) => {
        if (!current) return;
        setCommittees(committeeRows);
        setUnits(unitRows);
        setWorksites(worksiteRows);
        setLoadError(null);
        setLoading(false);
      },
      (error: unknown) => {
        logger.error("Failed to load committees", error);
        if (!current) return;
        // The scope names come from the unit and worksite lists, so any of the three failing leaves the screen incomplete: an error, never a partial table.
        setCommittees([]);
        setUnits([]);
        setWorksites([]);
        setLoadError(userFailureText(error, null, failureLanguage(locale)));
        setLoading(false);
      },
    );
    return () => {
      current = false;
    };
  }, [organizationId, reloadKey, tx, locale]);

  const reload = () => {
    setLoading(true);
    setReloadKey((key) => key + 1);
  };

  const handleCreate = () => {
    setEditingCommittee(null);
    form.reset(EMPTY_FORM);
    setDialogOpen(true);
  };

  const handleEdit = (committee: CommitteeRow) => {
    setEditingCommittee(committee);
    form.reset(formValuesOf(committee));
    setDialogOpen(true);
  };

  const handleArchive = async (committee: CommitteeRow) => {
    if (!confirm(tx('archiveCommitteeNameTheRecordIs', { name: committee.name }))) return;

    try {
      const response = await fetch(`/api/committees/${encodeURIComponent(committee.id)}`, {
        method: "DELETE",
      });
      if (!response.ok) throw await readApiFailure(response, tx('failedToArchiveCommittee'));

      toast({
        title: tx('success'),
        description: tx('committeeArchived'),
      });

      reload();
      onUpdate?.();
    } catch (error) {
      toast({
        title: tx('error'),
        description: userFailureText(error, tx('failedToArchiveCommittee'), failureLanguage(locale)),
        variant: "destructive",
      });
    }
  };

  const onSubmit = async (values: CommitteeFormValues) => {
    try {
      const response = await fetch(
        editingCommittee ? `/api/committees/${encodeURIComponent(editingCommittee.id)}` : "/api/committees",
        {
          method: editingCommittee ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(toCommitteePayload(values, editingCommittee !== null)),
        },
      );
      if (!response.ok) throw await readApiFailure(response, tx('failedToSaveCommittee'));

      toast({
        title: tx('success'),
        description: editingCommittee ? tx('committeeUpdatedSuccessfully') : tx('committeeCreatedSuccessfully'),
      });

      setDialogOpen(false);
      reload();
      onUpdate?.();
    } catch (error) {
      toast({
        title: tx('error'),
        description: userFailureText(error, tx('failedToSaveCommittee'), failureLanguage(locale)),
        variant: "destructive",
      });
    }
  };

  const unitNameOf = (committee: CommitteeRow) =>
    committee.unitId ? units.find((unit) => unit.id === committee.unitId)?.name : undefined;
  const worksiteNameOf = (committee: CommitteeRow) =>
    committee.worksiteId ? worksites.find((worksite) => worksite.id === committee.worksiteId)?.name : undefined;

  const scopeOf = (committee: CommitteeRow) =>
    committee.isOrganizationWide
      ? tx('organizationWide')
      : [unitNameOf(committee), worksiteNameOf(committee)].filter(Boolean).join(" / ") || "—";

  // Archiving keeps the committee with status "archived", so it leaves this working list.
  const query = searchQuery.toLowerCase();
  const filteredCommittees = committees.filter(
    (committee) =>
      committee.status !== "archived" &&
      (committee.name.toLowerCase().includes(query) ||
        committee.committeeType.toLowerCase().includes(query) ||
        labelOf(committeeTypes, committee.committeeType).toLowerCase().includes(query))
  );

  const mayOpenWorkspace = mayOpen('/dashboard/committees/00000000-0000-4000-8000-000000000000');
  const openWorkspace = (committee: CommitteeRow) => router.push(`/${locale}/dashboard/committees/${committee.id}`);

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
          <div>
            <CardTitle>{tx('committees')}</CardTitle>
            <CardDescription>{tx('manageUnionCommitteesAndTheirMemberships')}</CardDescription>
          </div>
          {!readOnly && (
            <Button onClick={handleCreate}>
              <Plus className="mr-2 h-4 w-4" />{tx('addCommittee')}</Button>
          )}
        </CardHeader>
        <CardContent>
          <div className="mb-4">
            <div className="relative">
              <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder={tx('searchCommittees')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8"
                aria-label={tx('searchCommittees2')}
              />
            </div>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-8">
              <p className="text-sm text-muted-foreground">{tx('loading')}</p>
            </div>
          ) : loadError !== null ? (
            <div className="flex flex-col items-center justify-center gap-3 py-8">
              <Users className="h-8 w-8 text-muted-foreground" />
              <p role="alert" className="text-sm text-destructive">{tx('failedToLoadCommitteesLoaderror', { loadError })}
              </p>
              <Button variant="outline" onClick={reload}>{tx('retry')}</Button>
            </div>
          ) : filteredCommittees.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-8">
              <Users className="mb-2 h-8 w-8 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">
                {searchQuery ? tx('noCommitteesFound') : tx('noCommitteesYet')}
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tx('name')}</TableHead>
                  <TableHead>{tx('type')}</TableHead>
                  <TableHead>{tx('scope')}</TableHead>
                  <TableHead>{tx('members')}</TableHead>
                  <TableHead>{tx('meeting')}</TableHead>
                  <TableHead>{tx('contact')}</TableHead>
                  <TableHead>{tx('status')}</TableHead>
                  {!readOnly && <TableHead className="w-17.5">{tx('actions')}</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredCommittees.map((committee) => (
                  <TableRow
                    key={committee.id}
                    className={mayOpenWorkspace ? "cursor-pointer hover:bg-muted/50" : undefined}
                    onClick={mayOpenWorkspace ? () => openWorkspace(committee) : undefined}
                  >
                    <TableCell className="font-medium">
                      {mayOpenWorkspace
                        ? <button type="button" className="text-left hover:underline" onClick={(event) => { event.stopPropagation(); openWorkspace(committee); }}>{committee.name}</button>
                        : committee.name}
                    </TableCell>
                    <TableCell>
                      {labelOf(committeeTypes, committee.committeeType)}
                    </TableCell>
                    <TableCell>{scopeOf(committee)}</TableCell>
                    <TableCell>
                      {committee.currentMemberCount === null ? "—" : committee.currentMemberCount}
                      {committee.maxMembers !== null && ` / ${committee.maxMembers}`}
                    </TableCell>
                    <TableCell>
                      {committee.meetingFrequency || "—"}
                    </TableCell>
                    <TableCell>{committee.contactEmail || "—"}</TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={`${STATUS_COLORS[committee.status] ?? "bg-gray-600"} text-white`}
                      >
                        {labelOf(committeeStatuses, committee.status)}
                      </Badge>
                    </TableCell>
                    {!readOnly && (
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" aria-label={tx('actionsForName', { name: committee.name })}>
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {mayOpenWorkspace && <DropdownMenuItem onClick={() => openWorkspace(committee)}>
                              <Eye className="mr-2 h-4 w-4" />{tx('viewWorkspace')}</DropdownMenuItem>}
                            <DropdownMenuItem
                              onClick={() => handleEdit(committee)}
                            >
                              <Pencil className="mr-2 h-4 w-4" />{tx('edit')}</DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => handleArchive(committee)}
                              className="text-destructive"
                            >
                              <Archive className="mr-2 h-4 w-4" />{tx('archive')}</DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingCommittee ? tx('editCommittee') : tx('createCommittee')}
            </DialogTitle>
            <DialogDescription>
              {editingCommittee
                ? tx('updateCommitteeInformation')
                : tx('addANewCommitteeToYour')}
            </DialogDescription>
          </DialogHeader>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
              {/* Basic Information */}
              <div className="space-y-4">
                <h3 className="text-sm font-medium">{tx('basicInformation')}</h3>

                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{tx('committeeName')}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder={tx('eGBargainingCommittee')}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className="grid grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="committeeType"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{tx('committeeType')}</FormLabel>
                        <Select onValueChange={field.onChange} value={field.value}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder={tx('selectType')} />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {Object.entries(committeeTypes).map(([code, label]) => (
                              <SelectItem key={code} value={code}>
                                {label}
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
                    name="status"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{tx('status2')}</FormLabel>
                        <Select onValueChange={field.onChange} value={field.value}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {statusChoices(field.value).map((code) => (
                              <SelectItem key={code} value={code}>
                                {labelOf(committeeStatuses, code)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <FormField
                  control={form.control}
                  name="contactEmail"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{tx('contactEmail')}</FormLabel>
                      <FormControl>
                        <Input
                          type="email"
                          placeholder="committee@union.org"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Scope */}
              <div className="space-y-4">
                <h3 className="text-sm font-medium">{tx('scope')}</h3>

                <FormField
                  control={form.control}
                  name="isOrganizationWide"
                  render={({ field }) => (
                    <FormItem className="flex flex-row items-start space-x-3 space-y-0">
                      <FormControl>
                        <Checkbox
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                      <div className="space-y-1 leading-none">
                        <FormLabel>{tx('organizationWideCommittee')}</FormLabel>
                        <FormDescription>{tx('checkIfThisCommitteeServesThe')}</FormDescription>
                      </div>
                    </FormItem>
                  )}
                />

                <div className="grid grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="unitId"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{tx('bargainingUnit')}</FormLabel>
                        <Select
                          onValueChange={field.onChange}
                          value={field.value}
                          disabled={isOrganizationWide}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder={tx('selectUnitOptional')} />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {units
                              .filter((unit) => unit.status !== "archived" || unit.id === field.value)
                              .map((unit) => (
                                <SelectItem key={unit.id} value={unit.id}>
                                  {unit.name}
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
                    name="worksiteId"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{tx('worksite')}</FormLabel>
                        <Select
                          onValueChange={field.onChange}
                          value={field.value}
                          disabled={isOrganizationWide}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder={tx('selectWorksiteOptional')} />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {worksites
                              .filter((worksite) => worksite.status !== "archived" || worksite.id === field.value)
                              .map((worksite) => (
                                <SelectItem key={worksite.id} value={worksite.id}>
                                  {worksite.name}
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              </div>

              {/* Meetings */}
              <div className="space-y-4">
                <h3 className="text-sm font-medium">{tx('meetings')}</h3>

                <FormField
                  control={form.control}
                  name="meetingFrequency"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{tx('meetingFrequency')}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder={tx('eGMonthlyBiWeekly')}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className="grid grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="meetingDay"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{tx('meetingDay')}</FormLabel>
                        <FormControl>
                          <Input placeholder={tx('eGFirstMonday')} {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="meetingTime"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{tx('meetingTime')}</FormLabel>
                        <FormControl>
                          <Input placeholder={tx('eG600Pm')} {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <FormField
                  control={form.control}
                  name="meetingLocation"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{tx('meetingLocation')}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder={tx('eGUnionHallRoom201')}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Composition */}
              <div className="space-y-4">
                <h3 className="text-sm font-medium">{tx('composition')}</h3>

                <div className="grid grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="maxMembers"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{tx('maximumMembers')}</FormLabel>
                        <FormControl>
                          <Input type="number" min="1" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="currentMemberCount"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{tx('currentMembers')}</FormLabel>
                        <FormControl>
                          <Input type="number" min="0" {...field} />
                        </FormControl>
                        <FormDescription>{tx('recordedByHandThisScreenDoes')}</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="requiresAppointment"
                    render={({ field }) => (
                      <FormItem className="flex flex-row items-start space-x-3 space-y-0">
                        <FormControl>
                          <Checkbox
                            checked={field.value}
                            onCheckedChange={field.onChange}
                          />
                        </FormControl>
                        <div className="space-y-1 leading-none">
                          <FormLabel>{tx('requiresAppointment')}</FormLabel>
                        </div>
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="requiresElection"
                    render={({ field }) => (
                      <FormItem className="flex flex-row items-start space-x-3 space-y-0">
                        <FormControl>
                          <Checkbox
                            checked={field.value}
                            onCheckedChange={field.onChange}
                          />
                        </FormControl>
                        <div className="space-y-1 leading-none">
                          <FormLabel>{tx('requiresElection')}</FormLabel>
                        </div>
                      </FormItem>
                    )}
                  />
                </div>

                <FormField
                  control={form.control}
                  name="termLength"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{tx('termLengthMonths')}</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          min="1"
                          placeholder="e.g., 12"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Additional Information */}
              <div className="space-y-4">
                <h3 className="text-sm font-medium">{tx('additionalInformation')}</h3>

                <FormField
                  control={form.control}
                  name="mandate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{tx('mandate')}</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder={tx('committeeMandateAndResponsibilities')}
                          rows={3}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="description"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{tx('description')}</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder={tx('briefDescription')}
                          rows={2}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {!editingCommittee && (
                  <FormField
                    control={form.control}
                    name="notes"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{tx('notes')}</FormLabel>
                        <FormControl>
                          <Textarea
                            placeholder={tx('internalNotes')}
                            rows={2}
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDialogOpen(false)}
                  disabled={form.formState.isSubmitting}
                >{tx('cancel')}</Button>
                <Button type="submit" disabled={form.formState.isSubmitting}>
                  {editingCommittee ? tx('update') : tx('create')}{' '}{tx('committee')}</Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </>
  );
}
