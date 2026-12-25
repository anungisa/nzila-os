'use client'

import { useFormatter } from 'next-intl'
import { Archive } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useProcedureWords } from '@/components/procedure/controls'
import type { ImportedEntry } from '@/components/grievances/grievance-detail-model'

const KINDS: Record<string, [string, string]> = {
  event: ['Event', 'Événement'],
  deadline: ['Past deadline', 'Échéance passée'],
  decision: ['Decision', 'Décision'],
  consent: ['Past consent', 'Consentement passé'],
  signature: ['Past signature', 'Signature passée'],
  authority_instrument: ['Past authority', 'Autorité passée'],
  confidentiality_label: ['Confidentiality label', 'Mention de confidentialité'],
  source_field: ['Other field', 'Autre champ'],
}
// The names of the import contract's own fields. A field the institution chose to keep has no name here and is shown under the name its source gave it.
const FIELDS: Record<string, [string, string]> = {
  action: ['Action', 'Action'], actor: ['By', 'Par'], notes: ['Notes', 'Notes'], name: ['Name', 'Nom'], status: ['Status', 'État'], source_id: ['Source reference', 'Référence de la source'],
  due_at: ['Due', 'Échéance'], decision: ['Decision', 'Décision'], decided_at: ['Decided', 'Date de la décision'], decided_by: ['Decided by', 'Décision de'],
  purpose: ['Purpose', 'Fin'], given_at: ['Given', 'Donné le'], withdrawn_at: ['Withdrawn', 'Retiré le'], signer: ['Signed by', 'Signé par'], signed_at: ['Signed', 'Signé le'],
  document_ref: ['Document reference', 'Référence du document'], method: ['Method', 'Moyen'], holder: ['Holder', 'Titulaire'], role: ['Office or role', 'Charge ou rôle'],
  effective_at: ['Effective', 'En vigueur le'], ended_at: ['Ended', 'Terminé le'], field: ['Field', 'Champ'], value: ['Value', 'Valeur'], element: ['Applies to', 'S’applique à'],
  source: ['Label in the source', 'Mention dans la source'], mapped: ['Label applied', 'Mention appliquée'],
}

const shown = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value))

/**
 * The history an import brought with a case, as its source recorded it. It is kept apart from the case's own timeline because none
 * of it is in force: a past deadline is not tracked, a past consent or signature is not relied on.
 */
export function ImportedHistory({ entries }: { entries: ImportedEntry[] }) {
  const t = useProcedureWords()
  const format = useFormatter()
  if (entries.length === 0) return null
  const day = (value: string) => format.dateTime(new Date(value), { dateStyle: 'medium' })
  const list = (rows: ImportedEntry[]) => (
    <ul className="space-y-3">
      {rows.map((entry) => (
        <li key={entry.id} className="text-sm">
          <p className="font-medium">
            {KINDS[entry.kind] ? t(...KINDS[entry.kind]) : entry.kind}
            {entry.occurredAt && <span className="font-normal text-gray-500"> · {day(entry.occurredAt)}</span>}
          </p>
          <dl className="text-gray-700">
            {Object.entries(entry.value).filter(([, value]) => value !== null && value !== '').map(([field, value]) => (
              <div key={field} className="flex flex-wrap gap-x-2">
                <dt className="text-gray-500">{FIELDS[field] ? t(...FIELDS[field]) : field}{t(':', ' :')}</dt>
                <dd className="whitespace-pre-wrap break-words">{shown(value)}</dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  )
  const standing = entries.filter((entry) => entry.importReversedAt === null)
  const reversed = entries.filter((entry) => entry.importReversedAt !== null)
  const sources = [...new Set(entries.map((entry) => entry.sourceSystem).filter((name): name is string => name !== null))]
  return (
    <Card data-testid="imported-history">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <Archive className="h-4 w-4" aria-hidden="true" /> {t('History from the previous system', 'Historique provenant du système précédent')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-gray-500">
          {t('As the source recorded it. Nothing here is in force: no deadline is tracked, and no consent, signature or authority is relied on.', 'Tel que la source l’a consigné. Rien ici n’est en vigueur : aucune échéance n’est suivie, et aucun consentement, aucune signature ni aucune autorité n’est invoqué.')}
          {sources.length > 0 && ` ${t('Source', 'Source')}${t(':', ' :')} ${sources.join(', ')}.`}
        </p>
        {standing.length > 0 && list(standing)}
        {reversed.length > 0 && (
          <details className="rounded-md border p-3" data-testid="reversed-import-history">
            <summary className="cursor-pointer text-sm font-medium">{t(`Added by an import that was reversed (${reversed.length})`, `Ajouté par une importation annulée (${reversed.length})`)}</summary>
            <p className="my-2 text-sm text-gray-500">{t('Kept as evidence of the import. It is not part of this case’s history.', 'Conservé comme preuve de l’importation. Cela ne fait pas partie de l’historique de ce dossier.')}</p>
            {list(reversed)}
          </details>
        )}
      </CardContent>
    </Card>
  )
}
