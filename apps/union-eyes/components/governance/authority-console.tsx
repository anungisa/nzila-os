'use client'
/**
 * Governance authority console: the caller's own instruments, the approval queue, the organization's issuance rules,
 * mandate issuance, delegation, recusal, office succession, trusteeship, versioned policies and interpretations, and
 * steward appointment. Every action goes through the existing kernel-decided routes and is read back from the server;
 * the screen never decides authority, it shows what the kernel answered.
 */
import { useLocale } from 'next-intl'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { z } from 'zod'
import { institutionalInterventionSchema, interventionInstrumentKey } from '@/lib/governance/institutional-intervention-contract'
import { institutionalRestorationReceiptSchema, RESTORATION_RECEIPT_PREFIX } from '@/lib/governance/institutional-restoration-contract'
import { useOrganizationId } from '@/lib/hooks/use-organization'
import { useCanonicalActorScope } from '@/lib/hooks/use-canonical-actor-scope'
import { failureLanguage, ScreenFailure, userFailureText } from '@/lib/client/api-envelope'
import {
  ApprovalView,
  AuthorityRequestError,
  CAPACITIES,
  INSTRUMENT_KINDS,
  InstrumentHistoryView,
  InstrumentView,
  MANDATE_KINDS,
  RECUSAL_RESOURCE_TYPES,
  RESOURCE_TYPES,
  RULE_DOMAINS,
  RULE_OPERATIONS,
  RecusalView,
  RuleView,
  STEWARD_TYPES,
  StewardDirectoryView,
  TrusteeshipView,
  Written,
  WrittenIds,
  DormantAuthorityView,
  authorityRequest,
  canonicalJson,
  sameMembers,
  field,
  instant,
  list,
  optionalField,
  post,
  readPreparedMandates,
  writePreparedMandates,
  type ApprovalDisplay,
  type DormantAuthorityDisplay,
  type InstrumentDisplay,
  type InstrumentHistoryDisplay,
  type PreparedMandate,
  type RecusalDisplay,
  type RuleDisplay,
  type StewardDisplay,
  type TrusteeshipDisplay,
} from '@/lib/governance/authority-client'
import { Action, Area, Check, Field, Form, Select, useProcedureWords } from '@/components/procedure/controls'
import { MemberAccount } from '@/components/procedure/member-account'
import { BranchReportingPanel } from '@/components/governance/branch-reporting-panel'
import { RightsPolicyEditor } from '@/components/governance/rights-policy-editor'
import { privateAuthorTransitionSchema } from '@/lib/governance/private-author-transition-contract'
import { rightsPolicySchema, RIGHTS_POLICY_KEY } from '@/lib/membership/lifecycle/rights-policy'
import { authorityWords } from '@/lib/governance/authority-words'

interface Props {
  organizationId: string
  userId: string
}

export function AuthorityConsole(props: Props) {
  const live = useOrganizationId()
  const scope = useCanonicalActorScope(props.organizationId)
  const t = useProcedureWords()
  if (live === props.organizationId && (!scope.actorId || scope.actorId !== props.userId)) return null
  return live !== props.organizationId ? (
    <p role="alert">{t('The organization changed. Reload before continuing.', 'L’organisation a changé. Rechargez avant de continuer.')}</p>
  ) : (
    <Workspace key={`${scope.key}:${props.userId}`} {...props} />
  )
}

interface Register {
  instruments: InstrumentDisplay[]
  approvals: ApprovalDisplay[]
  rules: RuleDisplay[]
  recusals: RecusalDisplay[]
  trusteeships: TrusteeshipDisplay[]
  stewards: StewardDisplay[] | null
}

function useOperation() {
  const t = useProcedureWords()
  const locale = useLocale()
  const current = useRef<AbortController | null>(null)
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const [requiresReload, setRequiresReload] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => () => current.current?.abort(), [])
  async function run(task: (signal: AbortSignal, accepted: () => void) => Promise<void | string>, readOnly = false) {
    if (running.current || (requiresReload && !readOnly)) return
    const controller = new AbortController()
    current.current = controller
    running.current = true
    setBusy(true)
    setError(null)
    setNotice(null)
    let written = false
    try {
      const readbackNotice = await task(controller.signal, () => {
        written = true
      })
      if (!controller.signal.aborted) {
        if (readOnly) setRequiresReload(false)
        setNotice(readbackNotice ?? (readOnly
          ? t('Records reloaded from the server.', 'Données rechargées depuis le serveur.')
          : t('Saved and read back from the server.', 'Enregistré et relu depuis le serveur.')))
      }
    } catch (problem) {
      if (controller.signal.aborted) return
      // Refused before anything was written: the reader can correct the form.
      const heldAlready = !written && problem instanceof AuthorityRequestError && problem.code === 'INSTRUMENT_ALREADY_HELD'
      const uncertain = !heldAlready && (written || (problem instanceof AuthorityRequestError && problem.requiresReload))
      if (uncertain) setRequiresReload(true)
      const code = problem instanceof AuthorityRequestError && problem.code ? ` (${problem.code})` : ''
      setError(uncertain
        ? t('The change could not be fully confirmed. Reload and review the register before another change.', 'La modification n’a pas pu être entièrement confirmée. Rechargez et vérifiez le registre avant une autre modification.') + code
        : heldAlready
          ? t('This person already holds a live mandate of this kind under the same instrument text. After the instrument, add “; ” and the decision that grants this one. Nothing was submitted.', 'Cette personne détient déjà un mandat en vigueur de ce type sous le même texte d’instrument. Après l’instrument, ajoutez « ; » et la décision qui accorde celui-ci. Rien n’a été soumis.')
        : problem instanceof z.ZodError
          ? t('Check the required fields. No change was submitted.', 'Vérifiez les champs requis. Aucune modification n’a été soumise.')
          : userFailureText(problem, t('The request was refused.', 'La demande a été refusée.'), failureLanguage(locale)) + code)
    } finally {
      running.current = false
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  return {
    busy,
    requiresReload,
    run,
    feedback: (
      <div aria-live="polite">
        {notice && <p role="status" className="text-sm">{notice}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
    ),
  }
}

const Section = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
  <section aria-labelledby={id} className="space-y-3 rounded border p-4">
    <h2 id={id} className="text-lg font-semibold">{title}</h2>
    {children}
  </section>
)
const useHuman = () => {
  const french = useLocale().startsWith('fr')
  return (value: string) => authorityWords(value, french)
}
const inLocale = (locale: string) => (value: string | null) => (value ? new Date(value).toLocaleString(locale) : '—')
const ParentProposal = z.object({
  id: z.guid(),
  contentSha256: z.string().regex(/^[a-f0-9]{64}$/),
  approvalRequestId: z.guid().nullable(),
  approvalStatus: z.enum(['open', 'satisfied', 'rejected', 'withdrawn', 'reconciliation_required']),
  proposalStatus: z.enum(['current', 'expired', 'closed', 'reconciliation_required']),
  acceptance: z.object({ id: z.guid(), acceptedAt: z.iso.datetime() }).nullable(),
  intervention: z.object({ state: z.enum(['blocked', 'parent_scope_recorded']), reason: z.string().nullable(), governingVersionId: z.guid().nullable(), constituentAuthorityIssued: z.literal(false), providerVerification: z.literal('not_established') }).nullable().optional(),
  canAccept: z.boolean(),
  grantsAuthority: z.literal(false),
  content: z.object({
    sourceInstrument: z.string(), trusteeUserId: z.string(), effectiveAt: z.iso.datetime(), expiresAt: z.iso.datetime(),
    reason: z.string(), requestedPowers: z.array(z.enum(['review_governance_recovery', 'coordinate_governance_restoration'])),
    evidenceReferences: z.array(z.object({ documentId: z.guid(), sha256: z.string().regex(/^[a-f0-9]{64}$/) })),
  }).nullable(),
})

const PrivateAuthorVersion = z.object({id:z.guid(),contentSha256:z.string().regex(/^[a-f0-9]{64}$/),content:privateAuthorTransitionSchema})
const PrivateAuthorView = z.object({transitionKey:z.string(),current:PrivateAuthorVersion.nullable(),pending:z.array(PrivateAuthorVersion),acceptance:z.object({id:z.guid(),acceptedAt:z.iso.datetime(),newAuthorId:z.string()}).nullable(),grantsAuthority:z.literal(false)})
function Workspace({ organizationId, userId }: Props) {
  const t = useProcedureWords()
  const locale = useLocale()
  const when = inLocale(locale)
  const human = useHuman()
  const op = useOperation()
  const [register, setRegister] = useState<Register | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [prepared, setPrepared] = useState<PreparedMandate[]>([])
  const [history, setHistory] = useState<InstrumentHistoryDisplay | null>(null)
  const [parentProposals, setParentProposals] = useState<{ constituentId: string; rows: z.infer<typeof ParentProposal>[] } | null>(null)
  const [transitionReceipt,setTransitionReceipt]=useState<z.infer<typeof institutionalRestorationReceiptSchema>|null>(null)
  const [authorHandover,setAuthorHandover]=useState<{key:string;view:z.infer<typeof PrivateAuthorView>}|null>(null)
  const parentOperation = useRef<{ input: string; id: string } | null>(null)

  const load = useCallback(async (signal: AbortSignal): Promise<Register> => {
    const [instruments, approvals, rules, recusals, trusteeships] = await Promise.all([
      authorityRequest('/api/governance/authority/mandates', z.array(InstrumentView), signal),
      authorityRequest('/api/governance/authority/approvals', z.array(ApprovalView), signal),
      authorityRequest('/api/governance/authority/rules', z.array(RuleView), signal),
      authorityRequest('/api/governance/authority/recusals', z.array(RecusalView), signal),
      authorityRequest('/api/governance/trusteeships', z.array(TrusteeshipView), signal),
    ])
    // The steward directory answers in the framework envelope; a reader without it still sees everything else.
    const stewards = await authorityRequest('/api/stewards?limit=100', StewardDirectoryView, signal)
      .then((directory) => directory.data)
      .catch(() => null)
    const next = { instruments, approvals, rules, recusals, trusteeships, stewards }
    if (!signal.aborted) {
      setRegister(next)
      setLoadError(null)
    }
    return next
  }, [])

  useEffect(() => {
    setPrepared(readPreparedMandates(organizationId, userId))
    const controller = new AbortController()
    load(controller.signal).catch((problem) => {
      if (!controller.signal.aborted)
        setLoadError(userFailureText(problem, t('The governance register could not be read.', 'Impossible de lire le registre de gouvernance.'), failureLanguage(locale)))
    })
    return () => controller.abort()
  }, [load, organizationId, userId, t, locale])

  /** One write, then an independent read of the register that must show the expected state. */
  function write(url: string, body: unknown, confirm: (r: Register, answer: WrittenIds) => boolean) {
    void op.run(async (signal, accepted) => {
      const answer = await authorityRequest(url, WrittenIds, signal, post(body))
      accepted()
      const next = await load(signal)
      if (!confirm(next, answer)) throw new ScreenFailure(t('The change was not read back from the server.', 'La modification n’a pas été relue depuis le serveur.'))
    })
  }
  const reload = () => void op.run(async (signal) => void (await load(signal)), true)
  const parentProposalPath = (rawId: string) => {
    const constituentId = z.guid().parse(rawId).toLowerCase()
    return { constituentId, url: `/api/governance/parent-trusteeships/${constituentId}` }
  }
  async function readParentProposals(constituentId: string, url: string, signal: AbortSignal) {
    const rows = await authorityRequest(url, z.array(ParentProposal), signal)
    signal.throwIfAborted()
    setParentProposals({ constituentId, rows })
    return rows
  }

  if (loadError) return <p role="alert">{loadError}</p>
  if (!register) return <p role="status">{t('Loading the governance register…', 'Chargement du registre de gouvernance…')}</p>
  const busy = op.busy || op.requiresReload
  const mandateStatus = (r: Register, id: string) => r.instruments.find((x) => x.id === id)?.status

  function savePrepared(next: PreparedMandate[]) {
    setPrepared(next)
    writePreparedMandates(organizationId, userId, next)
  }

  function mandateFields(form: FormData): PreparedMandate['fields'] {
    const unitIds = list(field(form, 'unitIds'))
    const resourceIds = field(form, 'resourceIds').split(/[\s,]+/).filter(Boolean)
    if (resourceIds.some((id) => !z.guid().safeParse(id).success))
      throw new ScreenFailure(t('A case reference is not valid. Nothing was sent.', 'Une référence de dossier n’est pas valide. Rien n’a été envoyé.'))
    return {
      holderUserId: field(form, 'holderUserId'),
      kind: z.enum(MANDATE_KINDS).parse(field(form, 'kind')),
      powers: z.array(z.string().min(1)).min(1).parse(list(field(form, 'powers'))),
      ...(unitIds.length || resourceIds.length ? { scope: { ...(unitIds.length ? { unitIds } : {}), ...(resourceIds.length ? { resourceIds } : {}) } } : {}),
      sourceInstrument: optionalField(form, 'sourceInstrument'),
      justification: optionalField(form, 'justification'),
      effectiveAt: instant(field(form, 'effectiveAt')),
      expiresAt: instant(field(form, 'expiresAt')),
    }
  }

  const rightsPolicy = history?.kind === 'policy' && history.key === RIGHTS_POLICY_KEY
  const latestVersion = history?.versions.reduce<InstrumentHistoryDisplay['versions'][number] | null>((a, v) => (!a || v.version > a.version ? v : a), null) ?? null
  const mandateLabel = (id: string) => {
    const m = register.instruments.find((x) => x.id === id)
    return m ? `${human(m.kind)} · ${m.holderUserId}` : id
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Action onClick={reload} disabled={op.busy}>{t('Reload register', 'Recharger le registre')}</Action>
        {op.feedback}
      </div>

      <Section id="authority-instruments" title={t('My mandates and delegations', 'Mes mandats et délégations')}>
        {register.instruments.length === 0 ? (
          <p className="text-sm">{t('You hold and have issued no instruments.', 'Vous ne détenez et n’avez émis aucun instrument.')}</p>
        ) : (
          <table className="w-full text-sm">
            <caption className="sr-only">{t('Instruments', 'Instruments')}</caption>
            <thead><tr>
              <th scope="col">{t('Instrument', 'Instrument')}</th><th scope="col">{t('Role', 'Rôle')}</th>
              <th scope="col">{t('Powers', 'Pouvoirs')}</th><th scope="col">{t('Status', 'Statut')}</th>
              <th scope="col">{t('Kernel verdict now', 'Verdict actuel du noyau')}</th><th scope="col">{t('Expires', 'Expire')}</th>
              <th scope="col">{t('Actions', 'Actions')}</th>
            </tr></thead>
            <tbody>
              {register.instruments.map((x) => (
                <tr key={`${x.instrumentType}:${x.id}`}>
                  <td>{human(x.kind)}</td>
                  <td>{x.role === 'holder' ? t('Holder', 'Titulaire') : t('Issuer', 'Émetteur')} · {x.role === 'holder' ? x.issuerUserId : x.holderUserId}</td>
                  <td>{x.powers.map(human).join(', ')}</td>
                  <td>{human(x.status)}</td>
                  <td>{x.effective ? t('In force', 'En vigueur') : `${t('Not in force', 'Pas en vigueur')}: ${x.reasons.map(human).join(', ')}`}</td>
                  <td>{when(x.expiresAt)}</td>
                  <td className="space-x-2">
                    {x.role === 'holder' && x.status === 'active' && !x.effective && (
                      <Action disabled={busy} onClick={() => write(`/api/governance/authority/${x.instrumentType === 'mandate' ? 'mandates' : 'delegations'}/${x.id}/accept`, {}, (r) => r.instruments.some((y) => y.id === x.id && !y.reasons.includes('NOT_ACCEPTED')))}>
                        {t('Accept', 'Accepter')}
                      </Action>
                    )}
                    {x.instrumentType === 'mandate' && x.status === 'active' && x.role === 'issuer' && (
                      <Action disabled={busy} onClick={() => write(`/api/governance/authority/mandates/${x.id}/state`, { change: 'suspend' }, (r) => mandateStatus(r, x.id) === 'suspended')}>
                        {t('Suspend', 'Suspendre')}
                      </Action>
                    )}
                    {x.instrumentType === 'mandate' && x.status === 'suspended' && x.role === 'issuer' && (
                      <Action disabled={busy} onClick={() => write(`/api/governance/authority/mandates/${x.id}/state`, { change: 'resume' }, (r) => mandateStatus(r, x.id) === 'active')}>
                        {t('Resume', 'Rétablir')}
                      </Action>
                    )}
                    {x.instrumentType === 'mandate' && x.status !== 'revoked' && (
                      <Action disabled={busy} onClick={() => write(`/api/governance/authority/mandates/${x.id}/state`, { change: 'revoke' }, (r) => mandateStatus(r, x.id) === 'revoked')}>
                        {x.role === 'holder' ? t('Surrender', 'Renoncer') : t('Revoke', 'Révoquer')}
                      </Action>
                    )}
                    {x.instrumentType === 'delegation' && x.status !== 'revoked' && (
                      <Action disabled={busy} onClick={() => write(`/api/governance/authority/delegations/${x.id}/revoke`, {}, (r) => r.instruments.find((y) => y.id === x.id)?.status === 'revoked')}>
                        {t('Revoke delegation', 'Révoquer la délégation')}
                      </Action>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section id="authority-approvals" title={t('Approval queue', 'File des approbations')}>
        {register.approvals.length === 0 ? (
          <p className="text-sm">{t('No approval request names you or awaits you.', 'Aucune demande d’approbation ne vous vise ou ne vous attend.')}</p>
        ) : (
          <ul className="space-y-3">
            {register.approvals.map((a) => (
              <li key={a.id} className="rounded border p-3 text-sm">
                <p><strong>{human(a.subjectType)}</strong> · {a.subjectId} · {t('risk', 'risque')} {a.riskClass}</p>
                <p>{t('Requested by', 'Demandée par')} {a.proposedBy} · {a.approvals}/{a.requiredApprovals} {t('approvals', 'approbations')} · {a.rejections} {t('rejections', 'refus')} · {human(a.status)}</p>
                <p>{t('Request id', 'Identifiant de la demande')}: <code>{a.id}</code></p>
                {a.mandateTerms && <MandateTerms terms={a.mandateTerms} />}
                {a.mandateTerms === null && <p>{t('The terms of this mandate are not on record, so it cannot be approved. Reject it, and ask for a new request.', 'Les modalités de ce mandat ne sont pas consignées; il ne peut donc pas être approuvé. Refusez la demande et demandez-en une nouvelle.')}</p>}
                {a.myDecision && <p>{t('Your decision', 'Votre décision')}: {human(a.myDecision)}</p>}
                {a.status === 'open' && !a.canDecide && a.relation !== 'proposer' && (
                  <p>{t('The kernel does not let you decide this request now', 'Le noyau ne vous permet pas de trancher cette demande maintenant')}: {a.denialReasons.map(human).join(', ')}</p>
                )}
                {a.status === 'open' && a.canDecide && (
                  <Form busy={busy} onSubmit={(form) => write(`/api/governance/authority/approvals/${a.id}/decisions`, {
                    decision: z.enum(['approved', 'rejected']).parse(field(form, 'decision')),
                    rationale: optionalField(form, 'rationale'),
                  }, (r) => {
                    const after = r.approvals.find((y) => y.id === a.id)
                    // A request that left the caller's queue was decided by this decision; one still listed must show it.
                    return after ? after.myDecision === field(form, 'decision') : true
                  })}>
                    <Select label={t('Decision', 'Décision')} name="decision" required>
                      <option value="approved">{t('Approve', 'Approuver')}</option>
                      <option value="rejected">{t('Reject', 'Refuser')}</option>
                    </Select>
                    <Area label={t('Rationale', 'Motifs')} name="rationale" />
                    <Action type="submit" disabled={busy}>{t('Record decision', 'Consigner la décision')}</Action>
                  </Form>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="authority-rules" title={t('Issuance rules', 'Règles d’attribution')}>
        <p className="text-sm">{t('A rule is drafted inactive and takes effect only after two independent adopters approve it on a real source instrument.', 'Une règle est rédigée inactive et ne prend effet qu’après l’approbation de deux adoptants indépendants sur un instrument source réel.')}</p>
        <Action disabled={busy} onClick={() => write('/api/governance/authority/rules', { templates: 'default' }, (r, answer) => Array.isArray(answer.ruleIds) && answer.ruleIds.length > 0 && answer.ruleIds.every((id) => r.rules.some((x) => x.id === id && x.status === 'draft')))}>
          {t('Draft the default templates', 'Rédiger les modèles par défaut')}
        </Action>
        <table className="w-full text-sm">
          <caption className="sr-only">{t('Issuance rules', 'Règles d’attribution')}</caption>
          <thead><tr>
            <th scope="col">{t('Domain / act', 'Domaine / acte')}</th><th scope="col">{t('Version', 'Version')}</th>
            <th scope="col">{t('Status', 'Statut')}</th><th scope="col">{t('Issuers', 'Émetteurs')}</th>
            <th scope="col">{t('Powers and term', 'Pouvoirs et durée')}</th><th scope="col">{t('Source instrument', 'Instrument source')}</th>
            <th scope="col">{t('Actions', 'Actions')}</th>
          </tr></thead>
          <tbody>
            {register.rules.map((rule) => (
              <tr key={rule.id}>
                <td>{human(rule.domain)} / {human(rule.operation)}</td>
                <td>{rule.version}</td>
                <td>{human(rule.status)}{rule.adoptionStatus ? ` · ${t('adoption', 'adoption')} ${human(rule.adoptionStatus)}` : ''}</td>
                <td>{[...rule.issuerCapacities.map(human), rule.issuerMandateKind ? `${human(rule.issuerMandateKind)} (${human(rule.issuerMandatePower ?? '')})` : ''].filter(Boolean).join(', ')}</td>
                <td>{rule.allowedPowers.map(human).join(', ') || '—'}{rule.maxTermDays ? ` · ${rule.maxTermDays} ${t('days', 'jours')}` : ''}{rule.requiredIndependentApprovals ? ` · ${rule.requiredIndependentApprovals} ${t('approvals', 'approbations')}` : ''}</td>
                <td>{rule.sourceInstrument}</td>
                <td className="space-y-2">
                  {rule.status === 'draft' && !rule.adoptionRequestId && (
                    <Form busy={busy} onSubmit={(form) => write(`/api/governance/authority/rules/${rule.id}/adoption`, {
                      sourceInstrument: field(form, 'sourceInstrument'),
                      namedApproverIds: list(field(form, 'approvers')),
                    }, (r, answer) => r.rules.some((x) => x.id === rule.id && x.status === 'draft' && x.adoptionRequestId !== null && (answer.approvalRequestId === undefined || x.adoptionRequestId === answer.approvalRequestId)))}>
                      <Field label={t('Source instrument', 'Instrument source')} name="sourceInstrument" required />
                      <MemberAccount label={t('Named adopters (two or more)', 'Adoptants nommés (deux ou plus)')} name="approvers" organizationId={organizationId} required multiple />
                      <Action type="submit" disabled={busy}>{t('Request adoption', 'Demander l’adoption')}</Action>
                    </Form>
                  )}
                  {rule.status === 'draft' && rule.adoptionRequestId && rule.adoptionStatus === 'satisfied' && (
                    <Action disabled={busy} onClick={() => write(`/api/governance/authority/rules/${rule.id}/activate`, { approvalRequestId: rule.adoptionRequestId }, (r) => r.rules.some((x) => x.id === rule.id && x.status === 'active'))}>
                      {t('Activate', 'Activer')}
                    </Action>
                  )}
                  {rule.status !== 'retired' && (
                    <Action disabled={busy} onClick={() => write(`/api/governance/authority/rules/${rule.id}/retire`, {}, (r) => r.rules.some((x) => x.id === rule.id && x.status === 'retired'))}>
                      {t('Retire', 'Retirer')}
                    </Action>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <details>
          <summary className="cursor-pointer text-sm font-medium">{t('Draft one rule', 'Rédiger une règle')}</summary>
          <Form busy={busy} onSubmit={(form) => {
            const mandateKind = optionalField(form, 'issuerMandateKind')
            write('/api/governance/authority/rules', {
              domain: z.enum(RULE_DOMAINS).parse(field(form, 'domain')),
              operation: z.enum(RULE_OPERATIONS).parse(field(form, 'operation')),
              issuerCapacities: form.getAll('issuerCapacities').map(String),
              ...(mandateKind ? { issuerMandateKind: mandateKind, issuerMandatePower: field(form, 'issuerMandatePower') } : {}),
              allowedPowers: list(field(form, 'allowedPowers')),
              maxTermDays: field(form, 'maxTermDays') ? Number(field(form, 'maxTermDays')) : null,
              requiresAcceptance: form.has('requiresAcceptance'),
              requiredIndependentApprovals: Number(field(form, 'requiredIndependentApprovals') || '0'),
            }, (r, answer) => Array.isArray(answer.ruleIds) && answer.ruleIds.every((id) => r.rules.some((x) => x.id === id && x.status === 'draft')))
          }}>
            <Select label={t('Domain', 'Domaine')} name="domain" required>{RULE_DOMAINS.map((d) => <option key={d} value={d}>{human(d)}</option>)}</Select>
            <Select label={t('Act', 'Acte')} name="operation" required>{RULE_OPERATIONS.map((d) => <option key={d} value={d}>{human(d)}</option>)}</Select>
            <fieldset className="space-y-1"><legend className="text-sm">{t('Issuer capacities', 'Capacités de l’émetteur')}</legend>
              {CAPACITIES.map((c) => <Check key={c} label={human(c)} name="issuerCapacities" value={c} />)}
            </fieldset>
            <Select label={t('Issuer mandate kind (optional)', 'Type de mandat de l’émetteur (facultatif)')} name="issuerMandateKind">{MANDATE_KINDS.map((d) => <option key={d} value={d}>{human(d)}</option>)}</Select>
            <Field label={t('Issuer mandate power', 'Pouvoir du mandat de l’émetteur')} name="issuerMandatePower" />
            <Field label={t('Allowed powers (comma separated)', 'Pouvoirs permis (séparés par des virgules)')} name="allowedPowers" />
            <Field label={t('Maximum term in days', 'Durée maximale en jours')} name="maxTermDays" type="number" min={1} max={3650} />
            <Field label={t('Independent approvals required', 'Approbations indépendantes requises')} name="requiredIndependentApprovals" type="number" min={0} max={5} value={0} />
            <Check label={t('The holder must accept', 'Le titulaire doit accepter')} name="requiresAcceptance" />
            <Action type="submit" disabled={busy}>{t('Draft rule', 'Rédiger la règle')}</Action>
          </Form>
        </details>
      </Section>

      <Section id="authority-issue" title={t('Issue a mandate', 'Attribuer un mandat')}>
        <p className="text-sm">{t('Issuance is decided by the active rule. When the rule requires independent approval, request it first; the approved request is bound to this exact mandate.', 'L’attribution est tranchée par la règle active. Lorsque la règle exige une approbation indépendante, demandez-la d’abord; la demande approuvée est liée à ce mandat précis.')}</p>
        <Form busy={busy} onSubmit={(form) => {
          let fields: PreparedMandate['fields']
          try {
            fields = mandateFields(form)
          } catch (problem) {
            void op.run(() => Promise.reject(problem))
            return
          }
          if (form.get('mode') === 'approval') {
            const id = crypto.randomUUID()
            void op.run(async (signal, accepted) => {
              const answer = await authorityRequest(`/api/governance/authority/mandates/${id}/approval-request`, z.object({ approvalRequestId: z.string().uuid() }).passthrough(), signal, post({ ...fields, namedApproverIds: list(field(form, 'approvers')) }))
              accepted()
              savePrepared([...prepared, { id, approvalRequestId: answer.approvalRequestId, fields }])
              const next = await load(signal)
              if (!next.approvals.some((a) => a.id === answer.approvalRequestId)) throw new ScreenFailure(t('The approval request was not read back.', 'La demande d’approbation n’a pas été relue.'))
            })
          } else {
            write('/api/governance/authority/mandates', fields, (r, answer) => r.instruments.some((x) => x.id === answer.mandateId && x.holderUserId === fields.holderUserId && x.kind === fields.kind && sameMembers(x.powers, fields.powers)))
          }
        }}>
          <MemberAccount label={t('Holder', 'Titulaire')} name="holderUserId" organizationId={organizationId} required />
          <Select label={t('Kind', 'Type')} name="kind" required>{MANDATE_KINDS.map((d) => <option key={d} value={d}>{human(d)}</option>)}</Select>
          <Field label={t('Powers (comma separated)', 'Pouvoirs (séparés par des virgules)')} name="powers" required />
          <Field label={t('Bargaining unit ids in scope (optional)', 'Unités de négociation visées (facultatif)')} name="unitIds" />
          <Area label={t('Only these cases (case references, one per line; optional)', 'Seulement ces dossiers (références de dossier, une par ligne; facultatif)')} name="resourceIds" />
          <Field label={t('Source instrument', 'Instrument source')} name="sourceInstrument" />
          <p className="text-sm">{t('For a decision on one case, name that case alone and write the instrument exactly as the adopted procedure names it, then “; ” and the decision that grants this mandate. A person holds one live mandate per instrument text.', 'Pour une décision sur un dossier, nommez ce seul dossier et écrivez l’instrument exactement comme la procédure adoptée le nomme, puis « ; » et la décision qui accorde ce mandat. Une personne détient un seul mandat en vigueur par texte d’instrument.')}</p>
          <Area label={t('Justification', 'Justification')} name="justification" />
          <Field label={t('Effective from', 'En vigueur à compter du')} name="effectiveAt" type="datetime-local" required />
          <Field label={t('Expires at', 'Expire le')} name="expiresAt" type="datetime-local" required />
          <MemberAccount label={t('Named approvers for an approval request (optional)', 'Approbateurs nommés pour une demande d’approbation (facultatif)')} name="approvers" organizationId={organizationId} multiple />
          <Select label={t('Action', 'Action')} name="mode" required defaultValue="issue">
            <option value="issue">{t('Issue now', 'Attribuer maintenant')}</option>
            <option value="approval">{t('Request independent approval first', 'Demander d’abord une approbation indépendante')}</option>
          </Select>
          <Action type="submit" disabled={busy}>{t('Submit', 'Soumettre')}</Action>
        </Form>
        {prepared.length > 0 && (
          <ul className="space-y-2 text-sm">
            {prepared.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2">
                <span>{human(p.fields.kind)} → {p.fields.holderUserId} · {t('approval', 'approbation')} <code>{p.approvalRequestId}</code></span>
                <Action disabled={busy} onClick={() => write('/api/governance/authority/mandates', { ...p.fields, id: p.id, approvalRequestId: p.approvalRequestId }, (r) => {
                  const ok = r.instruments.some((x) => x.id === p.id && x.holderUserId === p.fields.holderUserId && x.kind === p.fields.kind && sameMembers(x.powers, p.fields.powers))
                  if (ok) savePrepared(prepared.filter((y) => y.id !== p.id))
                  return ok
                })}>{t('Issue with this approval', 'Attribuer avec cette approbation')}</Action>
                <Action disabled={busy} onClick={() => savePrepared(prepared.filter((y) => y.id !== p.id))}>{t('Forget', 'Oublier')}</Action>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="authority-delegation" title={t('Delegate office actions', 'Déléguer des actes de fonction')}>
        <Form busy={busy} onSubmit={(form) => write('/api/governance/authority/delegations', {
          delegateUserId: field(form, 'delegateUserId'),
          office: field(form, 'office'),
          actions: list(field(form, 'actions')),
          resourceTypes: form.getAll('resourceTypes').map(String),
          effectiveAt: instant(field(form, 'effectiveAt')),
          expiresAt: instant(field(form, 'expiresAt')),
          approvalRequestId: optionalField(form, 'approvalRequestId'),
        }, (r, answer) => r.instruments.some((x) => x.id === answer.delegationId && x.holderUserId === field(form, 'delegateUserId') && sameMembers(x.powers, list(field(form, 'actions')))))}>
          <MemberAccount label={t('Delegate', 'Délégataire')} name="delegateUserId" organizationId={organizationId} required />
          <Field label={t('Office', 'Fonction')} name="office" required />
          <Field label={t('Actions (comma separated, e.g. case:read)', 'Actes (séparés par des virgules, p. ex. case:read)')} name="actions" required />
          <fieldset className="space-y-1"><legend className="text-sm">{t('Resource types', 'Types de ressources')}</legend>
            {RESOURCE_TYPES.map((c) => <Check key={c} label={human(c)} name="resourceTypes" value={c} />)}
          </fieldset>
          <Field label={t('Effective from', 'En vigueur à compter du')} name="effectiveAt" type="datetime-local" required />
          <Field label={t('Expires at', 'Expire le')} name="expiresAt" type="datetime-local" required />
          <ApprovalChoice approvals={register.approvals} />
          <Action type="submit" disabled={busy}>{t('Delegate', 'Déléguer')}</Action>
        </Form>
      </Section>

      <Section id="authority-recusals" title={t('Recusals', 'Récusations')}>
        {register.recusals.length > 0 && (
          <ul className="space-y-2 text-sm">
            {register.recusals.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2">
                <span>{r.own ? t('You', 'Vous') : r.principalUserId} · {human(r.resourceType)} {r.resourceId} · {when(r.declaredAt)}{r.reason ? ` · ${r.reason}` : ''}{r.liftedAt ? ` · ${t('lifted', 'levée')} ${when(r.liftedAt)}` : ''}</span>
                {r.canLift && (
                  <Action disabled={busy} onClick={() => write(`/api/governance/authority/recusals/${r.id}/lift`, {}, (next) => !next.recusals.some((y) => y.id === r.id && !y.liftedAt))}>
                    {t('Lift recusal', 'Lever la récusation')}
                  </Action>
                )}
              </li>
            ))}
          </ul>
        )}
        <Form busy={busy} onSubmit={(form) => write('/api/governance/authority/recusals', {
          resourceType: z.enum(RECUSAL_RESOURCE_TYPES).parse(field(form, 'resourceType')),
          resourceId: field(form, 'resourceId'),
          reason: field(form, 'reason'),
        }, (r, answer) => r.recusals.some((x) => x.id === answer.recusalId))}>
          <Select label={t('Resource type', 'Type de ressource')} name="resourceType" required>{RECUSAL_RESOURCE_TYPES.map((d) => <option key={d} value={d}>{human(d)}</option>)}</Select>
          <Field label={t('Resource id', 'Identifiant de la ressource')} name="resourceId" required />
          <Area label={t('Reason', 'Motif')} name="reason" required />
          <Action type="submit" disabled={busy}>{t('Recuse myself', 'Me récuser')}</Action>
        </Form>
      </Section>

      <Section id="authority-dormant" title={t('Dormant authority before reinstatement', 'Autorité en sommeil avant la réintégration')}>
        <p className="text-sm">{t('A member whose membership ended cannot be reinstated while mandates, delegations or case assignments from before remain. End each one here through its own governed act; authority the institution wants to keep is issued afresh after reinstatement, under the rules then in force.', 'Un membre dont l’adhésion a pris fin ne peut être réintégré tant que des mandats, délégations ou affectations antérieurs subsistent. Mettez fin à chacun ici par son propre acte régi; l’autorité que l’institution souhaite conserver est attribuée de nouveau après la réintégration, selon les règles alors en vigueur.')}</p>
        <DormantAuthority organizationId={organizationId} busy={busy} run={op.run} />
      </Section>

      <Section id="authority-succession" title={t('Office succession', 'Succession à une fonction')}>
        <p className="text-sm">{t('In one transaction the outgoing holder’s office mandates and issued delegations are revoked and the successor’s mandate is issued; if any step is refused, nothing changes.', 'En une seule transaction, les mandats de fonction et les délégations émises du titulaire sortant sont révoqués et le mandat du successeur est attribué; si une étape est refusée, rien ne change.')}</p>
        <Form busy={busy} onSubmit={(form) => write('/api/governance/authority/succession', {
          outgoingUserId: field(form, 'outgoingUserId'),
          vacancyMatterId: optionalField(form, 'vacancyMatterId'),
          incoming: {
            holderUserId: field(form, 'holderUserId'),
            powers: list(field(form, 'powers')),
            sourceInstrument: optionalField(form, 'sourceInstrument'),
            effectiveAt: instant(field(form, 'effectiveAt')),
            expiresAt: instant(field(form, 'expiresAt')),
            approvalRequestId: optionalField(form, 'approvalRequestId'),
          },
        }, (r, answer) => r.instruments.some((x) => x.id === answer.mandateId && x.holderUserId === field(form, 'holderUserId') && sameMembers(x.powers, list(field(form, 'powers')))))}>
          <MemberAccount label={t('Outgoing holder', 'Titulaire sortant')} name="outgoingUserId" organizationId={organizationId} required />
          <MemberAccount label={t('Successor', 'Successeur')} name="holderUserId" organizationId={organizationId} required />
          <VacancyChoice />
          <Field label={t('Powers (comma separated)', 'Pouvoirs (séparés par des virgules)')} name="powers" required />
          <Field label={t('Source instrument', 'Instrument source')} name="sourceInstrument" />
          <Field label={t('Effective from', 'En vigueur à compter du')} name="effectiveAt" type="datetime-local" required />
          <Field label={t('Expires at', 'Expire le')} name="expiresAt" type="datetime-local" required />
          <ApprovalChoice approvals={register.approvals} />
          <Action type="submit" disabled={busy}>{t('Install successor', 'Installer le successeur')}</Action>
        </Form>
      </Section>

      <Section id="authority-target-intervention" title={t('Constituent intervention mandate', 'Mandat d’intervention de l’organisation constituante')}>
        <p className="text-sm">{t('The constituent must independently adopt its exact policy and issuance rule. This action can request only the exact adopted review powers within the current issuance rule; a parent proposal grants no access. The holder must accept before use. Existing mandate actions govern revocation.', 'L’organisation constituante doit adopter indépendamment sa politique exacte et sa règle d’émission. Cette action ne peut demander que les pouvoirs d’examen exacts adoptés dans les limites de la règle d’émission actuelle; une proposition de l’organisation mère ne donne aucun accès. Le titulaire doit accepter avant utilisation. Les actions existantes sur les mandats régissent la révocation.')}</p>
        <Form busy={busy} onSubmit={form => write('/api/governance/institutional-interventions', {
          action: 'request', policyVersionId: field(form, 'policyVersionId'), policyContentSha256: field(form, 'policyContentSha256'),
          namedApproverIds: list(field(form, 'approvers')),
        }, (r, answer) => r.approvals.some(row => row.id === answer.approvalRequestId && row.subjectType === 'issuance:governance_review' && row.subjectId === answer.mandateId && row.proposedBy === userId))}>
          <Field label={t('Adopted policy version ID', 'Identifiant de la version de politique adoptée')} name="policyVersionId" required />
          <Field label={t('Adopted policy content hash', 'Empreinte du contenu de la politique adoptée')} name="policyContentSha256" required />
          <MemberAccount label={t('Independent mandate approvers', 'Approbateurs indépendants du mandat')} name="approvers" organizationId={organizationId} multiple required />
          <Action type="submit" disabled={busy}>{t('Request scoped intervention mandate', 'Demander le mandat d’intervention limité')}</Action>
        </Form>
        <Form busy={busy} onSubmit={form => void op.run(async(signal,accepted)=>{
          const policyVersionId=z.guid().parse(field(form,'policyVersionId'))
          const policyContentSha256=z.string().regex(/^[a-f0-9]{64}$/).parse(field(form,'policyContentSha256'))
          const approvalRequestId=z.guid().parse(field(form,'approvalRequestId'))
          const key=interventionInstrumentKey(organizationId)
          const adopted=await authorityRequest(`/api/governance/instruments/policy/${key}/versions`,InstrumentHistoryView,signal)
          const version=adopted.current
          if(adopted.kind!=='policy'||adopted.key!==key||!version||version.id!==policyVersionId||version.contentSha256!==policyContentSha256)throw new Error('INTERVENTION_TARGET_POLICY_STALE_OR_MISSING')
          const policy=institutionalInterventionSchema.parse(version.content)
          if(policy.constituentOrganizationId!==organizationId||!policy.targetMandate)throw new Error('INTERVENTION_TARGET_SCOPE_REQUIRED')
          const target=policy.targetMandate
          const answer=await authorityRequest('/api/governance/institutional-interventions',WrittenIds,signal,
            post({action:'issue',policyVersionId,policyContentSha256,approvalRequestId}))
          accepted()
          const next=await load(signal)
          if(answer.mandateId!==target.id||!next.instruments.some(row=>row.id===target.id&&row.kind==='governance_review'&&row.role==='issuer'&&
            row.holderUserId===target.trusteeUserId&&sameMembers(row.powers,target.powers)))
            throw new Error('INTERVENTION_MANDATE_NOT_READ_BACK')
        })}>
          <Field label={t('Reviewed policy version ID', 'Identifiant de la version de politique examinée')} name="policyVersionId" required />
          <Field label={t('Reviewed policy content hash', 'Empreinte du contenu de la politique examinée')} name="policyContentSha256" required />
          <Field label={t('Satisfied mandate approval request ID', 'Identifiant de la demande d’approbation du mandat satisfaite')} name="approvalRequestId" required />
          <Action type="submit" disabled={busy}>{t('Issue reviewed intervention mandate', 'Émettre le mandat d’intervention examiné')}</Action>
        </Form>
        <p className="text-sm">{t('A successor requires the prior mandate revoked or expired and an independently adopted transition plan. Restoration records accepted office and closed review facts; every receipt is an observation and grants no authority.', 'Un successeur exige la révocation ou l’expiration du mandat précédent et un plan de transition adopté indépendamment. Le rétablissement consigne les charges acceptées et les examens clos; chaque reçu est une observation et ne confère aucune autorité.')}</p>
        <Form busy={busy} onSubmit={form=>void op.run(async(signal,accepted)=>{
          const reviewId=z.guid().parse(field(form,'reviewId'))
          const evidence=z.string().trim().min(10).max(2000).parse(field(form,'closureEvidence'))
          const closure=z.object({reviewId:z.guid(),status:z.literal('closed'),closedAt:z.iso.datetime({offset:true})})
          const answer=await authorityRequest('/api/governance/institutional-interventions',closure,signal,post({action:'close_review',reviewId,evidence}))
          accepted()
          const current=await authorityRequest(`/api/governance/institutional-interventions?reviewId=${encodeURIComponent(reviewId)}`,closure,signal)
          if(answer.reviewId!==reviewId||current.reviewId!==reviewId||answer.closedAt!==current.closedAt)throw new Error('INTERVENTION_REVIEW_CLOSURE_NOT_READ_BACK')
        })}>
          <p className="text-sm">{t('Close a review only under your current personal enforcement mandate. Restoration remains blocked until every required review and office disposition is reconciled.', 'Clôturez un examen uniquement en vertu de votre mandat personnel d’exécution actuel. Le rétablissement reste bloqué jusqu’au rapprochement de tous les examens requis et du sort de chaque mandat de fonction.')}</p>
          <Field label={t('Review ID to close', 'Identifiant de l’examen à clôturer')} name="reviewId" required />
          <Area label={t('Review closure evidence', 'Preuve de clôture de l’examen')} name="closureEvidence" required />
          <Action type="submit" disabled={busy}>{t('Close and verify intervention review', 'Clôturer et vérifier l’examen d’intervention')}</Action>
        </Form>
        <Form busy={busy} onSubmit={form=>void op.run(async(signal,accepted)=>{
          setTransitionReceipt(null)
          const transitionVersionId=z.guid().parse(field(form,'transitionVersionId'))
          const transitionContentSha256=z.string().regex(/^[a-f0-9]{64}$/).parse(field(form,'transitionContentSha256'))
          const answer=await authorityRequest('/api/governance/institutional-interventions',z.object({receiptId:z.guid(),receiptKey:z.string(),grantsAuthority:z.literal(false)}),signal,
            post({action:'record_transition',transitionVersionId,transitionContentSha256}))
          accepted()
          if(!answer.receiptKey.startsWith(RESTORATION_RECEIPT_PREFIX))throw new Error('TRANSITION_RECEIPT_KEY_INVALID')
          const history=await authorityRequest(`/api/governance/instruments/policy/${encodeURIComponent(answer.receiptKey)}/versions`,InstrumentHistoryView,signal)
          const row=history.versions.find(v=>v.id===answer.receiptId)
          const receipt=institutionalRestorationReceiptSchema.parse(row?.content)
          if(!row||row.authoredBy!==userId||row.approvalRequestId!==null||row.approvedAt!==null||row.approvedBy!==null||answer.receiptKey!==`${RESTORATION_RECEIPT_PREFIX}${receipt.predecessorMandateId}`||receipt.organizationId!==organizationId||receipt.recorderUserId!==userId||
            receipt.transitionVersionId!==transitionVersionId||receipt.transitionContentSha256!==transitionContentSha256)throw new Error('TRANSITION_RECEIPT_NOT_READ_BACK')
          signal.throwIfAborted()
          setTransitionReceipt(receipt)
        })}>
          <Field label={t('Adopted transition plan version ID', 'Identifiant de la version du plan de transition adopté')} name="transitionVersionId" required />
          <Field label={t('Adopted transition plan content hash', 'Empreinte du contenu du plan de transition adopté')} name="transitionContentSha256" required />
          <Action type="submit" disabled={busy}>{t('Verify and record restoration or succession', 'Vérifier et consigner le rétablissement ou la succession')}</Action>
        </Form>
        {transitionReceipt&&<p role="status">{t('Transition observation read back; no authority granted.', 'Observation de transition relue; aucune autorité conférée.')} {when(transitionReceipt.observedAt)}</p>}
      </Section>

      <Section id="authority-parent-trusteeships" title={t('Parent trusteeship proposals', 'Propositions de tutelle par l’organisation mère')}>
        <p className="text-sm">{t(
          'This register is for executive review of direct constituent proposals. Proposals, votes and nominee acceptance do not grant constituent access. A new proposal after expiry requires its own review. Evidence references are declarations, not verified attachments.',
          'Ce registre permet à la direction d’examiner les propositions concernant les organisations constituantes directes. Une proposition, un vote ou l’acceptation par la personne proposée ne donne aucun accès à l’organisation constituante. Toute nouvelle proposition après expiration exige son propre examen. Les références des pièces sont déclarées, et non vérifiées.',
        )}</p>
        <Form busy={op.busy} onSubmit={(form) => void op.run(async (signal) => {
          const { constituentId, url } = parentProposalPath(field(form, 'constituentId'))
          setParentProposals(null)
          await readParentProposals(constituentId, url, signal)
        }, true)}>
          <Field label={t('Constituent organization ID to review', 'Identifiant de l’organisation constituante à examiner')} name="constituentId" required />
          <Action type="submit" disabled={op.busy}>{t('Read proposal history', 'Consulter l’historique des propositions')}</Action>
        </Form>
        {parentProposals && <div className="space-y-2 break-words text-sm">
          <p>{t('Constituent organization', 'Organisation constituante')}: {parentProposals.constituentId}</p>
          {parentProposals.rows.length === 0 && <p>{t('No proposals recorded.', 'Aucune proposition enregistrée.')}</p>}
          {parentProposals.rows.map((row) => <div key={row.id} className="rounded border p-3">
            {row.content && <>
              <p>{row.content.sourceInstrument} · {row.content.trusteeUserId}</p>
              <p>{when(row.content.effectiveAt)} → {when(row.content.expiresAt)}</p>
              <p>{t('Reason', 'Motif')}: {row.content.reason}</p>
              <p>{t('Requested powers (no delegation)', 'Pouvoirs demandés (sans délégation)')}: {row.content.requestedPowers.map((power) => power === 'review_governance_recovery'
                ? t('Review governance recovery', 'Examiner le rétablissement de la gouvernance')
                : t('Coordinate governance restoration', 'Coordonner le rétablissement de la gouvernance')).join(', ')}</p>
              <ul aria-label={t('Declared evidence references', 'Références déclarées des pièces justificatives')} className="break-all">
                {row.content.evidenceReferences.map(({ documentId, sha256 }) => <li key={documentId}>{documentId} · SHA-256 {sha256}</li>)}
              </ul>
            </>}
            {row.proposalStatus === 'expired' && <p>{t(
              'Proposal expired; retained for the record. No authority granted.',
              'Proposition expirée; conservée au registre. Aucun pouvoir accordé.',
            )}</p>}
            <p>{{
              open: row.proposalStatus === 'expired' ? t('Review remains open in the historical record', 'L’examen demeure ouvert au registre historique')
                : t('Awaiting independent review', 'En attente d’un examen indépendant'),
              satisfied: t('Independent review requirement met; no authority granted', 'Exigence d’examen indépendant satisfaite; aucun pouvoir accordé'),
              rejected: t('Rejected', 'Rejetée'), withdrawn: t('Withdrawn', 'Retirée'),
              reconciliation_required: t('Proposal records must be reconciled before proceeding', 'Les dossiers de proposition doivent être rapprochés avant de poursuivre'),
            }[row.proposalStatus === 'reconciliation_required' ? row.proposalStatus : row.approvalStatus]}</p>
            {row.acceptance && <p>{t('Nominee accepted; no authority granted', 'La personne proposée a accepté; aucun pouvoir accordé')} · {when(row.acceptance.acceptedAt)}</p>}
            {row.intervention && <p>{row.intervention.state === 'parent_scope_recorded'
              ? t('The adopted parent instrument covers this scope. Constituent admission and source-document verification remain required.', 'L’instrument adopté par l’organisation mère couvre cette portée. L’admission par l’organisation constituante et la vérification des documents sources restent requises.')
              : t('An independently adopted governing instrument covering the exact term, powers and evidence is required before intervention can proceed.', 'Un instrument directeur adopté de façon indépendante couvrant la durée, les pouvoirs et les pièces exacts est requis avant de poursuivre l’intervention.')}</p>}
            {row.proposalStatus === 'current' && row.canAccept && <Action disabled={busy} onClick={() => void op.run(async (signal, accepted) => {
              const { constituentId, url } = parentProposalPath(parentProposals.constituentId)
              const receipt = await authorityRequest(url, z.object({ id: z.guid(), grantsAuthority: z.literal(false) }),
                signal, { ...post({ proposalId: row.id, proposalContentSha256: row.contentSha256 }), method: 'PUT' })
              accepted()
              const rows = await readParentProposals(constituentId, url, signal)
              if (!rows.some((item) => item.id === row.id && item.acceptance?.id === receipt.id)) {
                throw new ScreenFailure(t('The acceptance could not be confirmed.', 'Impossible de confirmer l’acceptation.'))
              }
            })}>{t('Accept this reviewed proposal', 'Accepter cette proposition examinée')}</Action>}
            {row.approvalRequestId && <p>{t('Approval request', 'Demande d’approbation')}: {row.approvalRequestId}</p>}
          </div>)}
        </div>}
        <details>
          <summary className="cursor-pointer text-sm font-medium">{t('Record a parent proposal', 'Enregistrer une proposition de l’organisation mère')}</summary>
          <Form busy={busy} onSubmit={(form) => void op.run(async (signal, accepted) => {
            const { constituentId, url } = parentProposalPath(field(form, 'constituentId'))
            const input = {
              trusteeUserId: field(form, 'trusteeUserId'), sourceInstrument: field(form, 'sourceInstrument'), reason: field(form, 'reason'),
              evidence: [{ documentId: z.guid().parse(field(form, 'documentId')), sha256: z.string().regex(/^[a-f0-9]{64}$/).parse(field(form, 'sha256')) }],
              powers: z.array(z.string()).min(1).parse(form.getAll('powers')),
              effectiveAt: instant(field(form, 'effectiveAt')), expiresAt: instant(field(form, 'expiresAt')),
              namedApproverIds: z.array(z.string()).min(2).parse(list(field(form, 'approvers'))),
            }
            const fingerprint = canonicalJson({ constituentId, input })
            if (parentOperation.current?.input !== fingerprint) parentOperation.current = { input: fingerprint, id: crypto.randomUUID() }
            const result = await authorityRequest(url, z.object({ versionId: z.guid(), contentSha256: z.string().regex(/^[a-f0-9]{64}$/), replayed: z.boolean(), grantsAuthority: z.literal(false) }),
              signal, post({ ...input, operationId: parentOperation.current.id }))
            accepted()
            const rows = await readParentProposals(constituentId, url, signal)
            if (!rows.some((row) => row.id === result.versionId && row.contentSha256 === result.contentSha256 && row.proposalStatus !== 'reconciliation_required')) {
              throw new ScreenFailure(t('The proposal could not be confirmed.', 'Impossible de confirmer la proposition.'))
            }
            await load(signal)
            signal.throwIfAborted()
            parentOperation.current = null
            if (result.replayed) return t('Existing proposal confirmed; no new proposal was created.', 'Proposition existante confirmée; aucune nouvelle proposition n’a été créée.')
          })}>
            <Field name="constituentId" label={t('Direct constituent organization ID', 'Identifiant de l’organisation constituante directe')} required />
            <MemberAccount name="trusteeUserId" label={t('Proposed trustee', 'Mandataire proposé')} organizationId={organizationId} required />
            <MemberAccount name="approvers" label={t('Independent executive reviewers (at least two)', 'Examinateurs indépendants de la direction (au moins deux)')} organizationId={organizationId} multiple required />
            <Field name="sourceInstrument" label={t('Governing instrument reference', 'Référence de l’instrument de gouvernance')} required />
            <Field name="documentId" label={t('Evidence document ID', 'Identifiant de la pièce justificative')} required />
            <Field name="sha256" label={t('Evidence SHA-256', 'Empreinte SHA-256 de la pièce')} required />
            <Area name="reason" label={t('Reason', 'Motif')} required />
            <Field name="effectiveAt" label={t('Effective from', 'En vigueur à compter du')} type="datetime-local" required />
            <Field name="expiresAt" label={t('Expires at', 'Expire le')} type="datetime-local" required />
            <fieldset className="space-y-1">
              <legend className="text-sm">{t('Requested powers (no delegation)', 'Pouvoirs demandés (sans délégation)')}</legend>
              <Check name="powers" value="review_governance_recovery" label={t('Review governance recovery', 'Examiner le rétablissement de la gouvernance')} />
              <Check name="powers" value="coordinate_governance_restoration" label={t('Coordinate governance restoration', 'Coordonner le rétablissement de la gouvernance')} />
            </fieldset>
            <Action type="submit" disabled={busy}>{t('Submit for independent review', 'Soumettre à un examen indépendant')}</Action>
          </Form>
        </details>
      </Section>

      <Section id="authority-trusteeships" title={t('Trusteeships', 'Tutelles')}>
        {register.trusteeships.map((tr) => (
          <div key={tr.id} className="space-y-2 rounded border p-3 text-sm">
            <p><strong>{human(tr.state)}</strong> · {t('trustee', 'tuteur')} {tr.trusteeUserId} · {when(tr.effectiveAt)} → {when(tr.expiresAt)}</p>
            <p>{tr.reason} · {tr.sourceInstrument}</p>
            <p>{t('Suspended mandates', 'Mandats suspendus')}: {tr.suspendedMandateIds.join(', ') || '—'}</p>
            {tr.status === 'pending' && (
              <Action disabled={busy} onClick={() => write(`/api/governance/trusteeships/${tr.id}/activate`, {}, (r) => r.trusteeships.some((x) => x.id === tr.id && x.status === 'active'))}>
                {t('Activate (after approval)', 'Activer (après approbation)')}
              </Action>
            )}
            {tr.status === 'active' && !tr.endRequest && (
              <Form busy={busy} onSubmit={(form) => write(`/api/governance/trusteeships/${tr.id}/end-request`, { namedApproverIds: list(field(form, 'approvers')) }, (r, answer) => r.trusteeships.some((x) => x.id === tr.id && x.status === 'active' && !!x.endRequest && (answer.approvalRequestId === undefined || x.endRequest.id === answer.approvalRequestId)))}>
                <MemberAccount label={t('Named approvers of the end (optional)', 'Approbateurs nommés de la fin (facultatif)')} name="approvers" organizationId={organizationId} multiple />
                <Action type="submit" disabled={busy}>{t('Request end of trusteeship', 'Demander la fin de la tutelle')}</Action>
              </Form>
            )}
            {tr.status === 'active' && tr.endRequest?.status === 'satisfied' && (
              <Form busy={busy} onSubmit={(form) => {
                const restore = tr.suspendedMandateIds.filter((id) => form.get(`disposition.${id}`) === 'restore')
                const revoke = tr.suspendedMandateIds.filter((id) => form.get(`disposition.${id}`) === 'revoke')
                write(`/api/governance/trusteeships/${tr.id}/end`, { approvalRequestId: tr.endRequest!.id, restore, revoke, reason: field(form, 'reason') }, (r) => r.trusteeships.some((x) => x.id === tr.id && x.status === 'ended'))
              }}>
                {tr.suspendedMandateIds.map((id) => (
                  <Select key={id} label={`${t('Disposition of mandate', 'Sort du mandat')} ${mandateLabel(id)}`} name={`disposition.${id}`} required>
                    <option value="restore">{t('Restore', 'Rétablir')}</option>
                    <option value="revoke">{t('Revoke', 'Révoquer')}</option>
                  </Select>
                ))}
                <Area label={t('Reason for ending', 'Motif de la fin')} name="reason" required />
                <Action type="submit" disabled={busy}>{t('End trusteeship', 'Mettre fin à la tutelle')}</Action>
              </Form>
            )}
          </div>
        ))}
        <details>
          <summary className="cursor-pointer text-sm font-medium">{t('Propose a trusteeship', 'Proposer une tutelle')}</summary>
          <Form busy={busy} onSubmit={(form) => {
            const unitIds = list(field(form, 'unitIds'))
            write('/api/governance/trusteeships', {
              trusteeUserId: field(form, 'trusteeUserId'),
              scope: { powers: list(field(form, 'powers')), ...(unitIds.length ? { unitIds } : {}) },
              sourceInstrument: field(form, 'sourceInstrument'),
              reason: field(form, 'reason'),
              effectiveAt: instant(field(form, 'effectiveAt')),
              expiresAt: instant(field(form, 'expiresAt')),
              suspendMandateIds: [...new Set([...form.getAll('suspendMandateIds').map(String), ...list(field(form, 'suspendMandateOther'))])],
              namedApproverIds: list(field(form, 'approvers')),
            }, (r, answer) => r.trusteeships.some((x) => x.id === answer.trusteeshipId && x.status === 'pending' && x.trusteeUserId === field(form, 'trusteeUserId')
              && sameMembers(x.scope.powers, list(field(form, 'powers')))
              && sameMembers(x.suspendedMandateIds, [...new Set([...form.getAll('suspendMandateIds').map(String), ...list(field(form, 'suspendMandateOther'))])])))
          }}>
            <MemberAccount label={t('Trustee', 'Tuteur')} name="trusteeUserId" organizationId={organizationId} required />
            <Field label={t('Powers covered (comma separated)', 'Pouvoirs visés (séparés par des virgules)')} name="powers" required />
            <Field label={t('Bargaining unit ids (optional)', 'Unités de négociation (facultatif)')} name="unitIds" />
            <Field label={t('Source instrument', 'Instrument source')} name="sourceInstrument" required />
            <Area label={t('Reason', 'Motif')} name="reason" required />
            <Field label={t('Effective from', 'En vigueur à compter du')} name="effectiveAt" type="datetime-local" required />
            <Field label={t('Expires at', 'Expire le')} name="expiresAt" type="datetime-local" required />
            <fieldset className="space-y-1"><legend className="text-sm">{t('Mandates to suspend', 'Mandats à suspendre')}</legend>
              {register.instruments.filter((x) => x.instrumentType === 'mandate' && x.status === 'active').map((x) => (
                <Check key={x.id} label={`${human(x.kind)} · ${x.holderUserId} · ${x.powers.map(human).join(', ')}`} name="suspendMandateIds" value={x.id} />
              ))}
            </fieldset>
            <Field label={t('Other mandates to suspend, from the institution’s register (optional)', 'Autres mandats à suspendre, selon le registre de l’institution (facultatif)')} name="suspendMandateOther" />
            <MemberAccount label={t('Named approvers (optional)', 'Approbateurs nommés (facultatif)')} name="approvers" organizationId={organizationId} multiple />
            <Action type="submit" disabled={busy}>{t('Propose', 'Proposer')}</Action>
          </Form>
        </details>
      </Section>

      <Section id="authority-private-authors" title={t('Private policy author transition', 'Transition de l’auteur d’une politique privée')}>
        <p className="text-sm">{t('The current author proposes the exact policy and predecessor. Two independent named reviewers approve through the approval queue, the author adopts that plan, and the nominee personally accepts it. Only the predecessor and explicitly declared history become visible. This grants no operational authority.', 'L’auteur actuel propose la politique et sa version antérieure exactes. Deux réviseurs indépendants nommés approuvent dans la file, l’auteur adopte le plan, puis la personne désignée l’accepte personnellement. Seules la version antérieure et les références historiques déclarées deviennent visibles. Aucune autorité opérationnelle n’est accordée.')}</p>
        <Form busy={op.busy} onSubmit={form=>void op.run(async signal=>{
          const key=field(form,'authorNamespace')
          const view=await authorityRequest(`/api/governance/private-author-transitions?instrumentKey=${encodeURIComponent(key)}`,PrivateAuthorView,signal)
          setAuthorHandover({key,view})
        },true)}>
          <Field label={t('Private policy namespace', 'Espace de noms de la politique privée')} name="authorNamespace" required />
          <Action type="submit" disabled={op.busy}>{t('Read author transition', 'Lire la transition d’auteur')}</Action>
        </Form>
        {history?.kind==='policy'&&!history.key.startsWith('private-author-')&&history.current&&<Form busy={busy} onSubmit={form=>void op.run(async(signal,accepted)=>{
          const predecessor=history.current!
          const answer=await authorityRequest('/api/governance/private-author-transitions',z.object({versionId:z.guid(),contentSha256:z.string()}),signal,post({action:'propose',instrumentKey:history.key,
            predecessorVersionId:predecessor.id,predecessorContentSha256:predecessor.contentSha256,newAuthorId:field(form,'newAuthorId'),namedApproverIds:list(field(form,'transitionApprovers')),
            purpose:field(form,'transitionPurpose'),windowHours:Number(field(form,'transitionHours')),includeVisibleHistory:form.has('includeVisibleHistory')}))
          accepted()
          const view=await authorityRequest(`/api/governance/private-author-transitions?instrumentKey=${encodeURIComponent(history.key)}`,PrivateAuthorView,signal)
          if(!view.pending.some(v=>v.id===answer.versionId&&v.contentSha256===answer.contentSha256))throw Error('PRIVATE_AUTHOR_PROPOSAL_READBACK_FAILED')
          setAuthorHandover({key:history.key,view});await load(signal)
        })}>
          <p>{t('Propose for the open policy', 'Proposer pour la politique ouverte')}: <code>{history.key}</code> · <code>{history.current.id}</code></p>
          <MemberAccount label={t('Incoming author', 'Nouvel auteur')} name="newAuthorId" organizationId={organizationId} required />
          <MemberAccount label={t('Two independent transition reviewers', 'Deux réviseurs indépendants de la transition')} name="transitionApprovers" organizationId={organizationId} multiple required />
          <Area label={t('Author transition purpose', 'Motif de la transition d’auteur')} name="transitionPurpose" required />
          <Field label={t('Acceptance window in hours (1–24)', 'Délai d’acceptation en heures (1–24)')} name="transitionHours" type="number" min={1} max={24} value={24} required />
          <Check label={t('Declare all visible adopted history needed for lineage (maximum 16)', 'Déclarer tout l’historique adopté visible requis pour la filiation (maximum 16)')} name="includeVisibleHistory" value="yes" />
          <Action type="submit" disabled={busy}>{t('Propose author transition', 'Proposer la transition d’auteur')}</Action>
        </Form>}
        {authorHandover&&<div className="space-y-2 text-sm">
          <p><code>{authorHandover.key}</code> · {authorHandover.view.pending.length} {t('pending plans', 'plans en attente')}</p>
          <Action disabled={op.busy} onClick={()=>void op.run(async signal=>setHistory(await authorityRequest(`/api/governance/instruments/policy/${authorHandover.view.transitionKey}/versions`,InstrumentHistoryView,signal)),true)}>{t('Open transition approval history', 'Ouvrir l’historique d’approbation de la transition')}</Action>
          {authorHandover.view.current&&<p>{t('Adopted transition', 'Transition adoptée')}: <code>{authorHandover.view.current.id}</code> → {authorHandover.view.current.content.newAuthorId} · {t('expires', 'expire')} {when(authorHandover.view.current.content.expiresAt)}</p>}
          {authorHandover.view.acceptance?<p>{t('Nominee acceptance read back', 'Acceptation de la personne désignée relue')}: <code>{authorHandover.view.acceptance.id}</code></p>:authorHandover.view.current?.content.newAuthorId===userId&&<Action disabled={busy} onClick={()=>void op.run(async(signal,accepted)=>{
            const current=authorHandover.view.current!
            const answer=await authorityRequest('/api/governance/private-author-transitions',z.object({acceptanceVersionId:z.guid(),transitionVersionId:z.guid(),newAuthorId:z.string(),grantsAuthority:z.literal(false)}),signal,post({action:'accept',instrumentKey:authorHandover.key,transitionVersionId:current.id,transitionContentSha256:current.contentSha256}))
            accepted()
            const view=await authorityRequest(`/api/governance/private-author-transitions?instrumentKey=${encodeURIComponent(authorHandover.key)}`,PrivateAuthorView,signal)
            if(view.current?.id!==current.id||view.acceptance?.id!==answer.acceptanceVersionId||view.acceptance.newAuthorId!==userId)throw Error('PRIVATE_AUTHOR_ACCEPTANCE_READBACK_FAILED')
            setAuthorHandover({key:authorHandover.key,view})
            setHistory(await authorityRequest(`/api/governance/instruments/policy/${encodeURIComponent(authorHandover.key)}/versions`,InstrumentHistoryView,signal))
          })}>{t('Personally accept author transition', 'Accepter personnellement la transition d’auteur')}</Action>}
        </div>}
      </Section>

      <BranchReportingPanel organizationId={organizationId} userId={userId} />

      <Section id="authority-instruments-versions" title={t('Policies and authorized interpretations', 'Politiques et interprétations autorisées')}>
        <p className="text-sm">{t('Versions are append-only. A new version stays pending until its bound approval is satisfied; the earlier approved version remains the one in force and is never rewritten.', 'Les versions s’ajoutent sans jamais être réécrites. Une nouvelle version reste en attente jusqu’à ce que son approbation soit accordée; la version approuvée antérieure demeure en vigueur.')}</p>
        <Form busy={op.busy} onSubmit={(form) => {
          const kind = z.enum(INSTRUMENT_KINDS).parse(field(form, 'kind'))
          const key = field(form, 'key')
          void op.run(async (signal) => {
            setHistory(await authorityRequest(`/api/governance/instruments/${kind}/${encodeURIComponent(key)}/versions`, InstrumentHistoryView, signal))
          }, true)
        }}>
          <Select label={t('Kind', 'Type')} name="kind" required>{INSTRUMENT_KINDS.map((d) => <option key={d} value={d}>{d === 'policy' ? t('Policy', 'Politique') : t('Interpretation', 'Interprétation')}</option>)}</Select>
          <Field label={t('Key (lowercase, e.g. leave-policy)', 'Clé (minuscules, p. ex. leave-policy)')} name="key" required pattern="[a-z0-9][a-z0-9_.\-]{0,99}" />
          <Action type="submit" disabled={op.busy}>{t('Open history', 'Ouvrir l’historique')}</Action>
        </Form>
        {history && (
          <div className="space-y-2 text-sm">
            <p>{t('In force', 'En vigueur')}: {history.current ? `v${history.current.version} · ${when(history.current.approvedAt)}` : t('none approved', 'aucune approuvée')}</p>
            <ol className="list-decimal pl-6">
              {history.versions.map((v) => (
                <li key={v.id}>
                  v{v.version} · {v.approvedAt ? `${t('approved', 'approuvée')} ${when(v.approvedAt)}` : t('pending', 'en attente')} · {v.contentSha256.slice(0, 12)}
                  {!v.approvedAt && history.pending.some((p) => p.id === v.id) && (
                    <Action disabled={busy} onClick={() => void op.run(async (signal, accepted) => {
                      await authorityRequest(`/api/governance/instruments/${history.kind}/${history.key}/versions/${v.id}/approve`, Written, signal, post({}))
                      accepted()
                      const next = await authorityRequest(`/api/governance/instruments/${history.kind}/${history.key}/versions`, InstrumentHistoryView, signal)
                      setHistory(next)
                      if (next.current?.id !== v.id) throw new ScreenFailure(t('The approved version was not read back.', 'La version approuvée n’a pas été relue.'))
                    })}>{t('Put in force (after approval)', 'Mettre en vigueur (après approbation)')}</Action>
                  )}
                </li>
              ))}
            </ol>
            <Form busy={busy} onSubmit={(form) => void op.run(async (signal, accepted) => {
              const raw = z.record(z.string(), z.unknown()).parse(JSON.parse(field(form, 'content') || 'null'))
              const content = rightsPolicy ? rightsPolicySchema.parse(raw) : raw
              const answer = await authorityRequest(`/api/governance/instruments/${history.kind}/${history.key}/versions`, z.object({ versionId: z.string().uuid(), contentSha256: z.string() }).passthrough(), signal, post({
                content, sourceInstrument: optionalField(form, 'sourceInstrument'), namedApproverIds: list(field(form, 'approvers')),
              }))
              accepted()
              const next = await authorityRequest(`/api/governance/instruments/${history.kind}/${history.key}/versions`, InstrumentHistoryView, signal)
              setHistory(next)
              const stored = next.versions.find((v) => v.id === answer.versionId)
              if (!stored || stored.contentSha256 !== answer.contentSha256 || canonicalJson(stored.content) !== canonicalJson(content))
                throw new ScreenFailure(t('The new version was not read back.', 'La nouvelle version n’a pas été relue.'))
            })}>
              {rightsPolicy ? (
                <RightsPolicyEditor key={latestVersion?.id ?? 'new'} initial={latestVersion?.content} />
              ) : (
                <Area key={latestVersion?.id ?? 'new'} label={t('Content (JSON object, starting from the latest version)', 'Contenu (objet JSON, à partir de la dernière version)')} name="content" value={latestVersion ? JSON.stringify(latestVersion.content, null, 2) : ''} required />
              )}
              <Field label={t('Source instrument', 'Instrument source')} name="sourceInstrument" />
              <MemberAccount label={t('Named approvers (optional)', 'Approbateurs nommés (facultatif)')} name="approvers" organizationId={organizationId} multiple />
              <Action type="submit" disabled={busy}>{t('Append version', 'Ajouter une version')}</Action>
            </Form>
          </div>
        )}
      </Section>

      <Section id="authority-stewards" title={t('Steward appointments', 'Nominations de délégués syndicaux')}>
        {register.stewards === null ? (
          <p className="text-sm">{t('The steward directory could not be read.', 'Le répertoire des délégués n’a pas pu être lu.')}</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {register.stewards.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2">
                <span>{s.stewardId} · {human(s.stewardType)} · {human(s.status)} · {s.startDate} → {s.endDate ?? '—'}</span>
                {s.status === 'pending_approval' && (
                  <Action disabled={busy} onClick={() => write(`/api/stewards/${s.id}/activate`, {}, (r) => r.stewards?.some((x) => x.id === s.id && x.status === 'active') ?? false)}>
                    {t('Activate (after approval)', 'Activer (après approbation)')}
                  </Action>
                )}
                {(s.status === 'active' || s.status === 'pending_approval') && (
                  <Form busy={busy} onSubmit={(form) => write(`/api/stewards/${s.id}/end`, { reason: field(form, 'reason') }, (r) => r.stewards?.some((x) => x.id === s.id && x.status !== 'active' && x.status !== 'pending_approval') ?? false)}>
                    <Field label={t('Reason to end', 'Motif de la fin')} name="reason" required />
                    <Action type="submit" disabled={busy}>{t('End appointment', 'Mettre fin à la nomination')}</Action>
                  </Form>
                )}
              </li>
            ))}
          </ul>
        )}
        <details>
          <summary className="cursor-pointer text-sm font-medium">{t('Propose a steward appointment', 'Proposer une nomination')}</summary>
          <Form busy={busy} onSubmit={(form) => write('/api/stewards', {
            stewardUserId: field(form, 'stewardUserId'),
            stewardType: z.enum(STEWARD_TYPES).parse(field(form, 'stewardType')),
            unitId: optionalField(form, 'unitId'),
            area: optionalField(form, 'area'),
            startDate: field(form, 'startDate'),
            endDate: field(form, 'endDate'),
            isInterim: form.has('isInterim'),
            namedApproverIds: list(field(form, 'approvers')),
          }, (r, answer) => r.stewards?.some((x) => x.id === answer.assignmentId && x.stewardId === field(form, 'stewardUserId')) ?? false)}>
            <MemberAccount label={t('Steward', 'Délégué')} name="stewardUserId" organizationId={organizationId} required />
            <Select label={t('Type', 'Type')} name="stewardType" required>{STEWARD_TYPES.map((d) => <option key={d} value={d}>{human(d)}</option>)}</Select>
            <Field label={t('Bargaining unit id (optional)', 'Unité de négociation (facultatif)')} name="unitId" />
            <Field label={t('Area (optional)', 'Secteur (facultatif)')} name="area" />
            <Field label={t('Start date', 'Date de début')} name="startDate" type="date" required />
            <Field label={t('End date', 'Date de fin')} name="endDate" type="date" required />
            <Check label={t('Interim appointment', 'Nomination intérimaire')} name="isInterim" />
            <MemberAccount label={t('Named approvers (optional)', 'Approbateurs nommés (facultatif)')} name="approvers" organizationId={organizationId} multiple />
            <Action type="submit" disabled={busy}>{t('Propose appointment', 'Proposer la nomination')}</Action>
          </Form>
        </details>
      </Section>
    </div>
  )
}

const SCOPE_WORDS: Record<string, readonly [en: string, fr: string]> = {
  unitIds: ['Bargaining units', 'Unités de négociation'], territoryIds: ['Territories', 'Territoires'], resourceIds: ['Only these cases or reviews', 'Seulement ces dossiers ou examens'],
  accountIds: ['Accounts', 'Comptes'], classificationCeiling: ['Highest classification', 'Classification maximale'],
}

/** Everything the approver of a mandate approves. The approval holds for exactly these terms: a mandate issued with any other is refused. */
function MandateTerms({ terms }: { terms: NonNullable<ApprovalDisplay['mandateTerms']> }) {
  const t = useProcedureWords()
  const human = useHuman()
  const locale = useLocale()
  const when = inLocale(locale)
  const rows: Array<[string, string]> = [
    [t('Holder', 'Titulaire'), terms.holderUserId],
    [t('Powers', 'Pouvoirs'), terms.powers.map(human).join(', ')],
    ...Object.entries(terms.scope).map(([key, value]): [string, string] => [t(...(SCOPE_WORDS[key] ?? ['Limited to', 'Limité à'])), typeof value === 'string' ? human(value) : value.join(', ')]),
    ...(Object.keys(terms.scope).length === 0 ? [[t('Scope', 'Portée'), t('The whole organization', 'Toute l’organisation')] as [string, string]] : []),
    ...(terms.monetaryLimitMinor !== null ? [[t('Highest amount', 'Montant maximal'), terms.currency ? new Intl.NumberFormat(locale, { style: 'currency', currency: terms.currency }).format(terms.monetaryLimitMinor / 100) : String(terms.monetaryLimitMinor / 100)] as [string, string]] : []),
    [t('In effect', 'En vigueur'), `${when(terms.effectiveAt)} – ${when(terms.expiresAt)}`],
    [t('Source instrument', 'Instrument source'), terms.sourceInstrument],
    ...(terms.supersedesId ? [[t('Replaces mandate', 'Remplace le mandat'), terms.supersedesId] as [string, string]] : []),
    ...(terms.justification ? [[t('Justification', 'Justification'), terms.justification] as [string, string]] : []),
  ]
  return (
    <dl className="my-2 grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
      {rows.map(([name, value]) => (
        <div key={name} className="contents"><dt className="font-medium">{name}</dt><dd className="break-words">{value}</dd></div>
      ))}
    </dl>
  )
}

/** A satisfied approval the caller proposed; the route checks it is bound to this exact instrument. */
function ApprovalChoice({ approvals }: { approvals: ApprovalDisplay[] }) {
  const t = useProcedureWords()
  const when = inLocale(useLocale())
  const human = useHuman()
  const satisfied = approvals.filter((a) => a.status === 'satisfied' && a.relation === 'proposer')
  return (
    <Select label={t('Approval (when the rule requires one)', 'Approbation (si la règle l’exige)')} name="approvalRequestId">
      <option value="">{t('None', 'Aucune')}</option>
      {satisfied.map((a) => (
        <option key={a.id} value={a.id}>{human(a.subjectType)} · {when(a.createdAt)} · {a.approvals}/{a.requiredApprovals}</option>
      ))}
    </Select>
  )
}

const VacancyMatter = z.object({ id: z.string().uuid(), title: z.string(), closed: z.boolean() })

/** An office nobody currently holds is vacant: the succession then names its declared vacancy, among those the caller is a party to. */
function VacancyChoice() {
  const t = useProcedureWords()
  const [open, setOpen] = useState<z.infer<typeof VacancyMatter>[] | null>(null)
  const [unread, setUnread] = useState(false)
  useEffect(() => {
    const c = new AbortController()
    authorityRequest('/api/governed-matters?matterType=office_vacancy', z.array(VacancyMatter), c.signal)
      .then((matters) => { if (!c.signal.aborted) setOpen(matters.filter((m) => !m.closed)) })
      .catch(() => { if (!c.signal.aborted) setUnread(true) })
    return () => c.abort()
  }, [])
  return (
    <div className="space-y-1">
      <Select label={t('Declared vacancy (required when the office is already vacant)', 'Vacance déclarée (requise si la fonction est déjà vacante)')} name="vacancyMatterId">
        {(open ?? []).map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
      </Select>
      {unread && <p role="alert" className="text-sm text-destructive">{t('The declared vacancies could not be read.', 'Impossible de lire les vacances déclarées.')}</p>}
    </div>
  )
}

function DormantAuthority({ organizationId, busy, run }: {
  organizationId: string
  busy: boolean
  run: (task: (signal: AbortSignal, accepted: () => void) => Promise<void>, readOnly?: boolean) => Promise<void>
}) {
  const t = useProcedureWords()
  const when = inLocale(useLocale())
  const human = useHuman()
  const [view, setView] = useState<DormantAuthorityDisplay | null>(null)
  const read = (principalUserId: string, signal: AbortSignal) =>
    authorityRequest(`/api/governance/authority/dormant?principalUserId=${encodeURIComponent(principalUserId)}`, DormantAuthorityView, signal)

  function end(item: DormantAuthorityDisplay['items'][number], principalUserId: string) {
    const url = item.disposition === 'revoke_mandate'
      ? `/api/governance/authority/mandates/${item.id}/state`
      : `/api/governance/authority/delegations/${item.id}/revoke`
    const before = view?.total ?? null
    void run(async (signal, accepted) => {
      await authorityRequest(url, Written, signal, post(item.disposition === 'revoke_mandate' ? { change: 'revoke' } : {}))
      accepted()
      const next = await read(principalUserId, signal)
      setView(next)
      if (next.items.some((x) => x.id === item.id) || (before !== null && next.total >= before))
        throw new ScreenFailure(t('The ending was not read back from the server.', 'La fin n’a pas été relue depuis le serveur.'))
    })
  }

  return (
    <div className="space-y-3">
      <Form busy={busy} onSubmit={(form) => {
        const principal = field(form, 'principalUserId')
        void run(async (signal) => setView(await read(principal, signal)), true)
      }}>
        <MemberAccount label={t('Member', 'Membre')} name="principalUserId" organizationId={organizationId} required />
        <Action type="submit" disabled={busy}>{t('Show dormant authority', 'Afficher l’autorité en sommeil')}</Action>
      </Form>
      {view && (view.membershipActive ? (
        <p role="status" className="text-sm">{t('This membership is active: its authority is live and judged normally, nothing is dormant.', 'Cette adhésion est active : son autorité est en vigueur et jugée normalement; rien n’est en sommeil.')}</p>
      ) : (
        <div className="space-y-2 text-sm">
          <p role="status">
            {view.total === 0
              ? t('Nothing remains: reinstatement is no longer blocked by dormant authority.', 'Plus rien ne subsiste : la réintégration n’est plus bloquée par une autorité en sommeil.')
              : `${t('Dormant instruments', 'Instruments en sommeil')}: ${view.total}${view.withheld ? ` · ${t('not yours to end', 'qu’il ne vous revient pas de terminer')}: ${view.withheld}` : ''}`}
          </p>
          <ul className="space-y-2">
            {view.items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-2">
                <span>{human(item.instrumentType)} · {human(item.kind)} · {item.role === 'holder' ? t('held', 'détenu') : t('issued', 'émis')} · {item.powers.map(human).join(', ') || '—'} · {t('expires', 'expire')} {when(item.expiresAt)}</span>
                {item.disposition === 'case_access' ? (
                  <a className="underline" href={`/dashboard/grievances/${item.caseId}`}>{t('End through the case’s access or reassignment controls', 'Terminer par les contrôles d’accès ou de réaffectation du dossier')}</a>
                ) : (
                  <Action disabled={busy} onClick={() => end(item, view.principalUserId)}>{item.disposition === 'revoke_mandate' ? t('Revoke mandate', 'Révoquer le mandat') : t('Revoke delegation', 'Révoquer la délégation')}</Action>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}
