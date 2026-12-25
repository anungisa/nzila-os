/**
 * A route that acts outside the database (storage, mail, push, an outside service) may not run inside the one transaction a request
 * otherwise is: what it recorded before the effect would vanish with a later failure, and what it stored would stay behind with nothing
 * referring to it. UEQ-SEC-05.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const API = join(ROOT, 'app/api')

/** Calls that change something outside, or hand someone's data to an outside service. Reads of our own storage are not among them. */
const OUTSIDE = /\b(sendEmail|sendResendEmail|putBlob|deleteBlob|uploadBuffer|transcribeAudioWithLanguage|sendPushToDevice|sendSms|sendSMS|fetch)\(/

/** Handlers that call out while the request transaction is open, each with the reason it loses nothing. */
const ACCEPTED: Readonly<Record<string, string>> = {}

const routes = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    return entry.isDirectory() ? (entry.name === '__tests__' ? [] : routes(path)) : entry.name === 'route.ts' ? [path] : []
  })

/** The source from one exported handler to the next. */
export function handlers(source: string): Array<{ name: string; text: string }> {
  const starts = [...source.matchAll(/^(?:export )?const (\w+) = with\w+(?:<[^>]*>)?\(/gm)]
  return starts.map((start, index) => ({ name: start[1], text: source.slice(start.index, starts[index + 1]?.index) }))
}

/** True for a handler that runs inside the request transaction and calls out. */
export function callsOutInsideTheRequest(text: string): boolean {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
  if (!OUTSIDE.test(code)) return false
  if (/^(?:export )?const \w+ = with(External|Cron)/.test(code)) return false
  return !/rlsOrgContext:\s*false/.test(code) && !/requireOrg:\s*false/.test(code)
}

describe('routes that act outside the database', () => {
  it('recognises both wrappers, with and without the request transaction', () => {
    const inside = "export const POST = withRoleAuth('steward', async () => {\n  await sendEmail({})\n})"
    expect(handlers(inside).map((h) => callsOutInsideTheRequest(h.text))).toEqual([true])
    expect(callsOutInsideTheRequest(inside.replace(/\}\)$/, '}, { rlsOrgContext: false })'))).toBe(false)
    expect(callsOutInsideTheRequest("export const DELETE = withApi({ auth: { minRole: 'member' } }, async () => { await deleteBlob(x) })")).toBe(true)
    expect(callsOutInsideTheRequest("export const GET = withApi({}, async () => { // no fetch( here\n return 1 })")).toBe(false)
  })

  it('never keep the request transaction open around it', () => {
    const found = routes(API).flatMap((path) => {
      const route = relative(ROOT, path).split('\\').join('/')
      if (route.startsWith('app/api/cron/')) return []
      return handlers(readFileSync(path, 'utf8')).filter((h) => callsOutInsideTheRequest(h.text)).map((h) => `${h.name} ${route}`)
    })
    expect(found.filter((entry) => !(entry in ACCEPTED))).toEqual([])
    expect(Object.keys(ACCEPTED).filter((entry) => !found.includes(entry)), 'accepted, but no longer so').toEqual([])
  })
})
