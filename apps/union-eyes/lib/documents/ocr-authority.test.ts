// Governed OCR authority (Contract 3): a pure decision over verified facts. Viewing never implies processing, and
// neither role seniority nor the legacy unionRepId column is an input to it.
import { describe, expect, it } from 'vitest';
import { decideOcrProcessing, ocrFactsFrom, type OcrAuthorityFacts, type DocumentAuthorityContext } from './ocr-authority';
import { decideTranscriptAccess } from './transcripts';

const kernel = (over: Partial<NonNullable<OcrAuthorityFacts['linkedCase']>> = {}) => ({
  canViewCase: true,
  canProcessOcr: false,
  canViewPrivateDocuments: true,
  isPrimaryOwner: false,
  ...over,
});

const facts = (over: Partial<OcrAuthorityFacts> = {}): OcrAuthorityFacts => ({
  privacyLabel: 'team_confidential',
  canonicalReadAllowed: true,
  isUploader: false,
  linkedCase: null,
  grant: null,
  memberPolicy: { adopted: false },
  ...over,
});

describe('decideOcrProcessing — linked documents', () => {
  it('allows kernel case:process_ocr on a live case relationship', () => {
    expect(decideOcrProcessing(facts({ linkedCase: kernel({ canProcessOcr: true }) }))).toEqual({ allowed: true, basis: 'kernel_case_authority' });
  });

  it('refuses a case participant who may view but not process', () => {
    expect(decideOcrProcessing(facts({ linkedCase: kernel() }))).toEqual({ allowed: false, reason: 'no_processing_authority' });
  });

  it('refuses a view-only grant even on a case the principal can see', () => {
    expect(decideOcrProcessing(facts({ linkedCase: kernel(), grant: { canView: true, canProcessOcr: false } }))).toEqual({ allowed: false, reason: 'no_processing_authority' });
  });

  it('allows an explicit processing grant, but only on top of a live case relationship', () => {
    expect(decideOcrProcessing(facts({ linkedCase: kernel(), grant: { canView: true, canProcessOcr: true } }))).toEqual({ allowed: true, basis: 'explicit_processing_grant' });
    expect(decideOcrProcessing(facts({ linkedCase: kernel({ canViewCase: false }), grant: { canView: true, canProcessOcr: true } }))).toEqual({ allowed: false, reason: 'no_case_authority' });
  });

  it('removes processing with the case relationship (recusal, revocation or expiry), whatever the kernel says about processing', () => {
    expect(decideOcrProcessing(facts({ linkedCase: kernel({ canViewCase: false, canProcessOcr: true }) }))).toEqual({ allowed: false, reason: 'no_case_authority' });
  });

  it('never widens visibility: a restricted label still has to pass the classification policy', () => {
    const decision = decideOcrProcessing(facts({ privacyLabel: 'highly_sensitive', canonicalReadAllowed: false, linkedCase: kernel({ canProcessOcr: true, canViewPrivateDocuments: false }) }));
    expect(decision).toEqual({ allowed: false, reason: 'classification' });
  });

  it('refuses privileged OCR even for a primary owner or an explicit processing grantee', () => {
    for (const isPrimaryOwner of [false, true]) {
      for (const grant of [null, { canView: true, canProcessOcr: true }])
        expect(decideOcrProcessing(facts({ privacyLabel: 'privileged', linkedCase: kernel({ canProcessOcr: true, isPrimaryOwner }), grant })))
          .toEqual({ allowed: false, reason: 'classification' });
    }
    expect(decideOcrProcessing(facts({ privacyLabel: 'highly_sensitive', linkedCase: kernel({ canProcessOcr: true }) })))
      .toEqual({ allowed: false, reason: 'classification' });
  });

  it('refuses an unknown or missing classification', () => {
    expect(decideOcrProcessing(facts({ privacyLabel: null, linkedCase: kernel({ canProcessOcr: true }) }))).toEqual({ allowed: false, reason: 'classification' });
    expect(decideOcrProcessing(facts({ privacyLabel: 'secret', linkedCase: kernel({ canProcessOcr: true }) }))).toEqual({ allowed: false, reason: 'classification' });
  });
  it.each([false, undefined])('requires the separate canonical source read verdict: %s', canonicalReadAllowed => {
    expect(decideOcrProcessing(facts({ canonicalReadAllowed, linkedCase: kernel({ canProcessOcr: true, isPrimaryOwner: true }) })))
      .toEqual({ allowed: false, reason: 'classification' });
  });
  it('refuses canonical privileged or counsel classes even under an otherwise readable label', () => {
    for (const canonicalClass of ['privileged', 'counsel_controlled'] as const)
      expect(decideOcrProcessing(facts({ canonicalClass, linkedCase: kernel({ canProcessOcr: true, isPrimaryOwner: true }) })))
        .toEqual({ allowed: false, reason: 'classification' });
  });
});

describe('decideOcrProcessing — unlinked documents', () => {
  it.each([
    { isUploader: true },
    { isUploader: true, memberPolicy: { adopted: true, ownUploadCeiling: 'team_confidential' as const } },
    { memberPolicy: { adopted: true } },
    { grant: { canView: true, canProcessOcr: false } },
    { grant: { canView: true, canProcessOcr: true } },
  ])('retains the live-case floor regardless of uploader, policy or document grant: %j', over => {
    expect(decideOcrProcessing(facts(over))).toEqual({ allowed: false, reason: 'no_case_authority' });
  });
});

describe('facts are derived from verified context only', () => {
  const ctx = (over: Partial<DocumentAuthorityContext> = {}): DocumentAuthorityContext => ({
    documentId: 'd', canonicalReadAllowed: true, privacyLabel: 'team_confidential', uploadedBy: 'u1', linkedEntityType: null, linkedCaseId: null, grant: null, kernel: null, ...over,
  });

  it('judges a document linked to a non-case entity as unlinked', () => {
    expect(ocrFactsFrom(ctx({ linkedEntityType: 'member' }), 'u1').linkedCase).toBeNull();
  });

  it.each(['case', 'grievance'])('retains a closed case boundary for %s when its kernel is absent', (linkedEntityType) => {
    const derived = ocrFactsFrom(ctx({ linkedEntityType, linkedCaseId: 'c1', grant: {canView: true, canProcessOcr: true}, kernel: null }), 'u1');
    expect(derived.linkedCase).toMatchObject({canViewCase: false, canProcessOcr: false});
    expect(decideOcrProcessing(derived)).toEqual({allowed: false, reason: 'no_case_authority'});
  });

  it('retains a resolved legacy case boundary even when its stored type is non-case and the kernel is absent', () => {
    const legacy = ctx({ canonicalReadAllowed: false, linkedEntityType: 'policy_library', linkedEntityId: 'c1', linkedCaseId: 'c1', grant: {canView: true, canProcessOcr: true} });
    expect(decideOcrProcessing(ocrFactsFrom(legacy, 'u1'))).toEqual({allowed: false, reason: 'no_case_authority'});
    expect(decideTranscriptAccess(legacy, 'u1')).toEqual({canRead: false, canWrite: false, canPublish: false});
  });

  it('reads the uploader from the document, and the policy defaults to not adopted', () => {
    expect(ocrFactsFrom(ctx(), 'u1')).toMatchObject({ isUploader: true, memberPolicy: { adopted: false } });
    expect(ocrFactsFrom(ctx(), 'u2').isUploader).toBe(false);
  });
});

describe('decideTranscriptAccess — read, write and publish are separate', () => {
  const linked = (over: Record<string, boolean> = {}): DocumentAuthorityContext => ({
    documentId: 'd', canonicalReadAllowed: true, privacyLabel: 'team_confidential', uploadedBy: 'u1', linkedEntityType: 'grievance', linkedCaseId: 'c1', grant: null,
    kernel: { isPrimaryOwner: false, canViewCase: true, canViewPrivateDocuments: true, canModifyDocuments: false, canUploadDocuments: false, ...over } as never,
  });

  it('lets a case viewer read but not write or publish', () => {
    expect(decideTranscriptAccess(linked(), 'u2')).toEqual({ canRead: true, canWrite: false, canPublish: false });
  });
  it('withholds derived text and all mutations when canonical source read is denied or missing', () => {
    for (const canonicalReadAllowed of [false, undefined])
      expect(decideTranscriptAccess({ ...linked({ canModifyDocuments: true, canUploadDocuments: true }), canonicalReadAllowed }, 'u2'))
        .toEqual({ canRead: false, canWrite: false, canPublish: false });
  });

  it('lets kernel document modification write, and only kernel evidence authority publish', () => {
    expect(decideTranscriptAccess(linked({ canModifyDocuments: true }), 'u2')).toEqual({ canRead: true, canWrite: true, canPublish: false });
    expect(decideTranscriptAccess(linked({ canUploadDocuments: true }), 'u2')).toEqual({ canRead: true, canWrite: false, canPublish: true });
  });

  it('removes write and publish when the case relationship is gone', () => {
    expect(decideTranscriptAccess(linked({ canViewCase: false, canModifyDocuments: true, canUploadDocuments: true }), 'u2')).toMatchObject({ canWrite: false, canPublish: false });
  });

  it('lets an unlinked document’s uploader write, and never publish it as case evidence', () => {
    const unlinked: DocumentAuthorityContext = { documentId: 'd', canonicalReadAllowed: true, privacyLabel: 'team_confidential', uploadedBy: 'u1', linkedEntityType: null, linkedCaseId: null, grant: null, kernel: null };
    expect(decideTranscriptAccess(unlinked, 'u1')).toEqual({ canRead: true, canWrite: true, canPublish: false });
    expect(decideTranscriptAccess(unlinked, 'u2').canWrite).toBe(false);
  });

  it('treats a non-case library link as an organization-level document: its uploader works on it, another member does not', () => {
    const library: DocumentAuthorityContext = { documentId: 'd', canonicalReadAllowed: true, privacyLabel: 'team_confidential', uploadedBy: 'u1',
      linkedEntityType: 'policy_library', linkedEntityId: 'library-1', linkedCaseId: null, grant: null, kernel: null };
    expect(decideTranscriptAccess(library, 'u1')).toEqual({canRead: true, canWrite: true, canPublish: false});
    expect(decideTranscriptAccess({ ...library, canonicalReadAllowed: false }, 'u2')).toEqual({canRead: false, canWrite: false, canPublish: false});
    const personal: DocumentAuthorityContext = { ...library, linkedEntityType: 'member', linkedEntityId: 'membership-1', privacyLabel: 'public_internal' };
    expect(decideTranscriptAccess({ ...personal, canonicalReadAllowed: false }, 'u2')).toEqual({canRead: false, canWrite: false, canPublish: false});
  });

  it('denies everything for an unknown classification', () => {
    expect(decideTranscriptAccess({ ...linked({ canModifyDocuments: true }), privacyLabel: 'nope' }, 'u2')).toEqual({ canRead: false, canWrite: false, canPublish: false });
  });
});
