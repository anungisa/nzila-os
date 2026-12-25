/**
 * What the platform data-source dashboard reads: how many records of public reference data (wages, union density, cost of living, contribution
 * rates) the platform holds, and the recent history of fetching them.
 *
 * It is read on the system transaction the page opens after establishing platform-staff authority (lib/platform/platform-page.ts). The
 * organizations' own claims, members and deadlines are not counted: a platform title is no standing entitlement to their content, not even as a
 * total (issue #1118). Nothing here is swallowed: a table the system role may not read, or one that does not exist, rejects and the caller shows the
 * error state; the page used to turn each such failure into a zero and an empty sync history, which is how a missing grant looked like "no data".
 */
import { sql } from 'drizzle-orm';
import type { RLSTx } from '@/lib/db/with-rls-context';
import { SYNC_LOG_OVERVIEW_COLUMNS } from './data-source-contract';

export interface SyncLogEntry {
  id: string;
  source: string;
  source_type: string;
  sync_id: string;
  started_at: string;
  completed_at: string | null;
  status: string;
  records_processed: number;
  records_inserted: number;
  records_updated: number;
  records_failed: number;
  error_message: string | null;
  sync_type: string;
}

export interface DataSourceOverview {
  externalCounts: Record<string, number>;
  syncLogs: SyncLogEntry[];
  totalExternalRecords: number;
}

type Row = Record<string, unknown>;

// The tables named here are a fixed list, never a value from a request.
const EXTERNAL_COUNTS = {
  wage_benchmarks: sql`SELECT COUNT(*)::int AS c FROM wage_benchmarks`,
  union_density: sql`SELECT COUNT(*)::int AS c FROM union_density`,
  cost_of_living_data: sql`SELECT COUNT(*)::int AS c FROM cost_of_living_data`,
  contribution_rates: sql`SELECT COUNT(*)::int AS c FROM contribution_rates`,
} as const;

export async function loadDataSourceOverview(tx: RLSTx): Promise<DataSourceOverview> {
  const count = async (query: ReturnType<typeof sql>): Promise<number> => {
    const rows = Array.from((await tx.execute(query)) as Iterable<Row>);
    return Number(rows[0]?.c ?? 0);
  };

  const externalCounts: Record<string, number> = {};
  let totalExternalRecords = 0;
  for (const [table, query] of Object.entries(EXTERNAL_COUNTS)) {
    externalCounts[table] = await count(query);
    totalExternalRecords += externalCounts[table];
  }

  // Recent sync logs (last 20)
  const syncLogs = Array.from(
    (await tx.execute(sql`
      SELECT ${sql.join(SYNC_LOG_OVERVIEW_COLUMNS.map(name => sql.identifier(name)), sql`, `)}
      FROM external_data_sync_log
      ORDER BY started_at DESC
      LIMIT 20
    `)) as Iterable<Row>,
  ) as unknown as SyncLogEntry[];

  return { externalCounts, syncLogs, totalExternalRecords };
}
