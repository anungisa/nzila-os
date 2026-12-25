/**
 * Notification Service Framework
 * 
 * Centralized notification system with provider abstraction
 * Supports Email (SendGrid), SMS (Twilio), Push Notifications (Firebase)
 * Implements retry logic, auditing, and delivery tracking
 */

import { bilingualLine, bilingualText, escapeNotificationHtml, notificationTextToHtml } from './bilingual-notification';
import type { NotificationCategory, StoredNotificationPreferences } from '@/lib/notifications/preference-policy';
import { persistAtomicAudit } from '@/lib/audit/atomic-audit';
import {
  COMMUNICATION_CLASS_NAMES,
  COMMUNICATION_POLICY_KEY,
  communicationClassOf,
  decideCommunication,
  previewMustBeNeutral,
  resolveCommunicationPolicy,
  type CommunicationClass,
  type CommunicationDecision,
} from '@/lib/notifications/communication-policy';
import { readInstrumentHistory } from '@/lib/authority/store/governance-instruments';
import { drizzleExecutor } from '@/lib/authority/store/route-adapter';
import { createHash } from 'node:crypto';
import { sameSiteActionPath } from '@/lib/notifications/links';
import { loadOrganizationTimeZone } from '@/lib/deadline-engine/organization-time-zone';
import { db } from "@/db";
import { getActiveSystemDb } from "@/db/system-context-storage";
import { getActiveTenantDb } from "@/db/tenant-context-storage";
import { v4 as uuid } from "uuid";
import { logger } from "@/lib/logger";
import { stripMarkup } from "@/lib/utils/strip-markup";
import { getFromEmail, sendResendEmail } from "@/lib/email-service";
import { createAuditLog } from "./audit-service";
import { withSystemContext, type RLSTx } from "@/lib/db/with-rls-context";
import {
  notificationQueue,
  notificationDeliveryLog,
  notificationTemplates,
  userNotificationPreferences,
} from "@/db/schema/domains/communications";
import { inAppNotifications, organizationMembers } from "@/db/schema";
import { eq, and, or, lt, lte, isNull, inArray, sql } from "drizzle-orm";
import { CASE_STATUS_EMAIL_PURPOSE } from '@/lib/workflow/case-status-intent';
import { CORRESPONDENCE_EMAIL_PURPOSE } from '@/lib/correspondence/email-intent';
import {
  decideDeliveryRetry,
  isDeliveryClaimConflict,
  loadDeliveryFacts,
  type DeliveryLedgerEvent,
} from "./delivery-reconciliation";

let firebaseAdmin: typeof import('firebase-admin') | null = null;
let firebaseApp: import('firebase-admin').app.App | null = null;

async function getFirebaseMessaging() {
  if (typeof window !== 'undefined') {
    return null;
  }

  if (!firebaseAdmin) {
    try {
      firebaseAdmin = await import('firebase-admin');
    } catch (_error) {
      logger.warn('firebase-admin not installed. Push notifications will be disabled.');
      return null;
    }
  }

  if (!firebaseApp) {
    const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!serviceAccount) {
      throw new Error('FIREBASE_SERVICE_ACCOUNT not configured');
    }

    const credentials = JSON.parse(serviceAccount);

    if (firebaseAdmin.apps?.length) {
      firebaseApp = firebaseAdmin.app();
    } else {
      firebaseApp = firebaseAdmin.initializeApp({
        credential: firebaseAdmin.credential.cert(credentials),
      });
    }
  }

  return firebaseAdmin.messaging(firebaseApp);
}

// ============================================================================
// TYPES
// ============================================================================

export type NotificationType = "email" | "sms" | "push" | "in_app";
export type NotificationStatus = "pending" | "sent" | "failed" | "delivered" | "bounced" | "uncertain";
export type NotificationPriority = "low" | "normal" | "high" | "urgent";

export interface NotificationPayload {
  organizationId: string;
  recipientId?: string; // User ID
  recipientEmail?: string;
  recipientPhone?: string;
  recipientFirebaseToken?: string;
  
  type: NotificationType;
  priority?: NotificationPriority;
  subject?: string;
  title?: string;
  body: string;
  htmlBody?: string;
  
  templateId?: string;
  templateData?: Record<string, unknown>;
  
  actionUrl?: string;
  actionLabel?: string;
  
  metadata?: Record<string, unknown>;
  /** The content category the member's preferences govern; security alerts are never suppressed. */
  category?: NotificationCategory;
  /**
   * The communication class (C17). The organization's governed policy decides whether a class is mandatory; a mandatory
   * communication is rerouted or escalated, never suppressed. Unset: derived from the category, or unclassified.
   */
  communicationClass?: CommunicationClass;
  /** True: no external channel previews the content. False: the sender vouches the content is not confidential. */
  confidential?: boolean;
  /** The institutional actor accountable for this obligation (a case's representative), escalated to first when no permitted channel reaches the member. */
  responsibleActorId?: string;
  /** Internal: the combined digest, which is not batched again. */
  digestDelivery?: boolean;
  /** Internal: the digest instant this queued item waits for. */
  digestWindow?: string;
  userId?: string; // User who triggered notification
  /** Stable across retries. A second send with the same key must not call the provider again after acceptance or an uncertain attempt. */
  idempotencyKey?: string;
}

export interface NotificationResponse {
  id: string;
  status: NotificationStatus;
  sentAt?: Date;
  deliveredAt?: Date;
  failureReason?: string;
  /** Provider receipt. Present when the provider accepted the submission, including when that acceptance was not recorded. */
  providerMessageId?: string;
}

export interface NotificationProvider {
  name: string;
  send(payload: NotificationPayload): Promise<NotificationResponse>;
  trackDelivery?(messageId: string): Promise<NotificationStatus>;
}

export interface SendOptions {
  /** For a caller with no tenant session (a webhook, a job): each database step of the delivery runs as the system role in its own short transaction. */
  systemSteps?: boolean;
}

/**
 * The transaction a caller holds when it sends without `systemSteps`: the system transaction of a job, or the tenant transaction of a route. A delivery step
 * never falls back to the pooled connection, which has no organization: the recipient check would see nobody and the ledger writes would be refused.
 */
function callerTransaction(): RLSTx {
  const transaction = getActiveSystemDb() ?? getActiveTenantDb();
  if (!transaction) {
    throw new Error("NotificationService.send needs a tenant or system transaction to be open, or systemSteps for a caller with no session");
  }
  return transaction as unknown as RLSTx;
}


/** Provider status `sent` is submission acceptance. Confirmed delivery stays `delivered`. */
function providerSubmissionEvent(status: NotificationStatus): DeliveryLedgerEvent {
  if (status === "delivered") return "delivered";
  if (status === "bounced") return "bounced";
  if (status === "sent") return "accepted";
  return "failed";
}

async function recordDeliveryEvent(input: {
  organizationId: string;
  notificationId: string;
  event: DeliveryLedgerEvent;
  providerId?: string;
  externalEventId?: string;
  statusCode?: string;
  errorMessage?: string;
  details?: Record<string, unknown>;
}, database: RLSTx = db): Promise<void> {
  await database.insert(notificationDeliveryLog).values({
    id: uuid(),
    organizationId: input.organizationId,
    notificationId: input.notificationId,
    event: input.event,
    eventTimestamp: new Date(),
    providerId: input.providerId,
    externalEventId: input.externalEventId,
    statusCode: input.statusCode,
    errorMessage: input.errorMessage,
    details: input.details,
  });
}

async function loadCommunicationPolicy(organizationId: string, database: RLSTx) {
  const history = await readInstrumentHistory(drizzleExecutor(database), { organizationId, kind: 'policy', key: COMMUNICATION_POLICY_KEY });
  return resolveCommunicationPolicy(history.current ? { version: history.current.version, content: history.current.content } : null);
}

interface CommunicationOutcome {
  decision: CommunicationDecision;
  communicationClass: CommunicationClass | null;
  policySource: string | null;
  preferences: StoredNotificationPreferences | null;
}

/** The address a channel needs, from the payload or else the member's own stored contact. */
function channelAddress(payload: NotificationPayload, channel: NotificationType, prefs: StoredNotificationPreferences | null): string | null {
  if (channel === 'in_app') return payload.recipientId ?? null;
  if (channel === 'email') return payload.recipientEmail ?? prefs?.email ?? null;
  if (channel === 'sms') return payload.recipientPhone ?? prefs?.phone ?? null;
  return payload.recipientFirebaseToken ?? null;
}

function addressed(payload: NotificationPayload, channel: NotificationType, prefs: StoredNotificationPreferences | null): NotificationPayload {
  const address = channelAddress(payload, channel, prefs) ?? undefined;
  if (channel === 'email') return { ...payload, type: channel, recipientEmail: address };
  if (channel === 'sms') return { ...payload, type: channel, recipientPhone: address };
  return { ...payload, type: channel };
}

/** Lock-screen and confidential previews carry no content: the member reads it after signing in. */
function neutralPreview(payload: NotificationPayload): NotificationPayload {
  const link = payload.actionUrl ? ` ${payload.actionUrl}` : '';
  const heading = bilingualLine('Union Eyes notice', 'Avis Union Eyes');
  return {
    ...payload,
    subject: heading,
    title: heading,
    body: bilingualText(`You have a new notice in Union Eyes. Sign in to read it.${link}`, `Vous avez un nouvel avis dans Union Eyes. Connectez-vous pour le lire.${link}`),
    htmlBody: undefined,
    templateData: undefined,
  };
}

/** A UUID fixed by its parts: a rerouted or digest delivery keeps one ledger identity across retries. */
export function derivedDeliveryKey(...parts: string[]): string {
  const hex = createHash('sha256').update(parts.join('\u0000')).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

async function communicationDecision(
  payload: NotificationPayload,
  database: RLSTx,
  providers: ReadonlyMap<NotificationType, NotificationProvider>,
): Promise<CommunicationOutcome> {
  const communicationClass = communicationClassOf(payload.category, payload.communicationClass);
  let preferences: StoredNotificationPreferences | null = null;
  if (payload.recipientId) {
    const rows = await database
      .select({
        emailEnabled: userNotificationPreferences.emailEnabled,
        smsEnabled: userNotificationPreferences.smsEnabled,
        pushEnabled: userNotificationPreferences.pushEnabled,
        inAppEnabled: userNotificationPreferences.inAppEnabled,
        claimUpdates: userNotificationPreferences.claimUpdates,
        documentUpdates: userNotificationPreferences.documentUpdates,
        deadlineAlerts: userNotificationPreferences.deadlineAlerts,
        systemAnnouncements: userNotificationPreferences.systemAnnouncements,
        quietHoursStart: userNotificationPreferences.quietHoursStart,
        quietHoursEnd: userNotificationPreferences.quietHoursEnd,
        digestFrequency: userNotificationPreferences.digestFrequency,
        email: userNotificationPreferences.email,
        phone: userNotificationPreferences.phone,
      })
      .from(userNotificationPreferences)
      .where(
        and(
          eq(userNotificationPreferences.userId, payload.recipientId),
          eq(userNotificationPreferences.organizationId, payload.organizationId),
        ),
      )
      .limit(1);
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (row && typeof row.emailEnabled === "boolean") preferences = row as StoredNotificationPreferences;
  }
  const governed = communicationClass !== null && !["general_activity", "promotional"].includes(communicationClass);
  const resolved = governed ? await loadCommunicationPolicy(payload.organizationId, database) : resolveCommunicationPolicy(null);
  const digestible = communicationClass === "general_activity" || communicationClass === "promotional";
  const zoneNeeded = Boolean(
    preferences && ((preferences.quietHoursStart && preferences.quietHoursEnd) || (digestible && ["daily", "weekly"].includes(String(preferences.digestFrequency)))),
  );
  const reachable = (["email", "sms", "push", "in_app"] as const).filter(
    (channel) => (channel === "in_app" || providers.has(channel)) && channelAddress(payload, channel, preferences) !== null,
  );
  const decision = decideCommunication({
    preferences,
    channel: payload.type,
    category: payload.category,
    communicationClass,
    priority: payload.priority,
    confidential: payload.confidential,
    now: new Date(),
    // Quiet hours and digests are read in the organization's own zone; the zone is read only when one of them applies.
    timeZone: zoneNeeded ? (await loadOrganizationTimeZone(payload.organizationId)).timeZone : "UTC",
    policy: resolved.policy,
    reachable,
    digestDelivery: payload.digestDelivery,
  });
  return { decision, communicationClass, policySource: governed ? resolved.source : null, preferences };
}

/** A deferred item waits in the queue for its instant; a digest item also names the digest it belongs to. */
async function parkDeferred(payload: NotificationPayload, id: string, until: string, digest: boolean, claimed: boolean, database: RLSTx): Promise<void> {
  const parked: NotificationPayload = { ...payload, idempotencyKey: id, ...(digest ? { digestWindow: until } : {}) };
  const now = new Date();
  if (claimed) {
    await database
      .update(notificationQueue)
      .set({ status: "pending", nextRetryAt: new Date(until), payload: parked, updatedAt: now })
      .where(and(eq(notificationQueue.id, id), eq(notificationQueue.organizationId, payload.organizationId)));
    return;
  }
  await database.insert(notificationQueue).values({
    id,
    organizationId: payload.organizationId,
    status: "pending",
    priority: payload.priority || "normal",
    payload: parked,
    attemptCount: "0",
    maxAttempts: "3",
    nextRetryAt: new Date(until),
    createdAt: now,
    updatedAt: now,
  });
}

async function settleQueueItem(organizationId: string, id: string, status: "completed" | "failed", result: string | null, database: RLSTx, errorMessage?: string): Promise<void> {
  const now = new Date();
  await database
    .update(notificationQueue)
    .set({ status, completedAt: now, updatedAt: now, ...(result ? { resultNotificationId: result } : {}), ...(errorMessage ? { errorMessage } : {}) })
    .where(and(eq(notificationQueue.id, id), eq(notificationQueue.organizationId, organizationId)));
}

const ESCALATION_ACTOR = "system:notification-escalation";

/**
 * A mandatory communication no permitted channel can carry goes to the actor accountable for it: the named responsible
 * actor while they are an active member, otherwise the active members holding the policy's escalation roles. The inbox
 * notice names the member (so the actor can reach them) and the class, never the content. With nobody to escalate to,
 * the delivery is recorded as failed and its queue item held for review; it is never silently dropped.
 */
async function escalateObligation(
  payload: NotificationPayload,
  id: string,
  decision: Extract<CommunicationDecision, { action: "escalate" }>,
  outcome: CommunicationOutcome,
  claimed: boolean,
  database: RLSTx,
): Promise<string[]> {
  const live = (userIds: { userId: string | null }[]) => [...new Set(userIds.map((row) => row.userId).filter((value): value is string => Boolean(value)))];
  let actors: string[] = [];
  if (payload.responsibleActorId) {
    actors = live(await database
      .select({ userId: organizationMembers.userId })
      .from(organizationMembers)
      .where(and(
        eq(organizationMembers.userId, payload.responsibleActorId),
        eq(organizationMembers.organizationId, payload.organizationId),
        eq(organizationMembers.status, "active"),
        isNull(organizationMembers.deletedAt),
      ))
      .limit(1));
  }
  if (actors.length === 0) {
    actors = live(await database
      .select({ userId: organizationMembers.userId })
      .from(organizationMembers)
      .where(and(
        eq(organizationMembers.organizationId, payload.organizationId),
        eq(organizationMembers.status, "active"),
        isNull(organizationMembers.deletedAt),
        inArray(organizationMembers.role, decision.escalationRoles),
      ))
      .limit(50));
  }
  actors = actors.filter((actor) => actor !== payload.recipientId);
  const details = {
    type: payload.type,
    channel: payload.type,
    communicationClass: outcome.communicationClass,
    policySource: outcome.policySource,
    idempotencyKey: id,
    memberId: payload.recipientId ?? null,
    escalatedTo: actors,
  };
  if (actors.length === 0) {
    await recordDeliveryEvent({ organizationId: payload.organizationId, notificationId: id, event: "failed", errorMessage: `${decision.reason}; no responsible actor`, details }, database);
    if (claimed) await settleQueueItem(payload.organizationId, id, "failed", null, database, "mandatory communication: no permitted channel and no responsible actor");
    return [];
  }
  const [english, french] = COMMUNICATION_CLASS_NAMES[outcome.communicationClass ?? "mandatory_institutional"];
  await database.insert(inAppNotifications).values(actors.map((userId) => ({
    userId,
    organizationId: payload.organizationId,
    title: bilingualLine("Required notice not delivered", "Avis obligatoire non remis"),
    message: bilingualText(
      `A communication for a member (${english}) could not be delivered through any channel the organization's policy permits. Reach the member directly and record how they were notified.`,
      `Une communication destinée à un membre (${french}) n’a pu être remise par aucun des canaux que permet la politique de l’organisation. Joignez le membre directement et consignez la façon dont il a été avisé.`,
    ),
    type: "warning",
    actionUrl: sameSiteActionPath(payload.actionUrl),
    actionLabel: sameSiteActionPath(payload.actionUrl) ? bilingualLine("Open", "Ouvrir") : null,
    data: { origin: "notification-service:escalation", dedupeKey: `escalation:${id}`, notificationId: id, memberId: payload.recipientId ?? null, communicationClass: outcome.communicationClass },
  }))).onConflictDoNothing();
  await recordDeliveryEvent({ organizationId: payload.organizationId, notificationId: id, event: "escalated", errorMessage: decision.reason, details }, database);
  await persistAtomicAudit(database, {
    organizationId: payload.organizationId,
    userId: ESCALATION_ACTOR,
    action: "notification.escalated",
    resourceType: "notification",
    resourceId: id,
    details: { communicationClass: outcome.communicationClass, policySource: outcome.policySource, memberId: payload.recipientId ?? null, escalatedTo: actors },
  });
  if (claimed) await settleQueueItem(payload.organizationId, id, "completed", null, database);
  return actors;
}

/** In-app is the member's own inbox: one row per delivery key, so a retry stores it once. */
async function deliverInApp(payload: NotificationPayload, id: string, decided: Record<string, unknown>, database: RLSTx): Promise<void> {
  if (!payload.recipientId) throw new Error("An in-app notification needs a recipient");
  await database.insert(inAppNotifications).values({
    userId: payload.recipientId,
    organizationId: payload.organizationId,
    title: payload.title ?? payload.subject ?? "Notification",
    message: payload.body,
    type: payload.priority === "urgent" || payload.priority === "high" ? "warning" : "info",
    actionUrl: sameSiteActionPath(payload.actionUrl),
    actionLabel: sameSiteActionPath(payload.actionUrl) ? payload.actionLabel ?? null : null,
    data: { origin: "notification-service", dedupeKey: `delivery:${id}`, notificationId: id, communicationClass: decided.communicationClass ?? null },
  }).onConflictDoNothing();
  await recordDeliveryEvent({ organizationId: payload.organizationId, notificationId: id, event: "delivered", providerId: "in_app", details: { ...decided, idempotencyKey: id } }, database);
  await settleQueueItem(payload.organizationId, id, "completed", null, database);
}

interface TwilioMessageResponse {
  sid?: string;
  status?: string;
}

// ============================================================================
// NOTIFICATION DATABASE
// ============================================================================

// ✅ Notifications table schema exists in db/schema/notifications-schema.ts
// Available tables:
// - notifications: Scheduled notifications with deadlines/reminders
// - notificationTracking: Detailed delivery tracking
// - inAppNotifications: In-app notification system
// - notificationHistory: Audit log for all notifications
// - userNotificationPreferences: User-specific channel preferences
//
// Import from: import { notifications } from '@/db/schema/domains/communications';
/*
Schema reference for notifications table:
export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: text('tenant_id').notNull(),
  userId: text('user_id').notNull(),
  type: text('type').notNull(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  priority: text('priority').default('medium'),
  relatedEntityType: text('related_entity_type'),
  relatedEntityId: text('related_entity_id'),
  scheduledFor: timestamp('scheduled_for'),
  status: notificationScheduleStatusEnum('status').notNull().default('scheduled'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  sentAt: timestamp('sent_at'),
  deliveredAt: timestamp('delivered_at'),
  failureReason: text('failure_reason'),
  failureCount: integer('failure_count').default(0),
  lastFailureAt: timestamp('last_failure_at'),
  
  metadata: jsonb('metadata'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});
*/

// ============================================================================
// EMAIL PROVIDER (SendGrid)
// ============================================================================

function stripHtml(html: string): string {
  // Plain-text conversion for the email fallback; the result never contains markup.
  return stripMarkup(html).replace(/\s+/g, ' ').trim();
}

export class ResendEmailProvider implements NotificationProvider {
  name = "resend";

  constructor() {
    // Uses canonical getResendClient() — no local Resend instantiation
  }

  async send(payload: NotificationPayload): Promise<NotificationResponse> {
    try {
      if (!payload.recipientEmail) {
        throw new Error("Recipient email not provided");
      }

      const fromEmail = getFromEmail();
      const replyTo = process.env.EMAIL_REPLY_TO;
      const subject = payload.subject || 'Notification';
      const htmlBody = payload.htmlBody || notificationTextToHtml(payload.body);

      const result = await sendResendEmail({
        from: fromEmail,
        to: [payload.recipientEmail],
        subject,
        html: htmlBody,
        text: stripHtml(htmlBody),
        replyTo,
      }, {
        feature: 'notification_service',
        organizationId: payload.organizationId,
      });

      if (!result.success) {
        throw new Error(result.error || 'Resend send error');
      }

      const messageId = result.messageId || `rs-${uuid()}`;

      logger.info("Email notification sent via Resend", {
        to: payload.recipientEmail,
        subject,
        messageId,
        priority: payload.priority,
      });

      return {
        id: messageId,
        status: "sent",
        sentAt: new Date(),
      };
    } catch (error) {
      logger.error("Failed to send email notification via Resend", {
        error: error instanceof Error ? error.message : "Unknown error",
        to: payload.recipientEmail,
        subject: payload.subject,
      });
      return {
        id: uuid(),
        status: "failed",
        failureReason: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }
}

export class SendGridEmailProvider implements NotificationProvider {
  name = "sendgrid";
  private apiKey: string;

  constructor(apiKey: string = process.env.SENDGRID_API_KEY || "") {
    if (!apiKey) {
      throw new Error("SendGrid API key not configured");
    }
    this.apiKey = apiKey;
  }

  async send(payload: NotificationPayload): Promise<NotificationResponse> {
    try {
      if (!payload.recipientEmail) {
        throw new Error("Recipient email not provided");
      }

      // Implement SendGrid API call using direct HTTP
      const fromEmail = process.env.SENDGRID_FROM_EMAIL || 'noreply@unioneyes.app';
      
      // Prepare the email message
      const message = {
        personalizations: [
          {
            to: [{ email: payload.recipientEmail }],
            subject: payload.subject || 'Notification',
          },
        ],
        from: {
          email: fromEmail,
          name: process.env.SENDGRID_FROM_NAME || 'UnionEyes',
        },
        subject: payload.subject || 'Notification',
        content: [
          {
            type: 'text/plain',
            value: payload.body,
          },
          {
            type: 'text/html',
            value: payload.htmlBody || notificationTextToHtml(payload.body),
          },
        ],
        reply_to: process.env.SENDGRID_REPLY_TO_EMAIL ? {
          email: process.env.SENDGRID_REPLY_TO_EMAIL,
        } : undefined,
        categories: ['union-eyes', `priority-${payload.priority || 'normal'}`],
        custom_args: payload.metadata ? payload.metadata as Record<string, string> : {},
        tracking_settings: payload.actionUrl ? {
          click_tracking: {
            enable: true,
            enable_text: false,
          },
        } : undefined,
      };

      // Remove undefined properties
      if (!message.reply_to) delete message.reply_to;
      if (!message.tracking_settings) delete message.tracking_settings;

      // Call SendGrid API
      const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(message),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`SendGrid API error: ${response.status} - ${errorText}`);
      }

      // SendGrid returns 202 on success and no body, extract message ID from headers or generate one
      const messageId = `sg-${uuid()}`;

      logger.info("Email notification sent via SendGrid API", {
        to: payload.recipientEmail,
        subject: payload.subject,
        messageId,
        priority: payload.priority,
      });

      return {
        id: messageId,
        status: "sent",
        sentAt: new Date(),
      };
    } catch (error) {
      logger.error("Failed to send email notification via SendGrid", { 
        error: error instanceof Error ? error.message : "Unknown error",
        to: payload.recipientEmail,
        subject: payload.subject,
      });
      return {
        id: uuid(),
        status: "failed",
        failureReason: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }
}

// ============================================================================
// SMS PROVIDER (Twilio)
// ============================================================================

export class TwilioSMSProvider implements NotificationProvider {
  name = "twilio";
  private accountSid: string;
  private authToken: string;
  private fromNumber: string;

  constructor(
    accountSid: string = process.env.TWILIO_ACCOUNT_SID || "",
    authToken: string = process.env.TWILIO_AUTH_TOKEN || "",
    fromNumber: string = process.env.TWILIO_PHONE_NUMBER || ""
  ) {
    if (!accountSid || !authToken || !fromNumber) {
      throw new Error("Twilio credentials not configured");
    }
    this.accountSid = accountSid;
    this.authToken = authToken;
    this.fromNumber = fromNumber;
  }

  async send(payload: NotificationPayload): Promise<NotificationResponse> {
    try {
      if (!payload.recipientPhone) {
        throw new Error("Recipient phone number not provided");
      }

      // Build basic auth header
      const auth = Buffer.from(`${this.accountSid}:${this.authToken}`).toString('base64');

      // Call Twilio Messaging API
      const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${this.accountSid}/Messages.json`, {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          'From': this.fromNumber,
          'To': payload.recipientPhone,
          'Body': payload.body,
        }).toString(),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Twilio API error (${response.status}): ${errorText}`);
      }

      const data = (await response.json()) as TwilioMessageResponse;
      const messageId = data.sid || `sms-${uuid()}`;

      logger.info("SMS notification sent via Twilio", {
        to: payload.recipientPhone,
        body: payload.body.substring(0, 50),
        messageId,
        status: data.status,
      });

      return {
        id: messageId,
        status: "sent",
        sentAt: new Date(),
      };
    } catch (error) {
      logger.error("Failed to send SMS notification", { 
        error: error instanceof Error ? error.message : 'Unknown error',
        phone: payload.recipientPhone,
        body: payload.body.substring(0, 50),
      });
      return {
        id: uuid(),
        status: "failed",
        failureReason: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }
}

// ============================================================================
// PUSH NOTIFICATION PROVIDER (Firebase Cloud Messaging)
// ============================================================================

export class FirebasePushProvider implements NotificationProvider {
  name = "firebase";
  constructor() {}

  async send(payload: NotificationPayload): Promise<NotificationResponse> {
    try {
      if (!payload.recipientFirebaseToken) {
        throw new Error("Recipient Firebase token not provided");
      }

      const messaging = await getFirebaseMessaging();
      if (!messaging) {
        throw new Error('Firebase messaging not initialized');
      }

      const fcmMessage: import('firebase-admin').messaging.Message = {
        token: payload.recipientFirebaseToken,
        notification: {
          title: payload.title || 'Notification',
          body: payload.body,
        },
        data: payload.metadata ? Object.entries(payload.metadata).reduce((acc, [key, value]) => {
          acc[key] = String(value);
          return acc;
        }, {} as Record<string, string>) : {},
        android: {
          priority: 'high',
          notification: {
            sound: 'default',
            channelId: 'default',
          },
        },
        apns: {
          headers: {
            'apns-priority': '10',
          },
        },
      };

      const messageId = await messaging.send(fcmMessage);

      logger.info("Push notification sent via Firebase", {
        token: payload.recipientFirebaseToken?.substring(0, 20),
        title: payload.title,
        messageId,
      });

      return {
        id: messageId,
        status: "sent",
        sentAt: new Date(),
      };
    } catch (error) {
      logger.error("Failed to send push notification", { 
        error: error instanceof Error ? error.message : 'Unknown error',
        token: payload.recipientFirebaseToken?.substring(0, 20),
        title: payload.title,
      });
      return {
        id: uuid(),
        status: "failed",
        failureReason: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }
}

// ============================================================================
// NOTIFICATION SERVICE
// ============================================================================

export class NotificationService {
  private providers: Map<NotificationType, NotificationProvider>;
  private isProcessing = false;

  constructor() {
    this.providers = new Map();

    // Initialize providers
    try {
      const providerType = process.env.EMAIL_PROVIDER || (process.env.RESEND_API_KEY ? 'resend' : 'sendgrid');

      if (providerType === 'resend') {
        this.providers.set("email", new ResendEmailProvider());
        logger.info("Resend email provider initialized successfully");
      } else if (providerType === 'sendgrid') {
        const apiKey = process.env.SENDGRID_API_KEY;
        if (!apiKey) {
          throw new Error("SENDGRID_API_KEY environment variable not set");
        }
        this.providers.set("email", new SendGridEmailProvider(apiKey));
        logger.info("SendGrid email provider initialized successfully");
      } else {
        throw new Error(`Unsupported EMAIL_PROVIDER: ${providerType}`);
      }
    } catch (error) {
      logger.warn("Email provider not available - email notifications will fail", {
        error: error instanceof Error ? error.message : "Unknown error"
      });
    }

    try {
      this.providers.set("sms", new TwilioSMSProvider());
      logger.info("Twilio SMS provider initialized");
    } catch (error) {
      logger.warn("Twilio provider not available", {
        error: error instanceof Error ? error.message : "Unknown error"
      });
    }

    try {
      this.providers.set("push", new FirebasePushProvider());
      logger.info("Firebase push provider initialized");
    } catch (error) {
      logger.warn("Firebase provider not available", {
        error: error instanceof Error ? error.message : "Unknown error"
      });
    }
  }

  /**
   * Send notification immediately.
   *
   * A caller that runs inside a tenant transaction (a route with `rlsOrgContext`) or a system transaction (a job) sends on that transaction. A caller with
   * no session at all (a webhook) passes `systemSteps`: every database step of the delivery then runs as the system role in its own short
   * transaction, so the claim and the attempt are committed before the provider is called and no transaction is open while it is.
   */
  async send(payload: NotificationPayload, options: SendOptions = {}): Promise<NotificationResponse> {
    const step = <T>(work: (database: RLSTx) => Promise<T>): Promise<T> =>
      options.systemSteps ? withSystemContext((tx) => work(tx)) : work(callerTransaction());
    try {
      const idempotencyKey = payload.idempotencyKey;
      let retryingConfirmedFailure = false;
      if (idempotencyKey) {
        const prior = await step((database) => loadDeliveryFacts(payload.organizationId, idempotencyKey, database));
        const decision = decideDeliveryRetry(prior);
        if (decision.action === "skip") {
          return {
            id: idempotencyKey,
            status: decision.status,
            failureReason: decision.reason,
            providerMessageId: decision.providerMessageId,
          };
        }
        retryingConfirmedFailure = decision.retry;
        if (prior.length === 0) {
          try {
            await step((database) => database.insert(notificationQueue).values({
              id: idempotencyKey,
              organizationId: payload.organizationId,
              status: "processing",
              priority: payload.priority || "normal",
              payload,
              attemptCount: "0",
              maxAttempts: "3",
              nextRetryAt: new Date(),
              createdAt: new Date(),
              updatedAt: new Date(),
            }));
          } catch (error) {
            if (!isDeliveryClaimConflict(error)) throw error;
            const claimed = await step((database) => database
              .update(notificationQueue)
              .set({ status: "processing", updatedAt: new Date() })
              .where(and(
                eq(notificationQueue.id, idempotencyKey),
                eq(notificationQueue.organizationId, payload.organizationId),
                or(
                  eq(notificationQueue.status, "pending"),
                  eq(notificationQueue.status, "failed"),
                  eq(notificationQueue.status, "retrying"),
                ),
              ))
              .returning({ id: notificationQueue.id }));
            if (Array.isArray(claimed) && claimed.length === 0) {
              return {
                id: idempotencyKey,
                status: "uncertain",
                failureReason: "another worker claimed this delivery",
              };
            }
          }
        } else {
          const claimed = await step((database) => database
            .update(notificationQueue)
            .set({ status: "processing", updatedAt: new Date() })
            .where(and(
              eq(notificationQueue.id, idempotencyKey),
              eq(notificationQueue.organizationId, payload.organizationId),
              or(
                eq(notificationQueue.status, "pending"),
                eq(notificationQueue.status, "failed"),
                eq(notificationQueue.status, "retrying"),
              ),
            ))
            .returning({ id: notificationQueue.id }));
          if (Array.isArray(claimed) && claimed.length === 0) {
            return {
              id: idempotencyKey,
              status: "uncertain",
              failureReason: "another worker is retrying this delivery",
            };
          }
        }
      }

      const recipientActive = await step((database) => isNotificationRecipientActive(payload, database));
      if (!recipientActive) {
        const id = idempotencyKey ?? uuid();
        await step((database) => recordDeliveryEvent({
          organizationId: payload.organizationId,
          notificationId: id,
          event: "suppressed",
          errorMessage: "Recipient is not active in organization",
          details: { type: payload.type, channel: payload.type, idempotencyKey: id },
        }, database));
        return {
          id,
          status: "failed",
          failureReason: "Recipient is not active in organization",
        };
      }

      const outcome = await step((database) => communicationDecision(payload, database, this.providers));
      const { decision } = outcome;
      const decided = { type: payload.type, channel: payload.type, communicationClass: outcome.communicationClass, policySource: outcome.policySource };
      if (decision.action === "suppress") {
        const id = idempotencyKey ?? uuid();
        await step((database) => recordDeliveryEvent({
          organizationId: payload.organizationId,
          notificationId: id,
          event: "suppressed",
          errorMessage: decision.reason,
          details: { ...decided, idempotencyKey: id },
        }, database));
        return {
          id,
          status: "failed",
          failureReason: decision.reason,
        };
      }
      if (decision.action === "defer") {
        // Never dropped: the queue item waits for its instant and the same key is decided again then.
        const id = idempotencyKey ?? uuid();
        await step(async (database) => {
          await parkDeferred(payload, id, decision.until, decision.digest, Boolean(idempotencyKey), database);
          await recordDeliveryEvent({
            organizationId: payload.organizationId,
            notificationId: id,
            event: "deferred",
            errorMessage: decision.reason,
            details: { ...decided, idempotencyKey: id, until: decision.until, digest: decision.digest },
          }, database);
        });
        return { id, status: "pending", failureReason: decision.reason };
      }
      if (decision.action === "reroute") {
        const id = idempotencyKey ?? uuid();
        const routedKey = derivedDeliveryKey("reroute", payload.organizationId, id, decision.channel);
        // The alternative is sent before the original is closed, under a key fixed by the original: a retry after a crash
        // between the two finds the alternative already accepted and only closes the original.
        const routed = await this.send({ ...addressed(payload, decision.channel, outcome.preferences), idempotencyKey: routedKey }, options);
        await step(async (database) => {
          await recordDeliveryEvent({
            organizationId: payload.organizationId,
            notificationId: id,
            event: "rerouted",
            errorMessage: decision.reason,
            details: { ...decided, idempotencyKey: id, reroutedTo: decision.channel, reroutedKey: routedKey, reroutedStatus: routed.status },
          }, database);
          if (idempotencyKey) await settleQueueItem(payload.organizationId, id, "completed", routedKey, database);
        });
        return { ...routed, id: routedKey };
      }
      if (decision.action === "escalate") {
        const id = idempotencyKey ?? uuid();
        const escalated = await step((database) => escalateObligation(payload, id, decision, outcome, Boolean(idempotencyKey), database));
        return {
          id,
          status: "failed",
          failureReason: escalated.length > 0
            ? `${decision.reason}; escalated to ${escalated.length} responsible actor(s)`
            : `${decision.reason}; no responsible actor is available, held for review`,
        };
      }

      const outbound = decision.neutralPreview ? neutralPreview(addressed(payload, payload.type, outcome.preferences)) : addressed(payload, payload.type, outcome.preferences);
      // In-app is delivered to the member's own inbox unless a deployment registers its own in-app provider.
      if (payload.type === "in_app" && !this.providers.has("in_app")) {
        const attemptId = idempotencyKey ?? uuid();
        await step((database) => deliverInApp(outbound, attemptId, decided, database));
        const at = new Date();
        return { id: attemptId, status: "delivered", sentAt: at, deliveredAt: at };
      }

      const provider = this.providers.get(payload.type);

      if (!provider) {
        throw new Error(`No provider configured for notification type: ${payload.type}`);
      }

      const attemptId = idempotencyKey ?? uuid();
      if (retryingConfirmedFailure) {
        await step((database) => recordDeliveryEvent({
          organizationId: payload.organizationId,
          notificationId: attemptId,
          event: "retried",
          providerId: provider.name,
          details: { type: payload.type, channel: payload.type, idempotencyKey: attemptId },
        }, database));
      }
      await step((database) => recordDeliveryEvent({
        organizationId: payload.organizationId,
        notificationId: attemptId,
        event: "attempted",
        providerId: provider.name,
        details: { type: payload.type, channel: payload.type, idempotencyKey: attemptId },
      }, database));

      const response = await provider.send(outbound);
      const ledgerEvent = providerSubmissionEvent(response.status);
      const providerAccepted = response.status === "sent" || response.status === "delivered";
      try {
        await step((database) => recordDeliveryEvent({
          organizationId: payload.organizationId,
          notificationId: attemptId,
          event: ledgerEvent,
          providerId: provider.name,
          externalEventId: response.id,
          statusCode: providerAccepted ? "202" : "500",
          errorMessage: response.failureReason,
          details: {
            type: payload.type,
            channel: payload.type,
            providerStatus: response.status,
            idempotencyKey: attemptId,
            providerMessageId: response.id,
          },
        }, database));
      } catch (error) {
        if (!providerAccepted) throw error;
        try {
          await step((database) => recordDeliveryEvent({
            organizationId: payload.organizationId,
            notificationId: attemptId,
            event: "uncertain",
            providerId: provider.name,
            externalEventId: response.id,
            errorMessage: "provider accepted the message but the acceptance was not recorded",
            details: {
              type: payload.type,
              channel: payload.type,
              idempotencyKey: attemptId,
              providerMessageId: response.id,
            },
          }, database));
        } catch (uncertainError) {
          logger.error("Provider accepted a message and neither acceptance nor the uncertain marker was recorded", {
            uncertainError,
            idempotencyKey: attemptId,
            providerMessageId: response.id,
          });
        }
        return {
          id: attemptId,
          status: "uncertain",
          providerMessageId: response.id,
          failureReason: "provider accepted the message but the acceptance was not recorded",
        };
      }

      if (!idempotencyKey) {
        try {
          await step((database) => database.insert(notificationQueue).values({
            id: response.id,
            organizationId: payload.organizationId,
            status: ledgerEvent === "failed" || ledgerEvent === "bounced" ? "failed" : "completed",
            priority: payload.priority || "normal",
            payload: {
              ...payload,
            },
            attemptCount: "1",
            maxAttempts: "1",
            processedAt: new Date(),
            completedAt: response.sentAt,
            resultNotificationId: response.id,
            errorMessage: response.failureReason,
          }));
        } catch (dbError) {
          logger.warn("Queue mirror failed after the delivery ledger was written", { dbError, responseId: response.id });
        }
      }

      // Create audit log
      if (payload.userId && (response.status === "sent" || response.status === "delivered")) {
        await step((database) => createAuditLog({
          organizationId: payload.organizationId,
          userId: payload.userId,
          action: "NOTIFICATION_SENT",
          resourceType: "notification",
          resourceId: response.id,
          description: `Sent ${payload.type} notification to ${payload.recipientEmail || payload.recipientPhone || payload.recipientId}`,
          metadata: {
            type: payload.type,
            status: response.status,
          },
        }, database)).catch((err: unknown) => logger.warn("Failed to create audit log for notification", {
          error: err instanceof Error ? err.message : String(err)
        }));
      }

      return {
        ...response,
        providerMessageId: response.id,
      };
    } catch (error) {
      logger.error("Failed to send notification", { error, payload });
      throw error;
    }
  }

  /**
   * Queue notification for asynchronous processing
   */
  async queue(payload: NotificationPayload): Promise<string> {
    const notificationId = uuid();

    await db.insert(notificationQueue).values({
      id: notificationId,
      organizationId: payload.organizationId,
      status: 'pending',
      priority: payload.priority || 'normal',
      payload,
      attemptCount: '0',
      maxAttempts: '3',
      nextRetryAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await recordDeliveryEvent({
      organizationId: payload.organizationId,
      notificationId,
      event: 'queued',
      details: { type: payload.type, channel: payload.type },
    });

    return notificationId;
  }

  /**
   * Process queued notifications (legacy - use processPendingNotifications instead)
   */
  private async processQueue(): Promise<void> {
    // This method is preserved for backward compatibility but all processing
    // should use processPendingNotifications() and the queue jobs instead
    return;
  }

  /**
   * Schedule retry with exponential backoff
   */
  private async scheduleRetry(payload: NotificationPayload, attemptNumber: number): Promise<void> {
    const maxRetries = 3;
    if (attemptNumber >= maxRetries) {
      logger.error("Max retries exceeded for notification", { payload, attemptNumber });
      return;
    }

    // Exponential backoff: 300s * 2^attemptNumber = 5min, 10min, 20min
    const delaySeconds = 300 * Math.pow(2, attemptNumber);
    const nextRetryTime = new Date(Date.now() + delaySeconds * 1000);

    try {
      // Update queue entry with new retry time
      const queueId = uuid();
      await db.insert(notificationQueue).values({
        id: queueId,
        organizationId: payload.organizationId,
        status: 'retrying',
        priority: payload.priority || 'normal',
        payload,
        attemptCount: `${attemptNumber}`,
        maxAttempts: `${maxRetries}`,
        nextRetryAt: nextRetryTime,
        createdAt: new Date(),
        updatedAt: new Date(),
      }).catch((err: unknown) => logger.warn("Failed to schedule retry", {
        error: err instanceof Error ? err.message : String(err)
      }));

      logger.info("Notification retry scheduled", {
        nextRetryAt: nextRetryTime,
        delaySeconds,
        attemptNumber,
      });
    } catch (dbError) {
      logger.warn("Failed to persist retry schedule", { dbError });
    }
  }

  /**
   * Send bulk notifications
   */
  async sendBulk(payloads: NotificationPayload[]): Promise<NotificationResponse[]> {
    const results = await Promise.all(payloads.map((p) => this.send(p).catch((err) => {
      logger.error("Bulk notification error", err);
      return {
        id: uuid(),
        status: "failed" as NotificationStatus,
        failureReason: err instanceof Error ? err.message : "Unknown error",
      };
    })));

    return results;
  }

  /**
   * Send notification by template
   */
  async sendFromTemplate(
    organizationId: string,
    templateKey: string,
    recipientEmail?: string,
    recipientPhone?: string,
    templateData?: Record<string, unknown>,
    userId?: string
  ): Promise<NotificationResponse> {
    try {
      // Load template from database
      const templates = await db.select().from(notificationTemplates).where(
        eq(notificationTemplates.templateKey, templateKey)
      ).limit(1);

      if (!templates || templates.length === 0) {
        throw new Error(`Template not found: ${templateKey}`);
      }

      const template = templates[0];

      // Render template with provided data
      const renderTemplate = (str: string | null | undefined, data: Record<string, unknown> = {}, encode = (text: string) => text): string => {
        if (!str) return '';
        return str.replace(/{{(\w+)}}/g, (match, key) => {
          const value = data[key];
          return value != null ? encode(String(value)) : match;
        });
      };

      const subject = template.subject ? renderTemplate(template.subject, templateData) : templateKey;
      const body = renderTemplate(template.bodyTemplate, templateData);
      const htmlBody = template.htmlBodyTemplate ? renderTemplate(template.htmlBodyTemplate, templateData, escapeNotificationHtml) : notificationTextToHtml(body);

      // Determine notification type based on channels
      let notificationType: NotificationType = 'email';
      if (template.channels?.includes('sms')) {
        notificationType = 'sms';
      } else if (template.channels?.includes('push')) {
        notificationType = 'push';
      }

      // Create and send notification payload
      const payload: NotificationPayload = {
        organizationId,
        recipientEmail,
        recipientPhone,
        type: notificationType,
        priority: 'normal',
        subject,
        body,
        htmlBody,
        templateId: template.id,
        templateData,
        userId,
        metadata: {
          templateKey,
          channels: template.channels,
        },
      };

      // Send the notification
      const response = await this.send(payload);

      logger.info("Template notification sent", {
        templateKey,
        templateId: template.id,
        type: notificationType,
        recipientEmail: recipientEmail ? recipientEmail.substring(0, 10) + '***' : undefined,
        status: response.status,
      });

      return response;
    } catch (error) {
      logger.error("Failed to send template notification", { error, templateKey, organizationId });
      return {
        id: uuid(),
        status: 'failed',
        failureReason: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * Retry failed notifications from queue
   */
  async retryFailed(organizationId?: string, maxRetries: number = 3): Promise<{ retried: number; succeeded: number; failed: number }> {
    try {
      // Query failed/retrying notifications where nextRetryAt <= now and attemptCount < maxAttempts
      const now = new Date();
      const whereConditions = organizationId
        ? [
            or(
              eq(notificationQueue.status, 'failed'),
              eq(notificationQueue.status, 'retrying')
            ),
            lt(notificationQueue.nextRetryAt || now, now),
            lt(notificationQueue.attemptCount, String(maxRetries)),
            eq(notificationQueue.organizationId, organizationId)
          ]
        : [
            or(
              eq(notificationQueue.status, 'failed'),
              eq(notificationQueue.status, 'retrying')
            ),
            lt(notificationQueue.nextRetryAt || now, now),
            lt(notificationQueue.attemptCount, String(maxRetries))
          ];
      
      const failedNotifications = await db.select().from(notificationQueue).where(
        and(...whereConditions, sql`${notificationQueue.payload}->>'purpose' IS DISTINCT FROM ${CORRESPONDENCE_EMAIL_PURPOSE} AND ${notificationQueue.payload}->>'purpose' IS DISTINCT FROM ${CASE_STATUS_EMAIL_PURPOSE}`)
      ).limit(50);

      let retried = 0;
      let succeeded = 0;
      let failedCount = 0;

      // Retry each failed notification
      for (const queuedItem of failedNotifications) {
        try {
          const payload = queuedItem.payload as NotificationPayload;
          if (!payload) continue;

          const currentAttempt = parseInt(queuedItem.attemptCount?.toString() || '0', 10);
          const response = await this.send({
            ...payload,
            idempotencyKey: payload.idempotencyKey ?? queuedItem.id,
          });

          if (response.status === 'uncertain' || response.status === 'bounced') {
            await db.update(notificationQueue).set({
              status: 'failed',
              errorMessage: response.failureReason ?? response.status,
              nextRetryAt: null,
            }).where(and(eq(notificationQueue.id, queuedItem.id), eq(notificationQueue.organizationId, queuedItem.organizationId ?? payload.organizationId)));
            failedCount++;
            retried++;
            continue;
          }
          
          // Update queue entry with new status
          if (response.status === 'sent' || response.status === 'delivered') {
            await db.update(notificationQueue).set({
              status: 'completed',
              processedAt: new Date(),
              completedAt: new Date(),
              resultNotificationId: response.id,
            }).where(and(eq(notificationQueue.id, queuedItem.id), eq(notificationQueue.organizationId, queuedItem.organizationId)));
            succeeded++;
          } else {
            // Schedule next retry with exponential backoff
            const delaySeconds = 300 * Math.pow(2, currentAttempt);
            const nextRetryAt = new Date(Date.now() + delaySeconds * 1000);
            
            await db.update(notificationQueue).set({
              status: 'retrying',
              attemptCount: `${currentAttempt + 1}`,
              nextRetryAt: nextRetryAt,
              errorMessage: response.failureReason,
            }).where(and(eq(notificationQueue.id, queuedItem.id), eq(notificationQueue.organizationId, queuedItem.organizationId)));
            failedCount++;
          }
          retried++;
        } catch (error) {
          logger.error("Failed to retry notification", { error, itemId: queuedItem.id });
          failedCount++;
          retried++;

          // Update queue entry with error
          try {
            const currentAttempt = parseInt(queuedItem.attemptCount?.toString() || '0', 10);
            if (currentAttempt >= maxRetries) {
              await db.update(notificationQueue).set({
                status: 'failed',
                errorMessage: error instanceof Error ? error.message : 'Unknown error',
              }).where(and(eq(notificationQueue.id, queuedItem.id), eq(notificationQueue.organizationId, queuedItem.organizationId)));
            } else {
              const delaySeconds = 300 * Math.pow(2, currentAttempt);
              const nextRetryAt = new Date(Date.now() + delaySeconds * 1000);
              
              await db.update(notificationQueue).set({
                status: 'retrying',
                attemptCount: `${currentAttempt + 1}`,
                nextRetryAt: nextRetryAt,
                errorMessage: error instanceof Error ? error.message : 'Unknown error',
              }).where(and(eq(notificationQueue.id, queuedItem.id), eq(notificationQueue.organizationId, queuedItem.organizationId)));
            }
          } catch (updateError) {
            logger.error("Failed to update queue entry on error", { updateError });
          }
        }
      }

      logger.info("Retry failed notifications completed", {
        retried,
        succeeded,
        failed: failedCount,
      });

      return { retried, succeeded, failed: failedCount };
    } catch (error) {
      logger.error("Error in retryFailed", { error });
      return { retried: 0, succeeded: 0, failed: 0 };
    }
  }
}

async function isNotificationRecipientActive(payload: NotificationPayload, database: RLSTx = db): Promise<boolean> {
  if (!payload.recipientId) {
    return true;
  }

  const [membership] = await database
    .select({ id: organizationMembers.id })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.userId, payload.recipientId),
        eq(organizationMembers.organizationId, payload.organizationId),
        eq(organizationMembers.status, "active"),
        isNull(organizationMembers.deletedAt),
      ),
    )
    .limit(1);

  return Boolean(membership);
}

// ============================================================================
// NOTIFICATION TEMPLATES
// ============================================================================

export const NotificationTemplates = {
  // Payment notifications
  PAYMENT_RECEIVED: {
    subject: "Payment Received",
    title: "Payment Confirmed",
    body: "We received your payment of {{amount}}. Thank you!",
  },

  PAYMENT_FAILED: {
    subject: "Payment Failed",
    title: "Payment Issue",
    body: "Your payment of {{amount}} failed. Please try again.",
  },

  // Dues notifications
  DUES_REMINDER: {
    subject: "Dues Payment Reminder",
    title: "Dues Due Soon",
    body: "Your dues of {{amount}} are due on {{dueDate}}",
  },

  DUES_OVERDUE: {
    subject: "Dues Overdue",
    title: "Payment Required",
    body: "Your dues of {{amount}} were due on {{dueDate}}. Please pay now.",
  },

  // Strike notifications
  STRIKE_STARTED: {
    subject: "Strike Payment Available",
    title: "Receive Strike Benefits",
    body: "You&apos;re now eligible to receive {{amount}} in strike benefits",
  },

  // Voting notifications
  VOTING_OPEN: {
    subject: "Voting is Now Open",
    title: "Cast Your Vote",
    body: "Voting for {{electionName}} is now open until {{closingTime}}",
  },

  VOTING_REMINDER: {
    subject: "Don&apos;t Forget to Vote",
    title: "Voting Closes Soon",
    body: "Remember to vote for {{electionName}} before {{closingTime}}",
  },

  // Certification notifications
  CERTIFICATION_AVAILABLE: {
    subject: "Certification Available",
    title: "New Certification",
    body: "Your {{certificationType}} certification is now available",
  },

  // General notifications
  ACCOUNT_ALERT: {
    subject: "Account Alert",
    title: "Account Activity",
    body: "{{alertMessage}}",
  },

  // Correspondence pipeline notifications
  CORRESPONDENCE_REVIEW_REQUESTED: {
    subject: "Correspondence Awaiting Your Review",
    title: "Review Requested",
    body: "{{drafterName}} has submitted {{referenceNumber}} — \"{{subject}}\" — for your review and signature.",
  },

  CORRESPONDENCE_APPROVED: {
    subject: "Correspondence Approved",
    title: "Ready for Signature",
    body: "{{referenceNumber}} — \"{{subject}}\" — has been approved and is ready for your signature.",
  },

  CORRESPONDENCE_SIGNED: {
    subject: "Correspondence Signed",
    title: "Signed — Ready to Dispatch",
    body: "{{signerName}} has signed {{referenceNumber}} — \"{{subject}}\". It is ready to be dispatched.",
  },

  CORRESPONDENCE_DISPATCHED: {
    subject: "Correspondence Dispatched",
    title: "Dispatched",
    body: "{{referenceNumber}} — \"{{subject}}\" — has been dispatched via {{dispatchMethod}}.",
  },

  CORRESPONDENCE_REVISION_REQUESTED: {
    subject: "Correspondence Revision Requested",
    title: "Revision Needed",
    body: "{{reviewerName}} has requested revisions to {{referenceNumber}} — \"{{subject}}\": {{reason}}",
  },
};

// ============================================================================
// SINGLETON INSTANCE
// ============================================================================

let notificationService: NotificationService | null = null;

export function getNotificationService(): NotificationService {
  if (!notificationService) {
    notificationService = new NotificationService();
  }
  return notificationService;
}

/**
 * Process pending notifications from queue (for cron jobs/background tasks)
 */
export async function processPendingNotifications(batchSize: number = 50): Promise<{ processed: number; succeeded: number; failed: number }> {
  try {
    const notificationService = getNotificationService();
    
    // Due pending items: a deferred item waits for its instant, and digest items are combined by processDueDigests.
    const pendingNotifications = await withSystemContext((tx) => tx.select().from(notificationQueue).where(
      and(
        eq(notificationQueue.status, 'pending'),
        sql`${notificationQueue.payload}->>'purpose' IS DISTINCT FROM ${CORRESPONDENCE_EMAIL_PURPOSE} AND ${notificationQueue.payload}->>'purpose' IS DISTINCT FROM ${CASE_STATUS_EMAIL_PURPOSE}`,
        sql`NOT (${notificationQueue.payload} ? 'digestWindow')`,
        or(isNull(notificationQueue.nextRetryAt), lte(notificationQueue.nextRetryAt, new Date())),
      )
    ).limit(batchSize));

    let processed = 0;
    let succeeded = 0;
    let failed = 0;

    for (const queuedItem of pendingNotifications) {
      try {
        const payload = queuedItem.payload as NotificationPayload;
        if (!payload) continue;

        const response = await notificationService.send({
          ...payload,
          idempotencyKey: payload.idempotencyKey ?? queuedItem.id,
        }, { systemSteps: true });
        
        if (response.status === 'sent' || response.status === 'delivered') {
          succeeded++;
        } else {
          failed++;
        }
        processed++;
      } catch (error) {
        logger.error("Failed to process pending notification", { error, itemId: queuedItem.id });
        failed++;
        processed++;
      }
    }

    logger.info("Process pending notifications completed", {
      batch: batchSize,
      processed,
      succeeded,
      failed,
    });

    return { processed, succeeded, failed };
  } catch (error) {
    logger.error("Error in processPendingNotifications", { error });
    return { processed: 0, succeeded: 0, failed: 0 };
  }
}

/**
 * Combines the digest items whose instant has come into one delivery per member, channel and digest instant. The digest
 * has a key fixed by those, so a rerun after a crash finds it already accepted and only settles the items. An item whose
 * content an external preview must not carry is listed by kind, not by title.
 */
export async function processDueDigests(batchSize: number = 200): Promise<{ digests: number; items: number; failed: number }> {
  const notificationService = getNotificationService();
  const due = await withSystemContext((tx) => tx.select().from(notificationQueue).where(
    and(
      eq(notificationQueue.status, 'pending'),
      sql`${notificationQueue.payload} ? 'digestWindow'`,
      lte(notificationQueue.nextRetryAt, new Date()),
    ),
  ).limit(batchSize));
  const groups = new Map<string, { id: string; payload: NotificationPayload }[]>();
  for (const row of due as { id: string; payload: unknown }[]) {
    const payload = row.payload as NotificationPayload | null;
    if (!payload?.digestWindow || !payload.recipientId) continue;
    const key = [payload.organizationId, payload.recipientId, payload.type, payload.digestWindow].join('|');
    groups.set(key, [...(groups.get(key) ?? []), { id: row.id, payload }]);
  }
  let digests = 0;
  let items = 0;
  let failed = 0;
  for (const group of groups.values()) {
    const first = group[0].payload;
    const digestKey = derivedDeliveryKey('digest', first.organizationId, first.recipientId!, first.type, first.digestWindow!);
    const lines = group.map(({ payload }) => {
      const neutral = previewMustBeNeutral({
        channel: payload.type,
        category: payload.category,
        communicationClass: communicationClassOf(payload.category, payload.communicationClass),
        confidential: payload.confidential,
      });
      return `- ${neutral ? bilingualLine('A new notice', 'Un nouvel avis') : payload.title ?? payload.subject ?? bilingualLine('An update', 'Une mise à jour')}`;
    });
    try {
      const response = await notificationService.send({
        organizationId: first.organizationId,
        recipientId: first.recipientId,
        recipientEmail: first.recipientEmail,
        recipientPhone: first.recipientPhone,
        recipientFirebaseToken: first.recipientFirebaseToken,
        type: first.type,
        communicationClass: 'general_activity',
        digestDelivery: true,
        confidential: group.some(({ payload }) => payload.confidential === true) || undefined,
        subject: bilingualLine(`Your Union Eyes digest (${group.length})`, `Votre sommaire Union Eyes (${group.length})`),
        title: bilingualLine(`Your Union Eyes digest (${group.length})`, `Votre sommaire Union Eyes (${group.length})`),
        body: [
          bilingualLine(`Updates since your last digest: ${group.length}`, `Mises à jour depuis votre dernier sommaire : ${group.length}`),
          ...lines, '',
          bilingualLine('Sign in to Union Eyes to read them.', 'Connectez-vous à Union Eyes pour les lire.'),
        ].join('\n'),
        idempotencyKey: digestKey,
      }, { systemSteps: true });
      await withSystemContext(async (tx) => {
        for (const { id, payload } of group) {
          await recordDeliveryEvent({
            organizationId: payload.organizationId,
            notificationId: id,
            event: 'digested',
            details: { type: payload.type, channel: payload.type, idempotencyKey: id, digestKey, digestStatus: response.status },
          }, tx);
          await settleQueueItem(payload.organizationId, id, 'completed', digestKey, tx);
        }
      });
      digests += 1;
      items += group.length;
    } catch (error) {
      // The items stay pending: the next run sends the same digest key, which the ledger answers once.
      logger.error('Failed to deliver a digest', { error, digestKey });
      failed += 1;
    }
  }
  return { digests, items, failed };
}

/**
 * Sends the queued case-status and correspondence e-mails. Each keeps its own claim, lease and provider idempotency key, so
 * a run that overlaps the base operations monitor, or that is cut off, sends nothing twice. A queue that cannot be worked
 * does not stop the other one, but the run then fails: a silent failure would leave members without their notices.
 */
export async function drainMailQueues() {
  // Loaded here because the correspondence worker imports services that import this module.
  const [{ processCaseStatusEmails }, { processCorrespondenceEmails }] = await Promise.all([
    import('@/lib/workflow/case-status-delivery'),
    import('@/lib/correspondence/email-delivery'),
  ]);
  const failures: unknown[] = [];
  const work = async <T>(queue: string, run: () => Promise<T>): Promise<T | null> => {
    try {
      return await run();
    } catch (error) {
      logger.error('A mail queue could not be worked', { error, queue });
      failures.push(error);
      return null;
    }
  };
  const caseStatus = await work('case-status', () => processCaseStatusEmails());
  const correspondence = await work('correspondence', () => processCorrespondenceEmails());
  return { caseStatus, correspondence, failures };
}

/** One queue run: due deferred and queued items, then due digests, then the queued case-status and correspondence e-mails. */
export async function runNotificationQueue() {
  const pending = await processPendingNotifications(50);
  const digests = await processDueDigests(200);
  const { failures, ...mail } = await drainMailQueues();
  if (failures.length) throw new AggregateError(failures, 'A mail queue could not be worked');
  return { pending, digests, mail };
}

/**
 * Cron job handler for retrying failed notifications
 */
export async function retryFailedNotificationsJob(): Promise<{ retried: number; succeeded: number; failed: number }> {
  try {
    const notificationService = getNotificationService();
    return await notificationService.retryFailed(undefined, 3);
  } catch (error) {
    logger.error("Error in retryFailedNotificationsJob", { error });
    return { retried: 0, succeeded: 0, failed: 0 };
  }
}

export default NotificationService; 
