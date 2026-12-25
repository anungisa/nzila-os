import { and, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm';
import { db } from '@/db/db';
import { statutoryRuleVersions } from '@/db/schema';

export interface GovernedStatutoryRule {
  id: string;
  jurisdiction: string;
  category: string;
  ruleKey: string;
  version: number;
  payload: Record<string, unknown>;
  source: { uri: string; digest: string; reviewedBy: string; reviewedAt: Date };
  effectiveFrom: Date;
  effectiveUntil: Date | null;
}

/** Reviewed and in force on the event date. */
const governing = (eventDate: Date) => [
  eq(statutoryRuleVersions.status, 'reviewed'),
  lte(statutoryRuleVersions.effectiveFrom, eventDate),
  or(isNull(statutoryRuleVersions.effectiveUntil), gt(statutoryRuleVersions.effectiveUntil, eventDate))!,
];

/** Only independently reviewed rules effective on the event date govern. The table opens to a signed-in caller only, inside their transaction. */
export async function resolveStatutoryRules(jurisdiction: string, eventDate: Date, category?: string) {
  const conditions = [eq(statutoryRuleVersions.jurisdiction, jurisdiction), ...governing(eventDate)];
  if (category) conditions.push(eq(statutoryRuleVersions.category, category));
  return settle(await db.select().from(statutoryRuleVersions).where(and(...conditions)));
}

/** The same decision for several jurisdictions, from one reading. */
export async function resolveStatutoryRulesFor<Code extends string>(jurisdictions: readonly Code[], eventDate: Date) {
  const rows = await db.select().from(statutoryRuleVersions).where(and(inArray(statutoryRuleVersions.jurisdiction, [...jurisdictions]), ...governing(eventDate)));
  return new Map(jurisdictions.map((code) => [code, settle(rows.filter((row) => row.jurisdiction === code))]));
}

function settle(rows: readonly (typeof statutoryRuleVersions.$inferSelect)[]) {
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.ruleKey)) return { status: 'unknown' as const, reason: 'overlapping_reviewed_versions', rules: [] };
    seen.add(row.ruleKey);
  }
  if (rows.length === 0) return { status: 'unknown' as const, reason: 'no_reviewed_rule_for_event_date', rules: [] };
  return {
    status: 'governed' as const,
    rules: rows.map((row): GovernedStatutoryRule => ({
      id: row.id,
      jurisdiction: row.jurisdiction,
      category: row.category,
      ruleKey: row.ruleKey,
      version: row.version,
      payload: row.payload,
      source: { uri: row.sourceUri, digest: row.sourceDigest, reviewedBy: row.reviewedBy!, reviewedAt: row.reviewedAt! },
      effectiveFrom: row.effectiveFrom,
      effectiveUntil: row.effectiveUntil,
    })),
  };
}
