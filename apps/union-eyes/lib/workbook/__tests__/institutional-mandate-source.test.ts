import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { NOW, ORG, ORG_B, U, APPROVAL_ID, facts, mandate, recusal, ref } from '../../authority/__tests__/fixtures';

const mocks = vi.hoisted(() => ({
  lock: vi.fn(), assertLock: vi.fn(), load: vi.fn(), membership: vi.fn(),
}));
vi.mock('../../authority/store/read-lock', () => ({
  lockAuthorityReadSet: mocks.lock, assertAuthorityReadSetScope: mocks.assertLock,
}));
vi.mock('../../authority/store/facts', () => ({ loadAuthorityFacts: mocks.load }));
vi.mock('../../authority/store/active-membership-source', () => ({ activeMembershipSource: mocks.membership }));
import { inspectStoredInstitutionalMandate } from '../institutional-mandate-source';

const ceremony = '11111111-1111-4111-8111-111111111111';
const hash = 'a'.repeat(64);
const scope = { institutionId: ORG, ceremonyId: ceremony, actorUserId: U.president,
  approvalRequestId: APPROVAL_ID, workbookId: '22222222-2222-4222-8222-222222222222', assessmentId: '33333333-3333-4333-8333-333333333333', governingInstrumentHash: hash, operation: 'vote' as const };
const m = mandate({ principalUserId: U.president, grantedBy: U.other,
  kind: 'executive_office', powers: ['oci:vote'], scope: {resourceIds:[ceremony]},
  sourceInstrument:'sha256:'+hash });
const lock = Object.freeze({});
function setup(over: Record<string,unknown> = {}) {
  vi.resetAllMocks();
  const row = { actor: U.president, institution: ORG, ...over };
  const query = vi.fn().mockResolvedValueOnce({rows:[row]}).mockResolvedValueOnce({rows:[{as_of:NOW}]}).mockResolvedValueOnce({rows:[{receipt_hash:'b'.repeat(64)}]});
  mocks.lock.mockResolvedValue(lock);
  mocks.load.mockResolvedValue(facts(U.president,['executive'],{mandates:[m]}));
  mocks.assertLock.mockResolvedValue(undefined);
  return {query};
}
describe('OCI canonical transaction-scoped mandate source candidate', () => {
  it('loads only the authenticated actor facts after locking exact ceremony and approval request', async () => {
    const db=setup();
    expect(await inspectStoredInstitutionalMandate(db,scope)).toEqual({
      status:'matching_record',mandateId:m.id,commandAuthorized:false,publicationAuthorized:false,
    });
    expect(mocks.lock).toHaveBeenCalledWith(db,{principalUserId:U.president,organizationId:ORG,resourceIds:[ceremony,APPROVAL_ID].sort()});
    expect(mocks.load).toHaveBeenCalledWith(db,mocks.membership,expect.objectContaining({
      organizationId:ORG,principalUserId:U.president,authenticated:true,
      resource:ref('approval_request',APPROVAL_ID),now:NOW,
    }));
    expect(mocks.assertLock).toHaveBeenCalledTimes(4);
    expect(db.query.mock.calls[2]![1]).toEqual([ORG,scope.workbookId,scope.assessmentId,ceremony,U.president,hash,'vote',m.id]);
    expect(mocks.lock.mock.invocationCallOrder[0]).toBeLessThan(mocks.load.mock.invocationCallOrder[0]!);
  });
  it('refuses missing or different actor and foreign tenant before reading mandate facts', async () => {
    for (const over of [{actor:null},{actor:U.other},{institution:ORG_B},{institution:null}]) {
      const db=setup(over);
      expect((await inspectStoredInstitutionalMandate(db,scope)).status).toBe('unestablished');
      expect(mocks.lock).not.toHaveBeenCalled();
      expect(mocks.load).not.toHaveBeenCalled();
    }
  });
  it('refuses recusal on the actual approval request, not only the ceremony', async () => {
    const db=setup();
    mocks.load.mockResolvedValue(facts(U.president,['executive'],{mandates:[m],
      recusals:[recusal({principalUserId:U.president,resource:ref('approval_request',APPROVAL_ID)})]}));
    expect((await inspectStoredInstitutionalMandate(db,scope)).status).toBe('unestablished');
  });
  it('refuses invalid scope, aliasing ceremony and approval request and invalid database time', async () => {
    let db=setup();
    expect((await inspectStoredInstitutionalMandate(db,{...scope,approvalRequestId:ceremony})).status).toBe('unestablished');
    expect(db.query).not.toHaveBeenCalled();
    db=setup();db.query.mockReset().mockResolvedValueOnce({rows:[{actor:U.president,institution:ORG}]}).mockResolvedValueOnce({rows:[{as_of:'invalid'}]});
    expect((await inspectStoredInstitutionalMandate(db,scope)).status).toBe('unestablished');
  });
  it('propagates lock loss and source failure instead of falling back to request facts', async () => {
    let db=setup();mocks.load.mockRejectedValue(new Error('source unavailable'));
    await expect(inspectStoredInstitutionalMandate(db,scope)).rejects.toThrow('source unavailable');
    db=setup();mocks.assertLock.mockRejectedValue(new Error('lock lost'));
    await expect(inspectStoredInstitutionalMandate(db,scope)).rejects.toThrow('lock lost');
  });
});

describe('OCI canonical inspection requires a current issuance receipt',()=>{
  it('refuses an otherwise matching mandate when issuance receipt is missing, malformed or ambiguous',async()=>{
    for(const rows of [[],[{receipt_hash:null}],[{receipt_hash:'invalid'}],[{receipt_hash:'b'.repeat(64)},{receipt_hash:'c'.repeat(64)}]]){
      const db=setup();
      db.query.mockReset().mockResolvedValueOnce({rows:[{actor:U.president,institution:ORG}]}).mockResolvedValueOnce({rows:[{as_of:NOW}]}).mockResolvedValueOnce({rows});
      expect((await inspectStoredInstitutionalMandate(db,scope)).status).toBe('unestablished');
    }
  });
  it('propagates receipt-source failures and rejects loss of lock after receipt inspection',async()=>{
    let db=setup();
    db.query.mockReset().mockResolvedValueOnce({rows:[{actor:U.president,institution:ORG}]}).mockResolvedValueOnce({rows:[{as_of:NOW}]}).mockRejectedValueOnce(new Error('receipt source unavailable'));
    await expect(inspectStoredInstitutionalMandate(db,scope)).rejects.toThrow('receipt source unavailable');
    db=setup();mocks.assertLock.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('post-receipt lock lost'));
    await expect(inspectStoredInstitutionalMandate(db,scope)).rejects.toThrow('post-receipt lock lost');
  });
});
