import { describe, expect, it } from 'vitest'
import { sourceInstant } from '../source-date'
import { accountRecord } from '../historical-accounting'

describe('a date as the source wrote it (UEQ-MIG-01)', () => {
  it.each([
    ['2021-02-28', '2021-02-28T00:00:00.000Z'],
    ['2020-02-29', '2020-02-29T00:00:00.000Z'],
    [' 2019-04-05 ', '2019-04-05T00:00:00.000Z'],
    ['2019-04-05T09:30:00Z', '2019-04-05T09:30:00.000Z'],
    ['2019-04-05T09:30:00.5-04:00', '2019-04-05T13:30:00.500Z'],
    ['2019-04-05 23:30+0530', '2019-04-05T18:00:00.000Z'],
  ])('reads %s', (raw, instant) => expect(sourceInstant(raw)?.toISOString()).toBe(instant))

  const IMPOSSIBLE = ['2021-02-30', '2021-04-31', '2021-02-29', '2021-13-01', '2021-00-10', '5', '2019', '04/05/2019', '5 April 2019', '2019-4-5',
    '2019-04-05T24:00:00Z', '2019-04-05T09:30:00', '2019-04-05T09:30:00+15:00', '0001-01-01', '', 'unknown']
  it.each(IMPOSSIBLE)('reads no date in "%s"', (raw) => expect(sourceInstant(raw)).toBeNull())
  it('reads no date in a number or nothing', () => {
    for (const raw of [5, null, undefined, {}]) expect(sourceInstant(raw)).toBeNull()
  })

  it.each(['2021-02-30', '5', '04/05/2019'])('holds a historical record dated "%s" as undated, never dated by a guess', (date) => {
    const record = { external_case_id: 'H-1', title: 'A', description: 'B', type: 'discipline', status: 'filed', filed_date: '2019-04-05', historical: { decisions: [{ decision: 'denied', decided_at: date }] } }
    const held = accountRecord(record as never, undefined)
    expect(held.holds.map((hold) => hold.reason)).toContain('ARTEFACT_UNDATED')
    expect(held.artefacts.filter((artefact) => artefact.family === 'decision')).toEqual([])
  })
})
