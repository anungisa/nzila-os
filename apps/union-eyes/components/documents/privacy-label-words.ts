'use client'
import { useTranslations } from 'next-intl'
import { DOCUMENT_PRIVACY_LABELS } from '@/lib/authority/document-class'

/** The reader's words for a stored privacy label. A stored value nobody defined is shown as it is stored. */
export function usePrivacyLabelWords() {
  const t = useTranslations('documentsPage.repository.privacyLabels')
  return (label: string | null | undefined) =>
    label && (DOCUMENT_PRIVACY_LABELS as readonly string[]).includes(label) ? t(label) : (label ?? '-')
}
