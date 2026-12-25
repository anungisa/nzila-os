/**
 * Why a sealed case file leaves the application. The exporter names one of these before any case record is read, and the export's
 * audit record keeps it. Codes only: free text would put case details into URLs and request logs.
 */
export const CASE_EXPORT_PURPOSES = ['representation', 'hearing_or_arbitration', 'legal_advice', 'member_request', 'internal_review'] as const
export type CaseExportPurpose = (typeof CASE_EXPORT_PURPOSES)[number]

export function parseCaseExportPurpose(value: unknown): CaseExportPurpose | null {
  return CASE_EXPORT_PURPOSES.find((purpose) => purpose === value) ?? null
}
