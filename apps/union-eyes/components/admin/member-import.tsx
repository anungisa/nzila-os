'use client'
/** Bringing members in from a spreadsheet. A row joins only a person the sign-in directory already knows; every other row is named with its reason. */
import { useState } from 'react'
import { useLocale } from 'next-intl'
import { z } from 'zod'
import { ScreenFailure } from '@/lib/client/api-envelope'
import { authorityRequest, field } from '@/lib/governance/authority-client'
import { Action, Field, Form, control, useProcedureWords } from '@/components/procedure/controls'
import { useImportOperation } from './import-operation'

const count = z.number().int().nonnegative()
const Result = z.object({ processed: count, bound: count, skipped: count, unresolved: z.array(z.object({ row: z.number().int(), reason: z.string() })) })
type Result = z.infer<typeof Result>
const REASONS: Record<string, readonly [en: string, fr: string]> = {
  NO_DIRECTORY_IDENTITY: ['the sign-in directory has no account with this email', 'aucun compte de l’annuaire de connexion n’a ce courriel'],
  AMBIGUOUS_DIRECTORY_IDENTITY: ['more than one account has this email', 'plus d’un compte a ce courriel'],
  DUPLICATE_IN_FILE: ['the email repeats an earlier row', 'le courriel répète une ligne précédente'],
  DUPLICATE_EXTERNAL_ID_IN_FILE: ['the source identifier repeats an earlier row', 'l’identifiant de la source répète une ligne précédente'],
  EXTERNAL_ID_BOUND_TO_OTHER_MEMBER: ['the source identifier already belongs to another member', 'l’identifiant de la source appartient déjà à un autre membre'],
  MEMBER_BOUND_TO_OTHER_EXTERNAL_ID: ['this member already has another source identifier', 'ce membre a déjà un autre identifiant de source'],
}
const LARGEST = 2 * 1024 * 1024

export function MemberImport() {
  const t = useProcedureWords()
  const french = useLocale().startsWith('fr')
  const op = useImportOperation()
  const [file, setFile] = useState<File | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  return (
    <section aria-labelledby="member-import" className="space-y-3 rounded border p-4">
      <h2 id="member-import" className="text-lg font-semibold">{t('Import members from a spreadsheet', 'Importer des membres d’un tableur')}</h2>
      <p className="text-sm">{t('Save the sheet as CSV with a column named email, and if you have them name and external_member_id. Every person joins as a member: this never grants a role.', 'Enregistrez la feuille en CSV avec une colonne nommée email et, si vous les avez, name et external_member_id. Chaque personne est ajoutée comme membre : aucun rôle n’est accordé ici.')}</p>
      <Form busy={op.busy} onSubmit={(form) => void op.run(async (signal) => {
        setResult(null)
        if (!file || file.size === 0) throw new ScreenFailure(t('Choose a file. Nothing was sent.', 'Choisissez un fichier. Rien n’a été envoyé.'))
        if (file.size > LARGEST) throw new ScreenFailure(t('This file is larger than 2 MB. Split it. Nothing was sent.', 'Ce fichier dépasse 2 Mo. Divisez-le. Rien n’a été envoyé.'))
        const body = new FormData()
        body.set('file', file)
        const source = field(form, 'sourceSystem')
        if (source) body.set('source_system', source)
        setResult(await authorityRequest('/api/members/import', Result, signal, { method: 'POST', body }))
      })}>
        <label className="block space-y-1 text-sm">
          <span>{t('Members file (CSV)', 'Fichier des membres (CSV)')}</span>
          <input className={control} type="file" accept=".csv,text/csv" required onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        </label>
        <Field label={t('System the external_member_id values come from (required with that column)', 'Système d’où proviennent les valeurs external_member_id (requis avec cette colonne)')} name="sourceSystem" maxLength={100} />
        <Action type="submit" disabled={op.busy}>{t('Import the members', 'Importer les membres')}</Action>
      </Form>
      {op.feedback}
      {result && (
        <div role="status" className="space-y-2 text-sm" data-testid="member-import-outcome">
          <p>{t('Members recorded:', 'Membres consignés :')} {result.processed}. {t('Rows left out because they had no email or named a role:', 'Lignes laissées de côté, sans courriel ou nommant un rôle :')} {result.skipped}. {t('Rows not imported:', 'Lignes non importées :')} {result.unresolved.length}.</p>
          {result.unresolved.length > 0 && (
            <ul className="list-disc pl-5">
              {result.unresolved.map((row) => <li key={row.row}>{t('Row', 'Ligne')} {row.row}: {REASONS[row.reason]?.[french ? 1 : 0] ?? t('it needs a review', 'elle doit être examinée')}</li>)}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
