import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { InsightArticleView } from '@/components/marketing/insight-article-view';
import { getInsightBySlug, getRelatedInsights } from '@/lib/insights-content';

const slug = 'continuity-crisis';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const isFr = locale === 'fr-CA';
  const article = getInsightBySlug(slug, locale);

  if (!article) {
    return {
      title: isFr ? 'Perspective introuvable' : 'Insight Not Found',
      description: isFr
        ? 'La perspective demandée est introuvable.'
        : 'The requested insight article could not be found.',
    };
  }

  return {
    title: `${article.title} | ${isFr ? 'Perspectives' : 'Insights'}`,
    description: article.excerpt,
  };
}

export default async function ContinuityCrisisPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const article = getInsightBySlug(slug, locale);

  if (!article) {
    notFound();
  }

  const related = getRelatedInsights(article.slug, 3, locale);

  return <InsightArticleView article={article} related={related} locale={locale} />;
}
