import { z } from 'zod';

/** What a steward records about one registration. */
export const attendanceForm = z.object({
  registrationId: z.guid(),
  attended: z.boolean(),
  attendanceHours: z.number().nonnegative().max(24).optional(),
  // Whether the learner passed. Completion is attested only for someone who attended and passed (app/api/education/completions).
  passed: z.boolean().optional(),
}).strict().refine((value) => value.passed === undefined || value.attended, { message: 'A result can be recorded only for someone who attended', path: ['passed'] });

/**
 * Attendance writes are evidence for completion and certification. A cancelled,
 * withdrawn, waitlisted, unapproved or completed registration cannot be
 * retroactively marked attended by the ordinary steward route.
 */
export type AttendanceEligibility = {
  registrationStatus: string | null;
  completed: boolean | null;
  cancellationDate: string | null;
  requiresApproval: boolean | null;
  approvedBy: string | null;
};

export function isAttendanceEditable(registration: AttendanceEligibility): boolean {
  return (
    (registration.registrationStatus === 'registered' ||
      registration.registrationStatus === 'confirmed' ||
      registration.registrationStatus === 'attended') &&
    registration.completed === false &&
    registration.cancellationDate == null &&
    (registration.requiresApproval === false ||
      (registration.requiresApproval === true && Boolean(registration.approvedBy)))
  );
}

export function attendanceHoursForUpdate(
  attended: boolean,
  hours: number | undefined,
  existingHours: string | null,
): string | null {
  if (!attended) {
    if (hours !== undefined && hours !== 0) {
      throw new Error('Hours cannot be recorded when attendance is false');
    }
    return null;
  }
  return hours === undefined ? existingHours : hours.toFixed(2);
}
