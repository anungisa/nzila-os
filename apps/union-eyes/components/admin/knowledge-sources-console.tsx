'use client'
/**
 * The knowledge sources searches and AI assistance may use. Revoking one keeps its record and reason, and takes it out of every search, summary
 * and list from the next request on.
 */
import { useCallback } from 'react'
import { useLocale } from 'next-intl'
import { z } from 'zod'
import { field } from '@/lib/governance/authority-client'
import { Action, Area, Form, useProcedureWords } from '@/components/procedure/controls'
import { screenRequest, sending, useConfirmedChange } from '@/components/procedure/confirmed-change'

const Source = z.object({ id: z.guid(), title: z.string().nullable(), createdAt: z.string().nullish(), restricted: z.boolean().optional(), documentType: z.string(), sourceUrl: z.string().nullable(), version: z.string().nullable(), sharedByParent: z.boolean().optional() })
type Source = z.infer<typeof Source>
const KINDS: Record<string, readonly [en: string, fr: string]> = {
  collective_agreement: ['Collective agreement', 'Convention collective'], union_policy: ['Union policy', 'Politique syndicale'], labor_law: ['Labour law', 'Droit du travail'],
  precedent: ['Precedent', 'Précédent'], faq: ['Questions and answers', 'Foire aux questions'], guide: ['Guide', 'Guide'], other: ['Other', 'Autre'],
}
const LIST_LIMIT = 200

export function KnowledgeSourcesConsole() {
  const t = useProcedureWords()
  const locale = useLocale()
  // The server withholds the name of a source made from a case or a stored document: an administrator can withdraw it without learning about the case.
  const name = (source: Source) => source.title ?? `${t('Material from a case or a restricted document', 'Contenu tiré d’un dossier ou d’un document à accès restreint')}${source.createdAt ? ` · ${new Date(source.createdAt).toLocaleDateString(locale)}` : ''}`
  const kind = (code: string) => { const [en, fr] = KINDS[code] ?? KINDS.other; return t(en, fr) }
  const read = useCallback(async () => z.array(Source).parse(await screenRequest('/api/knowledge-base')), [])
  const { value: sources, busy, change, feedback } = useConfirmedChange(read)
  return (
    <div className="space-y-4">
      {feedback}
      {sources?.length === 0 && <p className="text-sm">{t('No source may be used now. A source is listed once its licence, purpose and attribution are recorded.', 'Aucune source ne peut être utilisée. Une source paraît ici lorsque sa licence, sa finalité et son attribution sont consignées.')}</p>}
      {sources && sources.length >= LIST_LIMIT && <p className="text-sm">{t('Only the first 200 sources are listed.', 'Seules les 200 premières sources sont affichées.')}</p>}
      <ul className="space-y-3">
        {sources?.map((source) => (
          <li key={source.id} className="space-y-2 rounded border p-4">
            <h2 className="font-semibold">{name(source)}</h2>
            <p className="text-sm">{kind(source.documentType)}{source.version ? ` · ${t('version', 'version')} ${source.version}` : ''}{source.sourceUrl ? ` · ${source.sourceUrl}` : ''}</p>
            {source.sharedByParent ? (
              <p className="text-sm">{t('Shared by your parent organization, which alone can revoke it.', 'Partagée par votre organisation mère, qui seule peut la révoquer.')}</p>
            ) : (
              <details>
                <summary className="cursor-pointer text-sm underline underline-offset-2">{t('Revoke', 'Révoquer')} {name(source)}</summary>
                <Form busy={busy} onSubmit={(form) => void change(async () => {
                  await screenRequest(`/api/knowledge-base/${source.id}/revoke`, sending('POST', { reason: field(form, 'reason') }))
                  return (after: Source[]) => !after.some((row) => row.id === source.id)
                }, t('The source is revoked. No search, summary or list uses it any more.', 'La source est révoquée. Aucune recherche, aucun résumé ni aucune liste ne l’utilise désormais.'))}>
                  <p className="mt-2 text-sm">{t('This cannot be undone here. The record and your reason are kept.', 'Cette action ne peut pas être annulée ici. La fiche et votre motif sont conservés.')}</p>
                  <Area label={t('Reason (3 to 1,000 characters)', 'Motif (de 3 à 1 000 caractères)')} name="reason" required />
                  <Action type="submit" disabled={busy}>{t('Revoke this source', 'Révoquer cette source')}</Action>
                </Form>
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
