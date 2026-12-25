'use client'
/**
 * A difference between what an agreement's source document shows and the text taken from it. While one is open no rule is drafted, reviewed
 * or adopted from that agreement; the person who recorded it cannot be the one who settles it. The service holds all three.
 */
import { useLocale } from 'next-intl'
import type { AgreementSourceView, SourceDiscrepancyAction } from '@/lib/documents/agreement-source-contract'
import { field } from '@/lib/governance/authority-client'
import { Action, Area, Form, useProcedureWords } from '@/components/procedure/controls'

export function SourceDiscrepancyPanel({ view, userId, canManage, busy, onChange }: {
  view: AgreementSourceView
  userId: string
  canManage: boolean
  busy: boolean
  onChange: (action: SourceDiscrepancyAction) => void
}) {
  const t = useProcedureWords()
  const locale = useLocale()
  const found = view.discrepancy
  const open = found?.state === 'open'
  const when = (value: string) => new Date(value).toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short' })
  const expectedCbaVersion = view.agreementVersion
  return (
    <section aria-labelledby="source-discrepancy" className="space-y-2 rounded border p-3">
      <h4 id="source-discrepancy" className="font-semibold">{t('Differences between the document and its extracted text', 'Écarts entre le document et le texte extrait')}</h4>
      {!found && <p>{t('No difference is recorded.', 'Aucun écart n’est consigné.')}</p>}
      {found && (
        <>
          <p role={open ? 'status' : undefined}>{open
            ? t('A difference is open: no rule can be drafted, reviewed or adopted from this agreement until it is settled.', 'Un écart est ouvert : aucune règle ne peut être rédigée, révisée ou adoptée à partir de cette convention avant qu’il soit réglé.')
            : t('The last recorded difference is settled.', 'Le dernier écart consigné est réglé.')}</p>
          <p className="whitespace-pre-line text-sm">{found.description}</p>
          <p className="text-sm text-muted-foreground">{t('Recorded by', 'Consigné par')} {found.recordedBy === userId ? t('you', 'vous') : found.recordedBy}, {when(found.recordedAt)}</p>
          {found.resolution && <p className="whitespace-pre-line text-sm">{found.resolution}</p>}
          {found.resolvedBy && found.resolvedAt && <p className="text-sm text-muted-foreground">{t('Settled by', 'Réglé par')} {found.resolvedBy === userId ? t('you', 'vous') : found.resolvedBy}, {when(found.resolvedAt)}</p>}
        </>
      )}
      {canManage && open && found.recordedBy === userId && <p className="text-sm">{t('Another person who administers agreements must settle a difference you recorded.', 'Une autre personne qui administre les conventions doit régler un écart que vous avez consigné.')}</p>}
      {canManage && open && found.recordedBy !== userId && (
        <Form busy={busy} onSubmit={(form) => onChange({ action: 'resolve_discrepancy', expectedCbaVersion, resolution: field(form, 'resolution') })}>
          <Area label={t('How it was settled', 'Comment l’écart a été réglé')} name="resolution" required />
          <Action type="submit" disabled={busy}>{t('Settle the difference', 'Régler l’écart')}</Action>
        </Form>
      )}
      {canManage && !open && view.source && (
        <Form busy={busy} onSubmit={(form) => onChange({ action: 'record_discrepancy', expectedCbaVersion, description: field(form, 'description') })}>
          <Area label={t('What differs, and where in the document', 'Ce qui diffère, et à quel endroit du document')} name="description" required />
          <Action type="submit" disabled={busy}>{t('Record a difference', 'Consigner un écart')}</Action>
        </Form>
      )}
    </section>
  )
}
