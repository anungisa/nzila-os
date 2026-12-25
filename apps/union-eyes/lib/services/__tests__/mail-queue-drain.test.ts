/** The every-environment queue worker also sends the case-status and correspondence e-mails, and a failure is not silent. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const caseStatus = vi.hoisted(() => vi.fn())
const correspondence = vi.hoisted(() => vi.fn())
vi.mock('@/lib/workflow/case-status-delivery', () => ({ processCaseStatusEmails: caseStatus }))
vi.mock('@/lib/correspondence/email-delivery', () => ({ processCorrespondenceEmails: correspondence }))

import { drainMailQueues } from '../notification-service'

const sent = { attempted: 1, accepted: 1, unconfirmed: 0 }

describe('drainMailQueues', () => {
  beforeEach(() => {
    caseStatus.mockReset().mockResolvedValue(sent)
    correspondence.mockReset().mockResolvedValue(sent)
  })

  it('works both queues', async () => {
    expect(await drainMailQueues()).toEqual({ caseStatus: sent, correspondence: sent, failures: [] })
  })

  it('still works the second queue when the first cannot be read, and reports the failure', async () => {
    const failure = new Error('queue unreadable')
    caseStatus.mockRejectedValue(failure)
    expect(await drainMailQueues()).toEqual({ caseStatus: null, correspondence: sent, failures: [failure] })
    expect(correspondence).toHaveBeenCalledOnce()
  })
})
