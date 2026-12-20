import { describe, expect, it } from 'vitest';
import { inspectInstitutionalMandate, type InstitutionalMandateScope } from '../institutional-mandate';
import { NOW, ORG, ORG_B, U, APPROVAL_ID, facts, mandate, recusal, ref, ago } from '../../authority/__tests__/fixtures';

const scope: InstitutionalMandateScope = {
  institutionId: ORG, ceremonyId: APPROVAL_ID, actorUserId: U.president,
  governingInstrumentHash: 'a'.repeat(64), operation: 'open',
};
const m = mandate({ principalUserId: U.president, grantedBy: U.other,
  kind: 'executive_office', powers: ['oci:open'], scope: { resourceIds: [APPROVAL_ID] },
  sourceInstrument: 'sha256:' + scope.governingInstrumentHash });
const context = (over: Partial<typeof m> = {}) => facts(U.president, ['executive'], { mandates: [{...m,...over}] });
describe('OCI prospective institutional mandate inspection', () => {
  it('recognizes only an exact live scoped mandate without authorizing a command', () => {
    expect(inspectInstitutionalMandate(scope, context(), NOW)).toEqual({
      status:'matching_record', mandateId:m.id, commandAuthorized:false, publicationAuthorized:false,
    });
  });
  it('refuses general office authority, wrong operation, scope or governing instrument', () => {
    for (const over of [{powers:['approve']},{powers:['oci:vote']},{scope:{}},
      {scope:{resourceIds:[U.other]}},{sourceInstrument:'sha256:'+'b'.repeat(64)},
      {kind:'supervisory' as const}]) {
      expect(inspectInstitutionalMandate(scope,context(over),NOW).status).toBe('unestablished');
    }
  });
  it('refuses expired, self-issued, foreign and unaccepted mandates', () => {
    for (const over of [{expiresAt:ago(1)},{grantedBy:U.president},{organizationId:ORG_B},
      {requiresAcceptance:true,acceptedAt:null}]) {
      expect(inspectInstitutionalMandate(scope,context(over),NOW).status).toBe('unestablished');
    }
  });
  it('refuses missing authentication, actor mismatch, membership and recusal', () => {
    const f=context();
    for (const bad of [{...f,principal:{...f.principal,authenticated:false}},
      {...f,principal:{...f.principal,userId:U.other}},{...f,memberships:[]},
      {...f,recusals:[recusal({principalUserId:U.president,resource:ref('approval_request',APPROVAL_ID)})]}]) {
      expect(inspectInstitutionalMandate(scope,bad,NOW).status).toBe('unestablished');
    }
  });
  it('refuses ambiguous duplicate mandates and malformed operation/time', () => {
    const f=context();
    expect(inspectInstitutionalMandate(scope,{...f,mandates:[m,m]},NOW).status).toBe('unestablished');
    expect(inspectInstitutionalMandate({...scope,operation:'publish' as never},f,NOW).status).toBe('unestablished');
    expect(inspectInstitutionalMandate(scope,f,new Date(NaN)).status).toBe('unestablished');
  });
});
