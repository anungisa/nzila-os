import type { CSVColumn } from './csv-export';

/** Product-owned export labels. Record names, identifiers and free text stay verbatim. */
const HEADERS: Record<string, string> = {
  id: 'Identifiant', title: 'Titre', employer_normalized: 'Employeur normalisé', union_normalized: 'Syndicat normalisé',
  local_entity: 'Section locale', jurisdiction: 'Territoire de compétence', sector: 'Secteur',
  effective_date: 'Date d’entrée en vigueur', expiry_date: 'Date d’expiration', term_months: 'Durée en mois',
  employee_coverage: 'Effectif couvert', review_status: 'Statut de révision', overall_confidence: 'Confiance globale',
  source_url: 'URL de la source', created_at: 'Date de création', Timestamp: 'Horodatage',
  Origin: 'Origine', Model: 'Modèle', DataClass: 'Classification des données', UserId: 'Identifiant utilisateur',
  OrganizationId: 'Identifiant de l’organisation', AuditRefId: 'Référence d’audit',
  ID: 'Identifiant', Name: 'Nom', Email: 'Courriel', Phone: 'Téléphone', Role: 'Rôle',
  Status: 'Statut', Department: 'Service', Position: 'Poste',
  'Membership Number': 'Numéro de membre', 'Membership number': 'Numéro de membre',
  'Union join date': 'Date d’adhésion syndicale', 'Hire date': 'Date d’embauche',
  'Joined Date': 'Date d’adhésion', Seniority: 'Ancienneté', Type: 'Type',
  'Parent ID': 'Identifiant du parent', Slug: 'Identifiant textuel', Created: 'Date de création',
};

const VALUES: Record<string, string> = {
  pending_review: 'En attente de révision', approved: 'Approuvé', rejected: 'Rejeté',
  superseded: 'Remplacé', needs_followup: 'Suivi requis', reviewed: 'Révisé',
  public: 'Public', internal: 'Interne', confidential: 'Confidentiel', restricted: 'Restreint',
  member: 'Membre', steward: 'Délégué syndical', chief_steward: 'Délégué syndical en chef',
  officer: 'Dirigeant syndical', admin: 'Administrateur', super_admin: 'Superadministrateur',
  active: 'Actif', inactive: 'Inactif', suspended: 'Suspendu', pending: 'En attente',
  archived: 'Archivé', retired: 'Retraité', terminated: 'Résilié',
  union: 'Syndicat', local: 'Section locale', branch: 'Section', federation: 'Fédération',
  platform: 'Plateforme', region: 'Région', district: 'District', congress: 'Congrès', employer: 'Employeur', national: 'National', regional: 'Régional',
  up: 'En hausse', down: 'En baisse', improving: 'En amélioration', stable: 'Stable', worsening: 'En détérioration',
};

export const exportLocale = (locale: string) => locale.toLowerCase().startsWith('fr') ? 'fr-CA' : 'en-CA';

export function exportEnum(value: string, locale: string): string {
  return exportLocale(locale) === 'fr-CA' ? VALUES[value] ?? value : value;
}

/** Keep dates in ISO form and numbers numeric for spreadsheet interoperability. */
export function localizedExportColumns<T>(columns: CSVColumn<T>[], locale: string): CSVColumn<T>[] {
  if (exportLocale(locale) !== 'fr-CA') return columns;
  return columns.map(column => ({
    header: HEADERS[column.header] ?? column.header,
    accessor: row => {
      const value = column.accessor(row);
      return typeof value === 'string' && ['Role', 'Status', 'Type', 'review_status', 'DataClass'].includes(column.header)
        ? exportEnum(value, locale) : value;
    },
  }));
}
