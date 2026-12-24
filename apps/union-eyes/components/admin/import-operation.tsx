'use client'
/** One import request at a time, with its failure in the reader's language, and what an import answered. */
import { useEffect, useRef, useState } from 'react'
import { useLocale } from 'next-intl'
import { failureLanguage, userFailureText } from '@/lib/client/api-envelope'
import { AuthorityRequestError } from '@/lib/governance/authority-client'
import { CHECK_WORDS, OPERATION_WORDS, PLAN_REASON_WORDS, type ImportResult, type ImportVerification } from '@/lib/ingestion/import-control-contract'
import { refusalWords } from '@/lib/ingestion/import-client'
import { useProcedureWords } from '@/components/procedure/controls'
import { Link } from '@/i18n/navigation'

export function useImportOperation() {
  const t = useProcedureWords()
  const locale = useLocale()
  const controller = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  async function run(work: (signal: AbortSignal) => Promise<string | void>) {
    if (busy) return
    const own = new AbortController()
    controller.current = own
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const said = await work(own.signal)
      if (!own.signal.aborted && said) setNotice(said)
    } catch (problem) {
      if (own.signal.aborted) return
      const known = refusalWords(problem)
      const unanswered = problem instanceof AuthorityRequestError && problem.requiresReload && !known
      setError(known ? t(...known) : unanswered
        ? t('This could not be confirmed. Reload the page and check the batches before trying again.', 'Ceci n’a pas pu être confirmé. Rechargez la page et vérifiez les lots avant de réessayer.')
        : userFailureText(problem, t('The request was refused. Nothing was changed.', 'La demande a été refusée. Rien n’a été modifié.'), failureLanguage(locale)))
    } finally {
      if (!own.signal.aborted) setBusy(false)
    }
  }
  return {
    busy, run,
    feedback: (
      <div aria-live="polite">
        {notice && <p role="status" className="text-sm">{notice}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
    ),
  }
}

const named = (code: string) => {
  const [first, second] = code.split(':')
  return PLAN_REASON_WORDS[first] ?? (second ? PLAN_REASON_WORDS[second] : undefined)
}

export function VerificationSummary({ verification }: { verification: ImportVerification }) {
  const t = useProcedureWords()
  return (
    <div className="space-y-1 text-sm">
      <p>{verification.passed
        ? t('The check after the import found nothing wrong. Accepting the migration remains a separate decision.', 'La vérification après l’importation n’a rien relevé. L’acceptation de la migration demeure une décision distincte.')
        : t('The check after the import found:', 'La vérification après l’importation a relevé :')}</p>
      {verification.checks.length > 0 && (
        <ul className="list-disc pl-5">
          {verification.checks.map((found, index) => {
            const words = CHECK_WORDS[found.check]
            return <li key={`${found.check}-${index}`}>{words ? t(...words) : t('A finding with no description', 'Un constat sans description')}{found.count === undefined ? '' : ` (${found.count})`}</li>
          })}
        </ul>
      )}
    </div>
  )
}

/** What an import, a trial run, a replay or a continuation answered. */
export function ImportOutcome({ result }: { result: ImportResult }) {
  const t = useProcedureWords()
  const { plan } = result
  const refusedOrHeld = plan?.records.filter((record) => record.operation === 'quarantine' || record.operation === 'refuse') ?? []
  return (
    <div className="space-y-2 rounded border p-3 text-sm" data-testid="import-outcome">
      <p className="font-medium">{result.dryRun
        ? t('Trial run: nothing was saved.', 'Essai : rien n’a été enregistré.')
        : result.status === 'completed' ? t('Every record was imported.', 'Toutes les fiches ont été importées.')
          : result.status === 'partial' ? t('Some records were not imported.', 'Certaines fiches n’ont pas été importées.')
            : t('No record was imported.', 'Aucune fiche n’a été importée.')}</p>
      {!result.validation.valid && (
        <>
          <p>{t('The file was refused for these errors:', 'Le fichier a été refusé pour ces erreurs :')}</p>
          <ul className="list-disc pl-5">
            {result.validation.errors.slice(0, 20).map((issue, index) => <li key={index}>{t('Record', 'Fiche')} {issue.index + 1}, <code>{issue.field}</code><span lang="en">: {issue.message}</span></li>)}
          </ul>
          {result.validation.errors.length > 20 && <p>{t('Errors not shown:', 'Erreurs non affichées :')} {result.validation.errors.length - 20}</p>}
        </>
      )}
      {plan && (
        <>
          <ul className="flex flex-wrap gap-x-4">
            {(Object.keys(OPERATION_WORDS) as Array<keyof typeof OPERATION_WORDS>).map((name) => <li key={name}>{plan.counts[name]} {t(OPERATION_WORDS[name][0], OPERATION_WORDS[name][1])}</li>)}
          </ul>
          {refusedOrHeld.length > 0 && (
            <ul className="list-disc pl-5">
              {refusedOrHeld.slice(0, 50).map((record) => (
                <li key={record.index}>{record.externalId}: {[...new Set(record.reasons.map((code) => named(code)).filter((words) => words !== undefined).map((words) => t(...words)))].join('; ') || t('see the source record', 'voir la fiche source')}</li>
              ))}
            </ul>
          )}
          {refusedOrHeld.length > 50 && <p>{t('Records not shown:', 'Fiches non affichées :')} {refusedOrHeld.length - 50}</p>}
          {plan.manifest.manifestId === null && <p>{t('No expected content was chosen, so an import could not be checked against the source.', 'Aucun contenu attendu n’a été choisi; l’importation ne pourrait pas être vérifiée par rapport à la source.')}</p>}
          {plan.manifest.refused && <p>{t('The expected content is for another source system.', 'Le contenu attendu vise un autre système source.')}</p>}
          {(plan.manifest.missing?.length ?? 0) > 0 && <p>{t('Declared cases missing from the file:', 'Dossiers déclarés absents du fichier :')} {plan.manifest.missing!.slice(0, 10).join(', ')} ({plan.manifest.missing!.length})</p>}
          {(plan.manifest.unexpected?.length ?? 0) > 0 && <p>{t('Cases in the file that were not declared:', 'Dossiers du fichier qui n’ont pas été déclarés :')} {plan.manifest.unexpected!.slice(0, 10).join(', ')} ({plan.manifest.unexpected!.length})</p>}
        </>
      )}
      {!result.dryRun && (
        <p>{result.succeeded} {t('imported', 'importées')} · {result.failed} {t('failed', 'en échec')} · {result.skipped} {t('not imported again', 'non réimportées')}</p>
      )}
      {result.verification && <VerificationSummary verification={result.verification} />}
      {!result.dryRun && result.batchId && <p><Link className="underline" href={`/dashboard/admin/migrations/${result.batchId}`}>{t('Open this batch', 'Ouvrir ce lot')}</Link></p>}
    </div>
  )
}
