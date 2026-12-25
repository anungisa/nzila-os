/**
 * A letter from draft to a mailbox, on the canonical database under its restricted roles: the real correspondence services, approval,
 * signature, queue, worker, suppression check and installed mail SDK, posting over HTTP to a mailbox this test owns. What the product says
 * about each letter is compared with what that mailbox holds. It is not evidence about the mail provider or any real inbox.
 */
import { createHash, randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import pg from 'pg'
import postgres from 'postgres'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { serializeRawDates } from '@/db/driver-dates'
import { systemContextStorage } from '@/db/system-context-storage'
import { withCanonicalTenantScope } from '@/lib/db/canonical-transaction-scope'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { closeNativeCanonicalSessions, installNativeBusinessContext, installNativeCloneEnvironment, nativeActionUrl, openNativeCanonicalClone,
  withNativeCanonicalActor } from '@/scripts/runtime/native-canonical-fixture'
import { seedDeclaredCanonicalActor } from './native-declared-actor'

const seam = vi.hoisted(() => ({ system: null as null | ((work: (tx: RLSTx) => Promise<unknown>) => Promise<unknown>) }))
const activeDb = vi.hoisted(() => async () => {
  const [{ getActiveSystemDb }, { getActiveTenantDb }] = await Promise.all([import('@/db/system-context-storage'), import('@/db/tenant-context-storage')])
  return { db: new Proxy({}, { get(_target, key) {
    const tx = getActiveSystemDb() ?? getActiveTenantDb()
    if (!tx) throw new Error('A native transaction is required')
    const value = Reflect.get(tx, key)
    return typeof value === 'function' ? value.bind(tx) : value
  } }) }
})
const systemContext = vi.hoisted(() => (work: (tx: RLSTx) => Promise<unknown>) => {
  if (!seam.system) throw new Error('The native system connection is required')
  return seam.system(work)
})
vi.mock('@/db/db', activeDb)
vi.mock('@/db', activeDb)
vi.mock('@/lib/db/system-transaction-scope', () => ({ withSystemContext: systemContext }))
vi.mock('@/lib/db/with-rls-context', () => ({
  withSystemContext: systemContext,
  withRLSContext: async (context: { organizationId: string }, work: (tx: RLSTx) => Promise<unknown>) => {
    const { canonicalTenantPrincipal, nestedCanonicalTenantScope } = await import('@/lib/db/canonical-transaction-scope')
    const principal = canonicalTenantPrincipal()
    if (!principal) throw new Error('A signed-in person is required')
    const nested = await nestedCanonicalTenantScope(principal.userId, context.organizationId, work as never)
    if (!nested.nested) throw new Error('The request transaction is required')
    return nested.value
  },
}))
// Loaded once the mailbox address is set: the mail SDK reads it on import, and nothing here may reach the real provider.
let mail: typeof import('@/lib/correspondence/email-delivery'), letters: typeof import('@/lib/services/correspondence-service')

const ORG = randomUUID(), FOREIGN = randomUUID()
const people = { drafter: randomUUID(), approver: randomUUID(), signer: randomUUID(), stranger: randomUUID() }
type Person = keyof typeof people
type Message = { id: string; key: string; to: string; subject: string; text: string }
const inbox: Message[] = []
let answer: 'accept' | 'keep-then-drop' | 'refuse' = 'accept'
let operator: pg.Client, runtime: ReturnType<typeof postgres>, system: ReturnType<typeof postgres>, mailbox: Server
let fixture: Awaited<ReturnType<typeof openNativeCanonicalClone>> | undefined, restoreEnvironment: (() => void) | undefined

const as = <T>(who: Person, work: () => Promise<T>, organizationId = ORG): Promise<T> =>
  withNativeCanonicalActor(people[who], organizationId, binding => drizzle(runtime).transaction(async transaction => {
    const tx = transaction as unknown as RLSTx
    await tx.execute(sql`SET LOCAL ROLE union_eyes_runtime`)
    await installNativeBusinessContext(statement => tx.execute(statement), binding)
    return withCanonicalTenantScope(tx, binding, work)
  })) as Promise<T>

/** Drafted, independently approved and signed; not yet queued. */
async function signedLetter(recipients: string[], body = 'We request a meeting on the grievance.') {
  const letter = await as('drafter', () => letters.createCorrespondence({ organizationId: ORG, subject: 'Request to meet', body, draftedBy: people.drafter,
    assignedSignerId: people.signer, recipients: recipients.map((email, index) => ({ name: `Recipient ${index}`, email })) }))
  await as('drafter', () => letters.submitForReview(letter.id, { actorUserId: people.drafter }))
  await as('approver', () => letters.approveCorrespondence(letter.id, { actorUserId: people.approver }))
  const imageUrl = 'data:image/png;base64,c3ludGhldGlj'
  const signature = await as('signer', () => letters.saveUserSignature({ organizationId: ORG, userId: people.signer, displayName: 'Synthetic Signer',
    displayTitle: 'President', source: 'typed', imageUrl, imageHash: createHash('sha256').update('synthetic').digest('hex') }))
  await as('signer', () => letters.signCorrespondence(letter.id, { actorUserId: people.signer, signatureId: signature.id }))
  return letter
}
const queue = (id: string) => as('drafter', () => mail.queueCorrespondenceEmail(id, ORG, people.drafter))
const shown = async (id: string) => ({ delivery: await as('drafter', () => mail.settleCorrespondenceEmail(id, ORG, people.drafter)),
  letter: (await as('drafter', () => letters.getCorrespondenceById(id)))?.status })
const received = (address: string) => inbox.filter(message => message.to === address)
const address = (name: string) => `${name}.${randomUUID().slice(0, 8)}@example.test`

beforeAll(async () => {
  if (!process.env.UE_NATIVE_RUNTIME_URL && process.env.UE_NATIVE_TEMPLATE_URL) {
    fixture = await openNativeCanonicalClone(process.env.UE_NATIVE_TEMPLATE_URL)
    restoreEnvironment = installNativeCloneEnvironment(fixture)
  }
  if (!process.env.UE_NATIVE_RUNTIME_URL) throw new Error('An owned canonical database or template is required')
  mailbox = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    if (answer === 'refuse') { response.writeHead(422, { 'content-type': 'application/json' }).end(JSON.stringify({ name: 'validation_error', message: 'refused', statusCode: 422 })); return }
    const key = String(request.headers['idempotency-key'] ?? ''), sent = JSON.parse(body) as { to: string | string[]; subject: string; text: string }
    let message = inbox.find(entry => entry.key === key)
    if (!message) inbox.push(message = { id: randomUUID(), key, to: [sent.to].flat().join(), subject: sent.subject, text: sent.text })
    if (answer === 'keep-then-drop') { request.socket.destroy(); return }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: message.id }))
  })
  await new Promise<void>(resolve => mailbox.listen(0, '127.0.0.1', resolve))
  const listening = mailbox.address()
  if (!listening || typeof listening === 'string') throw new Error('The mailbox has no address')
  vi.stubEnv('RESEND_BASE_URL', `http://127.0.0.1:${listening.port}`)
  vi.stubEnv('RESEND_API_KEY', 're_local_mailbox_only')
  vi.stubEnv('RESEND_FROM_EMAIL', 'letters@example.test')
  vi.stubEnv('EVIDENCE_SEAL_KEY', 'correspondence-inbox-local-seal-key-with-no-authority')
  mail = await import('@/lib/correspondence/email-delivery'); letters = await import('@/lib/services/correspondence-service')
  operator = new pg.Client({ connectionString: process.env.UE_AUTHORITY_COMBINED_URL })
  await operator.connect()
  runtime = postgres(nativeActionUrl('union_eyes_runtime'), { max: 3, onnotice: () => undefined })
  system = postgres(nativeActionUrl('union_eyes_system'), { max: 2, onnotice: () => undefined })
  serializeRawDates(runtime); serializeRawDates(system)
  seam.system = work => drizzle(system).transaction(async transaction => {
    const tx = transaction as unknown as RLSTx
    await tx.execute(sql`SET LOCAL ROLE union_eyes_system`)
    await tx.execute(sql`SELECT set_config('app.current_user_id','',true), set_config('app.current_org_id','',true)`)
    return systemContextStorage.run(tx as never, () => work(tx))
  })
  for (const id of [ORG, FOREIGN]) await operator.query(`INSERT INTO organizations(id,name,slug,organization_type,hierarchy_path,hierarchy_level,sectors,clc_affiliated,member_count,active_member_count,settings,features_enabled,status,created_at,updated_at,remittance_day)
    VALUES($1,'Synthetic correspondence inbox',$2,'local','{}',0,'{}',false,0,0,'{}','{}','active',now(),now(),1)`, [id, 'letters-' + id])
  await seedDeclaredCanonicalActor(operator, people.drafter, ORG, 'steward')
  await seedDeclaredCanonicalActor(operator, people.approver, ORG, 'officer')
  await seedDeclaredCanonicalActor(operator, people.signer, ORG, 'president')
  await seedDeclaredCanonicalActor(operator, people.stranger, FOREIGN, 'officer')
  // Opening the dashboard gives each person a profile; letters refer to it.
  for (const id of Object.values(people)) await operator.query('INSERT INTO profiles (user_id) VALUES ($1)', [id])
}, 180_000)

afterAll(async () => {
  await runtime?.end({ timeout: 5 }); await system?.end({ timeout: 5 }); await operator?.end()
  if (mailbox) { mailbox.closeAllConnections(); await new Promise<void>(resolve => mailbox.close(() => resolve())) }
  await closeNativeCanonicalSessions(); restoreEnvironment?.(); await fixture?.dispose(); vi.unstubAllEnvs()
})

it('says a letter is sent only when the mailbox holds each copy, once, exactly as signed', async () => {
  answer = 'accept'
  const [first, second] = [address('employer'), address('counsel')]
  const letter = await signedLetter([first, second])
  expect(await queue(letter.id)).toMatchObject({ state: 'queued', tasks: 2 })
  expect(await shown(letter.id)).toEqual({ delivery: { state: 'queued', accepted: 0, total: 2 }, letter: 'signed' })
  expect([...received(first), ...received(second)]).toEqual([])

  expect(await mail.processCorrespondenceEmails()).toEqual({ attempted: 2, accepted: 2, unconfirmed: 0 })
  for (const to of [first, second]) expect(received(to)).toEqual([expect.objectContaining({ subject: `${letter.referenceNumber} — Request to meet`,
    text: `We request a meeting on the grievance.\n\nSynthetic Signer\nPresident\n${letter.referenceNumber}` })])
  expect(await shown(letter.id)).toEqual({ delivery: { state: 'accepted', accepted: 2, total: 2 }, letter: 'dispatched' })
  const receipts = await operator.query(`SELECT external_event_id FROM notification_delivery_log WHERE organization_id=$1 AND event='accepted' ORDER BY 1`, [ORG])
  expect(receipts.rows.map(row => row.external_event_id)).toEqual([...received(first), ...received(second)].map(message => message.id).sort())

  expect(await mail.processCorrespondenceEmails()).toEqual({ attempted: 0, accepted: 0, unconfirmed: 0 })
  expect([received(first).length, received(second).length]).toEqual([1, 1])
}, 120_000)

it('does not claim a letter was sent when the answer is lost, and the retry leaves one copy', async () => {
  answer = 'keep-then-drop'
  const to = address('lost-answer'), letter = await signedLetter([to])
  await queue(letter.id)
  expect(await mail.processCorrespondenceEmails()).toEqual({ attempted: 1, accepted: 0, unconfirmed: 1 })
  expect(received(to)).toHaveLength(1)
  expect(await shown(letter.id)).toEqual({ delivery: { state: 'queued', accepted: 0, total: 1 }, letter: 'signed' })

  answer = 'accept'
  expect(await mail.processCorrespondenceEmails(), 'the retry waits').toMatchObject({ attempted: 0 })
  await operator.query(`UPDATE notification_queue SET next_retry_at=now()-interval '1 second' WHERE organization_id=$1 AND status='retrying'`, [ORG])
  expect(await mail.processCorrespondenceEmails()).toEqual({ attempted: 1, accepted: 1, unconfirmed: 0 })
  expect(received(to)).toHaveLength(1)
  expect(await shown(letter.id)).toEqual({ delivery: { state: 'accepted', accepted: 1, total: 1 }, letter: 'dispatched' })
}, 120_000)

it('shows a refused letter as needing review, never as sent', async () => {
  answer = 'refuse'
  const to = address('refused'), letter = await signedLetter([to])
  await queue(letter.id)
  expect(await mail.processCorrespondenceEmails()).toEqual({ attempted: 1, accepted: 0, unconfirmed: 1 })
  expect(received(to)).toEqual([])
  expect(await shown(letter.id)).toEqual({ delivery: { state: 'review_required', accepted: 0, total: 1 }, letter: 'signed' })
}, 120_000)

it('sends nothing when the letter changed after it was queued, or for another organization', async () => {
  answer = 'accept'
  const to = address('changed'), letter = await signedLetter([to])
  await expect(as('stranger', () => mail.queueCorrespondenceEmail(letter.id, FOREIGN, people.stranger), FOREIGN)).rejects.toThrow(/not found/i)
  await queue(letter.id)
  await operator.query(`UPDATE correspondence SET body='Altered after signature' WHERE id=$1`, [letter.id])
  expect(await mail.processCorrespondenceEmails()).toEqual({ attempted: 0, accepted: 0, unconfirmed: 0 })
  expect(received(to)).toEqual([])
  const task = await operator.query(`SELECT status,error_message FROM notification_queue WHERE payload->>'correspondenceId'=$1`, [letter.id])
  expect(task.rows).toEqual([{ status: 'failed', error_message: 'CORRESPONDENCE_AUTHORITY_OR_CONTENT_CHANGED' }])
}, 120_000)
