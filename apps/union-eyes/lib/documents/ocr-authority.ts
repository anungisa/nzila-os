/**
 * Document processing (OCR) authority.
 *
 * Extracting text from a document is its own capability. It is not viewing, downloading, modifying or role seniority,
 * and it is never inferred from any of them. This module is the single place the decision is made:
 *
 *   - A case-linked document needs a live case relationship (the kernel's case:read_internal, which already folds in
 *     recusal, adverse party, expiry and revocation) AND processing authority: the kernel's case:process_ocr, or an
 *     explicit, unexpired, unrevoked document grant that names can_process_ocr.
 *   - Unlinked documents cannot be processed. An uploader policy or a document grant never replaces the live case floor.
 *   - Privileged and unknown classifications cannot be processed, including by a case's primary owner.
 *   - Every document also passes the classification policy (isDocumentVisibleByPolicy). Processing never widens
 *     what a principal may see.
 *   - The old representative-identifier column, a steward role and a view or download grant are not inputs.
 *
 * The decision is pure; resolveOcrAuthority loads the facts from the kernel and the document tables. The document
 * tables are read through the caller's own organization transaction (`tx`), never the ambient handle.
 */
import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { documentAccessGrants, documents } from '@/db/schema/documents-schema';
import type { RLSTx } from '@/lib/db/with-rls-context';
import { getEffectiveCaseAccess, kernelCaseAccess } from '@/lib/services/case-access-service';
import { lockAuthorityReadSet } from '@/lib/authority/store/read-lock';
import { isCaseDocumentLinkType } from './case-link';
import { allDocumentLinksWellFormed, readDocumentLinks } from './document-links';
import { loadDocumentCaseTargets } from './case-document-target';
import { drizzleExecutor } from '@/lib/authority/store/route-adapter';
import { classifyDocument, type DocumentInfoClass } from '@/lib/authority/document-class';
import { loadDocument } from '@/lib/authority/store/resources';
import { enforceDocumentRead } from '@/lib/authority/store/enforce';
import { activeMembershipSource } from '@/lib/authority/store/active-membership-source';
import { decideDocumentRead, loadDocumentReadScopeIn } from '@/lib/documents/document-read-scope';
import { hasMinRole } from '@/lib/api-auth-guard';
import {
  type GovernancePrivacyLabel,
} from '@/lib/services/document-governance-service';

const LABELS: readonly GovernancePrivacyLabel[] = [
  'public_internal',
  'team_confidential',
  'lro_confidential',
  'privileged',
  'case_restricted',
  'highly_sensitive',
];

export type OcrDenial =
  | 'classification'
  | 'no_case_authority'
  | 'no_processing_authority'
  | 'member_policy_not_adopted'
  | 'policy_ceiling';

export type OcrBasis = 'kernel_case_authority' | 'explicit_processing_grant' | 'adopted_member_policy';

export type OcrDecision =
  | { allowed: true; basis: OcrBasis }
  | { allowed: false; reason: OcrDenial };

/** Retained policy input shape; it cannot replace Step 2's live-case OCR floor. */
export interface OcrMemberPolicy {
  adopted: boolean;
  /** Highest classification a member may process under the policy. */
  ownUploadCeiling?: GovernancePrivacyLabel;
}

export const OCR_MEMBER_POLICY_NOT_ADOPTED: OcrMemberPolicy = { adopted: false };

export interface OcrAuthorityFacts {
  canonicalClass?: DocumentInfoClass;
  canonicalReadAllowed?: boolean;
  privacyLabel: string | null;
  isUploader: boolean;
  /** The kernel's verdicts for a case linked under either retained spelling; null for an unlinked document. */
  linkedCase: null | {
    canViewCase: boolean;
    canProcessOcr: boolean;
    canViewPrivateDocuments: boolean;
    isPrimaryOwner: boolean;
  };
  /** An active, unexpired, unrevoked grant to this principal on this document. */
  grant: null | { canView: boolean; canProcessOcr: boolean };
  memberPolicy: OcrMemberPolicy;
}

const asLabel = (value: string | null): GovernancePrivacyLabel | null => LABELS.find((label) => label === value) ?? null;

export function decideOcrProcessing(facts: OcrAuthorityFacts): OcrDecision {
  const label = asLabel(facts.privacyLabel);
  if (!label || label === 'privileged' || label === 'highly_sensitive'
      || facts.canonicalClass === 'privileged' || facts.canonicalClass === 'counsel_controlled')
    return { allowed: false, reason: 'classification' };

  const linked = facts.linkedCase;
  let basis: OcrBasis | null = null;

  // Frozen C15's case floor is mandatory even for an uploader, an adopted
  // organization policy, or an explicit document processing grant.
  if (!linked || !linked.canViewCase) return { allowed: false, reason: 'no_case_authority' };
  if (linked.canProcessOcr) basis = 'kernel_case_authority';
  else if (facts.grant?.canProcessOcr === true) basis = 'explicit_processing_grant';
  if (!basis) return { allowed: false, reason: 'no_processing_authority' };

  // Processing never widens what the principal may see: the classification policy still has to pass.
  if (facts.canonicalReadAllowed !== true) return { allowed: false, reason: 'classification' };
  return { allowed: true, basis };
}

type CaseAccess = Awaited<ReturnType<typeof getEffectiveCaseAccess>>;

/** Everything the document-level decisions (processing, transcript write, evidence publication) are made from. */
export interface DocumentAuthorityContext {
  /** Present on the current fenced path; legacy non-case helpers retain their own policy. */
  canonicalClass?: DocumentInfoClass;
  canonicalReadAllowed?: boolean;
  classificationFingerprint?: string;
  documentId: string;
  privacyLabel: string | null;
  uploadedBy: string | null;
  linkedEntityType: string | null;
  linkedEntityId?: string | null;
  linkedCaseId: string | null;
  grant: { canView: boolean; canProcessOcr: boolean } | null;
  kernel: CaseAccess | null;
}

/**
 * Loads the facts. Returns null when the document does not exist in this organization. `tx` must be a transaction
 * opened for `input.organizationId`; the kernel decision is made on its own connection and fails closed.
 */
export async function loadDocumentAuthorityContext(
  tx: RLSTx,
  input: {
    organizationId: string;
    userId: string;
    documentId: string;
  },
  transactionBound = false,
): Promise<DocumentAuthorityContext | null> {
  const { organizationId, userId, documentId } = input;
  const row = (
    await tx
      .select({
        id: documents.id,
        privacyLabel: documents.privacyLabel,
        uploadedBy: documents.uploadedBy,
      })
      .from(documents)
      .where(
        and(
          eq(documents.id, documentId),
          eq(documents.organizationId, organizationId),
          sql`${documents.deletedAt} IS NULL`,
        ),
      )
      .limit(1)
  )[0];
  if (!row) return null;
  const links = await readDocumentLinks(tx, organizationId, documentId);
  if (!allDocumentLinksWellFormed(links)) return null;

  const grant = (
    await tx
      .select({ canView: documentAccessGrants.canView, canProcessOcr: documentAccessGrants.canProcessOcr })
      .from(documentAccessGrants)
      .where(
        and(
          eq(documentAccessGrants.organizationId, organizationId),
          eq(documentAccessGrants.documentId, row.id),
          eq(documentAccessGrants.userId, userId),
          eq(documentAccessGrants.status, 'active'),
          sql`${documentAccessGrants.revokedAt} IS NULL`,
          sql`(${documentAccessGrants.expiresAt} IS NULL OR ${documentAccessGrants.expiresAt} > NOW())`,
        ),
      )
      .limit(1)
  )[0] ?? null;

  // The case is resolved as the kernel's document facts resolve it: every link that names a case of this tenant, either
  // spelling or a legacy non-case label. Processing, transcript work and evidence publication act on ONE case: a document on
  // several cases, or whose case link names no case, keeps the case boundary closed (no kernel verdict).
  let targets: Array<{ id: string }> | null;
  try {
    targets = await loadDocumentCaseTargets(drizzleExecutor(tx), organizationId, documentId);
  } catch {
    targets = null;
  }
  const caseLink = links.find((link) => isCaseDocumentLinkType(link.linkedEntityType)) ?? null;
  let chosen: { link: (typeof links)[number]; linkedCaseId: string | null; kernel: Awaited<ReturnType<typeof getEffectiveCaseAccess>> | null };
  if (targets === null) {
    chosen = { link: caseLink ?? links[0], linkedCaseId: (caseLink ?? links[0]).linkedEntityId, kernel: null };
  } else if (targets.length === 0) {
    chosen = { link: links[0], linkedCaseId: null, kernel: null };
  } else if (targets.length === 1) {
    chosen = { link: caseLink ?? links[0], linkedCaseId: targets[0].id,
      kernel: transactionBound
        ? await kernelCaseAccess(tx, { organizationId, grievanceId: targets[0].id, userId })
        : await getEffectiveCaseAccess({ organizationId, grievanceId: targets[0].id, userId }) };
  } else {
    chosen = { link: caseLink ?? links[0], linkedCaseId: targets[0].id, kernel: null };
  }

  return {
    documentId: row.id,
    privacyLabel: row.privacyLabel,
    uploadedBy: row.uploadedBy,
    linkedEntityType: chosen.link.linkedEntityType,
    linkedEntityId: chosen.link.linkedEntityId,
    linkedCaseId: chosen.linkedCaseId,
    grant,
    kernel: chosen.kernel,
  };
}

export interface ResolvedOcrAuthority {
  classificationFingerprint?: string;
  documentId: string;
  privacyLabel: string | null;
  linkedCaseId: string | null;
  decision: OcrDecision;
}

export function ocrFactsFrom(ctx: DocumentAuthorityContext, userId: string, memberPolicy?: OcrMemberPolicy): OcrAuthorityFacts {
  return {
    canonicalClass: ctx.canonicalClass,
    canonicalReadAllowed: ctx.canonicalReadAllowed,
    privacyLabel: ctx.privacyLabel,
    isUploader: ctx.uploadedBy === userId,
    linkedCase: ctx.kernel
      ? {
          canViewCase: ctx.kernel.canViewCase,
          canProcessOcr: ctx.kernel.canProcessOcr,
          canViewPrivateDocuments: ctx.kernel.canViewPrivateDocuments,
          isPrimaryOwner: ctx.kernel.isPrimaryOwner,
        }
      : ctx.linkedCaseId || isCaseDocumentLinkType(ctx.linkedEntityType)
        ? { canViewCase: false, canProcessOcr: false, canViewPrivateDocuments: false, isPrimaryOwner: false }
        : null,
    grant: ctx.grant,
    memberPolicy: memberPolicy ?? OCR_MEMBER_POLICY_NOT_ADOPTED,
  };
}

/** Loads the facts and decides. Returns null when the document does not exist in this organization. */
export async function resolveOcrAuthority(
  tx: RLSTx,
  input: {
    organizationId: string;
    userId: string;
    documentId: string;
    memberPolicy?: OcrMemberPolicy;
  },
): Promise<ResolvedOcrAuthority | null> {
  const ctx = await loadCurrentDocumentAuthorityContextIn(tx, input);
  if (!ctx) return null;
  return {
    documentId: ctx.documentId,
    privacyLabel: ctx.privacyLabel,
    linkedCaseId: ctx.linkedCaseId,
    decision: decideOcrProcessing(ocrFactsFrom(ctx, input.userId, input.memberPolicy)),
  };
}

/** Slow processing must not retain a transaction. Each admission and result
 * settlement instead takes the current complete authority read set in THIS
 * transaction, before document rows, and evaluates the real kernel on it.
 * Reobserving the target set refuses a link changed while locks were acquired.
 */
export async function loadCurrentDocumentAuthorityContextIn(
  tx: RLSTx,
  input: { organizationId: string; userId: string; documentId: string },
): Promise<DocumentAuthorityContext | null> {
  const exec = drizzleExecutor(tx);
  const targets = async () => (await loadDocumentCaseTargets(exec, input.organizationId, input.documentId))
    .map(target => target.id).sort();
  const links = await readDocumentLinks(tx, input.organizationId, input.documentId);
  if (!allDocumentLinksWellFormed(links)) return null;
  const rawTargets = links.flatMap(link => link.linkedEntityId ? [link.linkedEntityId] : []);
  const before = await targets();
  const delegationId = (await exec.query<{ id: string | null }>(
    "SELECT NULLIF(current_setting('app.authority_delegation_id',true),'') AS id")).rows[0]?.id ?? null;
  await lockAuthorityReadSet(exec, { principalUserId: input.userId, organizationId: input.organizationId,
    resourceIds: [input.documentId, ...before, ...rawTargets], delegationId });
  if (JSON.stringify(await targets()) !== JSON.stringify(before)) return null;
  if (JSON.stringify(await readDocumentLinks(tx, input.organizationId, input.documentId)) !== JSON.stringify(links)) return null;
  const ctx = await loadDocumentAuthorityContext(tx, input, true);
  if (!ctx) return null;
  // The same canonical classification and read verdict used by case UI and
  // downloads; document grants cannot widen that information boundary.
  const document = await loadDocument(exec, input.organizationId, input.documentId);
  if (!document) return null;
  if (JSON.stringify([...document.caseIds].sort()) !== JSON.stringify(before)) return null;
  const canonicalClass = classifyDocument({ uploadedBy: document.uploadedBy, label: document.label,
    containsLegalPrivilege: document.containsLegalPrivilege || document.privileged,
    thirdPartySensitive: document.thirdPartySensitive }, '');
  let canonicalReadAllowed: boolean;
  if (before.length) {
    canonicalReadAllowed = (await enforceDocumentRead(exec, { memberships: activeMembershipSource }, {
      principalUserId: input.userId, organizationId: input.organizationId, documentId: input.documentId, authenticated: true,
    })).effect === 'allow';
  } else {
    // Preserve the source repository's non-case/member/organization policy.
    // This branch has no cases to relock; it is never an OCR authority basis.
    const scope = await loadDocumentReadScopeIn(tx, input, [input.documentId]);
    if (scope.caseBound.size) return null;
    canonicalReadAllowed = decideDocumentRead(scope, { id: ctx.documentId, privacyLabel: ctx.privacyLabel, uploadedBy: ctx.uploadedBy },
      { userId: input.userId, isStaff: await hasMinRole('steward') }).allowed;
  }
  // Preserve every underlying classification input, including legacy flags.
  // Equal aggregate class is insufficient if flags changed during slow CPU work.
  const source = (await exec.query<{ inputs: unknown }>(`SELECT jsonb_build_array(d.privacy_label::text,d.uploaded_by,
    to_jsonb(d)->'contains_legal_privilege',to_jsonb(d)->'contains_medical_sensitive',to_jsonb(d)->'medical_sensitive',
    to_jsonb(d)->'disciplinary_sensitive',to_jsonb(d)->'member_pii',to_jsonb(d)->'contains_pii') AS inputs
    FROM public.documents d WHERE d.organization_id=$1::uuid AND d.id=$2::uuid`, [input.organizationId, input.documentId])).rows[0];
  if (!source) return null;
  const encoded = JSON.stringify(source.inputs);
  if (!encoded) return null;
  return { ...ctx, canonicalClass,
    canonicalReadAllowed,
    classificationFingerprint: createHash('sha256').update(encoded).digest('hex') };
}

export async function resolveCurrentOcrAuthorityIn(
  tx: RLSTx,
  input: { organizationId: string; userId: string; documentId: string },
): Promise<ResolvedOcrAuthority | null> {
  const ctx = await loadCurrentDocumentAuthorityContextIn(tx, input);
  if (!ctx) return null;
  return { documentId: ctx.documentId, privacyLabel: ctx.privacyLabel, linkedCaseId: ctx.linkedCaseId,
    classificationFingerprint: ctx.classificationFingerprint,
    decision: decideOcrProcessing(ocrFactsFrom(ctx, input.userId)) };
}
