import { createTranslator } from 'use-intl/core';
import { describe, expect, it } from 'vitest';
import en from '@/messages/en-CA.json';
import fr from '@/messages/fr-CA.json';
import { costTypeEnum } from '@/db/schema/domains/finance/platform-ledger';
import { chargebackStatusEnum } from '@/db/schema/domains/finance/allocation';
import { clauseTypeEnum } from '@/db/schema/domains/agreements/clauses';
import { CLAUSE_TYPES } from '@/components/clause-library/clause-types';
import { PROVINCES } from '@/components/union-structure/structure-data';
import { grievanceEventTypeEnum } from '@/db/schema/domains/claims/grievance-lifecycle';
import { grievanceStepEnum } from '@/db/schema/domains/claims/grievances';
import { clauseFamilyEnum } from '@/db/schema/domains/cba-intelligence/extraction';
import { sourceTypeEnum } from '@/db/schema/domains/cba-intelligence/source-registry';
import { actionItemPriorityEnum, actionItemStatusEnum, meetingStatusEnum } from '@/db/schema/committee-workspace-schema';
import { memberCategoryEnum } from '@/db/schema/organization-members-schema';
import { UserRole } from '@/lib/auth/roles';
import { FormalCaseDocumentInput } from '@/lib/documents/formal-case-document-contract';
import { factKinds, factValues } from '@/lib/membership/lifecycle/contract';
import { ADMISSIBLE_EMPLOYMENT_STATUSES, EMPLOYMENT_TYPES, MEMBER_RIGHTS } from '@/lib/membership/lifecycle/rights-policy';
import { ExternalPacketDocumentClassSchema } from '@/lib/representation-workflows/external-packet-contract';
import { billingAccountStatusEnum, invoiceStatusEnum, platformPaymentStatusEnum } from '@/db/schema/domains/finance/platform-billing';
import { eventTypeEnum } from '@/db/schema/domains/scheduling/calendar';
import { grievanceStatusEnum, grievanceTypeEnum } from '@/db/schema/domains/claims/grievances';
import { CLAUSE_SHARING_LEVELS } from '@/lib/clause-library/clause-body';
import { MATCH_REASONS } from '@/services/case-intelligence/types';
import { codeKey, codeLabel, type CodeVocabulary } from '../code-labels';

const VOCABULARIES: ReadonlyArray<[CodeVocabulary, readonly string[]]> = [
  ['costType', costTypeEnum.enumValues],
  ['clauseType', [...clauseTypeEnum.enumValues, ...CLAUSE_TYPES]],
  ['province', PROVINCES],
  ['organizationStatus', ['active', 'inactive', 'suspended', 'archived']],
  ['chargebackStatus', chargebackStatusEnum.enumValues],
  ['grievanceEvent', grievanceEventTypeEnum.enumValues],
  ['grievanceStep', grievanceStepEnum.enumValues],
  ['clauseFamily', clauseFamilyEnum.enumValues],
  ['sourceType', sourceTypeEnum.enumValues],
  ['meetingStatus', meetingStatusEnum.enumValues],
  ['actionItemStatus', actionItemStatusEnum.enumValues],
  ['level', [...actionItemPriorityEnum.enumValues, 'critical']],
  ['memberCategory', [...memberCategoryEnum.enumValues, ...factValues.membership_category]],
  ['role', Object.values(UserRole)],
  ['caseDocumentType', FormalCaseDocumentInput.shape.documentType.options],
  ['informationClass', ExternalPacketDocumentClassSchema.options],
  ['memberRight', MEMBER_RIGHTS],
  ['factKind', factKinds],
  ['factValue', [...Object.values(factValues).flat(), ...EMPLOYMENT_TYPES, ...ADMISSIBLE_EMPLOYMENT_STATUSES]],
  ['securityCategory', ['authentication', 'authorization', 'data_access', 'configuration', 'suspicious']],
  ['billingAccountStatus', billingAccountStatusEnum.enumValues],
  ['invoiceStatus', invoiceStatusEnum.enumValues],
  ['platformPaymentStatus', platformPaymentStatusEnum.enumValues],
  ['calendarEventType', eventTypeEnum.enumValues],
  ['grievanceType', grievanceTypeEnum.enumValues],
  ['grievanceStatus', grievanceStatusEnum.enumValues],
  ['sharingLevel', CLAUSE_SHARING_LEVELS],
  ['documentType', FormalCaseDocumentInput.shape.documentType.options],
  ['matchReason', MATCH_REASONS],
  ['jurisdiction', ['federal', ...PROVINCES]],
];

const words = (catalog: unknown, vocabulary: string): Record<string, string> => (catalog as { codeLabels: Record<string, Record<string, string>> }).codeLabels[vocabulary];

describe('the words of stored codes', () => {
  it.each(VOCABULARIES)('names every %s the database or the contract allows, in both languages', (vocabulary, codes) => {
    expect(codes.length).toBeGreaterThan(0);
    for (const catalog of [en, fr]) expect(codes.filter((code) => !words(catalog, vocabulary)[codeKey(code)])).toEqual([]);
  });

  it('reads a code in the language of the page, and spells out one no catalog holds', () => {
    const french = createTranslator({ locale: 'fr-CA', namespace: 'codeLabels' as never, messages: fr as never });
    const english = createTranslator({ locale: 'en-CA', namespace: 'codeLabels' as never, messages: en as never });
    expect(codeLabel(french, 'costType', 'onboarding_fee')).toBe('Frais de mise en service');
    expect(codeLabel(french, 'role', 'secretary_treasurer')).toBe('Secrétaire-trésorier');
    expect(codeLabel(english, 'grievanceStep', 'step_1')).toBe('Step 1');
    expect(codeLabel(english, 'securityEvent', 'vendor_specific-event')).toBe('Vendor specific event');
  });
});
