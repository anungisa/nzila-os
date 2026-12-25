/** Actual SQL mutation proves organization scoping. Auth-context port is controlled;
 * native gateway role enforcement remains a separate integration qualification.
 */
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ context: undefined as unknown }))
vi.mock('@nzila/db/client', () => ({ db: {} }))
vi.mock('../../../../../packages/platform-auth/src/auth-db', () => ({ authDb: {}, getAuthContext: () => state.context }))
vi.mock('@nzila/db/schema', async () => ({ authUserSessions: (await import('../../../../../packages/db/src/schema/auth')).authUserSessions }))
vi.mock('next/headers', () => ({ cookies: vi.fn() }))
const { revokeUserOrganizationSessions } = await import('../../../../../packages/platform-auth/src/password/session')
let pg: PGlite
const org = randomUUID(), other = randomUUID()
beforeEach(async () => {
  pg = new PGlite()
  await pg.exec('CREATE SCHEMA user_management;CREATE TABLE user_management.user_sessions(session_id uuid PRIMARY KEY,user_id text,organization_id uuid,is_active boolean)')
  for (const [user, organization] of [['member',org],['member',other],['member',null],['someone-else',org]] as const)
    await pg.query('INSERT INTO user_management.user_sessions VALUES($1,$2,$3,true)',[randomUUID(),user,organization])
  state.context={phase:'system',operation:'revoke-sessions',actorUserId:'admin',targetUserId:'member',organizationId:org,reason:'Synthetic institution exit'}
})
afterEach(async () => pg.close())
const executor=()=>drizzle(pg) as unknown as NonNullable<Parameters<typeof revokeUserOrganizationSessions>[2]>
it('ends only the selected organization sessions and preserves other organization/global identity and other user sessions',async()=>{
  await revokeUserOrganizationSessions('member',org,executor())
  const rows=(await pg.query<{user_id:string;organization_id:string|null;is_active:boolean}>('SELECT user_id,organization_id,is_active FROM user_management.user_sessions')).rows
  expect(rows).toEqual(expect.arrayContaining([
    {user_id:'member',organization_id:org,is_active:false},{user_id:'member',organization_id:other,is_active:true},
    {user_id:'member',organization_id:null,is_active:true},{user_id:'someone-else',organization_id:org,is_active:true}]))
  await revokeUserOrganizationSessions('member',org,executor())
  expect((await pg.query('SELECT user_id,organization_id,is_active FROM user_management.user_sessions')).rows).toEqual(rows)
})
it.each(['absent','other-organization','other-user','wrong-operation'])('refuses %s context without changing any session',async defect=>{
  if(defect==='absent')state.context=undefined
  else state.context={...(state.context as object),...(defect==='other-organization'?{organizationId:other}:defect==='other-user'?{targetUserId:'someone-else'}:{operation:'membership-state'})}
  await expect(revokeUserOrganizationSessions('member',org,executor())).rejects.toThrow('Exact organization-bound session revocation context required')
  expect((await pg.query('SELECT count(*)::int n FROM user_management.user_sessions WHERE is_active')).rows).toEqual([{n:4}])
})
