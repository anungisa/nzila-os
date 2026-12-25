'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState, useCallback, useRef, useEffect } from 'react';
import { Upload, X, File, FileText, Image as ImageIcon, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useToast } from '@/components/ui/use-toast';
import { motion, AnimatePresence } from 'framer-motion';
import { CASE_SUBMISSION_MIME_TYPES } from '@/lib/documents/case-submission-contract';
import { uploadCaseSubmission } from '@/lib/documents/case-submission-client';
import { requestAuthorizedDownload } from '@/lib/documents/document-repository-client';
import { ScreenFailure, apiFailureFrom, failureLanguage, userFailureText } from '@/lib/client/api-envelope';

interface AttachmentMetadata {
  url: string;
  fileName: string;
  fileSize: number;
  fileType: string;
  uploadedAt: string;
  uploadedBy: string;
  documentId?: string;
  versionId?: string;
  retained?: boolean;
}

interface FileUploadProps {
  claimId: string;
  existingAttachments?: AttachmentMetadata[];
  onUploadComplete?: (attachment: AttachmentMetadata) => void;
  onDeleteComplete?: (url: string) => void;
  maxFiles?: number;
  disabled?: boolean;
}

/** One array for every render that is not given any: a default written inline is a new array each time, which would re-run the effect that copies it into state. */
const NO_ATTACHMENTS: AttachmentMetadata[] = [];

export function FileUpload({
  claimId,
  existingAttachments = NO_ATTACHMENTS,
  onUploadComplete,
  onDeleteComplete,
  maxFiles = 10,
  disabled = false,
}: FileUploadProps) {
  const tx = useTranslations('screens.fileUpload');
  const uiLocale = useLocale();
  const [attachmentState, setAttachmentState] = useState({ caseId: claimId, input: existingAttachments, rows: existingAttachments });
  const attachments = attachmentState.caseId === claimId && attachmentState.input === existingAttachments ? attachmentState.rows : existingAttachments;
  const setAttachments = useCallback((update: (rows: AttachmentMetadata[]) => AttachmentMetadata[]) => {
    setAttachmentState(previous => ({ caseId: claimId, input: existingAttachments, rows: update(previous.caseId === claimId && previous.input === existingAttachments ? previous.rows : existingAttachments) }));
  }, [claimId, existingAttachments]);
  const [uploadingCaseId, setUploadingCaseId] = useState<string | null>(null);
  const uploading = uploadingCaseId === claimId;
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const currentScope = useRef({ active: true });
  const operations = useRef(new Set<AbortController>());
  useEffect(() => {
    const scope = { active: true }; currentScope.current = scope;
    const activeOperations = operations.current;
    return () => { scope.active = false; for (const operation of activeOperations) operation.abort(); activeOperations.clear(); };
  }, [claimId]);


  const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return tx('sizeBytes', { size: '0' });
    const k = 1024;
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    const size = String(Math.round(bytes / Math.pow(k, i) * 100) / 100);
    return [tx('sizeBytes', { size }), tx('sizeKb', { size }), tx('sizeMb', { size }), tx('sizeGb', { size })][i];
  };

  const getFileIcon = (fileType: string) => {
    if (fileType.startsWith('image/')) {
      return <ImageIcon className="w-8 h-8 text-blue-500" />;
    }
    if (fileType === 'application/pdf') {
      return <FileText className="w-8 h-8 text-red-500" />;
    }
    return <File className="w-8 h-8 text-gray-500" />;
  };

  const handleUpload = useCallback(async (file: File) => {
    if (attachments.length >= maxFiles) {
      toast({
        title: tx('maximumFilesReached'),
        description: tx('youCanOnlyUploadUpTo', { maxFiles }),
        variant: 'destructive',
      });
      return;
    }

    setUploadingCaseId(claimId);
    const scope = currentScope.current, operation = new AbortController(); operations.current.add(operation);

    try {
      const newAttachment = await uploadCaseSubmission(file, claimId, { signal: operation.signal });
      if (!scope.active || scope !== currentScope.current) return;
      setAttachments(prev => prev.some(attachment => attachment.url === newAttachment.url) ? prev : [...prev, newAttachment]);
      
      toast({
        title: tx('uploadSuccessful'),
        description: tx('nameHasBeenUploaded', { name: file.name }),
      });

      onUploadComplete?.(newAttachment);
    } catch (error) {
      if (!scope.active || scope !== currentScope.current || operation.signal.aborted) return;
      toast({
        title: tx('uploadFailed'),
        description: userFailureText(error, tx('failedToUploadFile'), failureLanguage(uiLocale)),
        variant: 'destructive',
      });
    } finally {
      operations.current.delete(operation);
      if (scope.active && scope === currentScope.current && operations.current.size === 0) setUploadingCaseId(null);
    }
  }, [attachments.length, maxFiles, claimId, toast, onUploadComplete, setAttachments, uiLocale]);

  const handleView = async (attachment: AttachmentMetadata) => {
    const scope = currentScope.current;
    try {
      const result = attachment.documentId ? await requestAuthorizedDownload(attachment.documentId) : { downloadUrl: attachment.url };
      if (!scope.active || scope !== currentScope.current) return;
      if (!result.downloadUrl) throw new ScreenFailure(tx('theFileCouldNotBe'));
      // A governed document opens only through the application's own audited, actor-bound byte route; never a storage address.
      const target = new URL(result.downloadUrl, window.location.origin);
      const governed = attachment.documentId
        ? target.origin === window.location.origin && !target.username && !target.password
          && target.pathname.startsWith(`/api/documents/${attachment.documentId}/`)
        : target.protocol === 'https:';
      if (!governed) throw new ScreenFailure(tx('theFileLinkIsUnavailable'));
      window.open(attachment.documentId ? `${target.pathname}${target.search}` : target.href, '_blank', 'noopener,noreferrer');
    } catch (error) { if (scope.active && scope === currentScope.current) toast({ title: tx('fileUnavailable'), description: userFailureText(error, tx('theFileCouldNotBe'), failureLanguage(uiLocale)), variant: 'destructive' }); }
  };

  const handleDelete = async (attachment: AttachmentMetadata) => {
    const scope = currentScope.current;
    try {
      const response = await fetch(
        `/api/cases/${claimId}/evidence?fileUrl=${encodeURIComponent(attachment.url)}`,
        { method: 'DELETE' }
      );

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        throw apiFailureFrom(response.status, data, tx('deleteFailed'));
      }

      if (!scope.active || scope !== currentScope.current) return;
      setAttachments(prev => prev.filter(a => a.url !== attachment.url));
      
      toast({
        title: tx('fileRemoved'),
        description: tx('filenameHasBeenRemoved', { fileName: attachment.fileName }),
      });

      onDeleteComplete?.(attachment.url);
    } catch (error) {
      if (!scope.active || scope !== currentScope.current) return;
      toast({
        title: tx('deleteFailed'),
        description: userFailureText(error, tx('failedToDeleteFile'), failureLanguage(uiLocale)),
        variant: 'destructive',
      });
    }
  };

  const handleDrag = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDragActive(false);

      if (disabled) return;

      const files = Array.from(e.dataTransfer.files);
      if (files.length > 0) {
        handleUpload(files[0]);
      }
    },
    [disabled, handleUpload]
  );

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      handleUpload(files[0]);
    }
    // Reset input so same file can be uploaded again if needed
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-4">
      {/* Upload Area */}
      <Card
        className={`relative p-8 border-2 border-dashed transition-all focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 ${
          dragActive
            ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/20'
            : 'border-gray-300 dark:border-gray-700'
        } ${disabled ? 'opacity-50 cursor-not-allowed' : 'hover:border-gray-400'}`}
        onDragEnter={handleDrag}
        onDragLeave={handleDrag}
        onDragOver={handleDrag}
        onDrop={handleDrop}
      >
        {/* The field itself covers the card, so the whole area is one control: a click, or Tab then Enter or Space, opens the picker. */}
        <input
          ref={fileInputRef}
          type="file"
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          onChange={handleFileInputChange}
          disabled={disabled || uploading}
          accept={CASE_SUBMISSION_MIME_TYPES.join(',')}
          aria-label={tx('uploadFile')}
        />

        <div className="flex flex-col items-center justify-center text-center">
          {uploading ? (
            <>
              <Loader2 className="w-12 h-12 text-blue-500 animate-spin mb-4" />
              <p className="text-sm text-gray-600 dark:text-gray-400">{tx('uploadingFile')}</p>
            </>
          ) : (
            <>
              <Upload className="w-12 h-12 text-gray-400 mb-4" />
              <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{tx('dropFilesHereOrClickTo')}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400">{tx('supportsImagesPdfWordExcelText')}</p>
              {attachments.length > 0 && (
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                  {tx('countOfMaxfilesFilesUploaded', { count: attachments.length, maxFiles })}</p>
              )}
            </>
          )}
        </div>
      </Card>

      {/* Attachments List */}
      {attachments.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">{tx('attachmentsCount', { count: attachments.length })}</h4>
          
          <AnimatePresence>
            {attachments.map((attachment) => (
              <motion.div
                key={attachment.url}
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, x: -100 }}
                transition={{ duration: 0.2 }}
              >
                <Card className="p-4">
                  <div className="flex items-center gap-4">
                    {/* File Icon */}
                    <div className="shrink-0">
                      {getFileIcon(attachment.fileType)}
                    </div>

                    {/* File Info */}
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                        {attachment.fileName}
                      </p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {formatFileSize(attachment.fileSize)} | {new Date(attachment.uploadedAt).toLocaleDateString(uiLocale)}
                      </p>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void handleView(attachment)}
                      >{tx('view')}</Button>
                      
                      {!disabled && !attachment.documentId && !attachment.retained && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDelete(attachment)}
                          aria-label={tx('removeName', { name: attachment.fileName })}
                          className="text-red-600 hover:text-red-700 hover:bg-red-50"
                        >
                          <X className="w-4 h-4" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

