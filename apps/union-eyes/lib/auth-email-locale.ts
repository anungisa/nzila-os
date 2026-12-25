/** Presentation preference only; never an identity or authorization input. */
export type AuthEmailLocale = 'en' | 'fr'
export function authEmailLocale(value?: string | null): AuthEmailLocale {
  const preferences = (value ?? '').split(',').slice(0, 32).map((part, index) => {
    const [tag, ...parameters] = part.trim().toLowerCase().split(';')
    const quality = parameters.find(parameter => parameter.trim().startsWith('q='))?.trim().slice(2)
    const q = quality === undefined ? 1 : Number(quality)
    return { language: tag.split('-')[0], q, index }
  }).filter(item => ['en', 'fr'].includes(item.language) && Number.isFinite(item.q) && item.q > 0 && item.q <= 1)
    .sort((a, b) => b.q - a.q || a.index - b.index)
  return preferences[0]?.language === 'fr' ? 'fr' : 'en'
}
