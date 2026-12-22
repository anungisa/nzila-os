# Controlled synthetic email canary

The existing cron-authorized base operations monitor invokes this probe. Ordinary startup and the legacy read-only pilot-health page send nothing. Missing configuration fails the canary measurement. Provider acceptance alone never establishes inbox receipt.

An authorized operator must adopt one nonhuman synthetic mailbox whose local part starts with `ue-canary`, its exact HTTPS inbox origin, an independent Ed25519 inbox identity, and a read-only inbox credential. Configure `UE_EMAIL_CANARY_CONFIGURATION` with schema `ue.email-canary.configuration.v1`, provider `resend`, `syntheticRecipient: true`, `recipient`, `from`, `inboxProviderId`, `inboxOrigin`, and the public SPKI PEM `inboxPublicKey`. The sender must match the canonical configured sender. Store `UE_EMAIL_CANARY_INBOX_TOKEN` privately; the existing evidence-seal key supplies the domain-separated challenge. No configuration is activated by this source change.

The source/config/hour-bound canary has a stable subject, synthetic text, correlation ID and provider idempotency key. All submissions use `sendResendEmail`, including suppression checks, a bounded abort signal and replay deadline. An accepted message without independent inbox readback remains failed/unverified. Repeated monitor calls first reconcile the exact existing canary; a lost acknowledgement does not require another external effect.

The independently operated inbox implements authenticated `GET /v1/ue-email-canaries/<canaryId>`. It returns 404 until the actual controlled mailbox contains the exact message. It must independently correlate its receiving object, recipient, content and outbound Resend message ID, using authorized sender metadata/webhook readback where required. Echoing a caller assertion or a provider `accepted`/`delivered` label is insufficient.

A successful response is the strict `ue.email-canary.inbox-receipt.v1` object. Its fields, in signing order, are:

1. `schema`, `provider`, `inboxProviderId`, `configSha256`, `canaryId`, `sourceSha`.
2. `recipientSha256`, `subjectSha256`, `textSha256` (SHA-256 of exact UTF-8 strings).
3. `providerMessageId`, `inboxMessageId`, `receivedAt` (ISO timestamp).

Sign the exact UTF-8 JSON returned by `emailCanaryReceiptPayload` with the independently held Ed25519 private key; add its canonical base64 `signature`. The application verifies the adopted SPKI identity, every field, the current hourly window, future-clock bound and provider message ID when known. Redirects, unknown fields, untrusted TLS, oversized bodies, interruptions and invalid signatures cannot produce a healthy measurement. Public operational results contain fixed notes and hashes; mailbox addresses, message bodies, credentials and raw provider IDs are omitted.

Acceptance requires authorized service/mailbox/key adoption, an actual send through the configured provider, independent inbox readback, interruption/retry reconciliation and the current candidate-bound monitor observation. Synthetic unit and loopback HTTPS interoperability tests are separate evidence. This probe does not establish human receipt, staging acceptance, production readiness, or authority to send member/case correspondence.


## Actual invitation, correspondence and reminder qualification

The canary above does not qualify these three production message classes. Their opt-in observer uses the actual invitation route, approved correspondence worker and deadline reminder worker through the ordinary suppression-aware sender. The read-only `scripts/qualify-message-classes.mts --plan <absolute-private-plan> --out <fresh-owned-output> --execute` reconciles their actual native intents, sender journal and independent receiving objects. It sends no messages and writes no delivery status.

An authorized operator supplies a private regular plan file named by `UE_MESSAGE_CLASS_QUALIFICATION_PLAN`. Its strict schema is `ue.message-class-qualification-plan.v1`, with the exact current `candidate`, raw canonical `sourcePlanSha256`, genuine `authorizationReference`, `syntheticRecipient: true`, an `expiresAt` within 24 hours, and exactly three `messages` entries containing `messageClass` and `objectId`. Correspondence and reminder IDs identify genuine sealed, unsubmitted native intents. Invitation may use `objectId: null`: the actual route generates its ID and the observer exclusively reserves that exact ID, fsyncing the reservation before any provider call. No different invitation can then use that plan. This is initial enrollment, never permission to replay an uncertain invitation.

Only the fully qualified owned loopback child may receive the complete private profile: that plan, the adopted `UE_EMAIL_CANARY_CONFIGURATION`, read-only `UE_EMAIL_CANARY_INBOX_TOKEN`, actual isolated `RESEND_API_KEY` and exact plain `RESEND_FROM_EMAIL`. The sender must equal the adopted configuration. Ambient mail credentials without a plan are omitted; incomplete, expired, foreign-candidate or invalid identity profiles refuse launch. The actual sender independently validates local QA, current source, database target, exact one adopted recipient, admitted class/object and sender before provider I/O. This profile does not authorize general queued mail. Run the opt-in C01 invitation journey first, separately from the default-off browser suite; the latter deliberately records private outbox custody and a failed delivery result when no provider is configured.

The independent receiving service additionally implements authenticated `GET /v1/ue-email-message-classes/<messageClass>/<objectId>`. Return 404 until one exact actual mailbox object is independently correlated with the genuine provider message ID. Do not accept caller-supplied content, ID or census as evidence. Return the strict `ue.message-class-inbox-receipt.v1` object, signing the exact UTF-8 JSON produced by `messageClassInboxPayload` in this field order:

1. `schema`, `messageClass`, `objectId`, `candidate`, `planSha256`, `configSha256`, `inboxProviderId`.
2. `recipientSha256`, `subjectSha256`, `textSha256`, `htmlSha256`, `providerMessageId`.
3. `inboxMessageId`, `matchingInboxMessages` (exactly 1), `receivedAt`.

Append the canonical base64 Ed25519 `signature` using the independently held adopted inbox key. Hash exact UTF-8 payload strings; text-only correspondence uses the empty-string HTML digest. Preserve recipient/content/provider identity, actual receipt time and complete matching mailbox census. Unknown fields, different objects/content, redirects, untrusted TLS, oversized bodies, invalid signatures and duplicate receiver effects refuse qualification.

Every actual STARTED journal row must have one matching actual PROVIDER_ACCEPTED outcome. Unfinished or UNCONFIRMED rows remain unverified even if a later call succeeds. Repeated worker calls qualify only with the same stable key, exact content/object and provider ID and one receiving object. Invitation qualification requires one initial submission; its outbox bearer SHA-256 must match both the actual journal and canonical invite before the opt-in browser redeems it. C01 additionally requires actual current invitation acceptance, single-use refusal, existing MFA enforcement and first sealed case; the three-class reconciler alone makes no C01 or replay acceptance claim.

Genuine sender identity/authorization, independent inbox custody/key adoption, native/served admission and actual class effects remain mandatory external/runtime evidence. Unit contracts and owned synthetic loopback TLS receipts establish source behavior and protocol interoperability only. No production activation or real member mail is authorized by this protocol.
