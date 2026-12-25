/**
 * The pages an account can open that no menu lists, and who may open each.
 *
 * The menus are fixed by their own contracts (seven staff and seven executive destinations, the member list), so a finished page outside them needs one
 * place that leads to it. That place is Profile, which every account reaches from the sidebar, and, for administrators, the page they land on.
 * An entry is shown only when `mayOpenPage` admits the viewer: the dashboard's own policy, and the role the page's guard asks for. Presentation grants
 * nothing: each page and API still decides. scripts/runtime/role-reach-census.ts holds both statements to the guards in the pages.
 */
import { conversationAssigneeEligible } from '../authority/capacity'
import { isCaseHandlerRole } from '../cases/case-role-access'
import { canManageOrganizationSettings } from '../auth/org-settings-access'
import { getRoleLevel, UserRole } from '../auth/roles'
import { canAccessDashboardPath, canonicalPageGuardRoleLevel, getDashboardExperience, meetsPageGuard, type DashboardExperience } from './role-experience'

export interface DirectoryPage {
  href: string
  title: readonly [en: string, fr: string]
  description: readonly [en: string, fr: string]
  /** The least role the page's own API answers, when the page itself opens for less and would then show only refusals. */
  contentRole?: UserRole
  /** Experiences that reach the same thing from their own menu or pages. */
  notFor?: readonly DashboardExperience[]
}

/** Pages about the person themself. Every account may open them; the API returns only what is theirs. */
export const PERSONAL_PAGES: readonly DirectoryPage[] = [
  {
    href: '/dashboard/notifications',
    title: ['All my notices', 'Tous mes avis'],
    description: ['Every notice sent to you in the application, read and unread.', 'Tous les avis reçus dans l’application, lus et non lus.'],
  },
  {
    href: '/dashboard/messages/staff',
    title: ['Conversations with members', 'Conversations avec les membres'],
    description: ['The member conversations assigned to you, and those waiting to be assigned.', 'Les conversations de membres qui vous sont attribuées et celles à attribuer.'],
    // Staff open them from their inbox.
    notFor: ['staff', 'member'],
  },
  {
    href: '/dashboard/claims/workaid',
    title: ['My WorkAid matters', 'Mes dossiers WorkAid'],
    description: ['What you agreed to share with legal counsel, and what counsel disclosed to you.', 'Ce que vous avez accepté de transmettre à l’avocat et ce que l’avocat vous a communiqué.'],
    // Members open them from their cases.
    notFor: ['member'],
  },
  {
    href: '/dashboard/matters',
    title: ['My governed matters', 'Mes dossiers régis'],
    description: [
      'Discipline, disputes, release from duty and other confidential matters you are a party to, and your own release request.',
      'Discipline, différends, libération syndicale et autres dossiers confidentiels auxquels vous êtes partie, et votre propre demande de libération.',
    ],
  },
  {
    href: '/dashboard/voting',
    title: ['Union votes', 'Votes syndicaux'],
    description: ['The votes your organization has recorded, and those open to you.', 'Les votes consignés par votre organisation et ceux qui vous sont ouverts.'],
  },
  {
    href: '/dashboard/health-safety/incidents/new',
    title: ['Report a health and safety incident', 'Signaler un incident de santé et sécurité'],
    description: ['Tell the designated people about an injury, a near miss or a hazard.', 'Informer les personnes désignées d’une blessure, d’un quasi-accident ou d’un danger.'],
  },
  {
    href: '/dashboard/health-safety/incidents',
    title: ['Health and safety incidents on my cases', 'Incidents de santé et sécurité liés à mes dossiers'],
    description: ['Read, correct and close the incidents linked to cases you handle.', 'Consulter, corriger et fermer les incidents liés aux dossiers que vous traitez.'],
  },
  {
    href: '/dashboard/settings/representation',
    title: ['Received case packets and my sharing code', 'Dossiers reçus et mon code de partage'],
    description: [
      'Share the code that lets another organization name you as a recipient, and open packets released to you.',
      'Partager le code qui permet à une autre organisation de vous désigner comme destinataire et ouvrir les dossiers qui vous sont transmis.',
    ],
  },
  {
    href: '/dashboard/settings/communications',
    title: ['Notification channels', 'Canaux de notification'],
    description: ['Which notices reach you by email or in the application.', 'Les avis que vous recevez par courriel ou dans l’application.'],
    // Members have Preferences in their menu, which keeps the same choices.
    notFor: ['member'],
  },
]

/** Pages that administer the organization. */
export const ADMINISTRATION_PAGES: readonly DirectoryPage[] = [
  {
    href: '/dashboard/settings',
    title: ['Organization settings', 'Paramètres de l’organisation'],
    description: ['The organization’s details and preferences, and the export of its records.', 'Les renseignements et préférences de l’organisation, et l’exportation de ses dossiers.'],
  },
  {
    href: '/dashboard/settings/data-sharing',
    title: ['Data sharing', 'Partage des données'],
    description: ['What the organization has agreed to share, and with whom.', 'Ce que l’organisation a accepté de partager, et avec qui.'],
  },
  {
    href: '/dashboard/voting/administration',
    title: ['Prepare and record votes', 'Préparer et consigner les votes'],
    description: ['The rule a vote follows, its voter list, and the certified result of a vote held on paper or by a provider.', 'La règle d’un vote, sa liste électorale et le résultat certifié d’un vote tenu sur papier ou par un fournisseur.'],
  },
  {
    href: '/dashboard/privacy/equity/monitoring',
    title: ['Equity totals', 'Totaux sur l’équité'],
    description: ['Totals of what members chose to share, for a person holding a live grant, and the grants themselves.', 'Les totaux de ce que les membres ont choisi de déclarer, pour une personne autorisée, et les autorisations elles-mêmes.'],
  },
  {
    href: '/dashboard/operations/controls',
    title: ['Operational controls', 'Contrôles opérationnels'],
    description: ['Owners, service targets, health checks and incidents of the service itself.', 'Responsables, cibles de service, vérifications d’état et incidents du service lui-même.'],
  },
  {
    href: '/dashboard/bargaining',
    title: ['Agreements, procedure rules and holidays', 'Conventions, règles de procédure et jours fériés'],
    description: ['Read the agreements; adopt or retire the reviewed rule sets and holiday calendars.', 'Consulter les conventions; adopter ou retirer les règles et calendriers examinés.'],
    notFor: ['executive'],
  },
  {
    href: '/dashboard/structure',
    title: ['Employers, worksites, units and committees', 'Employeurs, lieux de travail, unités et comités'],
    description: ['The structure that member records, voter lists and cases refer to.', 'La structure à laquelle renvoient les fiches de membres, les listes électorales et les dossiers.'],
  },
  {
    href: '/dashboard/admin/representation-protocol',
    title: ['Representation protocol', 'Protocole de représentation'],
    description: ['Who represents members and what stewards may do; a second administrator approves each version.', 'Qui représente les membres et ce que peuvent faire les délégués; un second administrateur approuve chaque version.'],
  },
  {
    href: '/dashboard/admin/triage',
    title: ['Triage coordinators', 'Responsables du triage'],
    description: ['Who may see and assign cases or conversations no one handles yet, and until when.', 'Qui peut voir et attribuer les dossiers ou conversations sans responsable, et jusqu’à quand.'],
  },
  {
    href: '/dashboard/admin/knowledge-sources',
    title: ['Knowledge sources', 'Sources documentaires'],
    description: ['The documents searches and AI assistance may use; withdraw one that should no longer be used.', 'Les documents que peuvent utiliser les recherches et l’assistance par IA; retirer ceux qui ne doivent plus servir.'],
  },
  {
    href: '/dashboard/admin/migrations',
    title: ['Data migrations', 'Migrations de données'],
    description: ['Imported batches: check, reconcile, reverse and account for them.', 'Lots importés : vérification, rapprochement, annulation et reddition de comptes.'],
  },
  {
    href: '/dashboard/admin/duplicates',
    title: ['Duplicate and identity review', 'Examen des doublons et des identités'],
    description: ['Records that may describe the same person or case.', 'Dossiers pouvant décrire la même personne ou le même dossier.'],
  },
  {
    href: '/dashboard/admin',
    title: ['Platform overview', 'Aperçu de la plateforme'],
    description: ['Tenancy, storage and database state across the platform. No organization’s content.', 'Locataires, stockage et état de la base de données de la plateforme. Aucun contenu d’organisation.'],
    contentRole: UserRole.PLATFORM_LEAD,
  },
  {
    href: '/dashboard/admin/pilots',
    title: ['Pilot applications', 'Demandes de projet pilote'],
    description: ['Applications to pilot the service and their progress.', 'Demandes de projet pilote du service et leur progression.'],
    contentRole: UserRole.PLATFORM_LEAD,
  },
  {
    href: '/dashboard/admin/contact-messages',
    title: ['Contact messages', 'Messages reçus du site public'],
    description: ['What visitors wrote through the public contact form.', 'Ce que les visiteurs ont écrit au moyen du formulaire de contact public.'],
    contentRole: UserRole.PLATFORM_LEAD,
  },
  {
    href: '/dashboard/admin/ai-usage',
    title: ['Use of AI assistance', 'Utilisation de l’assistance par IA'],
    description: ['Every AI request made in the organization, with its audit reference.', 'Chaque demande d’IA faite dans l’organisation, avec sa référence d’audit.'],
  },
  {
    href: '/dashboard/correspondence',
    title: ['Correspondence', 'Correspondance'],
    description: ['Letters the organization prepares, approves and sends.', 'Lettres que l’organisation prépare, approuve et envoie.'],
    notFor: ['staff', 'executive'],
  },
]

/** The offices `requireOperationalAdministrator` admits in a customer organization. */
const isOperationalAdministrator = (role: string): boolean => role === UserRole.ADMIN || role === UserRole.PRESIDENT

/** Pages whose own guard asks something other than seniority: the same question, asked with the same function. */
export const PAGE_AUTHORITY: Readonly<Record<string, (role: string) => boolean>> = {
  '/dashboard/messages/staff': conversationAssigneeEligible,
  '/dashboard/operations/controls': isOperationalAdministrator,
  '/dashboard/settings/health-safety-intake': isOperationalAdministrator,
  '/dashboard/settings': canManageOrganizationSettings,
  '/dashboard/settings/data-sharing': canManageOrganizationSettings,
  '/dashboard/workbench/workaid': isCaseHandlerRole,
  '/dashboard/health-safety/incidents': isCaseHandlerRole,
}

/** Whether the dashboard's policy, the page's own guard and the API behind it all admit the role. A page none of the tables names is judged by the policy alone. */
export function mayOpenPage(role: string | null | undefined, href: string, isPilotMode: boolean): boolean {
  if (!role) return false
  const path = href.split(/[?#]/)[0]
  const normalized = role.toLowerCase()
  if (!canAccessDashboardPath(path, getDashboardExperience(normalized), isPilotMode, normalized)) return false
  if (!meetsPageGuard(path, normalized)) return false
  if (PAGE_AUTHORITY[path] && !PAGE_AUTHORITY[path](normalized)) return false
  const page = [...PERSONAL_PAGES, ...ADMINISTRATION_PAGES].find((entry) => entry.href === path)
  return !page?.contentRole || canonicalPageGuardRoleLevel(normalized) >= getRoleLevel(page.contentRole)
}

/** The entries of a list to show a viewer: those they may open and do not already have in their own menu. */
export function pagesFor(pages: readonly DirectoryPage[], role: string | null | undefined, isPilotMode: boolean): DirectoryPage[] {
  const experience = getDashboardExperience(role)
  return pages.filter((page) => !page.notFor?.includes(experience) && mayOpenPage(role, page.href, isPilotMode))
}
