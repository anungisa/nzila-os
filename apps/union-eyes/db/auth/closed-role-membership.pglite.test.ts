import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { creatorAdminEdgeSql } from './closed-role-membership'
import { PRIVATE_ROLE_ISOLATED_SQL } from '../../lib/operations/catalog-admission-core.mjs'

let db: PGlite
const tolerated = async (role: string) => (await db.query<{ holder: string }>(
  `SELECT member.rolname AS holder FROM pg_auth_members e JOIN pg_roles member ON member.oid=e.member
   WHERE e.roleid=$1::regrole AND ${creatorAdminEdgeSql('e')} ORDER BY 1`, [role])).rows.map(row => row.holder)

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE operator_login LOGIN CREATEROLE; CREATE ROLE second_creator LOGIN CREATEROLE; CREATE ROLE bystander NOLOGIN;
    SET ROLE operator_login;
    CREATE ROLE made NOLOGIN; CREATE ROLE made_owned NOLOGIN; CREATE ROLE made_set NOLOGIN; CREATE ROLE made_inherit NOLOGIN; CREATE ROLE made_twice NOLOGIN;
    RESET ROLE;
    GRANT made_owned TO bystander WITH INHERIT TRUE, SET TRUE;
    GRANT made_set TO second_creator WITH INHERIT FALSE, SET TRUE;
    GRANT made_inherit TO second_creator WITH INHERIT TRUE, SET FALSE;
    GRANT made_twice TO second_creator WITH ADMIN TRUE, INHERIT FALSE, SET FALSE;
    CREATE ROLE plain NOLOGIN; GRANT plain TO bystander WITH ADMIN TRUE, INHERIT FALSE, SET FALSE;
  `)
})
afterAll(async () => db?.close())

it('names only the one ADMIN-only edge PostgreSQL records for the login that created the role', async () => {
  expect(await tolerated('made')).toEqual(['operator_login'])
  expect(await tolerated('made_owned')).toEqual(['operator_login'])
  // The edges that let their holder use the role are never the tolerated one.
  expect(await tolerated('made_set')).toEqual(['operator_login'])
  expect(await tolerated('made_inherit')).toEqual(['operator_login'])
})
it('tolerates neither of two ADMIN edges, nor an ADMIN edge held by a role that cannot create roles', async () => {
  expect(await tolerated('made_twice')).toEqual([])
  expect(await tolerated('plain')).toEqual([])
})
it('agrees with the reviewed isolation rule wherever that rule applies', async () => {
  for (const role of ['made', 'made_set', 'made_inherit', 'made_twice', 'plain']) {
    const { rows } = await db.query<{ isolated: boolean; closed: boolean }>(`SELECT ${PRIVATE_ROLE_ISOLATED_SQL} AS isolated,
      NOT EXISTS(SELECT FROM pg_auth_members e WHERE (e.roleid=r.oid AND NOT ${creatorAdminEdgeSql('e')}) OR e.member=r.oid) AS closed
      FROM pg_roles r WHERE r.rolname=$1`, [role])
    expect(rows[0].closed).toBe(rows[0].isolated)
  }
})
