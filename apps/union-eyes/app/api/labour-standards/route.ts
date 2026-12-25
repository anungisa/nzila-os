/**
 * Canadian Labour Standards — Jurisdictions List
 *
 * GET /api/labour-standards — the 14 Canadian jurisdictions, their boards, and whether a reviewed statutory rule is on record for today.
 *
 * It states no figure from the statutes. A threshold, a notice period or a holiday count is served only from a reviewed rule version with
 * its source and effective date (lib/canadian-labour-standards/rule-resolver.ts), by the route of the jurisdiction itself.
 */
import { withApi } from '@/lib/api/with-api';
import {
  WCB_BOARDS,
  LRB_BOARDS,
  type CanadianJurisdiction,
} from '@/lib/canadian-labour-standards';
import { resolveStatutoryRulesFor } from '@/lib/canadian-labour-standards/rule-resolver';

export const dynamic = 'force-dynamic';

const JURISDICTION_NAMES: Record<CanadianJurisdiction, string> = {
  federal: 'Federal (Canada Labour Code)',
  AB: 'Alberta',
  BC: 'British Columbia',
  MB: 'Manitoba',
  NB: 'New Brunswick',
  NL: 'Newfoundland and Labrador',
  NS: 'Nova Scotia',
  NT: 'Northwest Territories',
  NU: 'Nunavut',
  ON: 'Ontario',
  PE: 'Prince Edward Island',
  QC: 'Quebec',
  SK: 'Saskatchewan',
  YT: 'Yukon',
};

const ALL_JURISDICTIONS = Object.keys(JURISDICTION_NAMES) as CanadianJurisdiction[];

export const GET = withApi({
  auth: { required: true },
  openapi: {
    tags: ['Labour Standards'],
    summary: 'List the Canadian jurisdictions, their boards and whether a reviewed statutory rule is on record',
  },
}, async () => {
  const resolutions = await resolveStatutoryRulesFor(ALL_JURISDICTIONS, new Date());
  return ALL_JURISDICTIONS.map((code) => {
    const resolution = resolutions.get(code)!;
    return {
      code,
      name: JURISDICTION_NAMES[code],
      wcbBoard: WCB_BOARDS[code]?.acronym ?? null,
      lrbBoard: LRB_BOARDS[code]?.acronym ?? null,
      ruleStatus: resolution.status,
      reviewedRuleCount: resolution.rules.length,
    };
  });
});
