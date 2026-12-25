// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MATCH_REASONS, type RelatedDocumentRankResult } from '@/services/case-intelligence/types';

const language = vi.hoisted(() => ({ locale: 'fr-CA' }));
vi.mock('next-intl', async () => (await import('@/tests/support/catalog-next-intl')).catalogNextIntl(() => language.locale));
vi.mock('@/components/dashboard/dashboard-role', () => ({ MayOpen: () => null }));

import { CaseGraphSummary } from '../case-graph-summary';
import { PrecedentDocumentsPanel } from '../precedent-documents-panel';
import { RelatedDocumentsPanel } from '../related-documents-panel';
import { SimilarCasesPanel } from '../similar-cases-panel';

afterEach(() => {
  cleanup();
  language.locale = 'fr-CA';
});

const document: RelatedDocumentRankResult = {
  documentId: 'd-1', title: 'Lettre', privacyLabel: 'case_restricted', finalScore: 80, baseScore: 80, mlScore: 0, scoreBreakdown: {}, documentType: 'member_submission',
  reasons: [...MATCH_REASONS], linkedEntities: ['case:11111111-1111-4111-8111-111111111111', 'type:member_submission'],
};

const panels = () => render(
  <>
    <RelatedDocumentsPanel documents={[document]} />
    <PrecedentDocumentsPanel documents={[document]} />
    <SimilarCasesPanel cases={[{ caseId: 'c-1', grievanceNumber: 'G-1', score: 70, status: 'response_due', matchReasons: ['same_grievance_type'], matchedDimensions: {} }]} />
    <CaseGraphSummary graph={{ nodes: [{ id: 'n-1', type: 'collective_agreement' }], edges: [] }} />
  </>,
).container.textContent ?? '';

describe('the words of the case panels', () => {
  it('names the reasons, labels, relations and statuses in French', () => {
    const text = panels();
    for (const words of ['Même membre', 'Étiquettes communes', 'Lié directement à ce dossier', 'Même type de grief', 'Convention collective']) expect(text).toContain(words);
  });

  it.each(['en-CA', 'fr-CA'])('shows no stored code and no record identifier in %s', (locale) => {
    language.locale = locale;
    const text = panels();
    for (const code of [...MATCH_REASONS, 'case_restricted', 'member_submission', 'response_due', 'collective_agreement', '11111111-1111']) expect(text).not.toContain(code);
  });
});
