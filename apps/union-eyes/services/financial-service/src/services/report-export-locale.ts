import { generateCSV } from '@/lib/csv-export';
import type { CollectionMetrics, ArrearsStatistics, RevenueAnalysis, MemberPaymentPattern } from './financial-reports';

type ReportField = keyof CollectionMetrics | keyof ArrearsStatistics | keyof RevenueAnalysis | keyof MemberPaymentPattern
  | 'collectionMetrics' | 'arrearsStats' | 'revenueAnalysis' | 'topPayers' | 'generatedAt';
const FIELDS_FR: Record<ReportField, string> = {
  totalDuesCharged: 'Total des cotisations facturées', totalCollected: 'Total perçu', collectionRate: 'Taux de perception',
  outstandingAmount: 'Montant en souffrance', membersPaying: 'Membres payants', totalMembers: 'Nombre total de membres',
  paymentRate: 'Taux de paiement', averagePaymentTime: 'Délai moyen de paiement',
  totalCases: 'Nombre total de dossiers', totalOwed: 'Total dû', casesByStatus: 'Dossiers par statut',
  casesByEscalationLevel: 'Dossiers par niveau d’escalade', averageDaysOverdue: 'Retard moyen en jours', oldestCase: 'Dossier le plus ancien',
  totalRevenue: 'Revenus totaux', revenueByMonth: 'Revenus par mois', revenueByType: 'Revenus par type', growthRate: 'Taux de croissance',
  memberId: 'Identifiant du membre', totalTransactions: 'Nombre total de transactions', totalPaid: 'Total payé',
  averagePaymentAmount: 'Montant moyen des paiements', onTimePayments: 'Paiements à temps', latePayments: 'Paiements en retard',
  missedPayments: 'Paiements manqués', paymentReliabilityScore: 'Indice de fiabilité des paiements', lastPaymentDate: 'Date du dernier paiement',
  collectionMetrics: 'Indicateurs de perception', arrearsStats: 'Statistiques des arriérés', revenueAnalysis: 'Analyse des revenus',
  topPayers: 'Principaux payeurs', generatedAt: 'Date de génération',
};
const label = (field: string, locale: 'en-CA' | 'fr-CA') => locale === 'fr-CA' ? FIELDS_FR[field as ReportField] ?? field : field;

/** Format the existing report projection. No query, financial state or permission is changed. */
export function financialReportCSV(data: unknown, locale: 'en-CA' | 'fr-CA'): string {
  if (Array.isArray(data)) {
    if (data.length === 0) return '';
    const keys = Object.keys(data[0]);
    return generateCSV(data as Record<string, unknown>[], keys.map(key => ({
      header: label(key, locale),
      // Keep scalar facts and missing cells; timestamps use an unambiguous shared EN/FR representation.
      accessor: row => {
        const value = row[key];
        return value instanceof Date ? value.toISOString() : value == null ? null : String(value);
      },
    })));
  }
  const object = data && typeof data === 'object' ? data as Record<string, unknown> : {};
  return generateCSV(Object.entries(object), [
    { header: locale === 'fr-CA' ? 'Champ' : 'Field', accessor: row => label(row[0], locale) },
    { header: locale === 'fr-CA' ? 'Valeur' : 'Value', accessor: row => row[1] instanceof Date ? row[1].toISOString() : String(row[1]) },
  ]);
}
