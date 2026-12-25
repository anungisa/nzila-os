import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

/**
 * The `generateMetadata` of a page whose title is fixed words: `export const generateMetadata = titled('claimNew')` reads `pageTitles.claimNew.title` in the language of the
 * address. The product's name is added by the template of `app/layout.tsx`, never here. A client component cannot export metadata, so its title stands in the `layout.tsx`
 * beside it. `scripts/runtime/page-title-census.ts` fails on a served page without a title, or with another page's.
 */
export function titled(key: string, more?: (locale: string) => Metadata) {
  return async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations({ locale, namespace: 'pageTitles' });
    return { ...more?.(locale), title: t(`${key}.title`), ...(t.has(`${key}.description`) ? { description: t(`${key}.description`) } : {}) };
  };
}
