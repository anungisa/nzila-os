import React from 'react';
import { describe, expect, it } from 'vitest';
import { PDFParse } from 'pdf-parse';
import { renderToBuffer, type DocumentProps } from '@react-pdf/renderer';
import { generateExecutiveContinuityPdf } from '@/lib/icra-pdf/generateExecutiveContinuityPdf';
import { mapToPdfReportData } from '@/lib/icra-pdf/reportDataMapper';
import { MATURITY_BANDS } from '@/lib/icra/maturity';
import { scoreAssessment } from '@/lib/icra/scoring';
import { buildUniformAnswers } from '@/lib/integration/__fixtures__/ociFixtures';
import { renderOrganizingFormPdf } from '@/lib/organizing/form-pdf';
import { GovernanceEntropyWorkbookTemplate, type WorkbookPdfData } from '@/lib/workbook-pdf/GovernanceEntropyWorkbookTemplate';
import { buildWorkbookNarrative, buildStewardshipRedistributionNarrative, buildGovernanceRecoveryNarrative } from '@/lib/workbook-pdf/workbookNarrativeEngine';
import { runStewardshipCartography } from '@/lib/workbook/engines/stewardshipCartography';
import { runStewardshipRedistribution } from '@/lib/workbook/engines/stewardshipRedistributionEngine';
import { runGovernanceRecovery } from '@/lib/workbook/engines/governanceRecoveryEngine';
import { WORKBOOK_ENGINE_COPY, workbookProductText, workbookTerm } from '@/lib/workbook-pdf/workbook-copy';
import { WORKBOOK_FRAMEWORK_COPY } from '@/lib/workbook-pdf/workbook-framework-copy';

async function pdfText(buffer: Buffer) {
  expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try { return (await parser.getText()).text.replace(/\s+/g, ' '); } finally { await parser.destroy(); }
}

const redistribution = runStewardshipRedistribution({ status: 'facilitated', redistribution: { carriers: [{ id: 'c1', label: 'Original role', exposure: 0.95 }], processes: [], lineageGaps: [] }, reciprocityTermsRatified: false });
const recovery = runGovernanceRecovery({ status: 'facilitated', lineage: { workbookId: 'w1', precedents: [{ id: 'p1', subject: 'Original precedent', era: 'founding', reaffirmationCount: 0, referencedInPractice: false, successorBriefed: false }], governanceDomains: [] }, governanceRatificationCommitted: false });

describe('actual exported PDF language content', () => {
  it.each(['en-CA', 'fr-CA'] as const)('renders organizing PDF product copy in %s while retaining reviewed labels and user fields', async locale => {
    const text = await pdfText(await renderOrganizingFormPdf({ locale, title: 'Reviewed legal title', templateVersion: 7, jurisdiction: 'QC', sourceUri: 'https://board.example/form', fields: [{ label: 'Reviewed field label', value: 'Original institution value' }] }));
    expect(text).toContain('Reviewed legal title'); expect(text).toContain('Reviewed field label'); expect(text).toContain('Original institution value');
    expect(text).toContain(locale === 'fr-CA' ? 'Territoire de compétence: QC' : 'Jurisdiction: QC');
    expect(text).toContain(locale === 'fr-CA' ? 'Version du modèle révisé: 7' : 'Reviewed template version: 7');
    expect(text).toContain(locale === 'fr-CA' ? 'Vérifiez le formulaire rempli avant son dépôt.' : 'Verify the completed form before filing.');
  });

  it.each(['en-CA', 'fr-CA'] as const)('renders the complete ICRA PDF in %s from the real score and narrative engines', async locale => {
    const profile = scoreAssessment('abcdef12-1234-4234-8234-123456789012', buildUniformAnswers(1)).profile;
    const data = mapToPdfReportData(profile, { name: 'Original institution name' }, null, { locale });
    const text = await pdfText(await generateExecutiveContinuityPdf(data));
    expect(text).toContain('Original institution name');
    expect(text).toContain(locale === 'fr-CA' ? 'Analyse de l’entropie de gouvernance' : 'Governance Entropy Analysis');
    expect(text).toContain(locale === 'fr-CA' ? 'Indice du fardeau de continuité' : 'Continuity Burden Index');
    expect(text).toContain(locale === 'fr-CA' ? 'Preuves et traçabilité' : 'Evidence & Traceability');
    expect(text).toContain(locale === 'fr-CA' ? 'La technologie devrait aider' : 'Technology should help');
    if (locale === 'fr-CA') {
      expect(text).not.toContain('Governance Entropy Analysis');
      expect(text).not.toContain('Executive Continuity Brief');
      expect(text).not.toContain('Generated ');
      expect(text).not.toContain(profile.maturityBand.summary);
      for (const observation of profile.observations.filter(row => row.category === 'governance')) expect(text).not.toContain(observation.statement);
      for (const insight of profile.insights ?? []) expect(text).not.toContain(insight.body);
    }
  });

  it.each(['en-CA', 'fr-CA'] as const)('renders workbook narratives and chapter08 with %s from real engines', async locale => {
    const cartography = runStewardshipCartography([{ id: 'h1', role: 'Original role', criticality: 'institution_critical', tenureBand: '15y_plus', successorIdentified: false }]);
    const data: WorkbookPdfData = { workbookId: 'w1', locale, generatedAt: new Date('2026-12-16T15:00:00Z'), organizationName: 'Original institution name', cartography, narrative: buildWorkbookNarrative(cartography, locale), holders: [{ role: 'Original role', displayName: null, responsibility: 'Original responsibility', criticality: 'institution_critical', tenureBand: '15y_plus', successorIdentified: false }], modules: { stewardshipRedistribution: redistribution, governanceRecovery: recovery } };
    const element = React.createElement(GovernanceEntropyWorkbookTemplate, { data }) as unknown as React.ReactElement<DocumentProps>;
    const text = await pdfText(await renderToBuffer(element));
    expect(text).toContain('Original institution name'); expect(text).toContain('Original role'); expect(text).toContain('Original responsibility');
    expect(text).toContain(locale === 'fr-CA' ? 'La densité d’intendance' : 'Stewardship density stands');
    const compact = text.replace(/\s/g, '').toLowerCase();
    expect(compact).toContain((locale === 'fr-CA' ? 'Signaux de redistribution' : 'Redistribution signals').replace(/\s/g, '').toLowerCase());
    expect(compact).toContain((locale === 'fr-CA' ? 'Signaux de rétablissement' : 'Recovery signals').replace(/\s/g, '').toLowerCase());
    if (locale === 'fr-CA') {
      expect(text).not.toContain('Stewardship density stands');
      expect(text).not.toContain('institution-critical responsibility');
      expect(text).not.toContain(redistribution.preview);
      expect(text).not.toContain(recovery.preview);
    }
  });

  it('covers deterministic signal and framework interpolation in the French workbook catalog', () => {
    for (const [en] of [...WORKBOOK_ENGINE_COPY, ...WORKBOOK_FRAMEWORK_COPY]) {
      const sample = en.replace(/\{\d+\}/g, '2');
      expect(workbookProductText(sample, 'fr-CA'), sample).not.toBe(sample);
    }
    expect(workbookTerm('routine', 'fr-CA')).toBe('Courant');
    expect(workbookTerm('important', 'fr-CA')).toBe('Important');
    expect(buildStewardshipRedistributionNarrative(redistribution, 'fr-CA').body).toContain('restent à ratifier');
    expect(buildGovernanceRecoveryNarrative(recovery, 'fr-CA').body).toContain('reste en attente');
  });

  it('uses French narrative and canonical profile content in every maturity band without altering scores', () => {
    const baseline = scoreAssessment('baseline', buildUniformAnswers(2)).profile;
    const profiles = [
      ...([0, 1, 2, 3, 4] as const).map(level => scoreAssessment(`assessment-${level}`, buildUniformAnswers(level)).profile),
      ...Object.values(MATURITY_BANDS).map(maturityBand => ({ ...baseline, maturityBand, composite: maturityBand.minComposite })),
    ];
    expect(new Set(profiles.map(profile => profile.maturityBand.id)).size).toBe(5);
    for (const profile of profiles) {
      const en = mapToPdfReportData(profile, null, null, { locale: 'en-CA' });
      const fr = mapToPdfReportData(profile, null, null, { locale: 'fr-CA' });
      expect(fr.composite).toBe(en.composite); expect(fr.dimensions).toEqual(en.dimensions);
      expect(fr.maturityBand.summary).not.toBe(en.maturityBand.summary);
      expect(fr.narrative.executiveSummary).not.toEqual(en.narrative.executiveSummary);
      for (const section of ['governanceEntropy', 'memoryHolders', 'modernizationReview', 'executiveReflection'] as const) expect(fr.narrative[section]).not.toEqual(en.narrative[section]);
      for (let index = 0; index < en.narrative.recommendations.length; index++) expect(fr.narrative.recommendations[index].body).not.toBe(en.narrative.recommendations[index].body);
    }
  });
});
