'use client'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { authorityRequest, InstrumentView, type InstrumentDisplay } from '@/lib/governance/authority-client'
import { Select, useProcedureWords } from './controls'

/** The reader's own accepted mandates limited to this one case. An office, a title or an assignment decides nothing here. */
export function CaseMandateChoice({ caseId, name, label, required }: { caseId: string; name: string; label: string; required?: boolean }) {
  const t = useProcedureWords()
  const [mandates, setMandates] = useState<InstrumentDisplay[] | 'failed' | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    authorityRequest('/api/governance/authority/mandates', z.array(InstrumentView), controller.signal)
      .then((rows) =>
        setMandates(rows.filter((row) => row.instrumentType === 'mandate' && row.role === 'holder' && row.kind === 'executive_office' && row.effective &&
          row.resourceIds.length === 1 && row.resourceIds[0] === caseId)))
      .catch(() => {
        if (!controller.signal.aborted) setMandates('failed')
      })
    return () => controller.abort()
  }, [caseId])
  if (mandates === null) return <p role="status">{t('Loading your mandates for this case…', 'Chargement de vos mandats pour ce dossier…')}</p>
  if (mandates === 'failed')
    return <p role="alert">{t('Your mandates could not be loaded. Reload the page before deciding.', 'Vos mandats n’ont pas pu être chargés. Rechargez la page avant de décider.')}</p>
  if (!mandates.length)
    return (
      <p className="text-sm">
        {t('You hold no accepted mandate limited to this case. To decide, ask an office that issues mandates for one that names the power and the instrument of the adopted procedure, and this case reference:',
          'Vous ne détenez aucun mandat accepté limité à ce dossier. Pour décider, demandez à une fonction qui émet des mandats de vous en donner un qui nomme le pouvoir et l’instrument de la procédure adoptée, ainsi que cette référence de dossier :')}{' '}
        <code className="break-all">{caseId}</code>
      </p>
    )
  return (
    <Select required={required} name={name} label={label}>
      {!required && <option value="">{t('No mandate used', 'Aucun mandat invoqué')}</option>}
      {mandates.map((row) => (
        <option key={row.id} value={row.id}>
          {row.powers.join(', ')} · {row.sourceInstrument}
        </option>
      ))}
    </Select>
  )
}
