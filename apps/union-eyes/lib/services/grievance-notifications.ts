/**
 * Grievance Notification Service
 * 
 * Handles all notification logic for grievance workflows
 * Integrates with notification system for multi-channel delivery
 *
 * These lifecycle notifications currently omit actionUrl. Individual detail pages enforce the caller's case authority through their API.
 */

import { db } from "@/db";
import { users } from "@/db/schema/user-management-schema";
import { bilingualLine, bilingualText } from "./bilingual-notification";
import { getNotificationService } from "./notification-service";
import { eq } from "drizzle-orm";
import { logger } from "@/lib/logger";

// ============================================================================
// TYPES
// ============================================================================

export interface GrievanceNotificationContext {
  organizationId: string;
  grievanceId: string;
  grievanceNumber?: string;
  grievanceSubject?: string;
  grievantName?: string;
  grievantEmail?: string;
  assignedOfficerEmail?: string;
  assignedOfficerName?: string;
  currentStage?: string;
  userId: string;
}

const FRENCH_RESOLUTION = { settled: "réglé", denied: "rejeté", withdrawn: "retiré" } as const;

// ============================================================================
// GRIEVANCE NOTIFICATION HANDLERS
// ============================================================================

/**
 * Send notification when grievance is filed
 */
export async function sendGrievanceFiledNotification(
  context: GrievanceNotificationContext
): Promise<void> {
  try {
    const notificationService = getNotificationService();

    // Notify grievant
    if (context.grievantEmail) {
      await notificationService.send({
        organizationId: context.organizationId,
        recipientEmail: context.grievantEmail,
        type: "email",
        priority: "high",
        subject: bilingualLine(`Grievance Filed - ${context.grievanceNumber}`, `Grief déposé - ${context.grievanceNumber}`),
        title: bilingualLine("Grievance Received", "Grief reçu"),
        body: bilingualText(`Your grievance regarding "${context.grievanceSubject}" has been filed and is being reviewed.`, `Votre grief concernant « ${context.grievanceSubject} » a été déposé et est à l’étude.`),
        metadata: {
          type: "grievance_filed",
          grievanceId: context.grievanceId,
        },
        userId: context.userId,
      });
    }

    logger.info("Grievance filed notification sent", {
      grievanceId: context.grievanceId,
    });
  } catch (error) {
    logger.error("Failed to send grievance filed notification", {
      error,
      grievanceId: context.grievanceId,
    });
  }
}

/**
 * Send notification when grievance is assigned
 */
export async function sendGrievanceAssignedNotification(
  context: GrievanceNotificationContext
): Promise<void> {
  try {
    const notificationService = getNotificationService();

    // Notify assigned officer
    if (context.assignedOfficerEmail) {
      await notificationService.send({
        organizationId: context.organizationId,
        recipientEmail: context.assignedOfficerEmail,
        type: "email",
        priority: "high",
        subject: bilingualLine(`Grievance Assigned - ${context.grievanceNumber}`, `Grief attribué - ${context.grievanceNumber}`),
        title: bilingualLine("New Grievance Assignment", "Nouveau grief attribué"),
        body: bilingualText(`You have been assigned to grievance "${context.grievanceSubject}" filed by ${context.grievantName}.`, `Le grief « ${context.grievanceSubject} » déposé par ${context.grievantName} vous a été attribué.`),
        metadata: {
          type: "grievance_assigned",
          grievanceId: context.grievanceId,
        },
        userId: context.userId,
      });

      // Also send push notification for urgency
      await notificationService.queue({
        organizationId: context.organizationId,
        recipientEmail: context.assignedOfficerEmail,
        type: "push",
        priority: "high",
        title: bilingualLine("New Grievance Assignment", "Nouveau grief attribué"),
        body: bilingualText(`Grievance ${context.grievanceNumber} assigned to you`, `Le grief ${context.grievanceNumber} vous a été attribué`),
        metadata: {
          type: "grievance_assigned",
        },
        userId: context.userId,
      });
    }

    // Notify grievant of assignment
    if (context.grievantEmail) {
      await notificationService.send({
        organizationId: context.organizationId,
        recipientEmail: context.grievantEmail,
        type: "email",
        priority: "normal",
        subject: bilingualLine(`Grievance Officer Assigned - ${context.grievanceNumber}`, `Responsable du grief désigné - ${context.grievanceNumber}`),
        title: bilingualLine("Officer Assigned", "Responsable désigné"),
        body: bilingualText(`${context.assignedOfficerName} has been assigned to your grievance and will be in contact soon.`, `Votre grief a été confié à ${context.assignedOfficerName}, qui communiquera avec vous sous peu.`),
        metadata: {
          type: "grievance_officer_assigned",
          grievanceId: context.grievanceId,
        },
        userId: context.userId,
      });
    }

    logger.info("Grievance assigned notification sent", {
      grievanceId: context.grievanceId,
    });
  } catch (error) {
    logger.error("Failed to send grievance assigned notification", {
      error,
      grievanceId: context.grievanceId,
    });
  }
}

/**
 * Send notification when grievance stage changes
 */
export async function sendGrievanceStageChangeNotification(
  context: GrievanceNotificationContext & {
    previousStage: string;
    newStage: string;
  }
): Promise<void> {
  try {
    const notificationService = getNotificationService();

    // Notify grievant
    if (context.grievantEmail) {
      await notificationService.send({
        organizationId: context.organizationId,
        recipientEmail: context.grievantEmail,
        type: "email",
        priority: "normal",
        subject: bilingualLine(`Grievance Status Update - ${context.grievanceNumber}`, `Mise à jour du grief - ${context.grievanceNumber}`),
        title: bilingualLine("Status Update", "Mise à jour"),
        body: bilingualText(`Your grievance has progressed from ${context.previousStage} to ${context.newStage}.`, `Votre grief est passé de l’étape ${context.previousStage} à l’étape ${context.newStage}.`),
        metadata: {
          type: "grievance_stage_change",
          grievanceId: context.grievanceId,
          previousStage: context.previousStage,
          newStage: context.newStage,
        },
        userId: context.userId,
      });
    }

    // Notify assigned officer
    if (context.assignedOfficerEmail) {
      await notificationService.send({
        organizationId: context.organizationId,
        recipientEmail: context.assignedOfficerEmail,
        type: "email",
        priority: "normal",
        subject: bilingualLine(`Grievance Progressed - ${context.grievanceNumber}`, `Progression du grief - ${context.grievanceNumber}`),
        title: bilingualLine("Stage Change", "Changement d’étape"),
        body: bilingualText(`Grievance has moved to ${context.newStage}. Review required actions.`, `Le grief est passé à l’étape ${context.newStage}. Vérifiez les mesures à prendre.`),
        metadata: {
          type: "grievance_stage_change_officer",
          grievanceId: context.grievanceId,
        },
        userId: context.userId,
      });
    }

    logger.info("Grievance stage change notification sent", {
      grievanceId: context.grievanceId,
      newStage: context.newStage,
    });
  } catch (error) {
    logger.error("Failed to send grievance stage change notification", {
      error,
      grievanceId: context.grievanceId,
    });
  }
}

/**
 * Send notification when grievance deadline is approaching
 */
export async function sendGrievanceDeadlineReminder(
  context: GrievanceNotificationContext & {
    deadlineDate: Date;
    daysRemaining: number;
  }
): Promise<void> {
  try {
    const notificationService = getNotificationService();

    // Notify assigned officer
    if (context.assignedOfficerEmail) {
      await notificationService.send({
        organizationId: context.organizationId,
        recipientEmail: context.assignedOfficerEmail,
        type: "email",
        priority: context.daysRemaining <= 2 ? "urgent" : "high",
        subject: bilingualLine(`REMINDER: Grievance Deadline - ${context.grievanceNumber}`, `RAPPEL : échéance du grief - ${context.grievanceNumber}`),
        title: bilingualLine("Deadline Approaching", "Échéance prochaine"),
        body: bilingualText(`Grievance "${context.grievanceSubject}" has a deadline in ${context.daysRemaining} day(s) - ${context.deadlineDate.toLocaleDateString("en-CA")}`, `L’échéance du grief « ${context.grievanceSubject} » est dans ${context.daysRemaining} jour(s), soit le ${context.deadlineDate.toLocaleDateString("fr-CA")}`),
        metadata: {
          type: "grievance_deadline_reminder",
          grievanceId: context.grievanceId,
          daysRemaining: context.daysRemaining,
        },
        userId: context.userId,
      });

      // Send SMS if deadline is within 2 days
      if (context.daysRemaining <= 2 && context.assignedOfficerEmail) {
        try {
          // Get phone number from officer profile
          const [officer] = await db
            .select({
              phone: users.phone,
              name: users.displayName,
            })
            .from(users)
            .where(eq(users.email, context.assignedOfficerEmail))
            .limit(1);

          if (officer?.phone) {
            await notificationService.send({
              organizationId: context.organizationId,
              recipientPhone: officer.phone,
              type: "sms",
              priority: "urgent",
              title: bilingualLine("Urgent Grievance Deadline", "Échéance urgente d’un grief"),
              body: bilingualText(`URGENT: Grievance ${context.grievanceNumber} deadline in ${context.daysRemaining} day(s). Action required.`, `URGENT : l’échéance du grief ${context.grievanceNumber} est dans ${context.daysRemaining} jour(s). Intervention requise.`),
              metadata: {
                type: "grievance_deadline_urgent",
                grievanceId: context.grievanceId,
                daysRemaining: context.daysRemaining,
              },
              userId: context.userId,
            });

            logger.info("Urgent SMS deadline reminder sent to officer", {
              grievanceId: context.grievanceId,
              daysRemaining: context.daysRemaining,
              phone: officer.phone.replace(/./g, "*").slice(-4), // Log masked phone
            });
          } else {
            logger.warn("Officer phone number not found for SMS reminder", {
              grievanceId: context.grievanceId,
              officerEmail: context.assignedOfficerEmail,
            });
          }
        } catch (smsError) {
          logger.error("Failed to send urgent SMS deadline reminder", {
            error: smsError,
            grievanceId: context.grievanceId,
          });
          // Continue even if SMS fails - email was already sent
        }
      }
    }

    logger.info("Grievance deadline reminder sent", {
      grievanceId: context.grievanceId,
      daysRemaining: context.daysRemaining,
    });
  } catch (error) {
    logger.error("Failed to send grievance deadline reminder", {
      error,
      grievanceId: context.grievanceId,
    });
  }
}

/**
 * Send notification when grievance is resolved
 */
export async function sendGrievanceResolvedNotification(
  context: GrievanceNotificationContext & {
    resolutionType: "settled" | "denied" | "withdrawn";
    resolutionSummary?: string;
  }
): Promise<void> {
  try {
    const notificationService = getNotificationService();

    // Notify grievant
    if (context.grievantEmail) {
      const resolutionTitles = {
        settled: bilingualLine("Grievance Settled", "Grief réglé"),
        denied: bilingualLine("Grievance Denied", "Grief rejeté"),
        withdrawn: bilingualLine("Grievance Withdrawn", "Grief retiré"),
      };

      await notificationService.send({
        organizationId: context.organizationId,
        recipientEmail: context.grievantEmail,
        type: "email",
        priority: "high",
        subject: `${resolutionTitles[context.resolutionType]} - ${context.grievanceNumber}`,
        title: resolutionTitles[context.resolutionType],
        body: bilingualText(`Your grievance "${context.grievanceSubject}" has been ${context.resolutionType}. ${context.resolutionSummary || ""}`, `Votre grief « ${context.grievanceSubject} » a été ${FRENCH_RESOLUTION[context.resolutionType]}. ${context.resolutionSummary || ""}`),
        metadata: {
          type: "grievance_resolved",
          grievanceId: context.grievanceId,
          resolutionType: context.resolutionType,
        },
        userId: context.userId,
      });
    }

    // Notify assigned officer
    if (context.assignedOfficerEmail) {
      await notificationService.send({
        organizationId: context.organizationId,
        recipientEmail: context.assignedOfficerEmail,
        type: "email",
        priority: "normal",
        subject: bilingualLine(`Grievance Resolved - ${context.grievanceNumber}`, `Grief clos - ${context.grievanceNumber}`),
        title: bilingualLine("Case Closed", "Dossier fermé"),
        body: bilingualText(`Grievance has been ${context.resolutionType}. Case is now closed.`, `Le grief a été ${FRENCH_RESOLUTION[context.resolutionType]}. Le dossier est maintenant fermé.`),
        metadata: {
          type: "grievance_resolved_officer",
          grievanceId: context.grievanceId,
        },
        userId: context.userId,
      });
    }

    logger.info("Grievance resolved notification sent", {
      grievanceId: context.grievanceId,
      resolutionType: context.resolutionType,
    });
  } catch (error) {
    logger.error("Failed to send grievance resolved notification", {
      error,
      grievanceId: context.grievanceId,
    });
  }
}

/**
 * Send notification when new document is added to grievance
 */
export async function sendGrievanceDocumentAddedNotification(
  context: GrievanceNotificationContext & {
    documentName: string;
    uploadedBy: string;
  }
): Promise<void> {
  try {
    const notificationService = getNotificationService();

    // Notify assigned officer (if document was uploaded by grievant)
    if (context.assignedOfficerEmail && context.uploadedBy !== context.assignedOfficerEmail) {
      await notificationService.send({
        organizationId: context.organizationId,
        recipientEmail: context.assignedOfficerEmail,
        type: "email",
        priority: "normal",
        subject: bilingualLine(`New Document - ${context.grievanceNumber}`, `Nouveau document - ${context.grievanceNumber}`),
        title: bilingualLine("Document Added", "Document ajouté"),
        body: bilingualText(`A new document "${context.documentName}" has been added to grievance ${context.grievanceNumber}.`, `Un nouveau document, « ${context.documentName} », a été ajouté au grief ${context.grievanceNumber}.`),
        metadata: {
          type: "grievance_document_added",
          grievanceId: context.grievanceId,
        },
        userId: context.userId,
      });
    }

    // Notify grievant (if document was uploaded by officer)
    if (context.grievantEmail && context.uploadedBy !== context.grievantEmail) {
      await notificationService.send({
        organizationId: context.organizationId,
        recipientEmail: context.grievantEmail,
        type: "email",
        priority: "normal",
        subject: bilingualLine(`New Document - ${context.grievanceNumber}`, `Nouveau document - ${context.grievanceNumber}`),
        title: bilingualLine("Document Added", "Document ajouté"),
        body: bilingualText(`A new document "${context.documentName}" has been added to your grievance.`, `Un nouveau document, « ${context.documentName} », a été ajouté à votre grief.`),
        metadata: {
          type: "grievance_document_added",
          grievanceId: context.grievanceId,
        },
        userId: context.userId,
      });
    }

    logger.info("Grievance document added notification sent", {
      grievanceId: context.grievanceId,
      documentName: context.documentName,
    });
  } catch (error) {
    logger.error("Failed to send grievance document added notification", {
      error,
      grievanceId: context.grievanceId,
    });
  }
}

/**
 * Send notification when comment/note is added to grievance
 */
export async function sendGrievanceCommentNotification(
  context: GrievanceNotificationContext & {
    commentAuthor: string;
    commentPreview: string;
  }
): Promise<void> {
  try {
    const notificationService = getNotificationService();

    // Notify other parties (not the comment author)
    const recipients = [
      context.grievantEmail,
      context.assignedOfficerEmail,
    ].filter((email) => email && email !== context.commentAuthor);

    await Promise.all(
      recipients.map((email) =>
        notificationService.send({
          organizationId: context.organizationId,
          recipientEmail: email!,
          type: "email",
          priority: "low",
          subject: bilingualLine(`New Comment - ${context.grievanceNumber}`, `Nouveau commentaire - ${context.grievanceNumber}`),
          title: bilingualLine("New Comment", "Nouveau commentaire"),
          body: bilingualText(`${context.commentAuthor} added a comment: "${context.commentPreview}"`, `${context.commentAuthor} a ajouté un commentaire : « ${context.commentPreview} »`),
          metadata: {
            type: "grievance_comment",
            grievanceId: context.grievanceId,
          },
          userId: context.userId,
        })
      )
    );

    logger.info("Grievance comment notification sent", {
      grievanceId: context.grievanceId,
    });
  } catch (error) {
    logger.error("Failed to send grievance comment notification", {
      error,
      grievanceId: context.grievanceId,
    });
  }
}

/**
 * Send bulk notifications when grievance is escalated
 */
export async function sendGrievanceEscalationNotification(
  context: GrievanceNotificationContext & {
    escalatedTo: string[];
    escalationReason: string;
  }
): Promise<void> {
  try {
    const notificationService = getNotificationService();

    // Notify escalation recipients
    await Promise.all(
      context.escalatedTo.map((email) =>
        notificationService.send({
          organizationId: context.organizationId,
          recipientEmail: email,
          type: "email",
          priority: "urgent",
          subject: bilingualLine(`ESCALATION: Grievance ${context.grievanceNumber}`, `TRANSMISSION : grief ${context.grievanceNumber}`),
          title: bilingualLine("Grievance Escalated", "Grief transmis à un palier supérieur"),
          body: bilingualText(`Grievance "${context.grievanceSubject}" has been escalated. Reason: ${context.escalationReason}`, `Le grief « ${context.grievanceSubject} » a été transmis à un palier supérieur. Motif : ${context.escalationReason}`),
          metadata: {
            type: "grievance_escalation",
            grievanceId: context.grievanceId,
          },
          userId: context.userId,
        })
      )
    );

    logger.info("Grievance escalation notifications sent", {
      grievanceId: context.grievanceId,
      recipientCount: context.escalatedTo.length,
    });
  } catch (error) {
    logger.error("Failed to send grievance escalation notifications", {
      error,
      grievanceId: context.grievanceId,
    });
  }
}

/**
 * Send settlement proposal notification
 */
export async function sendSettlementProposalNotification(
  context: GrievanceNotificationContext & {
    proposedBy: string;
    settlementSummary: string;
  }
): Promise<void> {
  try {
    const notificationService = getNotificationService();

    // Notify grievant
    if (context.grievantEmail) {
      await notificationService.send({
        organizationId: context.organizationId,
        recipientEmail: context.grievantEmail,
        type: "email",
        priority: "high",
        subject: bilingualLine(`Settlement Proposal - ${context.grievanceNumber}`, `Proposition de règlement - ${context.grievanceNumber}`),
        title: bilingualLine("Settlement Proposed", "Règlement proposé"),
        body: bilingualText(`A settlement has been proposed for your grievance: ${context.settlementSummary}`, `Un règlement a été proposé pour votre grief : ${context.settlementSummary}`),
        metadata: {
          type: "settlement_proposal",
          grievanceId: context.grievanceId,
        },
        userId: context.userId,
      });
    }

    logger.info("Settlement proposal notification sent", {
      grievanceId: context.grievanceId,
    });
  } catch (error) {
    logger.error("Failed to send settlement proposal notification", {
      error,
      grievanceId: context.grievanceId,
    });
  }
}

// eslint-disable-next-line import/no-anonymous-default-export
export default {
  sendGrievanceFiledNotification,
  sendGrievanceAssignedNotification,
  sendGrievanceStageChangeNotification,
  sendGrievanceDeadlineReminder,
  sendGrievanceResolvedNotification,
  sendGrievanceDocumentAddedNotification,
  sendGrievanceCommentNotification,
  sendGrievanceEscalationNotification,
  sendSettlementProposalNotification,
};

