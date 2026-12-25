/**
 * Job Classification Management Component
 * 
 * Phase 1.2: Member Profile v2 - Employment Attributes
 * 
 * Features:
 * - Create/update job classifications
 * - Define wage tiers (min/max/standard rates)
 * - Associate with bargaining units
 * - Track effective dates and expiry
 * 
 * @module components/admin/JobClassificationManagement
 */

"use client";

import { useTranslations } from 'next-intl';
import React, { useState, useEffect, useCallback } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Loader2, Plus } from "lucide-react";
import {
  Dialog,
  DialogContent,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/components/ui/use-toast";
import { createJobClassificationSchema } from "@/lib/validation/member-employment-schemas";
import {
  createJobClassificationAction,
  getJobClassificationsByOrganizationAction,
  updateJobClassificationAction,
} from "@/actions/member-employment-actions";
import type { z } from "zod";

// TYPES
// =============================================================================

/** What the form holds while it is edited (an unset rate is absent) and what the schema hands the submit handler. */
type ClassificationFormInput = z.input<typeof createJobClassificationSchema>;
type ClassificationFormValues = z.output<typeof createJobClassificationSchema>;
type ClassificationInput = Parameters<typeof createJobClassificationAction>[0];

interface JobClassification {
  id: string;
  organizationId: string;
  jobTitle: string;
  jobCode: string;
  description?: string | null;
  bargainingUnitId?: string | null;
  minimumRate?: string | null;
  maximumRate?: string | null;
  standardRate?: string | null;
  effectiveDate?: string | null;
  expiryDate?: string | null;
  isActive?: boolean | null;
}

// =============================================================================
// MAIN COMPONENT
// =============================================================================

interface JobClassificationManagementProps {
  organizationId: string;
  bargainingUnitId?: string;
}

export default function JobClassificationManagement({ 
  organizationId, 
  bargainingUnitId 
}: JobClassificationManagementProps) {
  const tx = useTranslations('screens.jobClassificationManagement');
  const [classifications, setClassifications] = useState<JobClassification[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingClassification, setEditingClassification] = useState<JobClassification | null>(null);
  const [activeOnly, setActiveOnly] = useState(true);

  const loadClassifications = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await getJobClassificationsByOrganizationAction(organizationId, activeOnly);
      if (!result.isSuccess || !Array.isArray(result.data)) {
        // A failed read is not "no classifications": show the failure, and nothing of the previous list.
        setClassifications([]);
        setLoadError(result.message || tx('failedToLoadClassifications'));
        return;
      }
      const filtered = bargainingUnitId
        ? result.data.filter((c: JobClassification) => c.bargainingUnitId === bargainingUnitId)
        : result.data;
      setClassifications(filtered);
    } catch {
      setClassifications([]);
      setLoadError(tx('failedToLoadClassifications'));
    } finally {
      setLoading(false);
    }
  }, [organizationId, activeOnly, bargainingUnitId]);

  useEffect(() => {
    loadClassifications();
  }, [loadClassifications]);

  const handleCreate = () => {
    setEditingClassification(null);
    setIsDialogOpen(true);
  };

  const handleEdit = (classification: JobClassification) => {
    setEditingClassification(classification);
    setIsDialogOpen(true);
  };

  const handleDialogClose = (refresh?: boolean) => {
    setIsDialogOpen(false);
    setEditingClassification(null);
    if (refresh) {
      loadClassifications();
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-2xl font-bold">{tx('jobClassifications')}</h2>
          <p className="text-muted-foreground">{tx('manageJobTitlesAndWageTiers')}</p>
        </div>
        <Button onClick={handleCreate}>
          <Plus className="mr-2 h-4 w-4" />{tx('newClassification')}</Button>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex gap-4 items-center">
            <div className="flex-1">
              <label htmlFor="jobclassificationmanagement-active-all" className="text-sm font-medium">{tx('filter')}</label>
              <Select value={activeOnly ? "active" : "all"} onValueChange={(v) => setActiveOnly(v === "active")}>
                <SelectTrigger id="jobclassificationmanagement-active-all">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">{tx('activeOnly')}</SelectItem>
                  <SelectItem value="all">{tx('allClassifications')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Table */}
      <Card>
        <CardHeader>
          <CardTitle>{tx('classifications')}</CardTitle>
          <CardDescription>{loadError ? tx('classificationsCouldNotBeLoaded') : tx('countTotalRecords', { count: classifications.length })}</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-8 w-8 animate-spin" />
            </div>
          ) : loadError ? (
            <div role="alert" className="text-center py-8 space-y-3">
              <p className="text-destructive">{loadError}</p>
              <Button variant="outline" onClick={() => loadClassifications()}>{tx('tryAgain')}</Button>
            </div>
          ) : classifications.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <p>{tx('noJobClassificationsFound')}</p>
              <Button variant="link" onClick={handleCreate}>{tx('createTheFirstClassification')}</Button>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tx('jobTitle')}</TableHead>
                  <TableHead>{tx('code')}</TableHead>
                  <TableHead>{tx('minRate')}</TableHead>
                  <TableHead>{tx('standardRate')}</TableHead>
                  <TableHead>{tx('maxRate')}</TableHead>
                  <TableHead>{tx('effectiveDate')}</TableHead>
                  <TableHead>{tx('status')}</TableHead>
                  <TableHead>{tx('actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {classifications.map((classification) => (
                  <TableRow key={classification.id}>
                    <TableCell className="font-medium">{classification.jobTitle}</TableCell>
                    <TableCell>{classification.jobCode}</TableCell>
                    <TableCell>${classification.minimumRate || "-"}</TableCell>
                    <TableCell>${classification.standardRate || "-"}</TableCell>
                    <TableCell>${classification.maximumRate || "-"}</TableCell>
                    <TableCell>{classification.effectiveDate || "-"}</TableCell>
                    <TableCell>
                      {classification.isActive ? (
                        <Badge variant="default">{tx('active')}</Badge>
                      ) : (
                        <Badge variant="secondary">{tx('inactive')}</Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <Button size="sm" variant="outline" onClick={() => handleEdit(classification)}>{tx('edit')}</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Dialog */}
      <ClassificationFormDialog
        open={isDialogOpen}
        onClose={handleDialogClose}
        editingClassification={editingClassification}
        organizationId={organizationId}
        defaultBargainingUnitId={bargainingUnitId}
      />
    </div>
  );
}

// =============================================================================
// FORM DIALOG
// =============================================================================

interface ClassificationFormDialogProps {
  open: boolean;
  onClose: (refresh?: boolean) => void;
  editingClassification: JobClassification | null;
  organizationId: string;
  defaultBargainingUnitId?: string;
}

function ClassificationFormDialog({ 
  open, 
  onClose, 
  editingClassification, 
  organizationId,
  defaultBargainingUnitId 
}: ClassificationFormDialogProps) {
  const tx = useTranslations('screens.jobClassificationManagement');
  const { toast } = useToast();
  const [submitting, setSubmitting] = useState(false);

  const form = useForm<ClassificationFormInput, unknown, ClassificationFormValues>({
    resolver: zodResolver(createJobClassificationSchema),
    defaultValues: editingClassification
      ? {
          organizationId: editingClassification.organizationId,
          jobTitle: editingClassification.jobTitle,
          jobCode: editingClassification.jobCode,
          description: editingClassification.description || undefined,
          bargainingUnitId: editingClassification.bargainingUnitId || undefined,
          minimumRate: editingClassification.minimumRate ? parseFloat(editingClassification.minimumRate) : undefined,
          maximumRate: editingClassification.maximumRate ? parseFloat(editingClassification.maximumRate) : undefined,
          standardRate: editingClassification.standardRate ? parseFloat(editingClassification.standardRate) : undefined,
          effectiveDate: editingClassification.effectiveDate || undefined,
          expiryDate: editingClassification.expiryDate || undefined,
          isActive: editingClassification.isActive ?? true,
        }
      : {
          organizationId,
          jobTitle: "",
          jobCode: "",
          bargainingUnitId: defaultBargainingUnitId || undefined,
          isActive: true,
        },
  });

  const onSubmit = async (data: ClassificationFormValues) => {
    setSubmitting(true);
    try {
      // Convert numeric rates to strings
      const classificationData: ClassificationInput = {
        ...data,
        minimumRate: data.minimumRate ? String(data.minimumRate) : undefined,
        maximumRate: data.maximumRate ? String(data.maximumRate) : undefined,
        standardRate: data.standardRate ? String(data.standardRate) : undefined,
      };

      const result = editingClassification
        ? await updateJobClassificationAction(editingClassification.id, classificationData)
        : await createJobClassificationAction(classificationData);

      if (result.isSuccess) {
        toast({
          title: tx('success'),
          description: result.message,
        });
        onClose(true);
      } else {
        toast({
          title: tx('error'),
          description: result.message,
          variant: "destructive",
        });
      }
    } catch (_error) {
      toast({
        title: tx('error'),
        description: tx('anUnexpectedErrorOccurred'),
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={() => onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {editingClassification ? tx('editJobClassification') : tx('createJobClassification')}
          </DialogTitle>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="jobTitle"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{tx('jobTitle')}</FormLabel>
                  <FormControl>
                    <Input {...field} placeholder={tx('eGJourneymanElectrician')} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="jobCode"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{tx('jobCode')}</FormLabel>
                  <FormControl>
                    <Input {...field} placeholder={tx('eGElecJ01')} />
                  </FormControl>
                  <FormDescription>{tx('uniqueIdentifierForThisClassification')}</FormDescription>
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
                    <Textarea {...field} placeholder={tx('jobDutiesAndRequirements')} rows={3} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="bargainingUnitId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{tx('bargainingUnitIdOptional')}</FormLabel>
                  <FormControl>
                    <Input {...field} placeholder={tx('uuid')} readOnly={!!defaultBargainingUnitId} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid grid-cols-3 gap-4">
              <FormField
                control={form.control}
                name="minimumRate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tx('minimumRate')}</FormLabel>
                    <FormControl>
                      <Input 
                        {...field} 
                        type="number" 
                        step="0.01" 
                        placeholder="0.00"
                        onChange={(e) => field.onChange(e.target.value ? parseFloat(e.target.value) : undefined)}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="standardRate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tx('standardRate')}</FormLabel>
                    <FormControl>
                      <Input 
                        {...field} 
                        type="number" 
                        step="0.01" 
                        placeholder="0.00"
                        onChange={(e) => field.onChange(e.target.value ? parseFloat(e.target.value) : undefined)}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="maximumRate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tx('maximumRate')}</FormLabel>
                    <FormControl>
                      <Input 
                        {...field} 
                        type="number" 
                        step="0.01" 
                        placeholder="0.00"
                        onChange={(e) => field.onChange(e.target.value ? parseFloat(e.target.value) : undefined)}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="effectiveDate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tx('effectiveDate')}</FormLabel>
                    <FormControl>
                      <Input {...field} type="date" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="expiryDate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tx('expiryDate')}</FormLabel>
                    <FormControl>
                      <Input {...field} type="date" />
                    </FormControl>
                    <FormDescription>{tx('leaveBlankIfNoExpiry')}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name="isActive"
              render={({ field }) => (
                <FormItem className="flex flex-row items-start space-x-3 space-y-0 rounded-md border p-4">
                  <FormControl>
                    <Checkbox checked={field.value} onCheckedChange={field.onChange} />
                  </FormControl>
                  <div className="space-y-1 leading-none">
                    <FormLabel>{tx('activeClassification')}</FormLabel>
                    <FormDescription>{tx('activeClassificationsCanBeAssignedTo')}</FormDescription>
                  </div>
                </FormItem>
              )}
            />

            <div className="flex gap-4 justify-end">
              <Button type="button" variant="outline" onClick={() => onClose()}>{tx('cancel')}</Button>
              <Button type="submit" disabled={submitting}>
                {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {editingClassification ? tx('update') : tx('create')}
              </Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
