import { useCallback } from 'react';
import { useTranslations } from 'next-intl';

/** The stored vocabularies whose words live in the catalogs, under `codeLabels.<vocabulary>`. */
export type CodeVocabulary =
  | 'committeeType' | 'meetingStatus' | 'actionItemStatus' | 'level' | 'chargebackStatus' | 'costType' | 'grievanceEvent' | 'grievanceStep'
  | 'caseDocumentType' | 'role' | 'memberStatus' | 'memberCategory' | 'insightStatus' | 'metricType' | 'clauseFamily' | 'sourceType'
  | 'healthCheck' | 'securityCategory' | 'securityEvent' | 'organizationType' | 'memberRight' | 'factKind' | 'factValue'
  | 'proceduralException' | 'informationClass' | 'clauseType' | 'province' | 'organizationStatus'
  | 'committeeStatus' | 'motionOutcome' | 'committeeDocumentCategory' | 'billingAccountStatus' | 'invoiceStatus' | 'platformPaymentStatus'
  | 'remittanceStatus' | 'serviceStatus' | 'securityEventStatus' | 'apiKeyStatus' | 'inboundDeliveryStatus' | 'inboundReason'
  | 'importRecordType' | 'importWarning' | 'calendarEventType' | 'detectedTrend' | 'trendAnalysisType' | 'ingestionTrigger' | 'sharingLevel'
  | 'documentType' | 'messageCategory' | 'grievanceType' | 'grievanceStatus' | 'signalSeverity' | 'alertSeverity' | 'caseStudyCategory'
  | 'matchReason' | 'caseRelation' | 'jurisdiction' | 'clauseSector';

/** `in_progress` and `on-leave` -> `inProgress` and `onLeave`, the way the message keys are written. */
export const codeKey = (code: string): string => code.toLowerCase().replace(/[-_\s]+(.)/g, (_match, char: string) => char.toUpperCase());

interface CodeMessages {
  (key: string): string;
  has(key: string): boolean;
}

/** A code no catalog holds, which only a free-text column can carry, in words rather than as the identifier. */
export function codeWords(code: string): string {
  const words = code.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The words of a stored code in the language of `messages` (the `codeLabels` namespace). */
export function codeLabel(messages: unknown, vocabulary: CodeVocabulary, code: string): string {
  const catalog = messages as CodeMessages;
  const key = `${vocabulary}.${codeKey(code)}`;
  return catalog.has(key) ? catalog(key) : codeWords(code);
}

/** What stored codes are called in the language of the page. A server component calls `codeLabel` with `getTranslations('codeLabels')`. */
export function useCodeLabel(): (vocabulary: CodeVocabulary, code: string) => string {
  const messages = useTranslations('codeLabels');
  return useCallback((vocabulary: CodeVocabulary, code: string) => codeLabel(messages, vocabulary, code), [messages]);
}
