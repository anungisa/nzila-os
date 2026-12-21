import { exportLocale } from '@/lib/export-locale';
import type { TargetHealth } from './targets-readers';

const COLUMNS: Record<string, readonly [string, string]> = {
  Target: ['Target', 'Cible'], Source: ['Source', 'Source'], Progress: ['Progress', 'Progression'],
  Current: ['Current', 'Valeur actuelle'], Health: ['Health', 'État'],
};
const SOURCES: Record<string, readonly [string, string]> = {
  claims: ['Claims', 'Réclamations'], members: ['Members', 'Membres'],
  financial: ['Financial', 'Finances'], custom_query: ['Custom', 'Personnalisée'],
};
const HEALTH: Record<TargetHealth, readonly [string, string]> = {
  on_track: ['On Track', 'Sur la bonne voie'], at_risk: ['At Risk', 'À risque'],
  critical: ['Critical', 'Critique'], no_data: ['No Data', 'Aucune donnée'],
};
const index = (locale: string) => exportLocale(locale) === 'fr-CA' ? 1 : 0;
export const targetColumnLabel = (label: string, locale: string) => COLUMNS[label]?.[index(locale)] ?? label;
export const targetSourceLabel = (source: string, locale: string) => SOURCES[source]?.[index(locale)] ?? source;
export const targetHealthLabel = (health: TargetHealth, locale: string) => HEALTH[health][index(locale)];

/** Accept the existing machine-code filters as well as the label shown in the active language. */
export function targetEnumMatches(raw: string, display: string, filter: unknown): boolean {
  const normalize = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const query = normalize(String(filter ?? ''));
  return normalize(raw).includes(query) || normalize(display).includes(query);
}
