'use client'
/**
 * What an import left to decide, on the page of its batch: records held for review, the records a stopped import never reached, the
 * reversal of the batch, and the retained source of settled records. An administrator decides only for a batch another one imported.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale } from 'next-intl'
import { ScreenFailure, failureLanguage, userFailureText } from '@/lib/client/api-envelope'
import {
  DECISION_WORDS, HOLD_WORDS, IMPORT_DECISIONS, ITEM_STATE_WORDS, PRIVACY_LABEL_WORDS, REFUSAL_WORDS, REPLAYABLE_HOLDS,
  type ImportDecision, type ImportItem, type ImportResult, type ImportReversal, type OpenedItem,
} from '@/lib/ingestion/import-control-contract'
import { decideHeldItem, expireSources, heldItems, openHeldItem, readImportFile, replayDecided, resumeBatch, reverseBatch, type DecisionInput } from '@/lib/ingestion/import-client'
import { field } from '@/lib/governance/authority-client'
import { Action, Area, Check, Form, Select, control, useProcedureWords } from '@/components/procedure/controls'
import { ImportOutcome, useImportOperation } from './import-operation'

export interface ReviewedBatch { id: string; sourceSystem: string; createdBy: string | null; status: string }

export function ImportReview({ batch, userId, organizationId, onChanged }: { batch: ReviewedBatch; userId: string; organizationId: string; onChanged: () => void }) {
  const t = useProcedureWords()
  const own = batch.createdBy === userId
  return (
    <div className="space-y-4">
      {own && <p className="rounded border p-3 text-sm">{t('You ran this import. Another administrator decides its held records and may reverse it.', 'Vous avez lancé cette importation. Un autre administrateur tranche pour les fiches retenues et peut l’annuler.')}</p>}
      <HeldRecords batch={batch} own={own} onChanged={onChanged} />
      <Continue batch={batch} organizationId={organizationId} onChanged={onChanged} />
      {!own && <Reverse batch={batch} onChanged={onChanged} />}
      <RetainedSources batch={batch} onChanged={onChanged} />
    </div>
  )
}

const box = 'space-y-3 rounded border p-4'

function HeldRecords({ batch, own, onChanged }: { batch: ReviewedBatch; own: boolean; onChanged: () => void }) {
  const t = useProcedureWords()
  const locale = useLocale()
  const op = useImportOperation()
  const [items, setItems] = useState<ImportItem[] | null>(null)
  const [unread, setUnread] = useState<string | null>(null)
  const [opened, setOpened] = useState<OpenedItem | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const reload = useCallback(async (signal: AbortSignal) => {
    const next = await heldItems(batch.id, signal)
    if (!signal.aborted) { setItems(next); setUnread(null) }
    return next
  }, [batch.id])
  useEffect(() => {
    const controller = new AbortController()
    reload(controller.signal).catch((problem) => {
      if (!controller.signal.aborted) setUnread(userFailureText(problem, t('The held records could not be read.', 'Les fiches retenues n’ont pas pu être lues.'), failureLanguage(locale)))
    })
    return () => controller.abort()
  }, [reload, t, locale])
  const waiting = items?.filter((item) => item.state === 'decided' && item.decision === 'replay').length ?? 0
  return (
    <section aria-labelledby="held-records" className={box}>
      <h2 id="held-records" className="text-lg font-semibold">{t('Records held for review', 'Fiches retenues pour examen')}</h2>
      {unread && <p role="alert" className="text-sm text-destructive">{unread}</p>}
      {items?.length === 0 && <p className="text-sm">{t('No record of this batch was held.', 'Aucune fiche de ce lot n’a été retenue.')}</p>}
      {items && items.length > 0 && (
        <ul className="space-y-2 text-sm">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-2">
              <span>{item.externalCaseId}: {t(...(HOLD_WORDS[item.reasonCode] ?? ['Held for a reason this page does not know', 'Retenue pour un motif que cette page ne connaît pas']))} · {t(...ITEM_STATE_WORDS[item.state])}{item.decision ? ` · ${t(...DECISION_WORDS[item.decision])}` : ''}</span>
              <Action disabled={op.busy} onClick={() => void op.run(async (signal) => { setOpened(null); setOpened(await openHeldItem(item.id, signal)) })}>{t('Open the source of', 'Ouvrir la source de')} {item.externalCaseId}</Action>
            </li>
          ))}
        </ul>
      )}
      {items && items.length > 0 && <p className="text-sm text-muted-foreground">{t('Opening a source is recorded in the audit log.', 'L’ouverture d’une source est consignée au journal d’audit.')}</p>}
      {opened && <HeldRecord key={opened.id} item={opened} own={own} busy={op.busy} onDecide={(input) => void op.run(async (signal) => {
        const receipt = await decideHeldItem(opened.id, input, signal)
        const after = await reload(signal)
        if (!after.some((item) => item.id === opened.id && item.receiptDigest === receipt.receiptDigest)) throw new Error('not read back')
        setOpened(null)
        return t('The decision is recorded.', 'La décision est consignée.')
      })} />}
      {waiting > 0 && !own && (
        <Action disabled={op.busy} onClick={() => void op.run(async (signal) => {
          setResult(null)
          setResult(await replayDecided(batch.id, batch.sourceSystem, signal))
          await reload(signal)
          onChanged()
        })}>{t('Import the decided records again', 'Importer de nouveau les fiches tranchées')} ({waiting})</Action>
      )}
      {op.feedback}
      {result && <ImportOutcome result={result} />}
    </section>
  )
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [])

function HeldRecord({ item, own, busy, onDecide }: { item: OpenedItem; own: boolean; busy: boolean; onDecide: (input: DecisionInput) => void }) {
  const t = useProcedureWords()
  const locale = useLocale()
  const [decision, setDecision] = useState('')
  // One identifier per opened record: a repeated click is the same decision, never a second one.
  const operationId = useRef(crypto.randomUUID())
  const holds = item.detail.holds ?? [{ reason: item.reasonCode, detail: item.detail as Record<string, unknown> }]
  const heldFor = (reason: string, key: string) => [...new Set(holds.filter((hold) => hold.reason === reason).flatMap((hold) => strings(hold.detail[key])))]
  const fields = heldFor('UNSUPPORTED_FIELD', 'fields')
  const labels = heldFor('CONFIDENTIALITY_UNMAPPED', 'labels')
  const representative = holds.some((hold) => hold.reason === 'NOT_A_REPRESENTATIVE' || hold.reason === 'REPRESENTATIVE_UNGOVERNED')
  const permitted = IMPORT_DECISIONS.filter((name) => (name === 'keep_platform' ? item.reasonCode === 'REIMPORT_CONFLICT' : name !== 'replay' || REPLAYABLE_HOLDS.has(item.reasonCode)))
  return (
    <section aria-labelledby="held-record" className="space-y-3 rounded border p-3">
      <h3 id="held-record" className="font-medium">{item.externalCaseId}</h3>
      <ul className="list-disc pl-5 text-sm">
        {holds.map((hold, index) => <li key={index}>{HOLD_WORDS[hold.reason] ? t(...HOLD_WORDS[hold.reason]) : t('Held for a reason this page does not know', 'Retenue pour un motif que cette page ne connaît pas')}</li>)}
      </ul>
      {item.sourcePayload
        ? <pre tabIndex={0} aria-label={t('Source record', 'Fiche source')} className="max-h-80 overflow-auto rounded bg-muted p-3 text-xs">{JSON.stringify(item.sourcePayload, null, 2)}</pre>
        : <p className="text-sm">{t('The source of this record passed its retention period and was removed on', 'La source de cette fiche a dépassé sa durée de conservation et a été retirée le')} {item.sourceExpiredAt ? new Date(item.sourceExpiredAt).toLocaleDateString(locale, { dateStyle: 'long' }) : ''}</p>}
      {item.state === 'open' && !own && (
        <Form busy={busy} onSubmit={(form) => {
          const chosen = field(form, 'decision') as ImportDecision
          const mapping: NonNullable<DecisionInput['mapping']> = {}
          if (chosen === 'replay') {
            if (fields.length && form.get('documentary') !== null) mapping.documentary_fields = fields
            const equivalents = Object.fromEntries(labels.map((label, index) => [label, field(form, `label.${index}`)]).filter(([, value]) => value))
            if (Object.keys(equivalents).length) mapping.confidentiality = equivalents
            if (representative && form.get('historicalOnly') !== null) mapping.representative_historical_only = true
          }
          onDecide({ decision: chosen, reason: field(form, 'reason'), operationId: operationId.current, mapping })
        }}>
          <Select label={t('Decision', 'Décision')} name="decision" required value={decision} onChange={setDecision}>
            {permitted.map((name) => <option key={name} value={name}>{t(DECISION_WORDS[name][0], DECISION_WORDS[name][1])}</option>)}
          </Select>
          {decision === 'replay' && fields.length > 0 && <Check name="documentary" label={`${t('Keep these fields beside the case as history:', 'Garder ces champs auprès du dossier à titre d’historique :')} ${fields.join(', ')}`} />}
          {decision === 'replay' && labels.map((label, index) => (
            <Select key={label} label={`${t('Who may read what the source labels', 'Qui peut lire ce que la source cote')} « ${label} »`} name={`label.${index}`} required>
              {(Object.keys(PRIVACY_LABEL_WORDS) as Array<keyof typeof PRIVACY_LABEL_WORDS>).map((name) => <option key={name} value={name}>{t(PRIVACY_LABEL_WORDS[name][0], PRIVACY_LABEL_WORDS[name][1])}</option>)}
            </Select>
          ))}
          {decision === 'replay' && representative && <Check name="historicalOnly" label={t('Keep the representative’s name as history only; give them no access to the case', 'Garder le nom du représentant à titre d’historique seulement; ne lui donner aucun accès au dossier')} />}
          <Area label={t('Reason (3 to 2,000 characters)', 'Motif (de 3 à 2 000 caractères)')} name="reason" required />
          <Action type="submit" disabled={busy}>{t('Record the decision', 'Consigner la décision')}</Action>
        </Form>
      )}
    </section>
  )
}

function Continue({ batch, organizationId, onChanged }: { batch: ReviewedBatch; organizationId: string; onChanged: () => void }) {
  const t = useProcedureWords()
  const op = useImportOperation()
  const [result, setResult] = useState<ImportResult | null>(null)
  if (batch.status !== 'partial' && batch.status !== 'failed') return null
  return (
    <section aria-labelledby="continue-import" className={box}>
      <h2 id="continue-import" className="text-lg font-semibold">{t('Import the records that were left out', 'Importer les fiches laissées de côté')}</h2>
      <p className="text-sm">{t('Choose the same source file, unchanged. Records already imported, and those held for review, are left as they are.', 'Choisissez le même fichier source, sans modification. Les fiches déjà importées et celles retenues pour examen restent telles quelles.')}</p>
      <label className="block space-y-1 text-sm">
        <span>{t('Source file (JSON)', 'Fichier source (JSON)')}</span>
        <input className={control} type="file" accept="application/json,.json" disabled={op.busy} onChange={(event) => {
          const file = event.target.files?.[0]
          setResult(null)
          if (file) void op.run(async (signal) => {
            const answer = await resumeBatch(batch.id, await readImportFile(file, organizationId, t), signal)
            setResult(answer)
            onChanged()
          })
        }} />
      </label>
      {op.feedback}
      {result && <ImportOutcome result={result} />}
    </section>
  )
}

function Reverse({ batch, onChanged }: { batch: ReviewedBatch; onChanged: () => void }) {
  const t = useProcedureWords()
  const op = useImportOperation()
  const [answer, setAnswer] = useState<ImportReversal | null>(null)
  return (
    <section aria-labelledby="reverse-import" className={box}>
      <h2 id="reverse-import" className="text-lg font-semibold">{t('Reverse this batch', 'Annuler ce lot')}</h2>
      <p className="text-sm">{t('A case this batch created is withdrawn; one it changed goes back to what it was. A case changed since is left as it is and named here. A batch is reversed once.', 'Un dossier créé par ce lot est retiré; un dossier qu’il a modifié revient à son état antérieur. Un dossier modifié depuis reste tel quel et est nommé ici. Un lot ne s’annule qu’une fois.')}</p>
      {!answer && (
        <Form busy={op.busy} onSubmit={(form) => void op.run(async (signal) => {
          if (form.get('understood') === null) throw new ScreenFailure(t('Confirm that you have read what a reversal does. Nothing was sent.', 'Confirmez avoir lu ce que fait une annulation. Rien n’a été envoyé.'))
          setAnswer(await reverseBatch(batch.id, field(form, 'reason'), signal))
          onChanged()
          return t('The batch is reversed.', 'Le lot est annulé.')
        })}>
          <Area label={t('Reason (3 to 2,000 characters)', 'Motif (de 3 à 2 000 caractères)')} name="reason" required />
          <Check name="understood" label={t('I have read what a reversal does', 'J’ai lu ce que fait une annulation')} />
          <Action type="submit" disabled={op.busy}>{t('Reverse the batch', 'Annuler le lot')}</Action>
        </Form>
      )}
      {op.feedback}
      {answer && (
        <ul className="list-disc space-y-1 pl-5 text-sm" data-testid="reversal-outcome">
          <li>{t('Withdrawn:', 'Retirés :')} {answer.withdrawn.join(', ') || t('none', 'aucun')}</li>
          <li>{t('Put back as they were:', 'Rétablis :')} {answer.restored.join(', ') || t('none', 'aucun')}</li>
          {answer.retained.length > 0 && <li>{t('Left as they are, changed since the import:', 'Laissés tels quels, modifiés depuis l’importation :')} {answer.retained.join(', ')}</li>}
          {answer.refused.map((row) => <li key={row.externalCaseId}>{row.externalCaseId}: {REFUSAL_WORDS[row.reason] ? t(...REFUSAL_WORDS[row.reason]) : t('its status could not be changed', 'son état n’a pas pu être modifié')}</li>)}
          <li>{t('Documents removed from use:', 'Documents retirés de l’usage :')} {answer.documentsRetired} · {t('put back:', 'rétablis :')} {answer.documentsRestored}{answer.documentsRetained.length > 0 && ` · ${t('left as they are:', 'laissés tels quels :')} ${answer.documentsRetained.join(', ')}`}</li>
          {answer.historyKept.map((row) => <li key={row.externalCaseId}>{row.externalCaseId}: {t('the history the import added stays on file, marked as coming from a reversed import', 'l’historique ajouté par l’importation demeure versé, marqué comme provenant d’une importation annulée')} ({row.timelineEvents + row.historicalRecords + row.documentLinks + row.documentVersions})</li>)}
        </ul>
      )}
    </section>
  )
}

function RetainedSources({ batch, onChanged }: { batch: ReviewedBatch; onChanged: () => void }) {
  const t = useProcedureWords()
  const op = useImportOperation()
  return (
    <section aria-labelledby="retained-sources" className={box}>
      <h2 id="retained-sources" className="text-lg font-semibold">{t('Retained sources', 'Sources conservées')}</h2>
      <p className="text-sm">{t('The source of a settled record can be removed once its retention period has passed. A legal hold keeps it. The decision and its receipt stay.', 'La source d’une fiche réglée peut être retirée une fois sa durée de conservation écoulée. Une mise en suspens juridique la conserve. La décision et son reçu demeurent.')}</p>
      <Action disabled={op.busy} onClick={() => void op.run(async (signal) => {
        const { expired, retentionDays } = await expireSources(batch.id, signal)
        onChanged()
        return expired === 0
          ? t(`No source has passed its ${retentionDays}-day period. Nothing was removed.`, `Aucune source n’a dépassé sa durée de ${retentionDays} jours. Rien n’a été retiré.`)
          : t(`Sources removed: ${expired}. Retention period: ${retentionDays} days.`, `Sources retirées : ${expired}. Durée de conservation : ${retentionDays} jours.`)
      })}>{t('Remove sources past their period', 'Retirer les sources dont la durée est écoulée')}</Action>
      {op.feedback}
    </section>
  )
}
