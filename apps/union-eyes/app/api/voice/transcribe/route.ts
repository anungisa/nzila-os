import { FORM_BODY_REQUIRED, readFormBody } from '@/lib/api/multipart-body';
import { NextResponse } from "next/server";
import { isSupportedLanguage, transcribeAudioWithLanguage, type SupportedLanguage } from "@/lib/azure-speech";
import { withRoleAuth } from '@/lib/api-auth-guard';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limiter';
import { checkEntitlement } from '@/lib/services/entitlements';
import { withRLSContext } from '@/lib/db/with-rls-context';
import { persistAtomicAudit } from '@/lib/audit/atomic-audit';
import { checkVoiceDisclosure } from '@/lib/voice/disclosure-consent';
import { finalizeVoiceUsage, reserveVoiceUsage } from '@/lib/voice/usage-reservation';
import { logger } from '@/lib/logger';
import {
  ErrorCode,
  standardErrorResponse,
} from '@/lib/api/standardized-responses';

export const runtime = "nodejs";
export const maxDuration = 60; // Maximum duration in seconds

/** The speech adapter stops listening after one minute (lib/azure-speech.ts) and reports no duration, so a dictation is one started minute. */
const DICTATION_CREDITS = 1;
const DICTATION_SECONDS = 60;

interface DictationReservation { organizationId: string; userId: string; id: string }

/** Closes the reservation: settled when the service answered, held for reconciliation when what it did is unknown. */
async function settleDictation(reservation: DictationReservation, status: 'settled' | 'held', reason: string): Promise<void> {
  const { organizationId, userId, id } = reservation;
  await withRLSContext({ organizationId, userId }, async (tx) => {
    const row = await finalizeVoiceUsage(tx, { organizationId, reservationId: id, status, actualSeconds: status === 'settled' ? DICTATION_SECONDS : undefined, reason });
    if (!row) return;
    await persistAtomicAudit(tx, {
      organizationId,
      userId,
      action: row.status === 'settled' ? 'voice.usage.settled' : 'voice.usage.held',
      resourceType: 'voice_usage_reservation',
      resourceId: id,
      details: { reason, credits: DICTATION_CREDITS },
    });
  });
}

export const POST = withRoleAuth('steward', async (request, context) => {
  let reservation: DictationReservation | null = null;
  try {
      const { userId, organizationId } = context as { userId?: string; organizationId?: string };
      if (!userId || !organizationId) {
        return standardErrorResponse(ErrorCode.FORBIDDEN, 'Organization context required');
      }

      // The recording goes to an external speech service, so each caller's use is bounded.
      const limit = await checkRateLimit(`voice-transcribe:${userId}`, RATE_LIMITS.AI_COMPLETION);
      if (!limit.allowed) {
        return standardErrorResponse(ErrorCode.RATE_LIMIT_EXCEEDED, 'Rate limit exceeded', { resetIn: limit.resetIn });
      }

      // One recording is charged once: a repeated request carries the same key and is refused as already used.
      const intentKey = request.headers.get('idempotency-key');
      if (!intentKey || !/^[A-Za-z0-9:_-]{16,128}$/.test(intentKey)) {
        return NextResponse.json({ error: 'A valid Idempotency-Key header is required' }, { status: 422 });
      }

      // The voice entitlement and its monthly credits, as on the sibling upload route; access to AI search is not voice authority.
      const entitlement = await checkEntitlement(organizationId, 'voice_transcription');
      if (!entitlement.allowed) {
        return NextResponse.json(
          { error: entitlement.reason, upgradeUrl: entitlement.upgradeUrl, feature: 'voice_transcribe' },
          { status: 403 },
        );
      }

      // Parse form data
      const formData = await readFormBody(request);
      if (!formData) return standardErrorResponse(ErrorCode.VALIDATION_ERROR, FORM_BODY_REQUIRED);
      const audioFile = formData.get("audio") as File;
      const requestedLanguage = formData.get("language");
      const language: SupportedLanguage =
        typeof requestedLanguage === "string" && isSupportedLanguage(requestedLanguage)
          ? requestedLanguage
          : "en-CA";

      if (!audioFile) {
        return standardErrorResponse(ErrorCode.VALIDATION_ERROR, 'Audio file is required');
      }

      // Validate file type
      const validTypes = ["audio/wav", "audio/webm", "audio/ogg", "audio/mp3", "audio/mpeg"];
      if (!validTypes.includes(audioFile.type)) {
        return standardErrorResponse(ErrorCode.VALIDATION_ERROR, 'Invalid audio file type');
      }

      // Validate file size (max 25MB)
      const maxSize = 25 * 1024 * 1024;
      if (audioFile.size > maxSize) {
        return standardErrorResponse(ErrorCode.VALIDATION_ERROR, 'Audio file too large (max 25MB)');
      }

      const disclosure = checkVoiceDisclosure(formData);
      if (!disclosure.allowed) {
        return NextResponse.json({ error: disclosure.error }, { status: disclosure.status });
      }

      const buffer = Buffer.from(await audioFile.arrayBuffer());

      // The credit and the disclosure to the external service are recorded together, before the audio leaves; no transcript or audio is kept
      // in the record.
      const reserved = await withRLSContext({ organizationId, userId }, async (tx) => {
        const result = await reserveVoiceUsage(tx, {
          organizationId,
          userId,
          intentKey,
          credits: DICTATION_CREDITS,
          monthlyLimit: entitlement.tier === 'enterprise' ? null : (entitlement.currentCredits ?? 0),
        });
        if (result.replay) return result;
        await persistAtomicAudit(tx, {
          organizationId,
          userId,
          action: 'voice.transcribe.disclosure_acknowledged',
          resourceType: 'voice_usage_reservation',
          resourceId: result.reservation.id,
          details: {
            language,
            bytes: audioFile.size,
            contentType: audioFile.type,
            noticeVersion: disclosure.notice.version,
            approvalReference: disclosure.notice.approvalReference,
            provider: disclosure.notice.provider,
            participantPermissionAsserted: true,
            reservedCredits: DICTATION_CREDITS,
          },
        });
        return result;
      });
      if (reserved.replay) {
        return NextResponse.json({ error: 'This recording was already sent', status: reserved.reservation.status }, { status: 409 });
      }
      reservation = { organizationId, userId, id: reserved.reservation.id };

      const text = await transcribeAudioWithLanguage(buffer, language);
      await settleDictation(reservation, 'settled', 'provider_success');
      reservation = null;

      if (!text || text.trim().length === 0) {
        return standardErrorResponse(ErrorCode.VALIDATION_ERROR, 'Transcription returned empty result');
      }

      return NextResponse.json({
        text: text.trim(),
        language,
        // Duration is not returned: the speech adapter provides text, not measured seconds.
        // Audio byte length is not elapsed recording time.
        success: true,
      });

    } catch (error) {
      if (reservation) {
        await settleDictation(reservation, 'held', 'provider_outcome_unknown').catch((holdError) => logger.error('Voice usage hold failed', { error: holdError }));
      }
      if (error instanceof Error && error.message === 'VOICE_CREDITS_EXHAUSTED') {
        return NextResponse.json({ error: 'Insufficient voice transcription credits' }, { status: 402 });
      }
      return standardErrorResponse(ErrorCode.INTERNAL_ERROR, 'Transcription failed');
    }
}, { rlsOrgContext: false }); // The recording leaves for an outside service: what is recorded before it must already be committed.
