/**
 * Document Retention Policy Component
 * 
 * Data retention management with:
 * - Policy configuration
 * - Retention rules
 * - Automatic archival
 * - Legal holds
 * - Audit logging
 * - Compliance reporting
 * 
 * @module components/documents/document-retention-policy
 */

"use client";

import { useLocale, useTranslations } from 'next-intl';
import { useDocumentTagWords } from '@/components/documents/privacy-label-words';
import * as React from "react";
import { useForm, useFieldArray } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
 
import {
  Clock,
  Archive as _Archive,
  Lock,
  AlertTriangle,
  Plus,
  Trash2,
  FileText,
} from "lucide-react";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  FormDescription,
} from "@/components/ui/form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
 

const retentionRuleSchemaWith = (message: { nameRequired: string; categoryRequired: string; periodRequired: string }) => z.object({
  id: z.string().optional(),
  name: z.string().min(1, message.nameRequired),
  category: z.string().min(1, message.categoryRequired),
  retentionPeriod: z.number().min(1, message.periodRequired),
  retentionUnit: z.enum(["days", "months", "years"]),
  action: z.enum(["archive", "delete", "review"]),
  enabled: z.boolean(),
  description: z.string().optional(),
});

const policySchemaWith = (message: Parameters<typeof retentionRuleSchemaWith>[0] & { ruleRequired: string }) => z.object({
  rules: z.array(retentionRuleSchemaWith(message)).min(1, message.ruleRequired),
  autoEnforce: z.boolean(),
  notifyBeforeAction: z.boolean(),
  notificationDays: z.number().min(1),
});

type PolicyConfig = z.infer<ReturnType<typeof policySchemaWith>>;

export interface LegalHold {
  id: string;
  documentId: string;
  documentName: string;
  reason: string;
  createdBy: {
    id: string;
    name: string;
  };
  createdAt: Date;
  expiresAt?: Date;
  status: "active" | "released";
}

/** A null figure is unavailable, not zero: it has no canonical source and must not be shown as a count. */
export interface RetentionStats {
  totalDocuments: number | null;
  documentsUnderRetention: number | null;
  documentsOnHold: number | null;
  scheduledForArchival: number | null;
  scheduledForDeletion: number | null;
}

export interface DocumentRetentionPolicyProps {
  existingPolicy?: PolicyConfig;
  /** null means hold status is unavailable (no canonical hold record), which is different from no holds. */
  legalHolds: LegalHold[] | null;
  stats: RetentionStats;
  /** Shown in place of the rules and holds when they are unavailable. */
  unavailableNotice?: string;
  categories: string[];
  onSavePolicy?: (policy: PolicyConfig) => Promise<void>;
  onCreateHold?: (documentId: string, reason: string) => Promise<void>;
  onReleaseHold?: (holdId: string) => Promise<void>;
  onExecuteRetention?: () => Promise<void>;
}

export function DocumentRetentionPolicy({
  existingPolicy,
  legalHolds,
  stats,
  unavailableNotice,
  categories,
  onSavePolicy,
  onCreateHold: _onCreateHold,
  onReleaseHold,
  onExecuteRetention,
}: DocumentRetentionPolicyProps) {
  const tx = useTranslations('screens.documentRetentionPolicy');
  const tagWords = useDocumentTagWords();
  const uiLocale = useLocale();
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const form = useForm<PolicyConfig>({
    resolver: zodResolver(policySchemaWith({
      nameRequired: tx('ruleNameIsRequired'),
      categoryRequired: tx('categoryIsRequired'),
      periodRequired: tx('retentionPeriodIsRequired'),
      ruleRequired: tx('atLeastOneRuleIs'),
    })),
    defaultValues: existingPolicy || {
      rules: [
        {
          name: tx('defaultRuleName'),
          category: "general",
          retentionPeriod: 7,
          retentionUnit: "years",
          action: "archive",
          enabled: true,
          description: tx('defaultRuleDescription'),
        },
      ],
      autoEnforce: true,
      notifyBeforeAction: true,
      notificationDays: 7,
    },
  });

  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "rules",
  });

  const handleSave = async (data: PolicyConfig) => {
    setIsSubmitting(true);
    try {
      await onSavePolicy?.(data);
    } finally {
      setIsSubmitting(false);
    }
  };

  const activeHolds = (legalHolds ?? []).filter((h) => h.status === "active");
  const figure = (value: number | null) => (value === null ? tx('unavailable') : value);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h2 className="text-2xl font-bold">{tx('documentRetentionPolicy')}</h2>
        <p className="text-gray-600 mt-1">{tx('manageDocumentLifecycleAndComplianceRequirements')}</p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-5 gap-4">
        <Card>
          <CardContent className="p-6">
            <div className="text-2xl font-bold">{figure(stats.totalDocuments)}</div>
            <div className="text-sm text-gray-600">{tx('totalDocuments')}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-6">
            <div className="text-2xl font-bold text-blue-600">
              {figure(stats.documentsUnderRetention)}
            </div>
            <div className="text-sm text-gray-600">{tx('underRetention')}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-6">
            <div className="text-2xl font-bold text-orange-600">
              {figure(stats.documentsOnHold)}
            </div>
            <div className="text-sm text-gray-600">{tx('legalHolds')}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-6">
            <div className="text-2xl font-bold text-purple-600">
              {figure(stats.scheduledForArchival)}
            </div>
            <div className="text-sm text-gray-600">{tx('toArchive')}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-6">
            <div className="text-2xl font-bold text-red-600">
              {figure(stats.scheduledForDeletion)}
            </div>
            <div className="text-sm text-gray-600">{tx('toDelete')}</div>
          </CardContent>
        </Card>
      </div>

      {legalHolds === null ? (
        <div role="status" data-testid="retention-unavailable" className="rounded-lg border px-4 py-3 text-sm text-gray-700">
          {unavailableNotice ?? tx('retentionRulesAndLegalHoldsAre')}
        </div>
      ) : (
      <Tabs defaultValue="rules" className="w-full">
        <TabsList>
          <TabsTrigger value="rules">{tx('retentionRules')}</TabsTrigger>
          <TabsTrigger value="holds">{tx('legalHoldsCount', { count: activeHolds.length })}</TabsTrigger>
          <TabsTrigger value="settings">{tx('settings')}</TabsTrigger>
        </TabsList>

        {/* Retention Rules */}
        <TabsContent value="rules">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2">
                  <Clock className="h-5 w-5" />{tx('retentionRules')}</CardTitle>
                {onExecuteRetention && (
                  <Button onClick={onExecuteRetention} variant="outline">{tx('executeRetention')}</Button>
                )}
              </div>
            </CardHeader>
            <CardContent>
              <Form {...form}>
                <form onSubmit={form.handleSubmit(handleSave)} className="space-y-6">
                  <div className="space-y-4">
                    {fields.map((field, index) => (
                      <div key={field.id} className="border rounded-lg p-4 space-y-4">
                        <div className="flex items-start justify-between">
                          <div className="flex items-center gap-2">
                            <h4 className="font-medium">{tx('ruleIndex', { index: index + 1 })}</h4>
                            <FormField
                              control={form.control}
                              name={`rules.${index}.enabled`}
                              render={({ field }) => (
                                <Badge variant={field.value ? "default" : "secondary"}>
                                  {field.value ? tx('enabled') : tx('disabled')}
                                </Badge>
                              )}
                            />
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={tx('removeRule', { number: index + 1 })}
                          onClick={() => remove(index)}
                            disabled={fields.length === 1}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                          <FormField
                            control={form.control}
                            name={`rules.${index}.name`}
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel>{tx('ruleName')}</FormLabel>
                                <FormControl>
                                  <Input {...field} placeholder={tx('eGLegalDocuments')} />
                                </FormControl>
                                <FormMessage />
                              </FormItem>
                            )}
                          />

                          <FormField
                            control={form.control}
                            name={`rules.${index}.category`}
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel>{tx('category')}</FormLabel>
                                <Select onValueChange={field.onChange} defaultValue={field.value}>
                                  <FormControl>
                                    <SelectTrigger>
                                      <SelectValue />
                                    </SelectTrigger>
                                  </FormControl>
                                  <SelectContent>
                                    {categories.map((category) => (
                                      <SelectItem key={category} value={category}>
                                        {tagWords(category)}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <FormMessage />
                              </FormItem>
                            )}
                          />
                        </div>

                        <div className="grid grid-cols-3 gap-4">
                          <FormField
                            control={form.control}
                            name={`rules.${index}.retentionPeriod`}
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel>{tx('retentionPeriod')}</FormLabel>
                                <FormControl>
                                  <Input
                                    type="number"
                                    {...field}
                                    onChange={(e) => field.onChange(parseInt(e.target.value))}
                                  />
                                </FormControl>
                                <FormMessage />
                              </FormItem>
                            )}
                          />

                          <FormField
                            control={form.control}
                            name={`rules.${index}.retentionUnit`}
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel>{tx('unit')}</FormLabel>
                                <Select onValueChange={field.onChange} defaultValue={field.value}>
                                  <FormControl>
                                    <SelectTrigger>
                                      <SelectValue />
                                    </SelectTrigger>
                                  </FormControl>
                                  <SelectContent>
                                    <SelectItem value="days">{tx('days')}</SelectItem>
                                    <SelectItem value="months">{tx('months')}</SelectItem>
                                    <SelectItem value="years">{tx('years')}</SelectItem>
                                  </SelectContent>
                                </Select>
                                <FormMessage />
                              </FormItem>
                            )}
                          />

                          <FormField
                            control={form.control}
                            name={`rules.${index}.action`}
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel>{tx('action')}</FormLabel>
                                <Select onValueChange={field.onChange} defaultValue={field.value}>
                                  <FormControl>
                                    <SelectTrigger>
                                      <SelectValue />
                                    </SelectTrigger>
                                  </FormControl>
                                  <SelectContent>
                                    <SelectItem value="archive">{tx('archive')}</SelectItem>
                                    <SelectItem value="delete">{tx('delete')}</SelectItem>
                                    <SelectItem value="review">{tx('review')}</SelectItem>
                                  </SelectContent>
                                </Select>
                                <FormMessage />
                              </FormItem>
                            )}
                          />
                        </div>

                        <FormField
                          control={form.control}
                          name={`rules.${index}.description`}
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{tx('descriptionOptional')}</FormLabel>
                              <FormControl>
                                <Textarea {...field} rows={2} />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name={`rules.${index}.enabled`}
                          render={({ field }) => (
                            <FormItem className="flex items-center space-x-2">
                              <FormControl>
                                <Checkbox checked={field.value} onCheckedChange={field.onChange} />
                              </FormControl>
                              <FormLabel className="!mt-0">{tx('enableThisRule')}</FormLabel>
                            </FormItem>
                          )}
                        />
                      </div>
                    ))}
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      append({
                        name: "",
                        category: categories[0] || "general",
                        retentionPeriod: 1,
                        retentionUnit: "years",
                        action: "archive",
                        enabled: true,
                        description: "",
                      })
                    }
                  >
                    <Plus className="h-4 w-4 mr-2" />{tx('addRule')}</Button>

                  <Button type="submit" disabled={isSubmitting}>
                    {isSubmitting ? tx('saving') : tx('savePolicy')}
                  </Button>
                </form>
              </Form>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Legal Holds */}
        <TabsContent value="holds">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Lock className="h5 w-5" />{tx('legalHolds')}</CardTitle>
            </CardHeader>
            <CardContent>
              {activeHolds.length === 0 ? (
                <div className="text-center py-8 text-gray-600">{tx('noActiveLegalHolds')}</div>
              ) : (
                <div className="space-y-4">
                  {activeHolds.map((hold) => (
                    <div key={hold.id} className="border rounded-lg p-4">
                      <div className="flex items-start justify-between">
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-2">
                            <FileText className="h-4 w-4 text-gray-400" />
                            <h4 className="font-medium">{hold.documentName}</h4>
                            <Badge variant="destructive">{tx('onHold')}</Badge>
                          </div>
                          <p className="text-sm text-gray-600 mb-2">{hold.reason}</p>
                          <div className="text-xs text-gray-500">{tx('createdByNameOnValue', { name: hold.createdBy.name, value: new Date(hold.createdAt).toLocaleDateString(uiLocale, { dateStyle: 'medium' }) })}
                            {hold.expiresAt && (
                              <span>{' '}{tx('expiresValue', { value: new Date(hold.expiresAt).toLocaleDateString(uiLocale, { dateStyle: 'medium' }) })}</span>
                            )}
                          </div>
                        </div>
                        {onReleaseHold && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => onReleaseHold(hold.id)}
                          >{tx('releaseHold')}</Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Settings */}
        <TabsContent value="settings">
          <Card>
            <CardHeader>
              <CardTitle>{tx('policySettings')}</CardTitle>
            </CardHeader>
            <CardContent>
              <Form {...form}>
                <form onSubmit={form.handleSubmit(handleSave)} className="space-y-6">
                  <FormField
                    control={form.control}
                    name="autoEnforce"
                    render={({ field }) => (
                      <FormItem className="flex items-center justify-between rounded-lg border p-4">
                        <div className="space-y-0.5">
                          <FormLabel>{tx('automaticEnforcement')}</FormLabel>
                          <FormDescription>{tx('automaticallyExecuteRetentionActionsWhenRules')}</FormDescription>
                        </div>
                        <FormControl>
                          <Checkbox checked={field.value} onCheckedChange={field.onChange} />
                        </FormControl>
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="notifyBeforeAction"
                    render={({ field }) => (
                      <FormItem className="flex items-center justify-between rounded-lg border p-4">
                        <div className="space-y-0.5">
                          <FormLabel>{tx('notifyBeforeAction')}</FormLabel>
                          <FormDescription>{tx('sendNotificationsBeforeArchivingOrDeleting')}</FormDescription>
                        </div>
                        <FormControl>
                          <Checkbox checked={field.value} onCheckedChange={field.onChange} />
                        </FormControl>
                      </FormItem>
                    )}
                  />

                  {form.watch("notifyBeforeAction") && (
                    <FormField
                      control={form.control}
                      name="notificationDays"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{tx('notificationDaysBeforeAction')}</FormLabel>
                          <FormControl>
                            <Input
                              type="number"
                              {...field}
                              onChange={(e) => field.onChange(parseInt(e.target.value))}
                            />
                          </FormControl>
                          <FormDescription>{tx('howManyDaysBeforeTheAction')}</FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}

                  <Alert>
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription>
                      <strong>{tx('important')}</strong>{' '}{tx('documentsUnderLegalHoldWillNot')}</AlertDescription>
                  </Alert>

                  <Button type="submit" disabled={isSubmitting}>
                    {isSubmitting ? tx('saving') : tx('saveSettings')}
                  </Button>
                </form>
              </Form>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
      )}
    </div>
  );
}

