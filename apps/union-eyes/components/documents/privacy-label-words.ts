'use client'
import { useTranslations } from 'next-intl'
import { useCallback } from 'react'
import { codeKey } from '@/lib/client/code-labels'
import { DOCUMENT_PRIVACY_LABELS } from '@/lib/authority/document-class'

/** The reader's words for a stored privacy label. A stored value nobody defined is shown as it is stored. */
export function usePrivacyLabelWords() {
  const t = useTranslations('documentsPage.repository.privacyLabels')
  return (label: string | null | undefined) =>
    label && (DOCUMENT_PRIVACY_LABELS as readonly string[]).includes(label) ? t(label) : (label ?? '-')
}

/**
 * The reader's words for what the documents screens call a tag: a document's type or its privacy label. A type can also be typed by a
 * person (the repository takes any text), and that text is shown as it was typed.
 */
export function useDocumentTagWords() {
  const labels = useTranslations('documentsPage.repository.privacyLabels')
  const types = useTranslations('codeLabels')
  return useCallback((tag: string): string => {
    if ((DOCUMENT_PRIVACY_LABELS as readonly string[]).includes(tag)) return labels(tag)
    const key = `documentType.${codeKey(tag)}`
    return types.has(key) ? types(key) : tag
  }, [labels, types])
}
