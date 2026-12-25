'use client'
/**
 * Bringing cases in from another system: say what the source holds, say who its people are, try the file, then import it. The import is
 * offered only after a trial run of the same file, and a trial run saves nothing.
 */
import { useState } from 'react'
import type { ImportFileContent, ImportResult } from '@/lib/ingestion/import-control-contract'
import { declareManifest, declarePerson, importRecords, readImportFile } from '@/lib/ingestion/import-client'
import { ScreenFailure } from '@/lib/client/api-envelope'
import { field } from '@/lib/governance/authority-client'
import { Action, Area, Field, Form, control, useProcedureWords } from '@/components/procedure/controls'
import { MemberAccount } from '@/components/procedure/member-account'
import { ImportOutcome, useImportOperation } from './import-operation'

export function ImportIntake({ organizationId, onImported }: { organizationId: string; onImported: () => void }) {
  const t = useProcedureWords()
  const [manifest, setManifest] = useState('')
  return (
    <section aria-labelledby="import-intake" className="space-y-4 rounded border p-4">
      <h2 id="import-intake" className="text-lg font-semibold">{t('Import cases from another system', 'Importer des dossiers d’un autre système')}</h2>
      <ExpectedContent onDeclared={setManifest} />
      <PersonMatch organizationId={organizationId} />
      <FileImport organizationId={organizationId} manifest={manifest} onManifest={setManifest} onImported={onImported} />
    </section>
  )
}

function ExpectedContent({ onDeclared }: { onDeclared: (manifestId: string) => void }) {
  const t = useProcedureWords()
  const op = useImportOperation()
  return (
    <details className="rounded border p-3">
      <summary className="cursor-pointer font-medium">{t('1. Declare what the source holds', '1. Déclarer ce que la source contient')}</summary>
      <p className="my-2 text-sm">{t('Take this list from the source itself, not from the file you will import: it is what the import is checked against. It cannot be changed afterwards.', 'Prenez cette liste dans la source elle-même, et non dans le fichier à importer : l’importation est vérifiée par rapport à elle. Elle ne peut plus être modifiée ensuite.')}</p>
      <Form busy={op.busy} onSubmit={(form) => void op.run(async (signal) => {
        const caseIds = field(form, 'caseIds').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
        const declared = await declareManifest(field(form, 'sourceSystem'), caseIds, Number(field(form, 'documents')), signal)
        onDeclared(declared.manifestId)
        return t('Declared. The import below will be checked against it.', 'Déclaré. L’importation ci-dessous sera vérifiée par rapport à cette liste.')
      })}>
        <Field label={t('Source system', 'Système source')} name="sourceSystem" required maxLength={100} />
        <Area label={t('Case identifiers, one per line', 'Identifiants des dossiers, un par ligne')} name="caseIds" required />
        <Field label={t('Number of documents', 'Nombre de documents')} name="documents" type="number" min={0} required />
        <Action type="submit" disabled={op.busy}>{t('Declare the expected content', 'Déclarer le contenu attendu')}</Action>
      </Form>
      {op.feedback}
    </details>
  )
}

function PersonMatch({ organizationId }: { organizationId: string }) {
  const t = useProcedureWords()
  const op = useImportOperation()
  const [matched, setMatched] = useState(0)
  return (
    <details className="rounded border p-3">
      <summary className="cursor-pointer font-medium">{t('2. Match the people of the source to accounts', '2. Associer les personnes de la source aux comptes')}</summary>
      <p className="my-2 text-sm">{t('A case whose member or representative is not matched is held for review; no one is guessed from a name.', 'Un dossier dont le membre ou le représentant n’est pas associé est retenu pour examen; personne n’est deviné d’après un nom.')}</p>
      <Form key={matched} busy={op.busy} onSubmit={(form) => void op.run(async (signal) => {
        const { declared } = await declarePerson(field(form, 'sourceSystem'), field(form, 'externalPersonId'), field(form, 'userId'), signal)
        setMatched((n) => n + 1)
        return declared ? t('The match is recorded.', 'L’association est consignée.') : t('This match was already recorded.', 'Cette association était déjà consignée.')
      })}>
        <Field label={t('Source system', 'Système source')} name="sourceSystem" required maxLength={100} />
        <Field label={t('Identifier of the person in the source', 'Identifiant de la personne dans la source')} name="externalPersonId" required maxLength={255} />
        <MemberAccount label={t('Account here', 'Compte ici')} name="userId" organizationId={organizationId} required />
        <Action type="submit" disabled={op.busy}>{t('Record the match', 'Consigner l’association')}</Action>
      </Form>
      {op.feedback}
    </details>
  )
}

function FileImport({ organizationId, manifest, onManifest, onImported }: { organizationId: string; manifest: string; onManifest: (value: string) => void; onImported: () => void }) {
  const t = useProcedureWords()
  const op = useImportOperation()
  const [content, setContent] = useState<ImportFileContent | null>(null)
  const [tried, setTried] = useState<{ content: ImportFileContent; manifest: string } | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const ready = content !== null && tried?.content === content && tried.manifest === manifest
  function choose(file: File | undefined) {
    setContent(null)
    setTried(null)
    setResult(null)
    if (file) void op.run(async () => { setContent(await readImportFile(file, organizationId, t)) })
  }
  const send = (dryRun: boolean) => void op.run(async (signal) => {
    if (!content) return
    if (manifest && !/^[0-9a-f-]{36}$/i.test(manifest)) throw new ScreenFailure(t('The expected content reference is not valid.', 'La référence du contenu attendu n’est pas valide.'))
    setResult(null)
    const answer = await importRecords(content, { dryRun, manifestId: manifest || null }, signal)
    setResult(answer)
    if (dryRun) { setTried(answer.validation.valid ? { content, manifest } : null); return }
    // The same file is not offered again: a second import starts from a new trial run.
    setTried(null)
    onImported()
  })
  return (
    <div className="space-y-3 rounded border p-3">
      <h3 className="font-medium">{t('3. Try the file, then import it', '3. Essayer le fichier, puis l’importer')}</h3>
      <label className="block space-y-1 text-sm">
        <span>{t('Source file (JSON, at most 5,000 records)', 'Fichier source (JSON, 5 000 fiches au plus)')}</span>
        <input className={control} type="file" accept="application/json,.json" disabled={op.busy} onChange={(event) => choose(event.target.files?.[0])} />
      </label>
      {content && <p role="status" className="text-sm">{t('Source system:', 'Système source :')} {content.source_system} · {t('records:', 'fiches :')} {content.records.length}</p>}
      <label className="block space-y-1 text-sm">
        <span>{t('Expected content reference (filled in by step 1)', 'Référence du contenu attendu (remplie à l’étape 1)')}</span>
        <input className={control} value={manifest} disabled={op.busy} onChange={(event) => onManifest(event.target.value.trim())} />
      </label>
      <div className="flex flex-wrap gap-2">
        <Action disabled={op.busy || !content} onClick={() => send(true)}>{t('Trial run', 'Essai')}</Action>
        <Action disabled={op.busy || !ready} onClick={() => send(false)}>{t('Import', 'Importer')}</Action>
      </div>
      {!ready && <p className="text-sm text-muted-foreground">{t('Importing opens after a trial run of this same file.', 'L’importation s’ouvre après un essai de ce même fichier.')}</p>}
      {op.feedback}
      {result && <ImportOutcome result={result} />}
    </div>
  )
}
