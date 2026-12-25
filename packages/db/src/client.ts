/**
 * Nzila OS — Drizzle Postgres client
 *
 * Reuse a single connection pool across the process.
 * DATABASE_URL comes from environment.
 *
 * Lazy initialization: the connection is only established on first use,
 * so importing this module at build time does not throw.
 */
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from './schema'

type DbType = ReturnType<typeof drizzle<typeof schema>>

let _db: DbType | undefined

function getDb(): DbType {
  if (!_db) {
    const connectionString = process.env.DATABASE_URL
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is required')
    }
    const poolSize = Number(process.env.DATABASE_POOL_SIZE ?? '20')
    const sql = postgres(connectionString, { max: poolSize, idle_timeout: 30 })
    _db = drizzle(sql, { schema })
  }
  return _db
}

export const db = new Proxy({} as DbType, {
  get(_target, prop) {
    const runtimeDb = getDb() as unknown as Record<PropertyKey, unknown>
    return runtimeDb[prop]
  },
  has(_target, prop) {
    return prop in getDb()
  },
}) as DbType

export type Database = DbType

/**
 * Run one unusually heavy read on its own connection and close it afterwards.
 *
 * A PostgreSQL backend keeps its largest working set until its connection ends.
 * On the shared pool, a catalogue-wide inspection would leave that memory behind
 * on every connection it ever touched. The login and its privileges are exactly
 * those of `db`; only the connection's lifetime differs.
 */
export async function withDisposableDatabase<T>(work: (database: DbType) => Promise<T>): Promise<T> {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('DATABASE_URL environment variable is required')
  const connection = postgres(connectionString, { max: 1, idle_timeout: 30, prepare: false })
  try {
    return await work(drizzle(connection, { schema }))
  } finally {
    await connection.end({ timeout: 5 })
  }
}
