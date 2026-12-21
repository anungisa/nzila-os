'use client'

import {InstitutionWorkbench} from './institution-workbench'
import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { envelopeData, readApiFailure, userFailureText } from '@/lib/client/api-envelope'
import { useCanonicalActorScope } from '@/lib/hooks/use-canonical-actor-scope'
import { tenantExitClosurePlanViewSchema } from '@/lib/tenant-exit/closure-plan-contract'

const PHASES = ['proposed', 'authorized', 'exported', 'delivered', 'access_revoked', 'cancelled'] as const
const timestamp = z.string().transform((value) => value.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'))
  .refine((value) => Number.isFinite(Date.parse(value)))
const programme = z.object({
  id: z.guid(),
  reason: z.string(),
  effective_at: timestamp,
  phase: z.enum(PHASES),
  manifest: z.object({ gaps: z.array(z.string()) }).nullable(),
})
const programmes = z.object({ programmes: z.array(programme) })
const decisionProofs = z.discriminatedUnion('state', [
  z.object({ state: z.literal('registry_unavailable') }),
  z.object({
    state: z.literal('observed'), registeredPending: z.int().nonnegative(), registeredProcessing: z.int().nonnegative(),
    registeredQuarantined: z.int().nonnegative(), legacyReferences: z.int().nonnegative(),
  }),
])
const detail = z.object({
  programme,
  verification: z.object({
    programmeId: z.guid(),
    phase: z.enum(PHASES),
    export: z.object({
      parts: z.int().nonnegative(), partsVerified: z.int().nonnegative(), contentBound: z.boolean(), receiptBound: z.boolean(),
    }).refine((value) => value.partsVerified <= value.parts && (!value.receiptBound || value.contentBound)).nullable(),
    liveHolds: z.int().nonnegative(),
    externalTransferVerified: z.literal(false),
    disposalAuthorizedNow: z.literal(false),
    deletionExecutedByProduct: z.literal(false),
    revocationBlockers: z.array(z.string()),
    residualTenantPlaneAccess: z.record(z.string(), z.int().nonnegative()),
    decisionProofs: decisionProofs.optional(),
    closurePlan: tenantExitClosurePlanViewSchema.optional(),
  }),
}).refine((value) => value.programme.id === value.verification.programmeId && value.programme.phase === value.verification.phase &&
  (value.verification.closurePlan?.state !== 'adopted' || value.verification.closurePlan.programmeId === value.programme.id))

const COPY = {
  en: {
    captureInstitution: 'Capture institution catalogue batch', institutionCaptureBoundary: 'The adopted institution classification fixes the recipient and destination. Starting capture freezes its selected organization records until cancellation; other organizations continue working.', capture: 'Capture next classified batch', captureBoundary: 'Capture uses the adopted exact content scope. It does not establish whole-organization coverage or transfer.',
    heading: 'Organization exit review', load: 'Load exit programmes', verify: 'Verify programme', loading: 'Reading exit records…',
    none: 'No exit programmes were recorded for this organization.', failed: 'The exit records could not be verified.',
    boundary: 'This review does not authorize external transfer, access revocation or deletion.',
    detail: 'Programme verification', effective: 'Scheduled effective date', holds: 'Live legal holds', parts: 'Verified export parts',
    contentVerified: 'Export content digest verified', contentUnverified: 'Export content digest not verified',
    receiptVerified: 'Content acknowledgment verified; external transfer not verified',
    receiptUnverified: 'No verified content acknowledgment', noExport: 'No export evidence was recorded.',
    gaps: 'Recorded export gaps', blockers: 'Open revocation requirements', access: 'Tenant-visible remaining access',
    proofInventory: 'Decision proof inventory', proofUnavailable: 'Decision proof registry was not available for review.',
    proofPending: 'Pending proofs', proofProcessing: 'Proofs being processed', proofQuarantined: 'Quarantined proofs',
    proofLegacy: 'Historical references not in the registry', proofBoundary: 'These counts do not establish that all historical obligations were reconciled.',
    closure: 'Institutional closure plan', closureUnavailable: 'No current adopted closure plan was verified.',
    closureAdopted: 'Current organization-specific plan adopted',
    closureBoundary: 'The plan records intended access handling and assigned obligations. Access termination and residual reconciliation remain unverified. Global accounts and retained records are preserved.',
    plannedAccess: 'Declared access handling', residuals: 'Assigned residual obligations',
    noResiduals: 'No residual obligations were declared. This does not establish that none remain.',
    owner: 'Accountable custodian', reviewAt: 'Review due',
    handling: { terminate: 'End access to this organization', retain_for_residual: 'Retain only for an assigned obligation', not_applicable: 'Declared not applicable; coverage requires verification',
      retain_and_review: 'Retain and review', settle_before_termination: 'Settle before access termination' },
    phase: { proposed: 'Proposed', authorized: 'Authorized for preparation', exported: 'Export recorded', delivered: 'Acknowledgment recorded', access_revoked: 'Historical access-revocation entry', cancelled: 'Cancelled' },
  },
  fr: {
    captureInstitution: 'Capturer un lot du catalogue institutionnel', institutionCaptureBoundary: 'La classification institutionnelle adoptée fixe le destinataire et la destination. La capture gèle les dossiers sélectionnés de cette organisation jusqu’à l’annulation; les autres organisations continuent à travailler.', capture: 'Capturer le prochain lot classifié', captureBoundary: 'La capture utilise la portée exacte adoptée. Elle ne confirme ni la couverture complète de l’organisation ni un transfert.',
    heading: 'Examen de la sortie de l’organisation', load: 'Charger les programmes de sortie', verify: 'Vérifier le programme', loading: 'Lecture des dossiers de sortie…',
    none: 'Aucun programme de sortie n’a été enregistré pour cette organisation.', failed: 'Impossible de vérifier les dossiers de sortie.',
    boundary: 'Cet examen n’autorise ni le transfert externe, ni la révocation des accès, ni la suppression.',
    detail: 'Vérification du programme', effective: 'Date d’effet prévue', holds: 'Blocages juridiques en cours', parts: 'Parties vérifiées de l’exportation',
    contentVerified: 'Empreinte du contenu de l’exportation vérifiée', contentUnverified: 'Empreinte du contenu de l’exportation non vérifiée',
    receiptVerified: 'Accusé de réception du contenu vérifié; transfert externe non vérifié',
    receiptUnverified: 'Aucun accusé de réception du contenu vérifié', noExport: 'Aucune preuve d’exportation n’a été enregistrée.',
    gaps: 'Lacunes consignées de l’exportation', blockers: 'Exigences de révocation en suspens', access: 'Accès restants visibles pour l’organisation',
    proofInventory: 'Inventaire des preuves de décision', proofUnavailable: 'Le registre des preuves de décision n’était pas accessible pour cet examen.',
    proofPending: 'Preuves en attente', proofProcessing: 'Preuves en cours de traitement', proofQuarantined: 'Preuves mises en quarantaine',
    proofLegacy: 'Références historiques non inscrites au registre', proofBoundary: 'Ces nombres ne confirment pas que toutes les obligations historiques ont été rapprochées.',
    closure: 'Plan de clôture institutionnelle', closureUnavailable: 'Aucun plan de clôture adopté et actuel n’a été vérifié.',
    closureAdopted: 'Plan actuel propre à l’organisation adopté',
    closureBoundary: 'Le plan consigne les traitements d’accès prévus et les obligations attribuées. La fin des accès et le rapprochement des obligations restent non vérifiés. Les comptes globaux et les dossiers conservés sont préservés.',
    plannedAccess: 'Traitement déclaré des accès', residuals: 'Obligations restantes attribuées',
    noResiduals: 'Aucune obligation restante n’a été déclarée. Cela ne confirme pas leur absence.',
    owner: 'Responsable de la conservation', reviewAt: 'Révision prévue',
    handling: { terminate: 'Mettre fin à l’accès à cette organisation', retain_for_residual: 'Conserver uniquement pour une obligation attribuée', not_applicable: 'Déclaré sans objet; couverture à vérifier',
      retain_and_review: 'Conserver et réviser', settle_before_termination: 'Régler avant la fin des accès' },
    phase: { proposed: 'Proposé', authorized: 'Préparation autorisée', exported: 'Exportation enregistrée', delivered: 'Accusé de réception enregistré', access_revoked: 'Inscription historique de révocation des accès', cancelled: 'Annulé' },
  },
} as const

const KNOWN_DETAILS: Record<string, { en: string; fr: string }> = {
  export_classification_unavailable: { en: 'Organization export and release require adopted portability classification and current content authority', fr: 'L’exportation et la remise exigent une classification de portabilité adoptée et une autorité actuelle sur le contenu' },
  row_visibility_bounded_by_tenant_rls: { en: 'Row coverage is limited by tenant access policies', fr: 'Les règles d’accès limitent la couverture des lignes' },
  unreadable_relations: { en: 'Unreadable relations', fr: 'Relations illisibles' },
  failed_relations: { en: 'Relations that failed to export', fr: 'Relations non exportées en raison d’une erreur' },
  unattributed_relations: { en: 'Relations not attributable to the organization', fr: 'Relations non attribuables à l’organisation' },
  attachment_failures: { en: 'Unavailable attachments', fr: 'Pièces jointes indisponibles' },
  complete_organization_export_unverified: { en: 'Complete organization export unverified', fr: 'Exportation complète de l’organisation non vérifiée' },
  organization_access_coverage_unverified: { en: 'Organization access coverage unverified', fr: 'Couverture des accès à l’organisation non vérifiée' },
  governed_obligations_unverified: { en: 'Governed obligations unverified', fr: 'Obligations régies non vérifiées' },
  inbound_sources: { en: 'Inbound sources', fr: 'Sources entrantes' },
  inbound_credentials: { en: 'Inbound credentials', fr: 'Identifiants des sources entrantes' },
  integration_api_keys: { en: 'Integration API keys', fr: 'Clés API des intégrations' },
  credential_bindings: { en: 'Credential bindings', fr: 'Liaisons des identifiants' },
  scim_configurations: { en: 'SCIM configurations', fr: 'Configurations SCIM' },
  support_grants: { en: 'Support grants', fr: 'Autorisations de soutien' },
  auth_memberships: { en: 'Organization memberships', fr: 'Adhésions à l’organisation' },
  auth_organization_sessions: { en: 'Organization session access', fr: 'Accès des sessions à l’organisation' },
  integration_webhooks: { en: 'Integration webhooks', fr: 'Rappels Web des intégrations' },
  api_access_tokens: { en: 'API access tokens', fr: 'Jetons d’accès API' },
  document_access_grants: { en: 'Document access grants', fr: 'Autorisations d’accès aux documents' },
  external_document_access_grants: { en: 'External document access', fr: 'Accès externes aux documents' },
  external_matter_access_grants: { en: 'External matter access', fr: 'Accès externes aux dossiers' },
  sso_sessions: { en: 'Single sign-on access', fr: 'Accès par authentification unique' },
  legal_hold: { en: 'Legal hold', fr: 'Blocage juridique' },
  retention: { en: 'Record retention', fr: 'Conservation des dossiers' },
  privacy_notice: { en: 'Privacy notification', fr: 'Avis de confidentialité' },
  disposition: { en: 'Record disposition', fr: 'Disposition des dossiers' },
  decision_proof: { en: 'Decision evidence', fr: 'Preuve de décision' },
  contractual_continuity: { en: 'Contractual continuity', fr: 'Continuité contractuelle' },
}

const endpoint = '/api/admin/tenant-exit/programmes'

async function fetchProgrammeData<S extends z.ZodType>(path: string, schema: S, signal: AbortSignal): Promise<z.output<S>> {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', signal })
  if (!response.ok) throw await readApiFailure(response)
  return schema.parse(envelopeData(await response.json()))
}

type Props = { identity: { organizationId: string; userId: string }; locale: 'en' | 'fr' }

export function ProgrammeReviewPanel({ identity, locale }: Props) {
  const scope = useCanonicalActorScope(identity.organizationId)
  if (scope.organizationId !== identity.organizationId || scope.actorId !== identity.userId) return null
  return <Review key={scope.key} locale={locale} organizationId={identity.organizationId} />
}

function Review({ locale, organizationId }: Pick<Props, 'locale'> & { organizationId: string }) {
  const t = COPY[locale]
  const [rows, setRows] = useState<z.output<typeof programmes>['programmes'] | null>(null)
  const [selected, setSelected] = useState<z.output<typeof detail> | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function read(id?: string) {
    request.current?.abort()
    const next = new AbortController()
    request.current = next
    setError('')
    setSelected(null)
    if (!id) setRows(null)
    setBusy(true)
    try {
      if (id) {
        const record = await fetchProgrammeData(`${endpoint}/${id}`, detail, next.signal)
        if (record.programme.id !== id) throw new Error('PROGRAMME_VERIFICATION_SUBJECT_CHANGED')
        if (record.verification.closurePlan?.state === 'adopted' && record.verification.closurePlan.organizationId !== organizationId)
          throw new Error('CLOSURE_PLAN_ORGANIZATION_CHANGED')
        if (!next.signal.aborted) setSelected(record)
      } else {
        const result = await fetchProgrammeData(endpoint, programmes, next.signal)
        if (!next.signal.aborted) setRows(result.programmes)
      }
    } catch (problem) {
      if (!next.signal.aborted) setError(userFailureText(problem, t.failed, locale))
    } finally {
      if (!next.signal.aborted) setBusy(false)
    }
  }

  async function capture(id: string, institution = false) {
    request.current?.abort()
    const next = new AbortController(); request.current = next
    setBusy(true); setError(''); setSelected(null)
    try {
      const response = await fetch(`${endpoint}/${id}`, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: institution ? 'capture_institution' : 'capture_classified', maxParts: 1 }), signal: next.signal })
      if (!response.ok) throw await readApiFailure(response)
      const result = z.object({ programmeId: z.guid(), phase: z.enum(['authorized','exported']), partsPersisted: z.int().positive(),
        expectedParts: z.int().positive().nullable(), finished: z.boolean(), organizationComplete: z.literal(false), institutionalTransferAuthorized: z.literal(false).optional() })
        .refine(r => (r.expectedParts === null ? !r.finished : r.partsPersisted <= r.expectedParts && r.finished === (r.partsPersisted === r.expectedParts)) && (r.phase === 'exported') === r.finished)
        .parse(envelopeData(await response.json()))
      if (result.programmeId !== id) throw Error('CAPTURE_SUBJECT_CHANGED')
      if (!next.signal.aborted) await read(id)
    } catch (problem) {
      if (!next.signal.aborted) setError(userFailureText(problem, t.failed, locale))
    } finally { if (!next.signal.aborted) setBusy(false) }
  }

  const label = (code: string) => KNOWN_DETAILS[code]?.[locale] ?? code
  const proofInventory = selected?.verification.decisionProofs
  const closurePlan = selected?.verification.closurePlan
  return (
    <section className="space-y-4 rounded border p-4" aria-labelledby="tenant-exit-programme-review">
      <h2 id="tenant-exit-programme-review" className="text-lg font-semibold">{t.heading}</h2>
      <p>{t.boundary}</p>
      <Button type="button" onClick={() => void read()} disabled={busy}>{t.load}</Button>
      {busy && <p role="status">{t.loading}</p>}
      {error && <p role="alert">{error}</p>}
      {rows?.length === 0 && <p>{t.none}</p>}
      {!!rows?.length && <ul className="space-y-2">
        {rows.map((row) => <li key={row.id} className="space-y-1 break-words border-b pb-2">
          <p>{row.reason} · {t.phase[row.phase]}</p>
          <p>{t.effective}: {new Date(row.effective_at).toLocaleString(locale)}</p>
          <Button type="button" onClick={() => void read(row.id)} disabled={busy} aria-label={`${t.verify}: ${row.reason}`}>{t.verify}</Button>
        </li>)}
      </ul>}
      {selected && <div className="space-y-2 break-words">
        <h3 className="font-semibold">{t.detail}: {selected.programme.reason}</h3>
        <InstitutionWorkbench key={selected.programme.id} programmeId={selected.programme.id} organizationId={organizationId} locale={locale}/>
        <p>{t.holds}: {selected.verification.liveHolds}</p>
        {selected.programme.phase === 'authorized' && <div className="space-y-2">
          <p>{t.captureBoundary}</p>
          <Button type="button" onClick={() => void capture(selected.programme.id)} disabled={busy}>{t.capture}</Button>
          <p>{t.institutionCaptureBoundary}</p>
          <Button type="button" onClick={() => void capture(selected.programme.id, true)} disabled={busy}>{t.captureInstitution}</Button>
        </div>}
        {selected.verification.export ? <>
          <p>{t.parts}: {selected.verification.export.partsVerified}/{selected.verification.export.parts}</p>
          <p>{selected.verification.export.contentBound ? t.contentVerified : t.contentUnverified}</p>
          <p>{selected.verification.export.receiptBound ? t.receiptVerified : t.receiptUnverified}</p>
        </> : <p>{t.noExport}</p>}
        {!!selected.programme.manifest?.gaps.length && <>
          <h4 className="font-medium">{t.gaps}</h4>
          <ul>{selected.programme.manifest.gaps.map((gap) => <li key={gap}>{label(gap)}</li>)}</ul>
        </>}
        <h4 className="font-medium">{t.blockers}</h4>
        <ul>{selected.verification.revocationBlockers.map((blocker) => <li key={blocker}>{label(blocker)}</li>)}</ul>
        <h4 className="font-medium">{t.proofInventory}</h4>
        {proofInventory?.state === 'observed' ? <>
          <dl>
            <div className="flex flex-wrap gap-1"><dt>{t.proofPending}:</dt><dd>{proofInventory.registeredPending}</dd></div>
            <div className="flex flex-wrap gap-1"><dt>{t.proofProcessing}:</dt><dd>{proofInventory.registeredProcessing}</dd></div>
            <div className="flex flex-wrap gap-1"><dt>{t.proofQuarantined}:</dt><dd>{proofInventory.registeredQuarantined}</dd></div>
            <div className="flex flex-wrap gap-1"><dt>{t.proofLegacy}:</dt><dd>{proofInventory.legacyReferences}</dd></div>
          </dl>
          <p>{t.proofBoundary}</p>
        </> : <p>{t.proofUnavailable}</p>}
        <h4 className="font-medium">{t.access}</h4>
        <dl>{Object.entries(selected.verification.residualTenantPlaneAccess).map(([key, count]) =>
          <div className="flex flex-wrap gap-1" key={key}><dt>{label(key)}:</dt><dd>{count}</dd></div>)}</dl>
        <h4 className="font-medium">{t.closure}</h4>
        {closurePlan?.state === 'adopted' ? <>
          <p>{t.closureAdopted}</p>
          <p>{t.closureBoundary}</p>
          <h5>{t.plannedAccess}</h5>
          <dl>{closurePlan.plannedAccessSurfaces.map(({ surface, handling }) =>
            <div className="flex flex-wrap gap-1" key={surface}><dt>{label(surface)}:</dt><dd>{t.handling[handling]}</dd></div>)}</dl>
          <h5>{t.residuals}</h5>
          {closurePlan.residualObligations.length ? <ul>{closurePlan.residualObligations.map(obligation =>
            <li key={obligation.obligationId} className="space-y-1">
              <p>{label(obligation.kind)} · {t.handling[obligation.handling]}</p>
              <p>{t.owner}: {obligation.responsiblePrincipalId}</p>
              <p>{t.reviewAt}: {new Date(obligation.reviewAt).toLocaleString(locale)}</p>
            </li>)}</ul> : <p>{t.noResiduals}</p>}
        </> : <p>{t.closureUnavailable}</p>}
      </div>}
    </section>
  )
}
