'use client'
import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { RetentionBatchPanel } from './retention-batch-panel'
import { RetentionObligationPanel } from './retention-obligation-panel'
// Read-model projection only; no server execution module or authority evaluator enters the browser.
const modelSchema = z.discriminatedUnion('state', [z.object({ state: z.literal('adoption_required'), plan: z.null() }),
  z.object({ state: z.literal('adopted'), version: z.object({ id: z.guid(), number: z.number().int().positive(), digest: z.string().regex(/^[a-f0-9]{64}$/) }),
    window: z.enum(['effective', 'expired', 'not_yet_effective']),
    plan: z.object({ purpose: z.string(), notBefore: z.string(), expiresAt: z.string(), entries: z.array(z.object({ runId: z.guid(), sourceId: z.guid() })).min(1).max(20) }) })])
export function RetentionExecutionPlanPanel({ api, french }: { api: (path: string, body?: unknown) => Promise<unknown>; french: boolean }) {
  const [model, setModel] = useState<z.infer<typeof modelSchema> | null>(null), [error, setError] = useState(false), [busy, setBusy] = useState(false)
  const live = useRef(true), pending = useRef(false)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const c = french ? { title: 'Plan de conservation gouverné', read: 'Lire le plan adopté', missing: 'Adoption indépendante requise; aucune exécution n’est présumée.', failed: 'Le plan ne peut pas être vérifié.', note: 'Les identifiants d’exécution restent liés à cette version adoptée. Aucun calendrier ni lancement automatique n’est activé ici.', version: 'Version', effective: 'Fenêtre effective', expired: 'Fenêtre expirée', not_yet_effective: 'Fenêtre non ouverte' }
    : { title: 'Governed retention execution plan', read: 'Read adopted execution plan', missing: 'Independent adoption required; no execution is presumed.', failed: 'The plan could not be verified.', note: 'Run identities remain bound to this adopted version. No schedule or automatic execution is activated here.', version: 'Version', effective: 'Effective window', expired: 'Expired window', not_yet_effective: 'Window not open' }
  async function load() {
    if (pending.current) return
    pending.current = true; setBusy(true); setError(false)
    try { const value = modelSchema.parse(await api('/api/admin/retention/execution-plan')); if (live.current) setModel(value) }
    catch { if (live.current) { setModel(null); setError(true) } }
    finally { pending.current = false; if (live.current) setBusy(false) }
  }
  return <><section aria-label={c.title} className="space-y-3 rounded border p-4"><h2>{c.title}</h2><p>{c.note}</p>
    <button className="min-h-11 rounded border px-3 py-2" type="button" disabled={busy} onClick={() => void load()}>{c.read}</button>
    {error && <p role="alert">{c.failed}</p>}{model?.state === 'adoption_required' && <p>{c.missing}</p>}
    {model?.state === 'adopted' && <><p>{c.version}: {model.version.number} · {c[model.window]}</p><p>{model.plan.purpose}</p><p>{model.plan.notBefore} — {model.plan.expiresAt}</p><ol>{model.plan.entries.map(entry => <li key={entry.runId}>{entry.runId} · {entry.sourceId}</li>)}</ol></>}
  </section><RetentionBatchPanel api={api} french={french} /><RetentionObligationPanel api={api} french={french}/></>
}
