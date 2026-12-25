'use client'
import { PrivacyNoticeDeliveryPanel } from './privacy-notice-delivery-panel'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { z } from 'zod'
import { privacyNoticesCopy } from './privacy-notices-copy'
const recipient = z.object({ recipientKind: z.enum(['supervisory_authority', 'affected_individuals', 'other_organization']), recipientScope: z.string(), state: z.enum(['missing', 'pending', 'failed', 'delivery_recorded']) })
const schema = z.object({ assessment: z.object({ instrumentVersionId: z.guid(), instrumentVersion: z.number() }).nullable(),
  obligations: z.array(recipient), unresolvedAttemptIds: z.array(z.guid()), closureEligible: z.boolean(), externalDeliveryVerified: z.boolean(),
  notices: z.array(z.object({ id: z.guid(), assessment_version_id: z.guid().nullable(), recipient_kind: recipient.shape.recipientKind,
    recipient_scope: z.string(), state: z.enum(['prepared', 'approved', 'delivered', 'failed', 'acknowledged']) })) })
type Model = z.infer<typeof schema>
type Api = (path: string, body?: unknown) => Promise<unknown>
const inputClass = 'w-full rounded border p-2'
const buttonClass = 'min-h-11 rounded border px-3 py-2 disabled:opacity-50'
export function PrivacyNoticesPanel({ incidentId, closed, french, api }: { incidentId: string; closed: boolean; french: boolean; api: Api }) {
  const copy = french ? privacyNoticesCopy.fr : privacyNoticesCopy.en
  const [model, setModel] = useState<Model | null>(null), [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState(false), [saved, setSaved] = useState(false), [uncertain, setUncertain] = useState(false)
  const live = useRef(true), pending = useRef(false)
  const base = `/api/admin/operations/incidents/${incidentId}/notices`
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  async function perform(body?: unknown, noticeId?: string, form?: HTMLFormElement) {
    if (pending.current) return
    pending.current = true; setBusy(true); setError(false); setSaved(false)
    try {
      if (body) await api(noticeId ? `${base}/${noticeId}` : base, body)
      const current = schema.parse(await api(base))
      if (live.current) { setModel(current); setUncertain(false); setSaved(Boolean(body)); form?.reset() }
    } catch { if (live.current) { setError(true); if (body) setUncertain(true) } }
    finally { pending.current = false; if (live.current) setBusy(false) }
  }
  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget, data = new FormData(form)
    const selected = model?.obligations[Number(data.get('recipient'))]
    if (!selected) return
    void perform({ recipientKind: selected.recipientKind, recipientScope: selected.recipientScope, content: String(data.get('content')) }, undefined, form)
  }
  function change(event: FormEvent<HTMLFormElement>, noticeId: string) {
    event.preventDefault(); const form = event.currentTarget, data = new FormData(form), action = String(data.get('action'))
    const body = action === 'deliver' ? { action, method: data.get('method'), evidence: data.get('evidence') }
      : action === 'fail' ? { action, reason: data.get('reason') }
      : action === 'acknowledge' ? { action, evidence: data.get('evidence') } : { action }
    void perform(body, noticeId, form)
  }
  return <section className="space-y-3 rounded border p-3" aria-label={copy.title}>
    <h3 className="font-semibold">{copy.title}</h3><p>{copy.note}</p>
    <button type="button" className={buttonClass} disabled={busy} onClick={() => { setOpen(true); void perform() }}>{open ? copy.refresh : copy.open}</button>
    {error && <p role="alert">{copy.failed}</p>}{saved && <p role="status">{copy.saved}</p>}{busy && <p role="status">{copy.loading}</p>}
    {open && model && <>
      {!model.assessment ? <p>{copy.missing}</p> : <p>{copy.version}: {model.assessment.instrumentVersion}</p>}
      <ul>{model.obligations.map((obligation, index) => <li key={index}>{copy.kinds[obligation.recipientKind]} · {obligation.recipientScope} · {copy.state[obligation.state]}</li>)}</ul>
      {model.unresolvedAttemptIds.length > 0 && <p>{copy.pending}: {model.unresolvedAttemptIds.length}</p>}
      {model.closureEligible && <p>{copy.closure}</p>}
      {!closed && model.assessment && model.obligations.length > 0 && <form onSubmit={prepare} className="space-y-2" aria-label={copy.prepare}>
        <label className="block">{copy.recipient}<select name="recipient" className={inputClass}>{model.obligations.map((o, index) => <option key={index} value={index}>{copy.kinds[o.recipientKind]} · {o.recipientScope}</option>)}</select></label>
        <label className="block">{copy.content}<textarea name="content" className={inputClass} required minLength={20} maxLength={20000} /></label>
        <button className={buttonClass} disabled={busy || uncertain}>{copy.prepare}</button>
      </form>}
      <h4>{copy.retained}</h4><ol>{model.notices.map(notice => {
        const current = notice.assessment_version_id !== null && notice.assessment_version_id === model.assessment?.instrumentVersionId
        const actions = [ ...(current && !closed && notice.state === 'prepared' ? ['approve'] : []),
          ...(current && !closed && notice.state === 'approved' ? ['deliver'] : []),
          ...(['prepared', 'approved'].includes(notice.state) ? ['fail'] : []), ...(notice.state === 'delivered' ? ['acknowledge'] : []) ] as Array<'approve' | 'deliver' | 'fail' | 'acknowledge'>
        return <li key={notice.id} className="my-3 space-y-2 rounded border p-2"><p>{notice.id} · {copy.kinds[notice.recipient_kind]} · {notice.recipient_scope} · {copy.noticeStates[notice.state]}</p>
          {!current && <p>{copy.stale}</p>}
          {current && !closed && <PrivacyNoticeDeliveryPanel base={`${base}/${notice.id}/delivery`} approved={notice.state==='approved'} french={french} api={api}/> }
          {actions.length > 0 && <form onSubmit={event => change(event, notice.id)} aria-label={notice.id} className="space-y-2">
            <label className="block">{copy.action}<select name="action" className={inputClass}>{actions.map(action => <option key={action} value={action}>{copy[action]}</option>)}</select></label>
            <label className="block">{copy.method}<input name="method" className={inputClass} maxLength={100} /></label>
            <label className="block">{copy.evidence}<input name="evidence" className={inputClass} maxLength={2000} /></label>
            <label className="block">{copy.reason}<input name="reason" className={inputClass} maxLength={2000} /></label>
            <button className={buttonClass} disabled={busy || uncertain}>{copy.submit}</button>
          </form>}
        </li>
      })}</ol>
    </>}
  </section>
}
