'use client'

/**
 * Platform Admin — SAGE K1–K8 operator actions.
 * Fictional/synthetic identifiers only. No CLEAR score fields.
 */
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
interface InstitutionalActionsProps {
  orgId: string
  workspaceId: string
  principalId: string
  clearPillars: readonly string[]
  clearRubricDimensions: readonly string[]
}

const FIELD = 'mt-1 w-full rounded border border-gray-300 px-2 py-1 text-sm'
const GRID = 'grid grid-cols-1 gap-2 sm:grid-cols-2'
const INPUT = 'rounded border px-2 py-1 text-sm'
const BUTTON = 'rounded bg-blue-600 px-3 py-1.5 text-sm text-white disabled:opacity-50'
const FORM = 'space-y-2 rounded-lg border border-gray-200 bg-white p-4'

async function postJson(
  url: string,
  orgId: string,
  body: unknown,
): Promise<{ ok: boolean; message?: string; data?: unknown }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
      'x-org-id': orgId,
    },
    body: JSON.stringify(body),
  })
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean
    data?: unknown
    error?: { message?: string }
  }
  if (!res.ok || !json.ok) return { ok: false, message: json.error?.message }
  return { ok: true, data: json.data }
}

function splitCsv(value: FormDataEntryValue | null): string[] {
  return String(value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

function mandateFields(form: FormData) {
  return {
    id: String(form.get('mandateId') ?? ''),
    mandateInstrumentRef: String(form.get('mandateInstrumentRef') ?? ''),
    instrumentVersion: String(form.get('instrumentVersion') ?? ''),
    institutionPositionId: String(form.get('institutionPositionId') ?? ''),
    principalId: String(form.get('principalId') ?? ''),
    permittedActionSet: splitCsv(form.get('permittedActionSet')),
    resourceScope: splitCsv(form.get('resourceScope')),
    effectiveAt: String(form.get('effectiveAt') ?? ''),
    expiresAt: String(form.get('expiresAt') ?? ''),
    issuer: String(form.get('issuer') ?? ''),
    issuerVerification: 'verified' as const,
    attestedAt: String(form.get('attestedAt') ?? ''),
    adoptionBasis: String(form.get('adoptionBasis') ?? ''),
    predecessorMandateId: String(form.get('predecessorMandateId') ?? ''),
  }
}

export function InstitutionalActions({
  orgId,
  workspaceId,
  principalId,
  clearPillars,
  clearRubricDimensions,
}: InstitutionalActionsProps) {
  const t = useTranslations('sageInstitutional')
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function run(path: string, body: unknown) {
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const posted = await postJson(`/api/sage/workspaces/${workspaceId}/institutional/${path}`, orgId, body)
      if (!posted.ok) {
        setError(posted.message ?? t('error.actionFailed'))
        return
      }
      if (posted.data !== undefined) {
        setResult(JSON.stringify(posted.data))
      }
      router.refresh()
    } catch {
      setError(t('error.actionFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      {error ? (
        <div role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      ) : null}
      {result ? (
        <pre className="overflow-x-auto rounded border border-gray-200 bg-gray-50 p-3 text-xs text-gray-700">
          {result}
        </pre>
      ) : null}

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('actors', { institutionPositionId: String(form.get('institutionPositionId') ?? '') })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.registerActor')}</h3>
        <p className="text-xs text-gray-500">
          {t('principalId')}: {principalId}
        </p>
        <label className="block text-sm text-gray-700">
          {t('fields.positionId')}
          <input name="institutionPositionId" required defaultValue="SYN-POS-OPERATOR" className={FIELD} />
        </label>
        <button disabled={busy} className={BUTTON}>
          {t('actions.registerActor')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('actors/distinct', {
            principalId: String(form.get('principalId') ?? ''),
            institutionPositionId: String(form.get('institutionPositionId') ?? ''),
            actorKind: String(form.get('actorKind') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.registerDistinctActor')}</h3>
        <p className="text-xs text-gray-500">{t('distinctActorHelp')}</p>
        <div className={GRID}>
          <input name="principalId" required defaultValue="SYN-ACT-FACIL" className={INPUT} />
          <input name="institutionPositionId" required defaultValue="SYN-POS-FACIL" className={INPUT} />
          <select name="actorKind" required defaultValue="facilitator" className={INPUT}>
            <option value="facilitator">facilitator</option>
            <option value="human">human</option>
            <option value="ai">ai</option>
            <option value="system">system</option>
          </select>
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.registerDistinctActor')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          const fields = mandateFields(form)
          void run('mandates', {
            ...fields,
            principalId: fields.principalId || undefined,
            predecessorMandateId: undefined,
            mandateKind: 'ordinary',
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.seedMandate')}</h3>
        <p className="text-xs text-gray-500">{t('mandateHelp')}</p>
        <div className={GRID}>
          <input name="mandateId" required defaultValue="SYN-MAN-OPERATOR" className={INPUT} />
          <input name="mandateInstrumentRef" required defaultValue="SYN-INS-OPERATOR" className={INPUT} />
          <input name="instrumentVersion" required defaultValue="2026.1" className={INPUT} />
          <input name="institutionPositionId" required defaultValue="SYN-POS-OPERATOR" className={INPUT} />
          <input name="principalId" defaultValue={principalId} className={INPUT} />
          <input
            name="permittedActionSet"
            required
            defaultValue="attest_source,adopt_interpretation,adopt,approve,authorize_intervention,grant_authority,delegate,ratify,transfer_custody"
            className={`${INPUT} sm:col-span-2`}
          />
          <input
            name="resourceScope"
            required
            defaultValue="SYN-RES-OPERATOR,SYN-CFG-OPERATOR,SYN-CFG-OPERATOR-V2,SYN-PKG-OPERATOR"
            className={`${INPUT} sm:col-span-2`}
          />
          <input name="issuer" required defaultValue="Fictional institution issuer" className={INPUT} />
          <input name="effectiveAt" required defaultValue="2026-01-01T00:00:00Z" className={INPUT} />
          <input name="expiresAt" required defaultValue="2027-01-01T00:00:00Z" className={INPUT} />
          <input name="attestedAt" required defaultValue="2026-01-01T00:00:00Z" className={INPUT} />
          <input
            name="adoptionBasis"
            required
            defaultValue="Fictional customer-attested seed instrument"
            className={`${INPUT} sm:col-span-2`}
          />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.seedMandate')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('mandates/acting', { ...mandateFields(form), mandateKind: 'acting' })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.actingMandate')}</h3>
        <p className="text-xs text-gray-500">{t('actingHelp')}</p>
        <div className={GRID}>
          <input name="mandateId" required defaultValue="SYN-MAN-ACTING" className={INPUT} />
          <input name="predecessorMandateId" required defaultValue="SYN-MAN-OPERATOR" className={INPUT} />
          <input name="mandateInstrumentRef" required defaultValue="SYN-INS-ACTING" className={INPUT} />
          <input name="instrumentVersion" required defaultValue="2026.1" className={INPUT} />
          <input name="institutionPositionId" required defaultValue="SYN-POS-OPERATOR" className={INPUT} />
          <input name="principalId" required defaultValue="SYN-ACT-ACTING" className={INPUT} />
          <input name="permittedActionSet" required defaultValue="approve,adopt" className={`${INPUT} sm:col-span-2`} />
          <input name="resourceScope" required defaultValue="SYN-RES-OPERATOR" className={INPUT} />
          <input name="issuer" required defaultValue="Fictional institution issuer" className={INPUT} />
          <input name="effectiveAt" required defaultValue="2026-02-01T00:00:00Z" className={INPUT} />
          <input name="expiresAt" required defaultValue="2026-06-01T00:00:00Z" className={INPUT} />
          <input name="attestedAt" required defaultValue="2026-02-01T00:00:00Z" className={INPUT} />
          <input
            name="adoptionBasis"
            required
            defaultValue="Fictional acting instrument"
            className={`${INPUT} sm:col-span-2`}
          />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.actingMandate')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('mandates/succession', { ...mandateFields(form), mandateKind: 'succession' })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.successionMandate')}</h3>
        <p className="text-xs text-gray-500">{t('successionHelp')}</p>
        <div className={GRID}>
          <input name="mandateId" required defaultValue="SYN-MAN-SUCCESSOR" className={INPUT} />
          <input name="predecessorMandateId" required defaultValue="SYN-MAN-OPERATOR" className={INPUT} />
          <input name="mandateInstrumentRef" required defaultValue="SYN-INS-SUCCESSOR" className={INPUT} />
          <input name="instrumentVersion" required defaultValue="2026.2" className={INPUT} />
          <input name="institutionPositionId" required defaultValue="SYN-POS-SUCCESSOR" className={INPUT} />
          <input name="principalId" required defaultValue="SYN-ACT-SUCCESSOR" className={INPUT} />
          <input name="permittedActionSet" required defaultValue="approve,adopt" className={`${INPUT} sm:col-span-2`} />
          <input name="resourceScope" required defaultValue="SYN-RES-OPERATOR" className={INPUT} />
          <input name="issuer" required defaultValue="Fictional institution issuer" className={INPUT} />
          <input name="effectiveAt" required defaultValue="2026-07-01T00:00:00Z" className={INPUT} />
          <input name="expiresAt" required defaultValue="2027-07-01T00:00:00Z" className={INPUT} />
          <input name="attestedAt" required defaultValue="2026-07-01T00:00:00Z" className={INPUT} />
          <input
            name="adoptionBasis"
            required
            defaultValue="Fictional successor instrument; rights are only those explicitly adopted"
            className={`${INPUT} sm:col-span-2`}
          />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.successionMandate')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('mandates/revoke', {
            mandateId: String(form.get('mandateId') ?? ''),
            revokedAt: String(form.get('revokedAt') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.revokeMandate')}</h3>
        <p className="text-xs text-gray-500">{t('revokeHelp')}</p>
        <div className={GRID}>
          <input name="mandateId" required defaultValue="SYN-MAN-OPERATOR" className={INPUT} />
          <input name="revokedAt" required defaultValue="2026-06-01T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.revokeMandate')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          const claimKey = String(form.get('claimKey') ?? '').trim()
          const statement = String(form.get('statement') ?? '').trim()
          void run('sources', {
            sourceId: String(form.get('sourceId') ?? ''),
            sourceLocator: String(form.get('sourceLocator') ?? ''),
            systemOfRecord: String(form.get('systemOfRecord') ?? ''),
            sourceOwner: String(form.get('sourceOwner') ?? ''),
            authorityClass: 'authoritative_source_reference',
            sourceVersion: String(form.get('sourceVersion') ?? ''),
            occurredAt: String(form.get('occurredAt') ?? ''),
            capturedAt: String(form.get('capturedAt') ?? ''),
            accessBasis: 'manual_source_register',
            sensitivity: 'internal',
            ...(claimKey ? { claimKey } : {}),
            ...(statement ? { statement } : {}),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.registerSource')}</h3>
        <div className={GRID}>
          <input name="sourceId" required defaultValue="SYN-SRC-OPERATOR" className={INPUT} />
          <input name="sourceLocator" required defaultValue="fictional://register/operator" className={INPUT} />
          <input name="systemOfRecord" required defaultValue="Fictional manual register" className={INPUT} />
          <input name="sourceOwner" required defaultValue="SYN-OWN-OPERATOR" className={INPUT} />
          <input name="sourceVersion" required defaultValue="1" className={INPUT} />
          <input name="occurredAt" required defaultValue="2026-03-01T00:00:00Z" className={INPUT} />
          <input name="capturedAt" required defaultValue="2026-03-02T00:00:00Z" className={INPUT} />
          <input name="claimKey" defaultValue="" placeholder={t('fields.claimKey')} className={INPUT} />
          <input
            name="statement"
            defaultValue=""
            placeholder={t('fields.statement')}
            className={`${INPUT} sm:col-span-2`}
          />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.registerSource')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('sources/missing', {
            sourceId: String(form.get('sourceId') ?? ''),
            capturedAt: String(form.get('capturedAt') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.recordMissingSource')}</h3>
        <p className="text-xs text-gray-500">{t('missingHelp')}</p>
        <div className={GRID}>
          <input name="sourceId" required defaultValue="SYN-SRC-MISSING" className={INPUT} />
          <input name="capturedAt" required defaultValue="2026-03-02T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.recordMissingSource')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('sources/attest', {
            sourceId: String(form.get('sourceId') ?? ''),
            resourceId: String(form.get('resourceId') ?? ''),
            authorityInstrumentRef: String(form.get('authorityInstrumentRef') ?? ''),
            attestedAt: String(form.get('attestedAt') ?? ''),
            expectedOwner: String(form.get('expectedOwner') ?? ''),
            expectedVersion: String(form.get('expectedVersion') ?? ''),
            expectedOccurredAt: String(form.get('expectedOccurredAt') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.attestSource')}</h3>
        <div className={GRID}>
          <input name="sourceId" required defaultValue="SYN-SRC-OPERATOR" className={INPUT} />
          <input name="resourceId" required defaultValue="SYN-RES-OPERATOR" className={INPUT} />
          <input name="authorityInstrumentRef" required defaultValue="SYN-INS-OPERATOR" className={INPUT} />
          <input name="attestedAt" required defaultValue="2026-03-03T00:00:00Z" className={INPUT} />
          <input name="expectedOwner" required defaultValue="SYN-OWN-OPERATOR" className={INPUT} />
          <input name="expectedVersion" required defaultValue="1" className={INPUT} />
          <input name="expectedOccurredAt" required defaultValue="2026-03-01T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.attestSource')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('sources/custody', {
            sourceId: String(form.get('sourceId') ?? ''),
            resourceId: String(form.get('resourceId') ?? ''),
            successorInstrumentRef: String(form.get('successorInstrumentRef') ?? ''),
            newOwner: String(form.get('newOwner') ?? ''),
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.transferCustody')}</h3>
        <p className="text-xs text-gray-500">{t('custodyHelp')}</p>
        <div className={GRID}>
          <input name="sourceId" required defaultValue="SYN-SRC-OPERATOR" className={INPUT} />
          <input name="resourceId" required defaultValue="SYN-RES-OPERATOR" className={INPUT} />
          <input name="successorInstrumentRef" required defaultValue="SYN-INS-SUCCESSOR" className={INPUT} />
          <input name="newOwner" required defaultValue="SYN-OWN-SUCCESSOR" className={INPUT} />
          <input name="at" required defaultValue="2026-07-02T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.transferCustody')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('claims', {
            questionId: String(form.get('questionId') ?? ''),
            claimId: String(form.get('claimId') ?? ''),
            sourceIds: [String(form.get('sourceId') ?? '')],
            assertionKind: 'interpretation',
            confidence: 'moderate',
            statement: String(form.get('statement') ?? ''),
            draftedAt: String(form.get('draftedAt') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.draftClaim')}</h3>
        <div className={GRID}>
          <input name="questionId" required defaultValue="SYN-Q-OPERATOR" className={INPUT} />
          <input name="claimId" required defaultValue="SYN-CLM-OPERATOR" className={INPUT} />
          <input name="sourceId" required defaultValue="SYN-SRC-OPERATOR" className={INPUT} />
          <input name="draftedAt" required defaultValue="2026-03-03T00:00:00Z" className={INPUT} />
          <input
            name="statement"
            required
            defaultValue="Fictional interpretive draft for operator review"
            className={`${INPUT} sm:col-span-2`}
          />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.draftClaim')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('claims/challenge', {
            claimId: String(form.get('claimId') ?? ''),
            counterClaimId: String(form.get('counterClaimId') ?? ''),
            commentary: String(form.get('commentary') ?? ''),
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.challengeClaim')}</h3>
        <div className={GRID}>
          <input name="claimId" required defaultValue="SYN-CLM-OPERATOR" className={INPUT} />
          <input name="counterClaimId" required defaultValue="SYN-CLM-COUNTER" className={INPUT} />
          <input name="at" required defaultValue="2026-03-04T00:00:00Z" className={INPUT} />
          <input
            name="commentary"
            required
            defaultValue="Fictional challenge; contradictory claims remain visible"
            className={`${INPUT} sm:col-span-2`}
          />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.challengeClaim')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('claims/unresolved', {
            claimId: String(form.get('claimId') ?? ''),
            uncertainty: String(form.get('uncertainty') ?? ''),
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.markUnresolved')}</h3>
        <div className={GRID}>
          <input name="claimId" required defaultValue="SYN-CLM-OPERATOR" className={INPUT} />
          <input name="at" required defaultValue="2026-03-04T00:00:00Z" className={INPUT} />
          <input
            name="uncertainty"
            required
            defaultValue="Fictional unresolved interpretation; no forced consensus"
            className={`${INPUT} sm:col-span-2`}
          />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.markUnresolved')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('claims/adopt', {
            claimId: String(form.get('claimId') ?? ''),
            adoptedClaimId: String(form.get('adoptedClaimId') ?? ''),
            resourceId: String(form.get('resourceId') ?? ''),
            decisionRecordId: String(form.get('decisionRecordId') ?? ''),
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.adoptClaim')}</h3>
        <div className={GRID}>
          <input name="claimId" required defaultValue="SYN-CLM-OPERATOR" className={INPUT} />
          <input name="adoptedClaimId" required defaultValue="SYN-CLM-ADOPTED" className={INPUT} />
          <input name="resourceId" required defaultValue="SYN-RES-OPERATOR" className={INPUT} />
          <input name="decisionRecordId" required defaultValue="SYN-DEC-CLAIM" className={INPUT} />
          <input name="at" required defaultValue="2026-03-05T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.adoptClaim')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          const draftedByPrincipalId = String(form.get('draftedByPrincipalId') ?? '').trim()
          void run('decisions', {
            decisionId: String(form.get('decisionId') ?? ''),
            resourceId: String(form.get('resourceId') ?? ''),
            title: String(form.get('title') ?? ''),
            body: String(form.get('body') ?? ''),
            documentVersion: String(form.get('documentVersion') ?? ''),
            draftedAt: String(form.get('draftedAt') ?? ''),
            ...(draftedByPrincipalId ? { draftedByPrincipalId } : {}),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.draftDecision')}</h3>
        <p className="text-xs text-gray-500">{t('draftDecisionHelp')}</p>
        <div className={GRID}>
          <input name="decisionId" required defaultValue="SYN-DEC-OPERATOR" className={INPUT} />
          <input name="resourceId" required defaultValue="SYN-RES-OPERATOR" className={INPUT} />
          <input name="documentVersion" required defaultValue="1" className={INPUT} />
          <input name="draftedAt" required defaultValue="2026-03-04T00:00:00Z" className={INPUT} />
          <input
            name="draftedByPrincipalId"
            defaultValue="SYN-ACT-FACIL"
            placeholder={t('fields.draftedByPrincipalId')}
            className={`${INPUT} sm:col-span-2`}
          />
          <input name="title" required defaultValue="Fictional operator decision draft" className={`${INPUT} sm:col-span-2`} />
          <input
            name="body"
            required
            defaultValue="Fictional draft body. Adoption requires a distinct mandated human."
            className={`${INPUT} sm:col-span-2`}
          />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.draftDecision')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('decisions/adopt', {
            decisionId: String(form.get('decisionId') ?? ''),
            adoptedDecisionId: String(form.get('adoptedDecisionId') ?? ''),
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.adoptDecision')}</h3>
        <p className="text-xs text-gray-500">{t('adoptDecisionHelp')}</p>
        <div className={GRID}>
          <input name="decisionId" required defaultValue="SYN-DEC-OPERATOR" className={INPUT} />
          <input name="adoptedDecisionId" required defaultValue="SYN-DEC-ADOPTED" className={INPUT} />
          <input name="at" required defaultValue="2026-03-06T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.adoptDecision')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('decisions/decline', {
            decisionId: String(form.get('decisionId') ?? ''),
            declinedDecisionId: String(form.get('declinedDecisionId') ?? ''),
            at: String(form.get('at') ?? ''),
            reason: String(form.get('reason') ?? ''),
            futureReviewContext: String(form.get('futureReviewContext') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.declineDecision')}</h3>
        <p className="text-xs text-gray-500">{t('adoptDecisionHelp')}</p>
        <div className={GRID}>
          <input name="decisionId" required defaultValue="SYN-DEC-OPERATOR" className={INPUT} />
          <input name="declinedDecisionId" required defaultValue="SYN-DEC-DECLINED" className={INPUT} />
          <input name="at" required defaultValue="2026-03-06T00:00:00Z" className={INPUT} />
          <input name="reason" required defaultValue="Fictional decline reason" className={INPUT} />
          <input
            name="futureReviewContext"
            required
            defaultValue="Fictional future review context"
            className={`${INPUT} sm:col-span-2`}
          />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.declineDecision')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('decisions/defer', {
            decisionId: String(form.get('decisionId') ?? ''),
            at: String(form.get('at') ?? ''),
            reason: String(form.get('reason') ?? ''),
            reviewDueAt: String(form.get('reviewDueAt') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.deferDecision')}</h3>
        <div className={GRID}>
          <input name="decisionId" required defaultValue="SYN-DEC-OPERATOR" className={INPUT} />
          <input name="at" required defaultValue="2026-03-06T00:00:00Z" className={INPUT} />
          <input name="reviewDueAt" required defaultValue="2026-04-01T00:00:00Z" className={INPUT} />
          <input
            name="reason"
            required
            defaultValue="Fictional honest deferral; deferral is not adoption"
            className={`${INPUT} sm:col-span-2`}
          />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.deferDecision')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('decisions/challenge', {
            decisionId: String(form.get('decisionId') ?? ''),
            at: String(form.get('at') ?? ''),
            commentary: String(form.get('commentary') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.challengeDecision')}</h3>
        <div className={GRID}>
          <input name="decisionId" required defaultValue="SYN-DEC-OPERATOR" className={INPUT} />
          <input name="at" required defaultValue="2026-03-06T00:00:00Z" className={INPUT} />
          <input
            name="commentary"
            required
            defaultValue="Fictional decision challenge"
            className={`${INPUT} sm:col-span-2`}
          />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.challengeDecision')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('accountability', {
            chainId: String(form.get('chainId') ?? ''),
            institutionalObjectiveId: String(form.get('institutionalObjectiveId') ?? ''),
            mandateRef: String(form.get('mandateRef') ?? ''),
            interventionId: String(form.get('interventionId') ?? ''),
            authorizationRef: String(form.get('authorizationRef') ?? ''),
            ownerId: principalId,
            resourceId: String(form.get('resourceId') ?? ''),
            openedAt: String(form.get('openedAt') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.openAccountability')}</h3>
        <div className={GRID}>
          <input name="chainId" required defaultValue="SYN-CHN-OPERATOR" className={INPUT} />
          <input name="institutionalObjectiveId" required defaultValue="SYN-OBJ-OPERATOR" className={INPUT} />
          <input name="mandateRef" required defaultValue="SYN-MAN-OPERATOR" className={INPUT} />
          <input name="interventionId" required defaultValue="SYN-INT-OPERATOR" className={INPUT} />
          <input name="authorizationRef" required defaultValue="SYN-AUTH-OPERATOR" className={INPUT} />
          <input name="resourceId" required defaultValue="SYN-RES-OPERATOR" className={INPUT} />
          <input name="openedAt" required defaultValue="2026-03-07T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.openAccountability')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('accountability/commitment', {
            chainId: String(form.get('chainId') ?? ''),
            commitmentId: String(form.get('commitmentId') ?? ''),
            resourceRef: String(form.get('resourceRef') ?? ''),
            ceilingCad: Number(form.get('ceilingCad') ?? 0),
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.recordCommitment')}</h3>
        <p className="text-xs text-gray-500">{t('commitmentHelp')}</p>
        <div className={GRID}>
          <input name="chainId" required defaultValue="SYN-CHN-OPERATOR" className={INPUT} />
          <input name="commitmentId" required defaultValue="SYN-COM-OPERATOR" className={INPUT} />
          <input name="resourceRef" required defaultValue="SYN-RES-OPERATOR" className={INPUT} />
          <input name="ceilingCad" required defaultValue="30000" className={INPUT} />
          <input name="at" required defaultValue="2026-03-08T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.recordCommitment')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          const amount = String(form.get('amountCad') ?? '').trim()
          void run('accountability/spend', {
            chainId: String(form.get('chainId') ?? ''),
            sourceId: String(form.get('sourceId') ?? ''),
            amountCad: amount ? Number(amount) : null,
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.recordSpend')}</h3>
        <p className="text-xs text-gray-500">{t('spendHelp')}</p>
        <div className={GRID}>
          <input name="chainId" required defaultValue="SYN-CHN-OPERATOR" className={INPUT} />
          <input name="sourceId" required defaultValue="SYN-SRC-MISSING" className={INPUT} />
          <input name="amountCad" defaultValue="" placeholder={t('fields.amountCad')} className={INPUT} />
          <input name="at" required defaultValue="2026-03-09T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.recordSpend')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('accountability/measures', {
            kind: 'expected',
            chainId: String(form.get('chainId') ?? ''),
            expected: Number(form.get('expected') ?? 0),
            unit: String(form.get('unit') ?? ''),
            measurementWindow: String(form.get('measurementWindow') ?? ''),
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.recordExpectedMeasure')}</h3>
        <div className={GRID}>
          <input name="chainId" required defaultValue="SYN-CHN-OPERATOR" className={INPUT} />
          <input name="expected" required defaultValue="10" className={INPUT} />
          <input name="unit" required defaultValue="days" className={INPUT} />
          <input name="measurementWindow" required defaultValue="2026-09" className={INPUT} />
          <input name="at" required defaultValue="2026-03-10T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.recordExpectedMeasure')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          const value = String(form.get('value') ?? '').trim()
          void run('accountability/measures', {
            kind: 'observed',
            chainId: String(form.get('chainId') ?? ''),
            observedMeasureRef: String(form.get('observedMeasureRef') ?? ''),
            sourceId: String(form.get('sourceId') ?? ''),
            value: value ? Number(value) : null,
            unit: String(form.get('unit') ?? ''),
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.recordObservedMeasure')}</h3>
        <div className={GRID}>
          <input name="chainId" required defaultValue="SYN-CHN-OPERATOR" className={INPUT} />
          <input name="observedMeasureRef" required defaultValue="SYN-OBS-OPERATOR" className={INPUT} />
          <input name="sourceId" required defaultValue="SYN-SRC-OPERATOR" className={INPUT} />
          <input name="value" defaultValue="" placeholder={t('fields.observedValue')} className={INPUT} />
          <input name="unit" required defaultValue="days" className={INPUT} />
          <input name="at" required defaultValue="2026-03-11T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.recordObservedMeasure')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('accountability/deliverable', {
            chainId: String(form.get('chainId') ?? ''),
            deliverableId: String(form.get('deliverableId') ?? ''),
            received: form.get('received') === 'on',
            accepted: form.get('accepted') === 'on',
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.recordDeliverable')}</h3>
        <p className="text-xs text-gray-500">{t('deliverableHelp')}</p>
        <div className={GRID}>
          <input name="chainId" required defaultValue="SYN-CHN-OPERATOR" className={INPUT} />
          <input name="deliverableId" required defaultValue="SYN-DEL-OPERATOR" className={INPUT} />
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input name="received" type="checkbox" defaultChecked />
            {t('fields.received')}
          </label>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input name="accepted" type="checkbox" defaultChecked />
            {t('fields.accepted')}
          </label>
          <input name="at" required defaultValue="2026-03-11T12:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.recordDeliverable')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('accountability/closeout', {
            chainId: String(form.get('chainId') ?? ''),
            resolution: String(form.get('resolution') ?? ''),
            closeoutEvidence: String(form.get('closeoutEvidence') ?? ''),
            at: String(form.get('at') ?? ''),
            resourceId: String(form.get('resourceId') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.closeoutAccountability')}</h3>
        <p className="text-xs text-gray-500">{t('closeoutHelp')}</p>
        <div className={GRID}>
          <input name="chainId" required defaultValue="SYN-CHN-OPERATOR" className={INPUT} />
          <input name="resourceId" required defaultValue="SYN-RES-OPERATOR" className={INPUT} />
          <input name="at" required defaultValue="2026-03-14T00:00:00Z" className={INPUT} />
          <input
            name="resolution"
            required
            defaultValue="Fictional human closeout; no causal claim"
            className={`${INPUT} sm:col-span-2`}
          />
          <input
            name="closeoutEvidence"
            required
            defaultValue="Fictional closeout evidence bound to the attested mandate"
            className={`${INPUT} sm:col-span-2`}
          />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.closeoutAccountability')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('clear', {
            questionId: String(form.get('questionId') ?? ''),
            institutionalQuestion: String(form.get('institutionalQuestion') ?? ''),
            accountableOwnerId: principalId,
            tier: Number(form.get('tier') ?? 2),
            createdAt: String(form.get('createdAt') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.openClear')}</h3>
        <p className="text-xs text-gray-500">{t('noScore')}</p>
        <div className={GRID}>
          <input name="questionId" required defaultValue="SYN-CLR-OPERATOR" className={INPUT} />
          <input name="tier" required defaultValue="2" className={INPUT} />
          <input name="createdAt" required defaultValue="2026-03-05T00:00:00Z" className={INPUT} />
          <input
            name="institutionalQuestion"
            required
            defaultValue="Fictional CLEAR question for human review"
            className={`${INPUT} sm:col-span-2`}
          />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.openClear')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('clear/findings', {
            questionId: String(form.get('questionId') ?? ''),
            pillar: String(form.get('pillar') ?? ''),
            statement: String(form.get('statement') ?? ''),
            confidence: String(form.get('confidence') ?? ''),
            uncertainty: String(form.get('uncertainty') ?? ''),
            rubric: clearRubricDimensions.map((dimension) => ({
              dimension,
              note: String(form.get(`rubric-${dimension}`) ?? `Fictional ${dimension} note`),
            })),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.recordPillarFinding')}</h3>
        <p className="text-xs text-gray-500">{t('noScore')}</p>
        <div className={GRID}>
          <input name="questionId" required defaultValue="SYN-CLR-OPERATOR" className={INPUT} />
          <select name="pillar" required defaultValue="continuity" className={INPUT}>
            {clearPillars.map((pillar) => (
              <option key={pillar} value={pillar}>
                {pillar}
              </option>
            ))}
          </select>
          <select name="confidence" required defaultValue="moderate" className={INPUT}>
            <option value="high">high</option>
            <option value="moderate">moderate</option>
            <option value="low">low</option>
            <option value="insufficient">insufficient</option>
          </select>
          <input
            name="statement"
            required
            defaultValue="Fictional CLEAR pillar finding for human review"
            className={`${INPUT} sm:col-span-2`}
          />
          <input
            name="uncertainty"
            required
            defaultValue="Fictional uncertainty; CLEAR adds no score"
            className={`${INPUT} sm:col-span-2`}
          />
          {clearRubricDimensions.map((dimension) => (
            <input
              key={dimension}
              name={`rubric-${dimension}`}
              required
              defaultValue={`Fictional ${dimension} note`}
              className={INPUT}
            />
          ))}
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.recordPillarFinding')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('clear/escalate', {
            questionId: String(form.get('questionId') ?? ''),
            nextTier: Number(form.get('nextTier') ?? 0),
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.escalateClear')}</h3>
        <p className="text-xs text-gray-500">{t('escalateHelp')}</p>
        <div className={GRID}>
          <input name="questionId" required defaultValue="SYN-CLR-OPERATOR" className={INPUT} />
          <input name="nextTier" required defaultValue="3" className={INPUT} />
          <input name="at" required defaultValue="2026-03-06T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.escalateClear')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('clear/package', {
            questionId: String(form.get('questionId') ?? ''),
            element: String(form.get('element') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.recordClearPackageElement')}</h3>
        <p className="text-xs text-gray-500">{t('packageHelp')}</p>
        <div className={GRID}>
          <input name="questionId" required defaultValue="SYN-CLR-OPERATOR" className={INPUT} />
          <input name="element" required defaultValue="institutional_question" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.recordClearPackageElement')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('clear/finalize', {
            questionId: String(form.get('questionId') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.finalizeClear')}</h3>
        <p className="text-xs text-gray-500">{t('finalizeHelp')}</p>
        <div className={GRID}>
          <input name="questionId" required defaultValue="SYN-CLR-OPERATOR" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.finalizeClear')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('configuration', {
            configurationId: String(form.get('configurationId') ?? ''),
            institutionType: String(form.get('institutionType') ?? ''),
            profileFamily: String(form.get('profileFamily') ?? ''),
            organizationBoundary: String(form.get('organizationBoundary') ?? ''),
            effectiveAt: String(form.get('effectiveAt') ?? ''),
            defaultClearTier: Number(form.get('defaultClearTier') ?? 2),
            privacySensitivity: String(form.get('privacySensitivity') ?? ''),
            officialLanguageRequirements: String(form.get('officialLanguageRequirements') ?? ''),
            retainAdoptedRecordsDays: Number(form.get('retainAdoptedRecordsDays') ?? 0),
            retainWorkingNotesDays: Number(form.get('retainWorkingNotesDays') ?? 0),
            appliedAt: String(form.get('appliedAt') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.applyConfiguration')}</h3>
        <div className={GRID}>
          <input name="configurationId" required defaultValue="SYN-CFG-OPERATOR" className={INPUT} />
          <input name="institutionType" required defaultValue="other_public_institution" className={INPUT} />
          <input name="profileFamily" required defaultValue="civic_services_office" className={INPUT} />
          <input
            name="organizationBoundary"
            required
            defaultValue="Fictional civic services office"
            className={INPUT}
          />
          <input name="effectiveAt" required defaultValue="2026-03-01T00:00:00Z" className={INPUT} />
          <input name="defaultClearTier" required defaultValue="2" className={INPUT} />
          <input name="privacySensitivity" required defaultValue="internal" className={INPUT} />
          <input name="officialLanguageRequirements" required defaultValue="en-CA_and_fr-CA" className={INPUT} />
          <input name="retainAdoptedRecordsDays" required defaultValue="2555" className={INPUT} />
          <input name="retainWorkingNotesDays" required defaultValue="365" className={INPUT} />
          <input name="appliedAt" required defaultValue="2026-03-01T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.applyConfiguration')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('configuration/revert', {
            configurationId: String(form.get('configurationId') ?? ''),
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.revertConfiguration')}</h3>
        <div className={GRID}>
          <input name="configurationId" required defaultValue="SYN-CFG-OPERATOR-V2" className={INPUT} />
          <input name="at" required defaultValue="2026-04-02T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.revertConfiguration')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('exit', { consentedAt: String(form.get('consentedAt') ?? '') })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.recordConsent')}</h3>
        <div className={GRID}>
          <input name="consentedAt" required defaultValue="2026-03-01T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.recordConsent')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('exit?action=materialize', {
            packageId: String(form.get('packageId') ?? ''),
            contentVersion: String(form.get('contentVersion') ?? ''),
            generatedAt: String(form.get('generatedAt') ?? ''),
            auditCorrelationId: String(form.get('auditCorrelationId') ?? ''),
            sourceIds: splitCsv(form.get('sourceIds')),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.materializeExit')}</h3>
        <div className={GRID}>
          <input name="packageId" required defaultValue="SYN-PKG-OPERATOR" className={INPUT} />
          <input name="contentVersion" required defaultValue="1" className={INPUT} />
          <input name="generatedAt" required defaultValue="2026-03-12T00:00:00Z" className={INPUT} />
          <input name="auditCorrelationId" required defaultValue="SYN-AUD-OPERATOR" className={INPUT} />
          <input name="sourceIds" defaultValue="SYN-SRC-OPERATOR" className={`${INPUT} sm:col-span-2`} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.materializeExit')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('exit/withdraw', {
            withdrawnAt: String(form.get('withdrawnAt') ?? ''),
            holdId: String(form.get('holdId') ?? ''),
            packageId: String(form.get('packageId') ?? ''),
            contentVersion: String(form.get('contentVersion') ?? ''),
            generatedAt: String(form.get('generatedAt') ?? ''),
            auditCorrelationId: String(form.get('auditCorrelationId') ?? ''),
            sourceIds: splitCsv(form.get('sourceIds')),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.withdrawConsent')}</h3>
        <p className="text-xs text-gray-500">{t('withdrawHelp')}</p>
        <div className={GRID}>
          <input name="withdrawnAt" required defaultValue="2026-03-13T00:00:00Z" className={INPUT} />
          <input name="holdId" required defaultValue="SYN-HLD-OPERATOR" className={INPUT} />
          <input name="packageId" required defaultValue="SYN-PKG-WITHDRAW" className={INPUT} />
          <input name="contentVersion" required defaultValue="1" className={INPUT} />
          <input name="generatedAt" required defaultValue="2026-03-13T00:00:00Z" className={INPUT} />
          <input name="auditCorrelationId" required defaultValue="SYN-AUD-WITHDRAW" className={INPUT} />
          <input name="sourceIds" defaultValue="" className={`${INPUT} sm:col-span-2`} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.withdrawConsent')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          const fields = mandateFields(form)
          void run('mandates/mint', {
            ...fields,
            principalId: fields.principalId,
            predecessorMandateId: undefined,
            mandateKind: 'ordinary',
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.mintMandate')}</h3>
        <p className="text-xs text-gray-500">{t('mintHelp')}</p>
        <div className={GRID}>
          <input name="mandateId" required defaultValue="SYN-MAN-MINTED" className={INPUT} />
          <input name="mandateInstrumentRef" required defaultValue="SYN-INS-MINTED" className={INPUT} />
          <input name="instrumentVersion" required defaultValue="2026.1" className={INPUT} />
          <input name="institutionPositionId" required defaultValue="SYN-POS-MINTED" className={INPUT} />
          <input name="principalId" required defaultValue="SYN-ACT-MINTED" className={INPUT} />
          <input name="permittedActionSet" required defaultValue="approve,adopt" className={`${INPUT} sm:col-span-2`} />
          <input name="resourceScope" required defaultValue="SYN-RES-OPERATOR" className={INPUT} />
          <input name="issuer" required defaultValue="Fictional institution issuer" className={INPUT} />
          <input name="effectiveAt" required defaultValue="2026-03-01T00:00:00Z" className={INPUT} />
          <input name="expiresAt" required defaultValue="2027-03-01T00:00:00Z" className={INPUT} />
          <input name="attestedAt" required defaultValue="2026-03-01T00:00:00Z" className={INPUT} />
          <input
            name="adoptionBasis"
            required
            defaultValue="Fictional minted instrument under a granting mandate"
            className={`${INPUT} sm:col-span-2`}
          />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.mintMandate')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('mandates/historical', {
            mandateId: String(form.get('mandateId') ?? ''),
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.evaluateHistoricalMandate')}</h3>
        <p className="text-xs text-gray-500">{t('historicalHelp')}</p>
        <div className={GRID}>
          <input name="mandateId" required defaultValue="SYN-MAN-OPERATOR" className={INPUT} />
          <input name="at" required defaultValue="2026-06-01T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.evaluateHistoricalMandate')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          const expectedDigest = String(form.get('expectedDigest') ?? '').trim()
          void run('sources/pin', {
            sourceId: String(form.get('sourceId') ?? ''),
            expectedVersion: String(form.get('expectedVersion') ?? ''),
            ...(expectedDigest ? { expectedDigest } : {}),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.verifyPin')}</h3>
        <p className="text-xs text-gray-500">{t('pinHelp')}</p>
        <div className={GRID}>
          <input name="sourceId" required defaultValue="SYN-SRC-OPERATOR" className={INPUT} />
          <input name="expectedVersion" required defaultValue="1" className={INPUT} />
          <input name="expectedDigest" defaultValue="" placeholder={t('fields.expectedDigest')} className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.verifyPin')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('claims/supersede', {
            claimId: String(form.get('claimId') ?? ''),
            successorClaimId: String(form.get('successorClaimId') ?? ''),
            resourceId: String(form.get('resourceId') ?? ''),
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.supersedeClaim')}</h3>
        <p className="text-xs text-gray-500">{t('supersedeClaimHelp')}</p>
        <div className={GRID}>
          <input name="claimId" required defaultValue="SYN-CLM-OPERATOR" className={INPUT} />
          <input name="successorClaimId" required defaultValue="SYN-CLM-ADOPTED" className={INPUT} />
          <input name="resourceId" required defaultValue="SYN-RES-OPERATOR" className={INPUT} />
          <input name="at" required defaultValue="2026-03-07T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.supersedeClaim')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('decisions/propose', {
            decisionId: String(form.get('decisionId') ?? ''),
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.proposeDecision')}</h3>
        <div className={GRID}>
          <input name="decisionId" required defaultValue="SYN-DEC-OPERATOR" className={INPUT} />
          <input name="at" required defaultValue="2026-03-05T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.proposeDecision')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('decisions/review', {
            decisionId: String(form.get('decisionId') ?? ''),
            at: String(form.get('at') ?? ''),
            commentary: String(form.get('commentary') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.reviewDecision')}</h3>
        <p className="text-xs text-gray-500">{t('reviewDecisionHelp')}</p>
        <div className={GRID}>
          <input name="decisionId" required defaultValue="SYN-DEC-OPERATOR" className={INPUT} />
          <input name="at" required defaultValue="2026-03-05T12:00:00Z" className={INPUT} />
          <input
            name="commentary"
            required
            defaultValue="Fictional human review; review is not adoption"
            className={`${INPUT} sm:col-span-2`}
          />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.reviewDecision')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('decisions/supersede', {
            decisionId: String(form.get('decisionId') ?? ''),
            successorDecisionId: String(form.get('successorDecisionId') ?? ''),
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.supersedeDecision')}</h3>
        <p className="text-xs text-gray-500">{t('supersedeDecisionHelp')}</p>
        <div className={GRID}>
          <input name="decisionId" required defaultValue="SYN-DEC-ADOPTED" className={INPUT} />
          <input name="successorDecisionId" required defaultValue="SYN-DEC-SUCCESSOR" className={INPUT} />
          <input name="at" required defaultValue="2026-03-08T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.supersedeDecision')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('accountability/interpretation', {
            chainId: String(form.get('chainId') ?? ''),
            claimId: String(form.get('claimId') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.attachInterpretation')}</h3>
        <p className="text-xs text-gray-500">{t('attachHelp')}</p>
        <div className={GRID}>
          <input name="chainId" required defaultValue="SYN-CHN-OPERATOR" className={INPUT} />
          <input name="claimId" required defaultValue="SYN-CLM-OPERATOR" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.attachInterpretation')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('accountability/stale', {
            chainId: String(form.get('chainId') ?? ''),
            sourceId: String(form.get('sourceId') ?? ''),
            ownerRequestId: String(form.get('ownerRequestId') ?? ''),
            at: String(form.get('at') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.markStaleEvidence')}</h3>
        <p className="text-xs text-gray-500">{t('staleHelp')}</p>
        <div className={GRID}>
          <input name="chainId" required defaultValue="SYN-CHN-OPERATOR" className={INPUT} />
          <input name="sourceId" required defaultValue="SYN-SRC-MISSING" className={INPUT} />
          <input name="ownerRequestId" required defaultValue="SYN-REQ-STALE" className={INPUT} />
          <input name="at" required defaultValue="2026-03-12T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.markStaleEvidence')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          const nextDecisionId = String(form.get('nextDecisionId') ?? '').trim()
          void run('accountability/review', {
            chainId: String(form.get('chainId') ?? ''),
            reviewDueAt: String(form.get('reviewDueAt') ?? ''),
            nextDecisionOwner: String(form.get('nextDecisionOwner') ?? ''),
            ...(nextDecisionId ? { nextDecisionId } : {}),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.setReview')}</h3>
        <div className={GRID}>
          <input name="chainId" required defaultValue="SYN-CHN-OPERATOR" className={INPUT} />
          <input name="reviewDueAt" required defaultValue="2026-04-01T00:00:00Z" className={INPUT} />
          <input name="nextDecisionOwner" required defaultValue={principalId} className={INPUT} />
          <input name="nextDecisionId" defaultValue="" placeholder={t('fields.nextDecisionId')} className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.setReview')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('accountability/brief', {
            chainId: String(form.get('chainId') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.executiveBrief')}</h3>
        <p className="text-xs text-gray-500">{t('briefHelp')}</p>
        <div className={GRID}>
          <input name="chainId" required defaultValue="SYN-CHN-OPERATOR" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.executiveBrief')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('exit/grants', {
            grantId: String(form.get('grantId') ?? ''),
            recipientId: String(form.get('recipientId') ?? ''),
            grantedAt: String(form.get('grantedAt') ?? ''),
            expiresAt: String(form.get('expiresAt') ?? ''),
            purpose: String(form.get('purpose') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.grantRecipient')}</h3>
        <div className={GRID}>
          <input name="grantId" required defaultValue="SYN-GRT-OPERATOR" className={INPUT} />
          <input name="recipientId" required defaultValue="SYN-RCP-OPERATOR" className={INPUT} />
          <input name="grantedAt" required defaultValue="2026-03-01T00:00:00Z" className={INPUT} />
          <input name="expiresAt" required defaultValue="2026-12-31T00:00:00Z" className={INPUT} />
          <input
            name="purpose"
            required
            defaultValue="Fictional authorized recipient review"
            className={`${INPUT} sm:col-span-2`}
          />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.grantRecipient')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('exit/grants/revoke', {
            grantId: String(form.get('grantId') ?? ''),
            revokedAt: String(form.get('revokedAt') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.revokeGrant')}</h3>
        <div className={GRID}>
          <input name="grantId" required defaultValue="SYN-GRT-OPERATOR" className={INPUT} />
          <input name="revokedAt" required defaultValue="2026-03-13T00:00:00Z" className={INPUT} />
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.revokeGrant')}
        </button>
      </form>

      <form
        className={FORM}
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          void run('exit/restrict', {
            sourceId: String(form.get('sourceId') ?? ''),
            status: String(form.get('status') ?? ''),
          })
        }}
      >
        <h3 className="text-sm font-semibold text-gray-900">{t('actions.restrictSource')}</h3>
        <p className="text-xs text-gray-500">{t('restrictHelp')}</p>
        <div className={GRID}>
          <input name="sourceId" required defaultValue="SYN-SRC-OPERATOR" className={INPUT} />
          <select name="status" required defaultValue="restricted" className={INPUT}>
            <option value="restricted">restricted</option>
            <option value="revoked">revoked</option>
          </select>
        </div>
        <button disabled={busy} className={BUTTON}>
          {t('actions.restrictSource')}
        </button>
      </form>
    </div>
  )
}
