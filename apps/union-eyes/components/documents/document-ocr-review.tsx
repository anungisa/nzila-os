'use client'
import { useState } from 'react'
import { useLocale } from 'next-intl'
import { useWorkspaceFetch } from '@/lib/hooks/use-canonical-actor-scope'
import { interpretOcr, ocrCopy } from '@/lib/documents/ocr-intake'

/** A request is never a grant. The backend decides current processing authority
 * and returns only an audited exact-version machine revision requiring review.
 */
export function DocumentOcrReview({ documentId, name }: { documentId: string; name: string }) {
  const copy = ocrCopy(useLocale()), { request, assertCurrent } = useWorkspaceFetch()
  const [busy, setBusy] = useState(false), [text, setText] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  async function extract() {
    if (busy) return
    setBusy(true); setText(null); setNotice(null)
    try {
      const response = await request(`/api/documents/${documentId}/ocr`, { method: 'POST' })
      const body: unknown = await response.json()
      assertCurrent()
      const result = interpretOcr(response.status, body)
      const data = body && typeof body === 'object' ? (body as { data?: Record<string, unknown> }).data : undefined
      if (result.kind === 'review' && data?.documentId === documentId && typeof data.versionId === 'string'
          && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data.versionId)
          && data.state === 'machine_extraction' && data.authoritative === false && data.reviewRequired === true) {
        setText(result.text); setNotice(copy.review)
      } else setNotice(result.kind === 'denied' ? copy.denied : result.kind === 'unavailable' ? copy.unavailable : copy.failed)
    } catch {
      try { assertCurrent(); setNotice(copy.failed) } catch { /* Disposed account/organization workspace. */ }
    } finally {
      try { assertCurrent(); setBusy(false) } catch { /* The old workspace must not update. */ }
    }
  }
  return <div role="group" aria-label={`${copy.existing}: ${name}`} className="w-full space-y-2">
    <button type="button" disabled={busy} onClick={() => void extract()} className="rounded border px-3 py-2 text-sm disabled:opacity-50">
      {busy ? copy.processing : copy.extract}
    </button>
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {text !== null && <textarea aria-label={copy.review} value={text} readOnly rows={6} className="w-full rounded border p-2 text-sm" />}
  </div>
}
