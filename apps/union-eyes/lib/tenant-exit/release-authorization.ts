import type { RLSTx } from '@/lib/db/with-rls-context'
import type { EvidencePackage } from '@/lib/evidence-export'
import { actionForClass } from '@/lib/authority/document-class'
import {
  decideRestrictedClassRelease,
  readLinkedDocumentClassFactsIn,
  sessionClassAuthority,
} from '@/lib/documents/restricted-class-withholding'
import type { TenantExitActor } from './contract'

/**
 * Called only after authenticated payload verification. A captured permission is not a release grant.
 * Check both the original class and the currently admitted linked document without rewriting the sealed snapshot.
 */
export async function exitDocumentReleaseCurrentIn(tx: RLSTx, actor: TenantExitActor, bytes: Buffer): Promise<boolean> {
  const { caseEvidence } = JSON.parse(bytes.toString('utf8')) as { caseEvidence: EvidencePackage[] }
  if (!Array.isArray(caseEvidence) || caseEvidence.length > 10) return false
  for (const { pack } of caseEvidence) {
    const included = pack.classWithholding?.included
    if (!Array.isArray(included) || included.length > 200) return false
    if (included.some(item => !item || typeof item.documentId !== 'string')) return false
    const ids = included.map(item => item.documentId)
    // Unlike attachment export, this producer has always omitted legacy attachments and captures only linked documents.
    if (new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id))) return false
    const facts = await readLinkedDocumentClassFactsIn(tx, actor.organizationId, pack.caseId, ids, { lockDocuments: true })
    const mayRead = sessionClassAuthority(tx, actor, pack.caseId)
    for (const captured of included) {
      const fact = facts.get(captured.documentId)
      if (!fact || !actionForClass(captured.class) || !(await mayRead(captured.class, captured.documentId))) return false
      const current = await decideRestrictedClassRelease({
        id: fact.id,
        submittedBy: fact.uploaded_by,
        privacyLabel: fact.privacy_label,
        containsLegalPrivilege: fact.contains_legal_privilege === true,
        thirdPartySensitive: fact.third_party_sensitive === true,
        admitted: true,
      }, actor.userId, mayRead)
      if (!current.released) return false
    }
  }
  return true
}
