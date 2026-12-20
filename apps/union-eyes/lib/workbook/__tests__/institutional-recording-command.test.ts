import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only',()=>({}));
import type { RLSTx } from '../../db/with-rls-context';
const mocks=vi.hoisted(()=>({executor:vi.fn(),inspect:vi.fn(),audit:vi.fn()}));
vi.mock('../../authority/store/route-adapter',()=>({drizzleExecutor:mocks.executor}));
vi.mock('../institutional-mandate-source',()=>({inspectStoredInstitutionalMandate:mocks.inspect}));
vi.mock('../../audit/canonical-audit-chain',()=>({appendCanonicalAuditLog:mocks.audit}));
import { stageInstitutionalRecordingCandidate } from '../institutional-recording-command';

const institution='11111111-1111-4111-8111-111111111111';
const ceremony='22222222-2222-4222-8222-222222222222';
const approval='33333333-3333-4333-8333-333333333333';
const workbook='44444444-4444-4444-8444-444444444444';
const assessment='55555555-5555-4555-8555-555555555555';
const mandate='66666666-6666-4666-8666-666666666666';
const foreign='77777777-7777-4777-8777-777777777777';
const hash='a'.repeat(64), event='b'.repeat(64);
const tx={} as RLSTx;
const input={institutionId:institution,ceremonyId:ceremony};
const row={actor:'recorder',institution,ceremony,approval,workbook,assessment,instrument:hash};
function setup(rows:unknown[]=[row]){
  vi.resetAllMocks();
  const query=vi.fn().mockResolvedValueOnce({rows}).mockResolvedValueOnce({rows:[{event_hash:event}]});
  mocks.executor.mockReturnValue({query});
  mocks.inspect.mockResolvedValue({status:'matching_record',mandateId:mandate,commandAuthorized:false,publicationAuthorized:false});
  mocks.audit.mockResolvedValue({contentHash:'c'.repeat(64),previousHash:null});
  return {query};
}
describe('OCI inactive transaction-scoped recording command composition',()=>{
  it('derives authority scope from stored ceremony and session, then stages recording and canonical audit on the same handle',async()=>{
    const {query}=setup();
    expect(await stageInstitutionalRecordingCandidate(tx,input)).toEqual({
      eventHash:event,ceremonyId:ceremony,staged:true,committed:false,publicationAuthorized:false,
    });
    expect(query.mock.calls[0]![1]).toEqual([institution,ceremony]);
    expect(mocks.inspect).toHaveBeenCalledWith(expect.objectContaining({query}),{
      institutionId:institution,ceremonyId:ceremony,approvalRequestId:approval,workbookId:workbook,
      assessmentId:assessment,actorUserId:'recorder',governingInstrumentHash:hash,operation:'record',
    });
    expect(query.mock.calls[1]![1]).toEqual([institution,ceremony,mandate]);
    expect(mocks.audit).toHaveBeenCalledWith(tx,{organizationId:institution,userId:'recorder',
      action:'oci.decision.record',resourceType:'oci_decision_event',resourceId:ceremony,details:{eventHash:event}});
    expect(mocks.inspect.mock.invocationCallOrder[0]).toBeLessThan(query.mock.invocationCallOrder[1]!);
    expect(query.mock.invocationCallOrder[1]).toBeLessThan(mocks.audit.mock.invocationCallOrder[0]!);
  });
  it('rejects extra request authority fields, malformed ids and scope mismatches before mutation',async()=>{
    for(const bad of [{...input,actorUserId:'spoof'},{...input,mandateId:mandate},{...input,institutionId:'invalid'}]){
      const {query}=setup();
      await expect(stageInstitutionalRecordingCandidate(tx,bad)).rejects.toThrow(/OCI_RECORDING_INPUT_INVALID/);
      expect(query).not.toHaveBeenCalled();
    }
    for(const rows of [[],[row,row],[{...row,institution:foreign}],[{...row,ceremony:foreign}],[{...row,actor:null}],[{...row,instrument:'invalid'}]]){
      const {query}=setup(rows);
      await expect(stageInstitutionalRecordingCandidate(tx,input)).rejects.toThrow(/OCI_RECORDING_SCOPE_UNESTABLISHED/);
      expect(query).toHaveBeenCalledTimes(1);
      expect(mocks.inspect).not.toHaveBeenCalled();
      expect(mocks.audit).not.toHaveBeenCalled();
    }
  });
  it('refuses missing, denied or malformed current mandate inspection without recording',async()=>{
    for(const result of [{status:'unestablished',mandateId:null},{status:'matching_record',mandateId:'invalid'}]){
      const {query}=setup();
      mocks.inspect.mockResolvedValue(result);
      await expect(stageInstitutionalRecordingCandidate(tx,input)).rejects.toThrow(/OCI_RECORDING_MANDATE_UNESTABLISHED/);
      expect(query).toHaveBeenCalledTimes(1);
      expect(mocks.audit).not.toHaveBeenCalled();
    }
  });
  it('propagates source failure and rejects malformed or ambiguous recording results before audit',async()=>{
    let {query}=setup();
    mocks.inspect.mockRejectedValue(new Error('authority unavailable'));
    await expect(stageInstitutionalRecordingCandidate(tx,input)).rejects.toThrow('authority unavailable');
    expect(query).toHaveBeenCalledTimes(1);
    for(const rows of [[],[{event_hash:'invalid'}],[{event_hash:event},{event_hash:event}]]){
      ({query}=setup());query.mockReset().mockResolvedValueOnce({rows:[row]}).mockResolvedValueOnce({rows});
      await expect(stageInstitutionalRecordingCandidate(tx,input)).rejects.toThrow(/OCI_RECORDING_RESULT_INVALID/);
      expect(mocks.audit).not.toHaveBeenCalled();
    }
  });
  it('propagates canonical audit failure and never reports success before outer commit',async()=>{
    setup();mocks.audit.mockRejectedValue(new Error('audit unavailable'));
    await expect(stageInstitutionalRecordingCandidate(tx,input)).rejects.toThrow('audit unavailable');
  });
});
