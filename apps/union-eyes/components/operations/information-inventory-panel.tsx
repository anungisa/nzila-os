'use client'
import { useEffect, useRef, useState } from 'react'
import { dataClassName } from '@/lib/retention/data-class-words'
import { z } from 'zod'
import { informationInventorySchema } from '@/lib/retention/information-inventory-contract'
const responseSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('adoption_required'), inventory: z.null(), exportAuthorized: z.literal(false), externalCopiesVerified: z.literal(false) }),
  z.object({ state: z.literal('adopted'), inventory: informationInventorySchema, version: z.object({ id: z.guid(), number: z.number().int().positive(), digest: z.string().regex(/^[a-f0-9]{64}$/) }), exportAuthorized: z.literal(false), externalCopiesVerified: z.literal(false) }),
])
export function InformationInventoryPanel({ api, french }: { api: (path: string) => Promise<unknown>; french: boolean }) {
  const [model, setModel] = useState<z.infer<typeof responseSchema> | null>(null), [error, setError] = useState(false), [busy, setBusy] = useState(false)
  const live = useRef(true), pending = useRef(false)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const copy = french ? { title: 'Inventaire institutionnel des informations et copies', read: 'Lire l’inventaire adopté', missing: 'Adoption indépendante requise; la couverture manquante n’est pas un inventaire vide.', failed: 'Lecture de l’inventaire non vérifiée.', note: 'Inventaire documentaire adopté; ne prouve ni l’existence des copies externes ni une autorisation d’exportation ou de suppression.', controller: 'Responsable', version: 'Version', purpose: 'Finalités', copies: 'Copies déclarées' }
    : { title: 'Institutional information and copy inventory', read: 'Read adopted inventory', missing: 'Independent adoption required; missing coverage is not an empty inventory.', failed: 'Inventory read could not be verified.', note: 'Adopted documentary inventory; it proves neither external copy existence nor export or disposal authorization.', controller: 'Controller', version: 'Version', purpose: 'Purposes', copies: 'Declared copies' }
  async function load() {
    if (pending.current) return
    pending.current = true; setBusy(true); setError(false)
    try { const data = responseSchema.parse(await api('/api/admin/retention/inventory')); if (live.current) setModel(data) }
    catch { if (live.current) { setModel(null); setError(true) } }
    finally { pending.current = false; if (live.current) setBusy(false) }
  }
  return <section aria-label={copy.title} className="space-y-3 rounded border p-4"><h2>{copy.title}</h2><p>{copy.note}</p>
    <button type="button" className="min-h-11 rounded border px-3 py-2" disabled={busy} onClick={() => void load()}>{copy.read}</button>
    {error && <p role="alert">{copy.failed}</p>}
    {model?.state === 'adoption_required' && <p>{copy.missing}</p>}
    {model?.state === 'adopted' && <><p>{copy.version}: {model.version.number} · {copy.controller}: {model.inventory.controllerReference}</p><ol>{model.inventory.classes.map(entry => <li key={entry.dataClass} className="my-3 rounded border p-2"><h3>{dataClassName(entry.dataClass, french)}</h3><p>{copy.purpose}: {entry.purposes.join('; ')}</p><p>{entry.retentionBasis}</p><p>{copy.copies}: {entry.copies.length}</p><ul>{entry.copies.map(copy => <li key={copy.copyId}>{copy.copyId} · {copy.systemId} · {(french ? { ordinary: 'Ordinaire', confidential: 'Confidentiel', restricted: 'Restreint' } : { ordinary: 'Ordinary', confidential: 'Confidential', restricted: 'Restricted' })[copy.classification]}</li>)}</ul></li>)}</ol></>}
  </section>
}
