/**
 * Why a case is shared with someone who is not its representative. The person granting access names one of these before anything
 * is written, and the grant's audit record keeps it. Codes only: free text would put case details into the audit trail.
 */
export const CASE_ACCESS_PURPOSES = ['joint_representation', 'case_review', 'hearing_or_arbitration', 'temporary_coverage', 'supervision'] as const
export type CaseAccessPurpose = (typeof CASE_ACCESS_PURPOSES)[number]
