/** No API handler needs a database verb the canonical source grants to no role (see scripts/runtime/storage-grant-census.ts). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ACCEPTED, isAccepted, runCensus } from '../runtime/storage-grant-census'

describe('storage-grant census', () => {
  it('finds no handler that can only fail with a permission error', () => {
    const { handlers, findings } = runCensus()
    expect(handlers).toBeGreaterThan(1500)
    expect(findings.filter((finding) => !isAccepted(finding))).toEqual([])
    // An acceptance that no longer matches anything is a stale statement.
    expect(ACCEPTED.filter((entry) => !findings.some((finding) => finding.at === entry.at && finding.need === entry.need))).toEqual([])
  })

  describe('on a small application', () => {
    let root: string
    const write = (file: string, text: string) => { mkdirSync(path.join(root, path.dirname(file)), { recursive: true }); writeFileSync(path.join(root, file), text) }
    beforeAll(() => {
      root = mkdtempSync(path.join(tmpdir(), 'ue-grants-'))
      write('lib/operations/catalog-v2-decisions.json', JSON.stringify({
        entries: [
          { table: 'readable', runtime: ['SELECT'], system: [] },
          { table: 'journal', runtime: ['INSERT'], system: [] },
          { table: 'sealed', runtime: [], system: [] },
          { table: 'by_column', runtime: [], system: [] },
        ],
        currentSecurity: { approvedColumnGrants: [{ schema: 'public', table: 'by_column', role: 'union_eyes_runtime', privilege: 'SELECT' }] },
      }))
      write('db/schema/index.ts', "export const readable = pgTable('readable', {})\nexport const journal = pgTable('journal', {})\nexport const sealed = pgTable('sealed', {})\nexport const byColumn = pgTable('by_column', {})\n")
      write('lib/service.ts', "import { readable, sealed } from '@/db/schema'\nexport class Service { read(tx) { return tx.select().from(readable) } remove(tx) { return tx.delete(readable).where(true) } }\nexport const service = new Service()\nexport async function open(tx) { requireContainedStorageAuthority('sealed'); return tx.select().from(sealed) }\n")
      const route = (name: string, body: string) => write(`app/api/${name}/route.ts`, `import { byColumn, journal, readable, sealed } from '@/db/schema'\nimport { open, service } from '@/lib/service'\n${body}`)
      route('ok', 'export const GET = async (tx) => [await service.read(tx), await tx.query.readable, await tx.select().from(byColumn), await tx.insert(journal).values({}), await open(tx)]')
      route('through-a-method', 'export const POST = async (tx) => service.remove(tx)')
      route('raw', 'export const GET = async (tx) => tx.execute(sql`SELECT id FROM public."sealed"`)')
      route('returning', 'export const POST = async (tx) => tx.insert(journal).values({}).returning({ id: journal.id })')
      route('factory', "const { GET, POST } = crudRoutes({ table: readable })\nexport { GET, POST }")
      route('contained', "const { GET } = containedStorageHandlers('sealed', crudRoutes({ table: sealed }))\nexport { GET }")
    })
    afterAll(() => rmSync(root, { recursive: true, force: true }))

    it('follows methods, raw statements, RETURNING and the route factory, and stops at a refusal', () => {
      const found = [...new Set(runCensus(root).findings.map((finding) => `${finding.handlers.join()}: ${finding.need}`))].sort()
      expect(found).toEqual([
        'GET api/raw: SELECT sealed',
        'POST api/factory: INSERT readable',
        'POST api/returning: SELECT journal',
        'POST api/through-a-method: DELETE readable',
      ])
    })
  })
})
