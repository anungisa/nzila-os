/**
 * Direct PostgreSQL connections for owned disposable qualification fixtures.
 *
 * Test and browser code never constructs a database driver itself: it asks this
 * module, which admits only loopback targets. The operator connection also
 * requires the private, fingerprinted fixture (see fixture-auth.ts). Nothing here
 * is an application database path; application code uses the scoped data layer.
 */
import pg from 'pg'
import { ownedRuntimeOperatorUrl } from './fixture-auth'

export type OwnedFixtureClient = pg.Client

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

/** An unconnected operator client for the exact owned canonical runtime fixture. */
export function ownedRuntimeOperatorClient(): OwnedFixtureClient {
  return new pg.Client({ connectionString: ownedRuntimeOperatorUrl() })
}

/** An unconnected client for a restricted login on the same owned fixture database. */
export function ownedRuntimeRestrictedClient(connectionString: string | undefined): OwnedFixtureClient {
  if (!connectionString) throw new Error('Owned restricted fixture connection required')
  const target = new URL(connectionString)
  const operator = new URL(ownedRuntimeOperatorUrl())
  if (
    target.protocol !== operator.protocol ||
    target.hostname !== operator.hostname ||
    target.port !== operator.port ||
    target.pathname !== operator.pathname ||
    // libpq connection parameters can redirect an otherwise loopback URL.
    [...target.searchParams.keys()].some((key) => ['host', 'hostaddr', 'port', 'dbname', 'user'].includes(key))
  )
    throw new Error('Restricted connection must target the owned operator database')
  if (!target.username || target.username === operator.username)
    throw new Error('Restricted fixture login required')
  return new pg.Client({ connectionString })
}

/** An unconnected client for a separate login on an owned disposable container. */
export function ownedDisposableClient(config: {
  host?: string
  port?: number
  database?: string
  user: string
  password: string
}): OwnedFixtureClient {
  if (!config.host || !LOOPBACK_HOSTS.has(config.host) || !config.port || !config.database)
    throw new Error('Owned loopback disposable database required')
  return new pg.Client({ ...config, ssl: false })
}
