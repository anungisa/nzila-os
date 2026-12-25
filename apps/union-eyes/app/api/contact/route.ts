/**
 * POST /api/contact
 *
 * Public endpoint for the marketing contact form.
 * The submission is stored locally first (contact_submissions, system role); only then is it synchronised to HubSpot (contact and
 * deal). The visitor is acknowledged once the local record exists: an unconfigured or failing CRM no longer loses or refuses the
 * submission, and crm_status says whether the CRM has it.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { logger } from '@/lib/logger';
import { copyToCrm } from '@/lib/contact/submissions';
import { guardPublicIntake } from '@/lib/public-intake/guard';
import { withSystemContext } from '@/lib/db/with-rls-context';
import { contactSubmissions } from '@/db/schema/domains/communications/contact-submissions';

export const dynamic = 'force-dynamic';

// Every field is bounded: an anonymous submission is stored as typed, so none may be unbounded.
const contactSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().max(100).optional(),
  email: z.string().trim().max(254).email(),
  organization: z.string().trim().max(200).optional(),
  role: z.string().trim().max(100).optional(),
  inquiryType: z.string().trim().max(100).optional(),
  message: z.string().max(2000).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const intake = await guardPublicIntake(request, { bucket: 'write', challenge: true });
    if (!intake.ok) return intake.response;
    const raw = intake.json;
    const body = contactSchema.parse(raw);
    const { firstName, lastName, email, organization, role, inquiryType, message } = body;

    // The visitor's address is personal data and is not written to the log.
    logger.info('contact_form:submitted', { organization, inquiryType });

    // The local record comes first: the submission exists even when the CRM is not configured or is down.
    let submissionId: string;
    try {
      const [stored] = await withSystemContext(async (tx) =>
        tx
          .insert(contactSubmissions)
          .values({ firstName, lastName: lastName ?? null, email, organization: organization ?? null, role: role ?? null, inquiryType: inquiryType ?? null, message: message ?? null })
          .returning({ id: contactSubmissions.id }),
      );
      submissionId = stored.id;
    } catch (storeError) {
      logger.error('contact_form:not_stored', { error: (storeError as Error).message });
      return NextResponse.json({ error: 'Your message could not be recorded. Please try again later.' }, { status: 503 });
    }

    // Copy it to the CRM. An unconfigured or failing CRM leaves the row marked failed; the scheduled job tries again
    // (app/api/cron/contact-submissions), and platform staff read the message in the application either way.
    await copyToCrm({ id: submissionId, firstName, lastName: lastName ?? null, email, organization: organization ?? null, role: role ?? null, inquiryType: inquiryType ?? null, message: message ?? null });

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: 'Invalid input', details: err.flatten().fieldErrors }, { status: 400 });
    }
    logger.error('contact_form:error', { error: (err as Error).message });
    return NextResponse.json({ error: 'Failed to process contact form' }, { status: 500 });
  }
}
