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
