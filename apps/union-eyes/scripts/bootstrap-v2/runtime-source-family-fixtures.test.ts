import { describe, expect, it } from 'vitest'
import pg from 'pg'
import { sourceImmutableParentRefused, sourceForeignParentInsertRefused, syntheticParameter } from './runtime-security'
import { procedureParentMutationRefused } from './runtime-procedure-fixtures'
import { sourceFamilyRuntimeReportComplete } from './runtime-source-family-fixtures'
import { sourceFamilyRequiredCases } from './runtime-source-family-common'

const databaseError=(message:string,code:string)=>{
  const error=new pg.DatabaseError(message,0,'error');error.code=code;return error
}

describe('source fixture refusal oracles (structural controls, not native evidence)',()=>{
  it('recognizes only the declared claim parent mutation and exact source refusal',()=>{
    const error=databaseError('CASE_DEADLINE_PARENT_IMMUTABLE','23514')
    expect(sourceImmutableParentRefused('claim_deadlines','claim_id',error)).toBe(true)
    expect(sourceImmutableParentRefused('claim_deadlines','organization_id',error)).toBe(true)
    expect(sourceImmutableParentRefused('claim_deadlines','due_date',error)).toBe(false)
    expect(sourceImmutableParentRefused('claim_deadlines','claim_id',databaseError(error.message,'23503'))).toBe(false)
    expect(sourceImmutableParentRefused('claim_deadlines','claim_id',databaseError('OTHER_PARENT_IMMUTABLE','23514'))).toBe(false)
  })
  it('keeps rule-set and calendar identity guards scoped to the declared organization field',()=>{
    for(const table of ['procedural_rule_sets','procedural_holiday_calendars']){
      const error=databaseError(`${table}: identity and authorship cannot change`,'23514')
      expect(sourceImmutableParentRefused(table,'organization_id',error)).toBe(true)
      expect(sourceImmutableParentRefused(table,'drafted_by',error)).toBe(false)
      expect(sourceImmutableParentRefused(table,'organization_id',databaseError(error.message,'42501'))).toBe(false)
      expect(sourceImmutableParentRefused('other_table','organization_id',error)).toBe(false)
    }
  })
  it('recognizes only the exact ingestion predecessor guard at its actual constraint',()=>{
    const error=databaseError('UE_INGESTION_PREDECESSOR_MISMATCH','23503')
    expect(sourceForeignParentInsertRefused('ue_ingestion_batch_manifests','ue_ingestion_batch_manifests_predecessor_fk',error)).toBe(true)
    expect(sourceForeignParentInsertRefused('ue_ingestion_batch_manifests','ue_ingestion_batch_manifests_source_fk',error)).toBe(false)
    expect(sourceForeignParentInsertRefused('other_table','ue_ingestion_batch_manifests_predecessor_fk',error)).toBe(false)
    expect(sourceForeignParentInsertRefused('ue_ingestion_batch_manifests','ue_ingestion_batch_manifests_predecessor_fk',databaseError(error.message,'23514'))).toBe(false)
  })
  it('keeps the source-manifest sibling exact without admitting arbitrary foreign-key errors',()=>{
    const error=databaseError('UE_INGESTION_SOURCE_MANIFEST_MISMATCH','23503')
    expect(sourceForeignParentInsertRefused('ue_ingestion_batch_manifests','ue_ingestion_batch_manifests_source_fk',error)).toBe(true)
    expect(sourceForeignParentInsertRefused('ue_ingestion_batch_manifests','ue_ingestion_batch_manifests_predecessor_fk',error)).toBe(false)
    expect(sourceForeignParentInsertRefused('ue_ingestion_batch_manifests','ue_ingestion_batch_manifests_source_fk',databaseError('foreign key violation','23503'))).toBe(false)
  })
  it('does not recognize an error-shaped object as a PostgreSQL source refusal',()=>{
    expect(sourceForeignParentInsertRefused('ue_ingestion_batch_manifests','ue_ingestion_batch_manifests_source_fk',
      {message:'UE_INGESTION_SOURCE_MANIFEST_MISMATCH',code:'23503'})).toBe(false)
  })
  it('serializes an actual empty scope object once and preserves SQL null',()=>{
    expect(syntheticParameter('jsonb',{})).toBe('{}')
    expect(syntheticParameter('jsonb',null)).toBeNull()
    expect(syntheticParameter('text','{}')).toBe('{}')
  })
  it('accepts only an attached exact immutable UPDATE guard for each procedure table',()=>{
    expect(procedureParentMutationRefused('grievance_procedural_exceptions',databaseError('grievance_procedural_exceptions: only the resolution may be recorded','23514'))).toBe(true)
    expect(procedureParentMutationRefused('grievance_procedural_exceptions',databaseError('grievance_procedural_exceptions: a resolved exception cannot change','23514'))).toBe(false)
    expect(procedureParentMutationRefused('grievance_procedural_facts',databaseError('grievance_procedural_facts: only the closing columns may be set','23514'))).toBe(true)
    expect(procedureParentMutationRefused('grievance_procedural_facts',databaseError('CASE_PROCEDURE_CLAIM_ORGANIZATION_MISMATCH','23514'))).toBe(false)
    expect(procedureParentMutationRefused('grievances',databaseError('grievances: rows are append-only','23514'))).toBe(false)
    expect(procedureParentMutationRefused('grievance_representation_records',databaseError('grievance_representation_records: rows are append-only','23514'))).toBe(true)
    expect(procedureParentMutationRefused('grievance_representation_records',databaseError('other: rows are append-only','23514'))).toBe(false)
  })
  it('does not qualify empty, failed, unknown or invented source reports',()=>{
    for(const table of ['member_history_events','alert_rules','workplace_incidents','grievances',
      'document_intakes','claim_deadlines','grievance_handoff_packets','arbitrations',
      'ue_governed_matters','ue_governed_matter_parties','ue_governed_matter_acts',
      'ue_ingestion_batch_manifests','ue_support_emergency_access','ue_legal_holds',
      'ue_retention_dispositions','ue_privacy_incident_notices','ue_tenant_exit_programmes',
      'ue_tenant_exit_export_parts','unknown']){
      expect(sourceFamilyRuntimeReportComplete({table,status:'PASS',cases:[]})).toBe(false)
      expect(sourceFamilyRuntimeReportComplete({table,status:'FAIL',cases:['invented']})).toBe(false)
      expect(sourceFamilyRuntimeReportComplete({table,status:'PASS',cases:['invented']})).toBe(false)
    }
  })
  it('requires every family-specific actor, rollback, and service witness before admitting a new table report',()=>{
    const families=[
      ['ue_governed_matters',['SERVICE_PARTY_AND_CROSS_TENANT_READ_BOUNDARY_VERIFIED']],
      ['ue_governed_matter_parties',['SERVICE_PARTY_AND_CROSS_TENANT_READ_BOUNDARY_VERIFIED']],
      ['ue_governed_matter_acts',['SERVICE_PARTY_AND_CROSS_TENANT_READ_BOUNDARY_VERIFIED']],
      ['ue_ingestion_batch_manifests',['VERIFIED_HISTORICAL_IMPORT_CHAIN_AND_RECONCILIATION']],
      ['ue_support_emergency_access',[
        'COMPLETE_REQUEST_APPROVAL_REVOCATION_AND_INDEPENDENT_REVIEW_VERIFIED',
        'EXTERNAL_DISPATCH_NOT_ATTEMPTED_BY_FIXTURE',
      ]],
      ['ue_legal_holds',[
        'DISTINCT_ACTOR_HOLD_RELEASE_CONSTRAINT_VERIFIED',
        'NO_UNHELD_RETENTION_DISPOSAL_OCCURRED',
        'PRIVACY_NOTICE_INTERNAL_APPROVAL_WITHOUT_EXTERNAL_DELIVERY_CLAIM',
      ]],
      ['ue_retention_dispositions',[
        'DISTINCT_ACTOR_HOLD_RELEASE_CONSTRAINT_VERIFIED',
        'NO_UNHELD_RETENTION_DISPOSAL_OCCURRED',
        'PRIVACY_NOTICE_INTERNAL_APPROVAL_WITHOUT_EXTERNAL_DELIVERY_CLAIM',
      ]],
      ['ue_privacy_incident_notices',[
        'DISTINCT_ACTOR_HOLD_RELEASE_CONSTRAINT_VERIFIED',
        'NO_UNHELD_RETENTION_DISPOSAL_OCCURRED',
        'PRIVACY_NOTICE_INTERNAL_APPROVAL_WITHOUT_EXTERNAL_DELIVERY_CLAIM',
      ]],
      ['ue_tenant_exit_programmes',[
        'KERNEL_APPROVAL_AND_SEALED_EXPORT_WORKFLOW_VERIFIED',
        'SEALED_PART_AUTHENTICATED_READBACK_VERIFIED',
      ]],
      ['ue_tenant_exit_export_parts',[
        'KERNEL_APPROVAL_AND_SEALED_EXPORT_WORKFLOW_VERIFIED',
        'SEALED_PART_AUTHENTICATED_READBACK_VERIFIED',
      ]],
    ] as const
    for(const [table,extra] of families){
      const report={table,status:'PASS' as const,cases:sourceFamilyRequiredCases(table,extra)}
      expect(sourceFamilyRuntimeReportComplete(report)).toBe(true)
      report.cases.pop()
      expect(sourceFamilyRuntimeReportComplete(report)).toBe(false)
    }
  })
})
