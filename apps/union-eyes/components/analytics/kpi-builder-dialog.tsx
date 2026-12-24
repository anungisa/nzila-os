'use client';

/**
 * KPI Builder Dialog
 * Q1 2025 - Advanced Analytics
 * 
 * Form to create and configure custom KPIs
 */

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import { Plus } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { useToast } from '@/components/ui/use-toast';
import { failureLanguage, readApiFailure, userFailureText } from '@/lib/client/api-envelope';

const kpiSchemaWith = (message: { nameRequired: string; metricTypeRequired: string; dataSourceRequired: string }) => z.object({
  name: z.string().min(1, message.nameRequired),
  description: z.string().optional(),
  metricType: z.string().min(1, message.metricTypeRequired),
  dataSource: z.string().min(1, message.dataSourceRequired),
  visualizationType: z.enum(['line', 'bar', 'pie', 'gauge', 'number']),
  targetValue: z.string().optional(),
  warningThreshold: z.string().optional(),
  criticalThreshold: z.string().optional()
});

type KPIFormValues = z.infer<ReturnType<typeof kpiSchemaWith>>;

interface KPIBuilderDialogProps {
  /** Called after a KPI was created, so the caller can read the list again. */
  onCreated?: () => void;
}

export function KPIBuilderDialog({ onCreated }: KPIBuilderDialogProps) {
  const tx = useTranslations('screens.kpiBuilderDialog');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { toast } = useToast();

  const form = useForm<KPIFormValues>({
    resolver: zodResolver(kpiSchemaWith({
      nameRequired: tx('nameIsRequired'),
      metricTypeRequired: tx('metricTypeIsRequired'),
      dataSourceRequired: tx('dataSourceIsRequired'),
    })),
    defaultValues: {
      name: '',
      description: '',
      metricType: 'claims_volume',
      dataSource: 'claims',
      visualizationType: 'number'
    }
  });

  async function onSubmit(values: KPIFormValues) {
    setIsSubmitting(true);
    try {
      // Nothing evaluates a KPI's thresholds or sends an alert (the target route refuses alertEnabled: true), so no alert is requested.
      const response = await fetch('/api/analytics/kpis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...values,
          calculation: {
            aggregation: 'count',
            groupBy: 'day',
            filters: {}
          },
          targetValue: values.targetValue ? Number(values.targetValue) : undefined,
          warningThreshold: values.warningThreshold
            ? Number(values.warningThreshold)
            : undefined,
          criticalThreshold: values.criticalThreshold
            ? Number(values.criticalThreshold)
            : undefined,
          alertEnabled: false
        })
      });

      if (!response.ok) throw await readApiFailure(response, tx('failedToCreateKpi'));

      toast({
        title: tx('kpiCreated'),
        description: tx('yourCustomKpiHasBeenCreated')
      });
      setOpen(false);
      form.reset();
      onCreated?.();
    } catch (error) {
      toast({
        title: tx('error'),
        description: userFailureText(error, tx('failedToCreateKpi'), failureLanguage(locale)),
        variant: 'destructive'
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus className="h-4 w-4 mr-2" />{tx('createKpi')}</Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{tx('createCustomKpi')}</DialogTitle>
          <DialogDescription>{tx('configureACustomKpiToTrack')}</DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            {/* Basic Information */}
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{tx('kpiName')}</FormLabel>
                  <FormControl>
                    <Input placeholder={tx('eGMonthlyClaimsVolume')} {...field} />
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
                      placeholder={tx('describeWhatThisKpiMeasures')}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Data Configuration */}
            <div className="grid grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="metricType"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tx('metricType')}</FormLabel>
                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={tx('selectMetricType')} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="claims_volume">{tx('claimsVolume')}</SelectItem>
                        <SelectItem value="resolution_time">{tx('resolutionTime')}</SelectItem>
                        <SelectItem value="member_growth">{tx('memberGrowth')}</SelectItem>
                        <SelectItem value="custom">{tx('custom')}</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="dataSource"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tx('dataSource')}</FormLabel>
                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={tx('selectDataSource')} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="claims">{tx('claims')}</SelectItem>
                        <SelectItem value="members">{tx('members')}</SelectItem>
                        <SelectItem value="financial">{tx('financial')}</SelectItem>
                        <SelectItem value="custom_query">{tx('customQuery')}</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            {/* Visualization */}
            <FormField
              control={form.control}
              name="visualizationType"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{tx('visualizationType')}</FormLabel>
                  <Select onValueChange={field.onChange} defaultValue={field.value}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder={tx('selectVisualization')} />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="number">{tx('number')}</SelectItem>
                      <SelectItem value="gauge">{tx('gauge')}</SelectItem>
                      <SelectItem value="line">{tx('lineChart')}</SelectItem>
                      <SelectItem value="bar">{tx('barChart')}</SelectItem>
                      <SelectItem value="pie">{tx('pieChart')}</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormDescription>{tx('howThisKpiWillBeDisplayed')}</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Thresholds */}
            <div className="grid grid-cols-3 gap-4">
              <FormField
                control={form.control}
                name="targetValue"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tx('targetValue')}</FormLabel>
                    <FormControl>
                      <Input type="number" placeholder="100" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="warningThreshold"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tx('warningThreshold')}</FormLabel>
                    <FormControl>
                      <Input type="number" placeholder="80" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="criticalThreshold"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tx('criticalThreshold')}</FormLabel>
                    <FormControl>
                      <Input type="number" placeholder="120" {...field} />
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
                onClick={() => setOpen(false)}
                disabled={isSubmitting}
              >{tx('cancel')}</Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? tx('creating') : tx('createKpi')}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

