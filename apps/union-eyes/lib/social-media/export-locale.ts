/** Product-owned CSV labels; post content and account/campaign names stay verbatim. */
const HEADERS_FR: Record<string, string> = {
  Platform: 'Plateforme', Account: 'Compte', Content: 'Contenu', 'Published At': 'Date de publication',
  Impressions: 'Impressions', Reach: 'Portée', 'Engagement Rate': 'Taux d’interaction',
  Likes: 'Mentions J’aime', Comments: 'Commentaires', Shares: 'Partages', Date: 'Date',
  Engagement: 'Interactions', Clicks: 'Clics', Followers: 'Abonnés', Campaign: 'Campagne',
  'Start Date': 'Date de début', 'End Date': 'Date de fin', Status: 'Statut',
  Platforms: 'Plateformes', 'Total Posts': 'Total des publications',
};
const STATUS: Record<string, readonly [string, string]> = {
  planning: ['Planning', 'Planification'], active: ['Active', 'Actif'], paused: ['Paused', 'En pause'],
  completed: ['Completed', 'Terminé'], cancelled: ['Cancelled', 'Annulé'],
};
const PLATFORMS: Record<string, string> = {
  facebook: 'Facebook', twitter: 'Twitter', instagram: 'Instagram', linkedin: 'LinkedIn', youtube: 'YouTube', tiktok: 'TikTok',
};
export function socialExportHeader(header: string, locale: 'en-CA' | 'fr-CA'): string {
  return locale === 'fr-CA' ? HEADERS_FR[header] ?? header : header;
}
export function socialExportValue(header: string, value: unknown, locale: 'en-CA' | 'fr-CA'): string | number {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') {
    if (header === 'Status') return STATUS[value]?.[locale === 'fr-CA' ? 1 : 0] ?? value;
    if (header === 'Platform') return PLATFORMS[value] ?? value;
    if (header === 'Platforms') return value.split(', ').map(platform => PLATFORMS[platform] ?? platform).join(', ');
    return value;
  }
  if (typeof value === 'number') return value;
  if (Array.isArray(value)) return value.map(item => String(item)).join('; ');
  if (typeof value === 'object') return Object.values(value).join(' ');
  return String(value);
}
