'use client'
import { useProcedureWords } from '@/components/procedure/controls'
import { isPrivilegedLabel } from '@/lib/documents/privileged-label'

/** Says, before the file is sent, who will be able to open it under a privileged label. */
export function PrivilegedLabelNote({ label, onCase }: { label: string; onCase: boolean }) {
  const t = useProcedureWords()
  if (!isPrivilegedLabel(label)) return null
  return (
    <p role="status" className="text-sm text-amber-900 md:col-span-3">
      {onCase
        ? t(
            'Only a person separately granted privileged access to this case can open this file. You will not be able to open it yourself.',
            'Seule une personne à qui un accès aux documents privilégiés de ce dossier a été accordé séparément peut ouvrir ce fichier. Vous ne pourrez pas l’ouvrir vous-même.',
          )
        : t(
            'File this document on the case it belongs to. Outside a case nobody could open it. To keep it to yourself, choose “Representative confidential”.',
            'Versez ce document au dossier auquel il appartient. Hors d’un dossier, personne ne pourrait l’ouvrir. Pour le garder pour vous, choisissez « Confidentiel au représentant ».',
          )}
    </p>
  )
}
