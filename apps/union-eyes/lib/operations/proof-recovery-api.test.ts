import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const m=vi.hoisted(()=>({transaction:vi.fn(),executor:vi.fn(),deps:{memberships:vi.fn()}}))
vi.mock('@/lib/db/with-rls-context',()=>({withRLSContext:m.transaction}))
vi.mock('@/lib/authority/store/route-adapter',()=>({drizzleExecutor:m.executor,kernelDeps:m.deps}))
import { proofRecoveryIdentifier, proofRecoveryTransaction } from './proof-recovery-api'
import { proofRecoveryEnabled } from '@/lib/audit/decision-proof-registry-mode'
import { AuthorityStoreError } from '@/lib/authority/store/executor'
const org='11111111-1111-4111-8111-111111111111'
const request=(expected=org)=>new Request('https://example.test/recovery',{headers:{'x-ue-expected-organization':expected}})
beforeEach(()=>{vi.clearAllMocks();m.executor.mockReturnValue('executor');m.transaction.mockImplementation(async(_scope,work)=>work('canonical-tx'))})
it('binds the canonical tenant/actor/executor without accepting caller identity claims',async()=>{const work=vi.fn().mockResolvedValue({state:'awaiting_approval'});expect(await proofRecoveryTransaction(request(),'canonical-actor',org,work)).toEqual({state:'awaiting_approval'});expect(m.transaction).toHaveBeenCalledWith({organizationId:org},expect.any(Function));expect(work).toHaveBeenCalledExactlyOnceWith('executor',{userId:'canonical-actor',organizationId:org},m.deps)})
it.each([[undefined,org],['actor',undefined]])('refuses missing canonical identity before transaction',async(user,organization)=>{await expect(proofRecoveryTransaction(request(),user,organization,vi.fn())).rejects.toThrow('Authentication required');expect(m.transaction).not.toHaveBeenCalled()})
it('refuses a changed organization before transaction',async()=>{await expect(proofRecoveryTransaction(request('22222222-2222-4222-8222-222222222222'),'actor',org,vi.fn())).rejects.toThrow('selected organization changed');expect(m.transaction).not.toHaveBeenCalled()})
it('requires canonical UUIDs for decision/request selectors',()=>{expect(proofRecoveryIdentifier(org)).toBe(org);expect(()=>proofRecoveryIdentifier('provider-secret')).toThrow('canonical proof');expect(()=>proofRecoveryIdentifier(undefined)).toThrow('canonical proof')})
it('preserves authority refusal with a safe operational error',async()=>{await expect(proofRecoveryTransaction(request(),'actor',org,async()=>{throw new AuthorityStoreError('DENIED','private kernel fact')})).rejects.toThrow('scoped proof recovery authority');})
it('redacts arbitrary provider/database exception text',async()=>{try{await proofRecoveryTransaction(request(),'actor',org,async()=>{throw new Error('secret-provider-credential')});throw new Error('expected failure')}catch(error){expect((error as Error).message).toBe('Proof recovery could not be verified')}})
it('reports stale state as conflict without exposing private detail',async()=>{await expect(proofRecoveryTransaction(request(),'actor',org,async()=>{throw new AuthorityStoreError('PRECONDITION','protected envelope')})).rejects.toThrow('governing evidence changed')})

afterEach(()=>vi.unstubAllEnvs())
it('keeps mutation disabled by default and permits read-only metadata',async()=>{vi.stubEnv('UE_DECISION_PROOF_RECOVERY_ENABLED',undefined);const work=vi.fn().mockResolvedValue('read');expect(proofRecoveryEnabled()).toBe(false);await expect(proofRecoveryTransaction(request(),'actor',org,work,true)).rejects.toMatchObject({code:'SERVICE_UNAVAILABLE'});expect(m.transaction).not.toHaveBeenCalled();expect(await proofRecoveryTransaction(request(),'actor',org,work)).toBe('read')})
it('admits the configured mutation path through the actual scoped transaction only',async()=>{vi.stubEnv('UE_DECISION_PROOF_RECOVERY_ENABLED','true');const work=vi.fn().mockResolvedValue('admitted');expect(await proofRecoveryTransaction(request(),'actor',org,work,true)).toBe('admitted');expect(work).toHaveBeenCalledOnce()})
it.each(['false','invalid'])('configuration %s cannot execute a mutation',async value=>{vi.stubEnv('UE_DECISION_PROOF_RECOVERY_ENABLED',value);await expect(proofRecoveryTransaction(request(),'actor',org,vi.fn(),true)).rejects.toMatchObject({code:'SERVICE_UNAVAILABLE'});expect(m.transaction).not.toHaveBeenCalled();if(value==='invalid')expect(proofRecoveryEnabled).toThrow('must be true or false')})

it('uninstalled prospective storage is reported unavailable without fabricated empty evidence',async()=>{await expect(proofRecoveryTransaction(request(),'actor',org,async()=>{throw new AuthorityStoreError('PRECONDITION','PROOF_RECOVERY_STORAGE_UNAVAILABLE')})).rejects.toMatchObject({code:'SERVICE_UNAVAILABLE'})})
