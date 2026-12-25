/**
 * Document Version Control Component
 * 
 * Version history management with:
 * - Version timeline
 * - Compare versions
 * - Restore capabilities
 * - Change tracking
 * - Version comments
 * - Download versions
 * 
 * @module components/documents/document-version-control
 */

"use client";

import { useLocale, useTranslations } from 'next-intl';
import * as React from "react";
import {
  Clock,
  Download,
  RotateCcw,
  GitBranch,
  User,
  FileText,
  Eye,
  AlertCircle,
  CheckCircle2,
  Calendar,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
 
import { formatDistanceToNow } from "date-fns";

export interface DocumentVersion {
  id: string;
  versionNumber: number;
  createdAt: Date;
  /** Who filed this version; absent when the viewer may not see it or the person is no longer a member. */
  createdBy?: {
    id: string;
    name: string;
    avatar?: string;
  };
  /** The size of the stored file; absent where the version record does not carry it. */
  size?: number;
  comment?: string;
  /** The recorded checksum of this version's content. */
  contentHash?: string;
  changes?: {
    type: "created" | "updated" | "minor" | "major";
    summary?: string;
  };
  isCurrent: boolean;
  downloadUrl: string;
}

export interface DocumentInfo {
  id: string;
  name: string;
  currentVersion: number;
  totalVersions: number;
}

export interface DocumentVersionControlProps {
  document: DocumentInfo;
  versions: DocumentVersion[];
  onDownload?: (version: DocumentVersion) => void;
  /** Which versions can be downloaded; every version when it is not given. */
  canDownload?: (version: DocumentVersion) => boolean;
  onRestore?: (version: DocumentVersion) => Promise<void>;
  onPreview?: (version: DocumentVersion) => void;
  onCompare?: (version1: DocumentVersion, version2: DocumentVersion) => void;
}

export function DocumentVersionControl({
  document,
  versions,
  onDownload,
  canDownload,
  onRestore,
  onPreview,
  onCompare,
}: DocumentVersionControlProps) {
  const tx = useTranslations('screens.documentVersionControl');
  const uiLocale = useLocale();
  const [restoreDialogOpen, setRestoreDialogOpen] = React.useState(false);
  const [selectedVersion, setSelectedVersion] = React.useState<DocumentVersion | null>(null);
  const [restoreComment, setRestoreComment] = React.useState("");
  const [isRestoring, setIsRestoring] = React.useState(false);
  const [compareMode, setCompareMode] = React.useState(false);
  const [compareVersions, setCompareVersions] = React.useState<DocumentVersion[]>([]);

  const currentVersion = versions.find((v) => v.isCurrent);

  const handleRestore = async () => {
    if (!selectedVersion || !onRestore) return;

    setIsRestoring(true);
    try {
      await onRestore(selectedVersion);
      setRestoreDialogOpen(false);
      setRestoreComment("");
      setSelectedVersion(null);
    } finally {
      setIsRestoring(false);
    }
  };

  const handleCompareSelect = (version: DocumentVersion) => {
    if (compareVersions.find((v) => v.id === version.id)) {
      setCompareVersions(compareVersions.filter((v) => v.id !== version.id));
    } else if (compareVersions.length < 2) {
      setCompareVersions([...compareVersions, version]);
    }
  };

  const handleCompare = () => {
    if (compareVersions.length === 2 && onCompare) {
      onCompare(compareVersions[0], compareVersions[1]);
      setCompareMode(false);
      setCompareVersions([]);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-2xl font-bold">{tx('versionHistory')}</h2>
          <div className="flex gap-2">
            {!onCompare ? null : !compareMode ? (
              <Button
                variant="outline"
                onClick={() => setCompareMode(true)}
                disabled={versions.length < 2}
              >
                <GitBranch className="h-4 w-4 mr-2" />{tx('compareVersions')}</Button>
            ) : (
              <>
                <Button
                  onClick={handleCompare}
                  disabled={compareVersions.length !== 2}
                >{tx('compareSelected')}</Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    setCompareMode(false);
                    setCompareVersions([]);
                  }}
                >{tx('cancel')}</Button>
              </>
            )}
          </div>
        </div>
        <p className="text-gray-600">{document.name}</p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
                <FileText className="h-5 w-5 text-blue-600" />
              </div>
              <div>
                <div className="text-2xl font-bold">v{document.currentVersion}</div>
                <div className="text-sm text-gray-600">{tx('currentVersion')}</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-purple-100 rounded-lg flex items-center justify-center">
                <Clock className="h-5 w-5 text-purple-600" />
              </div>
              <div>
                <div className="text-2xl font-bold">{document.totalVersions}</div>
                <div className="text-sm text-gray-600">{tx('totalVersions')}</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-green-100 rounded-lg flex items-center justify-center">
                <Calendar className="h-5 w-5 text-green-600" />
              </div>
              <div>
                <div className="text-sm font-medium">{tx('lastUpdated')}</div>
                <div className="text-sm text-gray-600">
                  {currentVersion && new Date(currentVersion.createdAt).toLocaleDateString(uiLocale, { dateStyle: 'medium' })}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Compare Mode Alert */}
      {compareMode && (
        <Alert>
          <GitBranch className="h-4 w-4" />
          <AlertDescription>{tx('selectTwoVersionsToCompareCount', { count: compareVersions.length })}</AlertDescription>
        </Alert>
      )}

      {/* Version Timeline */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="h-5 w-5" />{tx('versionTimeline')}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="relative space-y-6">
            {/* Vertical line */}
            <div className="absolute left-4 top-0 bottom-0 w-0.5 bg-gray-200" />

            {versions.map((version, index) => (
              <VersionItem
                key={version.id}
                version={version}
                isFirst={index === 0}
                compareMode={compareMode}
                isSelected={compareVersions.some((v) => v.id === version.id)}
                onSelect={() => handleCompareSelect(version)}
                onDownload={onDownload && (canDownload?.(version) ?? true) ? () => onDownload(version) : undefined}
                onPreview={onPreview ? () => onPreview(version) : undefined}
                onRestore={
                  onRestore
                    ? () => {
                        setSelectedVersion(version);
                        setRestoreDialogOpen(true);
                      }
                    : undefined
                }
              />
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Restore Dialog */}
      <Dialog open={restoreDialogOpen} onOpenChange={setRestoreDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tx('restoreVersion')}</DialogTitle>
            <DialogDescription>{tx('areYouSureYouWantTo', { versionNumber: selectedVersion?.versionNumber ?? '' })}</DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {selectedVersion && (
              <div className="p-4 bg-gray-50 rounded-lg space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium">{tx('versionVersionnumber', { versionNumber: selectedVersion.versionNumber })}</span>
                  <Badge variant="outline">
                    {new Date(selectedVersion.createdAt).toLocaleDateString(uiLocale, { dateStyle: 'medium' })}
                  </Badge>
                </div>
                <div className="text-sm text-gray-600">
                  {selectedVersion.createdBy ? tx('byName', { name: selectedVersion.createdBy.name }) : null}
                </div>
                {selectedVersion.comment && (
                  <div className="text-sm mt-2">{selectedVersion.comment}</div>
                )}
              </div>
            )}

            <div>
              <Label htmlFor="restoreComment">{tx('restoreCommentOptional')}</Label>
              <Textarea
                id="restoreComment"
                placeholder={tx('explainWhyYoureRestoringThisVersion')}
                value={restoreComment}
                onChange={(e) => setRestoreComment(e.target.value)}
                rows={3}
                className="mt-2"
              />
            </div>

            <Alert>
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{tx('theCurrentVersionWillBePreserved')}</AlertDescription>
            </Alert>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setRestoreDialogOpen(false)}
              disabled={isRestoring}
            >{tx('cancel')}</Button>
            <Button onClick={handleRestore} disabled={isRestoring}>
              {isRestoring ? tx('restoring') : tx('restoreVersion')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function VersionItem({
  version,
  isFirst: _isFirst,
  compareMode,
  isSelected,
  onSelect,
  onDownload,
  onPreview,
  onRestore,
}: {
  version: DocumentVersion;
  isFirst: boolean;
  compareMode: boolean;
  isSelected: boolean;
  onSelect: () => void;
  onDownload?: () => void;
  onPreview?: () => void;
  onRestore?: () => void;
}) {
  const tx = useTranslations('screens.documentVersionControl');
  const uiLocale = useLocale();
  const changeTypeConfig = {
    created: { label: tx('created'), color: "bg-green-500" },
    updated: { label: tx('updated'), color: "bg-blue-500" },
    minor: { label: tx('minorUpdate'), color: "bg-gray-500" },
    major: { label: tx('majorUpdate'), color: "bg-purple-500" },
  };

  const config = version.changes
    ? changeTypeConfig[version.changes.type]
    : changeTypeConfig.updated;

  return (
    <div className="relative pl-12">
      {/* Timeline dot */}
      <div
        className={cn(
          "absolute left-[0.6rem] w-6 h-6 rounded-full border-2 bg-white flex items-center justify-center",
          version.isCurrent ? "border-blue-500" : "border-gray-300",
          compareMode && isSelected && "border-purple-500"
        )}
      >
        {version.isCurrent ? (
          <CheckCircle2 className="h-3 w-3 text-blue-500" />
        ) : compareMode && isSelected ? (
          <CheckCircle2 className="h-3 w-3 text-purple-500" />
        ) : (
          <div className={cn("w-2 h-2 rounded-full", config.color)} />
        )}
      </div>

      <Card
        className={cn(
          "transition-all",
          compareMode && "cursor-pointer hover:shadow-md",
          isSelected && "ring-2 ring-purple-500"
        )}
        onClick={compareMode ? onSelect : undefined}
      >
        <CardContent className="p-4">
          <div className="flex items-start justify-between mb-3">
            <div className="flex items-center gap-2">
              {compareMode && (
                <input
                  type="checkbox"
                  checked={isSelected}
                  aria-label={tx('selectForComparison', { number: version.versionNumber })}
                  onClick={(event) => event.stopPropagation()}
                  onChange={onSelect}
                />
              )}
              <h4 className="font-semibold">{tx('versionVersionnumber', { versionNumber: version.versionNumber })}</h4>
              {version.isCurrent && (
                <Badge variant="default">{tx('current')}</Badge>
              )}
              {version.changes && (
                <Badge variant="outline">{config.label}</Badge>
              )}
            </div>
            <span className="text-sm text-gray-600">
              {formatDistanceToNow(version.createdAt, { addSuffix: true })}
            </span>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              {version.createdBy && (
                <>
                  <div className="flex items-center gap-2">
                    <User className="h-4 w-4 text-gray-400" />
                    <span className="font-medium">{version.createdBy.name}</span>
                  </div>
                  <span className="text-gray-500">•</span>
                </>
              )}
              {typeof version.size === "number" && (
                <>
                  <span className="text-gray-600">
                    {formatFileSize(version.size)}
                  </span>
                  <span className="text-gray-500">•</span>
                </>
              )}
              <span className="text-gray-600">
                {new Date(version.createdAt).toLocaleString(uiLocale, { dateStyle: 'medium', timeStyle: 'short' })}
              </span>
            </div>

            {version.comment && (
              <p className="text-sm text-gray-700 italic">
                {/* eslint-disable-next-line react/no-unescaped-entities */}
                "{version.comment}"
              </p>
            )}

            {version.contentHash && (
              <div className="text-xs text-gray-500 break-all">{tx('contentHash')}{' '}<span className="font-mono">{version.contentHash}</span>
              </div>
            )}

            {version.changes?.summary && (
              <div className="text-sm text-gray-600 bg-gray-50 p-3 rounded-md">
                {version.changes.summary}
              </div>
            )}

            {!compareMode && (onPreview || onDownload || (onRestore && !version.isCurrent)) && (
              <div className="flex gap-2 pt-2">
                {onPreview && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={onPreview}
                  >
                    <Eye className="h-3 w-3 mr-1" />{tx('preview')}</Button>
                )}
                {onDownload && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={onDownload}
                  >
                    <Download className="h-3 w-3 mr-1" />{tx('download')}</Button>
                )}
                {onRestore && !version.isCurrent && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={onRestore}
                  >
                    <RotateCcw className="h-3 w-3 mr-1" />{tx('restore')}</Button>
                )}
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function formatFileSize(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

