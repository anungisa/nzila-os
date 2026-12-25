/**
 * Document Template Manager Component
 * 
 * Template management system with:
 * - Template library
 * - Template creation
 * - Variable placeholders
 * - Template preview
 * - Category organization
 * - Usage tracking
 * 
 * @module components/documents/document-template-manager
 */

"use client";

import { useLocale, useTranslations } from 'next-intl';
import { useDocumentTagWords } from '@/components/documents/privacy-label-words';
import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import {
  FileText,
  Plus,
  Search,
  Copy,
  Trash2,
  Edit,
  Eye,
  TrendingUp,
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
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const templateSchemaWith = (message: { nameRequired: string; categoryRequired: string; contentRequired: string }) => z.object({
  name: z.string().min(1, message.nameRequired),
  category: z.string().min(1, message.categoryRequired),
  description: z.string().optional(),
  content: z.string().min(1, message.contentRequired),
  variables: z.array(z.string()).optional(),
});

type TemplateFormData = z.infer<ReturnType<typeof templateSchemaWith>>;

export interface DocumentTemplate {
  id: string;
  name: string;
  category: string;
  description?: string;
  /** The template text and the variables in it: known only where a template store exists. */
  content?: string;
  variables?: string[];
  createdAt: Date;
  updatedAt: Date;
  createdBy?: {
    id: string;
    name: string;
  };
  /** How many times it was used; absent where nothing counts uses. */
  usageCount?: number | null;
  lastUsed?: Date;
}

export interface TemplateCategory {
  id: string;
  name: string;
  count: number;
}

export interface DocumentTemplateManagerProps {
  templates: DocumentTemplate[];
  categories: TemplateCategory[];
  onCreateTemplate?: (data: TemplateFormData) => Promise<void>;
  onUpdateTemplate?: (id: string, data: TemplateFormData) => Promise<void>;
  onDeleteTemplate?: (id: string) => Promise<void>;
  onUseTemplate?: (template: DocumentTemplate) => void;
  onPreviewTemplate?: (template: DocumentTemplate) => void;
}

export function DocumentTemplateManager({
  templates,
  categories,
  onCreateTemplate,
  onUpdateTemplate,
  onDeleteTemplate,
  onUseTemplate,
  onPreviewTemplate,
}: DocumentTemplateManagerProps) {
  const tx = useTranslations('screens.documentTemplateManager');
  const [searchTerm, setSearchTerm] = React.useState("");
  const [selectedCategory, setSelectedCategory] = React.useState<string>("all");
  const [createDialogOpen, setCreateDialogOpen] = React.useState(false);
  const [editingTemplate, setEditingTemplate] = React.useState<DocumentTemplate | null>(null);

  const filteredTemplates = React.useMemo(() => {
    return templates.filter((template) => {
      const matchesSearch =
        template.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        template.description?.toLowerCase().includes(searchTerm.toLowerCase());

      const matchesCategory =
        selectedCategory === "all" || template.category === selectedCategory;

      return matchesSearch && matchesCategory;
    });
  }, [templates, searchTerm, selectedCategory]);

  const stats = React.useMemo(() => {
    const totalTemplates = templates.length;
    const counted = templates.filter((template) => typeof template.usageCount === "number");
    const totalUsage = counted.reduce((sum, template) => sum + (template.usageCount ?? 0), 0);
    const mostUsed = counted.reduce<DocumentTemplate | undefined>(
      (max, template) => (!max || (template.usageCount ?? 0) > (max.usageCount ?? 0) ? template : max),
      undefined,
    );

    return { totalTemplates, totalUsage, mostUsed, hasUsage: counted.length > 0 };
  }, [templates]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">{tx('documentTemplates')}</h2>
          <p className="text-gray-600 mt-1">{tx('manageAndOrganizeDocumentTemplates')}</p>
        </div>
        {onCreateTemplate && (
          <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
            <DialogTrigger asChild>
              <Button>
                <Plus className="h-4 w-4 mr-2" />{tx('newTemplate')}</Button>
            </DialogTrigger>
            <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
              <TemplateEditor
                categories={categories}
                onSave={async (data) => {
                  await onCreateTemplate(data);
                  setCreateDialogOpen(false);
                }}
                onCancel={() => setCreateDialogOpen(false)}
              />
            </DialogContent>
          </Dialog>
        )}
      </div>

      {/* Stats: usage figures appear only where uses are counted */}
      <div className={stats.hasUsage ? "grid grid-cols-3 gap-4" : "grid grid-cols-1 gap-4 sm:max-w-xs"}>
        <Card>
          <CardContent className="p-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
                <FileText className="h-5 w-5 text-blue-600" />
              </div>
              <div>
                <div className="text-2xl font-bold">{stats.totalTemplates}</div>
                <div className="text-sm text-gray-600">{tx('totalTemplates')}</div>
              </div>
            </div>
          </CardContent>
        </Card>

        {stats.hasUsage && (
          <Card>
            <CardContent className="p-6">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-green-100 rounded-lg flex items-center justify-center">
                  <TrendingUp className="h-5 w-5 text-green-600" />
                </div>
                <div>
                  <div className="text-2xl font-bold">{stats.totalUsage}</div>
                  <div className="text-sm text-gray-600">{tx('totalUsage')}</div>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {stats.hasUsage && stats.mostUsed && (
          <Card>
            <CardContent className="p-6">
              <div>
                <div className="font-semibold truncate">{stats.mostUsed.name}</div>
                <div className="text-sm text-gray-600">{tx('mostUsedUsagecountTimes', { usageCount: stats.mostUsed.usageCount ?? 0 })}</div>
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          <div className="flex gap-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <Input aria-label={tx('searchTemplates')}
                placeholder={tx('searchTemplates')}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-10"
              />
            </div>

            <Select value={selectedCategory} onValueChange={setSelectedCategory}>
              <SelectTrigger aria-label={tx('category')} className="w-[200px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{tx('allCategories')}</SelectItem>
                {categories.map((category) => (
                  <SelectItem key={category.id} value={category.id}>
                    {category.name} ({category.count})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Templates Grid */}
      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredTemplates.map((template) => (
          <TemplateCard
            key={template.id}
            template={template}
            onUse={() => onUseTemplate?.(template)}
            onEdit={onUpdateTemplate ? () => setEditingTemplate(template) : undefined}
            onDelete={onDeleteTemplate ? () => void onDeleteTemplate(template.id) : undefined}
            onPreview={() => onPreviewTemplate?.(template)}
          />
        ))}
      </div>

      {filteredTemplates.length === 0 && (
        <Card>
          <CardContent className="p-12 text-center">
            <FileText className="h-12 w-12 text-gray-400 mx-auto mb-4" />
            <h3 className="text-lg font-medium mb-2">{tx('noTemplatesFound')}</h3>
            <p className="text-gray-600 mb-4">
              {searchTerm
                ? tx('tryAdjustingYourSearchTerms')
                : onCreateTemplate
                  ? tx('createYourFirstTemplateToGet')
                  : tx('documentsFiledAsTemplatesInThe')}
            </p>
            {onCreateTemplate && (
              <Button onClick={() => setCreateDialogOpen(true)}>
                <Plus className="h-4 w-4 mr-2" />{tx('createTemplate')}</Button>
            )}
          </CardContent>
        </Card>
      )}

      {/* Edit Dialog */}
      {onUpdateTemplate && editingTemplate && (
        <Dialog open={!!editingTemplate} onOpenChange={() => setEditingTemplate(null)}>
          <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
            <TemplateEditor
              template={editingTemplate}
              categories={categories}
              onSave={async (data) => {
                await onUpdateTemplate(editingTemplate.id, data);
                setEditingTemplate(null);
              }}
              onCancel={() => setEditingTemplate(null)}
            />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function TemplateCard({
  template,
  onUse,
  onEdit,
  onDelete,
  onPreview,
}: {
  template: DocumentTemplate;
  onUse: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onPreview: () => void;
}) {
  const tx = useTranslations('screens.documentTemplateManager');
  const uiLocale = useLocale();
  const tagWords = useDocumentTagWords();
  const variables = template.variables ?? [];
  return (
    <Card className="hover:shadow-md transition-shadow">
      <CardHeader>
        <div className="flex items-start justify-between">
          <div className="flex-1 min-w-0">
            <CardTitle className="text-lg truncate" title={template.name}>
              {template.name}
            </CardTitle>
            <Badge variant="secondary" className="mt-2">
              {tagWords(template.category)}
            </Badge>
          </div>
          <FileText className="h-5 w-5 text-gray-400" />
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {template.description && (
          <p className="text-sm text-gray-600 line-clamp-2">{template.description}</p>
        )}

        <div className="space-y-2 text-sm">
          {variables.length > 0 && (
            <div className="flex items-center justify-between">
              <span className="text-gray-600">{tx('variables')}</span>
              <span className="font-medium">{variables.length}</span>
            </div>
          )}
          {typeof template.usageCount === "number" && (
            <div className="flex items-center justify-between">
              <span className="text-gray-600">{tx('used')}</span>
              <span className="font-medium">{tx('usagecountTimes', { usageCount: template.usageCount })}</span>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span className="text-gray-600">{tx('updated')}</span>
            <span className="font-medium">{new Date(template.updatedAt).toLocaleDateString(uiLocale, { dateStyle: 'medium' })}</span>
          </div>
        </div>

        {variables.length > 0 && (
          <div>
            <div className="text-xs text-gray-600 mb-1">{tx('variables')}</div>
            <div className="flex flex-wrap gap-1">
              {variables.slice(0, 3).map((variable) => (
                <Badge key={variable} variant="outline" className="text-xs">
                  {variable}
                </Badge>
              ))}
              {variables.length > 3 && (
                <Badge variant="outline" className="text-xs">{tx('countMore', { count: variables.length - 3 })}</Badge>
              )}
            </div>
          </div>
        )}

        <div className="flex gap-2 pt-2">
          <Button size="sm" onClick={onUse} className="flex-1">
            <Copy className="h-3 w-3 mr-1" />{tx('use')}</Button>
          <Button size="sm" variant="outline" aria-label={tx('previewNamed', { name: template.name })} onClick={onPreview}>
            <Eye className="h-3 w-3" />
          </Button>
          {onEdit && (
            <Button size="sm" variant="outline" aria-label={tx('editNamed', { name: template.name })} onClick={onEdit}>
              <Edit className="h-3 w-3" />
            </Button>
          )}
          {onDelete && (
            <Button size="sm" variant="outline" aria-label={tx('deleteNamed', { name: template.name })} onClick={onDelete}>
              <Trash2 className="h-3 w-3" />
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function TemplateEditor({
  template,
  categories,
  onSave,
  onCancel,
}: {
  template?: DocumentTemplate;
  categories: TemplateCategory[];
  onSave: (data: TemplateFormData) => Promise<void>;
  onCancel: () => void;
}) {
  const tx = useTranslations('screens.documentTemplateManager');
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const form = useForm<TemplateFormData>({
    resolver: zodResolver(templateSchemaWith({
      nameRequired: tx('templateNameIsRequired'),
      categoryRequired: tx('categoryIsRequired'),
      contentRequired: tx('templateContentIsRequired'),
    })),
    defaultValues: template
      ? {
          name: template.name,
          category: template.category,
          description: template.description ?? "",
          content: template.content ?? "",
          variables: template.variables ?? [],
        }
      : {
          name: "",
          category: "",
          description: "",
          content: "",
          variables: [],
        },
  });

  const content = form.watch("content");

  // Extract variables from content
  React.useEffect(() => {
    const variableRegex = /\{\{([^}]+)\}\}/g;
    const matches = content.matchAll(variableRegex);
    const variables = Array.from(new Set(Array.from(matches, (m) => m[1].trim())));
    form.setValue("variables", variables);
  }, [content, form]);

  const handleSubmit = async (data: TemplateFormData) => {
    setIsSubmitting(true);
    try {
      await onSave(data);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{template ? tx('editTemplate') : tx('createNewTemplate')}</DialogTitle>
      </DialogHeader>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-6">
          <Tabs defaultValue="details" className="w-full">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="details">{tx('details')}</TabsTrigger>
              <TabsTrigger value="content">{tx('content')}</TabsTrigger>
            </TabsList>

            <TabsContent value="details" className="space-y-4">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tx('templateName')}</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder={tx('eGGrievanceReportTemplate')} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="category"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tx('category2')}</FormLabel>
                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={tx('selectACategory')} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {categories.map((category) => (
                          <SelectItem key={category.id} value={category.id}>
                            {category.name}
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
                name="description"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tx('description')}</FormLabel>
                    <FormControl>
                      <Textarea
                        {...field}
                        placeholder={tx('describeWhatThisTemplateIsFor')}
                        rows={3}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </TabsContent>

            <TabsContent value="content" className="space-y-4">
              <FormField
                control={form.control}
                name="content"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tx('templateContent')}</FormLabel>
                    <FormDescription>{tx('useVariableNameForPlaceholdersThat', { variable_name: `{{variable_name}}` })}</FormDescription>
                    <FormControl>
                      <Textarea
                        {...field}
                        placeholder={tx('enterYourTemplateContentHere')}
                        rows={12}
                        className="font-mono text-sm"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {(() => {
                const variables = form.watch("variables");
                return variables && variables.length > 0 && (
                  <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg">
                    <h4 className="font-medium mb-2">{tx('detectedVariables')}</h4>
                    <div className="flex flex-wrap gap-2">
                      {variables.map((variable) => (
                        <Badge key={variable} variant="secondary">
                          {`{{${variable}}}`}
                        </Badge>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </TabsContent>
          </Tabs>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel} disabled={isSubmitting}>{tx('cancel')}</Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? tx('saving') : template ? tx('updateTemplate') : tx('createTemplate')}
            </Button>
          </DialogFooter>
        </form>
      </Form>
    </>
  );
}

