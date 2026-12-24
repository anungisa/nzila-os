'use client'
/**
 * The person's own membership determinations: what the adopted rights policy gives them, and any move of their branch allocation, which they may
 * dispute or appeal. The same consoles administrators use on a member's record, limited to the signed-in person and without an administrator control.
 */
import { useEffect, useState } from 'react'
import { useLocale } from 'next-intl'
import { MemberRightsPanel } from './member-rights-panel'
import { MembershipTransferConsole } from './member-lifecycle-console'
import { envelopeData, failureLanguage, readApiFailure, userFailureText } from '@/lib/client/api-envelope'

export function OwnMembership({ organizationId }: { organizationId: string | null | undefined }) {
  return organizationId ? <Own key={organizationId} /> : null
}

function Own() {
  const locale = useLocale()
  const fr = locale.startsWith('fr')
  const [memberId, setMemberId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const task = new AbortController()
    void (async () => {
      try {
        const response = await fetch('/api/members/me', { signal: task.signal, cache: 'no-store' })
        if (!response.ok) throw await readApiFailure(response)
        const { membership } = envelopeData(await response.json()) as { membership?: { memberId?: unknown } | null }
        if (task.signal.aborted) return
        // An account with no member record in this organization has no determination to show.
        if (typeof membership?.memberId === 'string') setMemberId(membership.memberId)
      } catch (problem) {
        if (!task.signal.aborted) setError(userFailureText(problem, fr ? 'Votre adhésion n’a pas pu être lue.' : 'Your membership could not be read.', failureLanguage(locale)))
      }
    })()
    return () => task.abort()
  }, [locale, fr])
  if (error) return <p role="alert" className="mt-6 text-sm text-destructive">{error}</p>
  if (!memberId) return null
  return (
    <div className="mt-6 space-y-6" data-testid="own-membership">
      <MemberRightsPanel memberId={memberId} />
      <MembershipTransferConsole own />
    </div>
  )
}
