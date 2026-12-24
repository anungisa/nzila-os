'use client';

/**
 * Expertise Dependency Map
 *
 * Visualizes organizational operational dependency structures across
 * published exit interviews.
 *
 * Shows: concentrated expertise domains, isolated operational knowledge,
 * cross-functional overlaps, procedural bottlenecks.
 *
 * This is ORGANIZATIONAL RESILIENCE ANALYSIS — not employee scoring.
 * Cards represent expertise domains, not individuals.
 */

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { failureLanguage, userFailureText } from '@/lib/client/api-envelope';

interface ExpertiseDomain {
  domain: string;
  category: string;
  coverageCount: number;
  roles: string[];
  /** True when roles is withheld because coverageCount is below the minimum cohort - see expertise-map/route.ts. */
  rolesSuppressed: boolean;
  isSingleSource: boolean;
  averageRiskScore: number;
  /** How many people have discussed this domain, not a measured risk assessment - see expertise-map/route.ts. */
  coverageConcentrationLevel: 'low' | 'medium' | 'high' | 'critical';
}

interface ExpertiseMapData {
  organizationId: string;
  generatedAt: string;
  totalPublishedInterviews: number;
  domains: ExpertiseDomain[];
  singleSourceDomains: string[];
  wellCoveredDomains: string[];
  categoryBreakdown: Record<string, number>;
}

const RISK_STYLES: Record<string, { bg: string; text: string; border: string; badge: string }> = {
  critical: {
    bg: 'bg-red-50',
    text: 'text-red-900',
    border: 'border-red-200',
    badge: 'bg-red-100 text-red-700',
  },
  high: {
    bg: 'bg-orange-50',
    text: 'text-orange-900',
    border: 'border-orange-200',
    badge: 'bg-orange-100 text-orange-700',
  },
  medium: {
    bg: 'bg-yellow-50',
    text: 'text-yellow-900',
    border: 'border-yellow-200',
    badge: 'bg-yellow-100 text-yellow-700',
  },
  low: {
    bg: 'bg-green-50',
    text: 'text-green-900',
    border: 'border-green-200',
    badge: 'bg-green-100 text-green-700',
  },
};

const CATEGORY_ICONS: Record<string, string> = {
  system: '⚙',
  vendor: '🤝',
  governance: '📋',
  compliance: '⚖',
  operational: '🔧',
  general: '●',
};

function DomainCard({ domain, isExpanded, onToggle }: {
  domain: ExpertiseDomain;
  isExpanded: boolean;
  onToggle: () => void;
}) {
  const tx = useTranslations('screens.expertiseMap');
  const riskLabels: Record<string, string> = {
    critical: tx('criticalSingleSource'),
    high: tx('highConcentration'),
    medium: tx('moderateCoverage'),
    low: tx('wellDistributed'),
  };
  const styles = RISK_STYLES[domain.coverageConcentrationLevel] ?? RISK_STYLES.low;

  return (
    <button
      type="button"
      onClick={onToggle}
      className={`text-left w-full rounded-lg border p-3 transition-all ${styles.bg} ${styles.border} hover:shadow-sm`}
    >
      <div className="flex items-start gap-2">
        <span className="text-base leading-none mt-0.5 flex-shrink-0">
          {CATEGORY_ICONS[domain.category] ?? '●'}
        </span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-sm font-medium ${styles.text} truncate`}>{domain.domain}</span>
            <span className={`rounded px-1.5 py-0.5 text-xs font-medium flex-shrink-0 ${styles.badge}`}>
              {riskLabels[domain.coverageConcentrationLevel]}
            </span>
          </div>

          <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
            <span>{tx('coveragecountInterviewCoveragecount', { coverageCount: domain.coverageCount })}</span>
            {domain.averageRiskScore > 0 && (
              <span>{tx('avgRiskAverageriskscore100', { averageRiskScore: domain.averageRiskScore })}</span>
            )}
          </div>

          {isExpanded && (
            <div className="mt-2 space-y-1 text-xs">
              {domain.roles.length > 0 && (
                <p className="text-muted-foreground">
                  <span className="font-medium text-slate-600">{tx('rolesCovered')}{' '}</span>
                  {domain.roles.join(', ')}
                </p>
              )}
              {domain.rolesSuppressed && (
                <p className="text-muted-foreground italic">{tx('rolesWithheldTooFewInterviewsCover')}</p>
              )}
              {domain.isSingleSource && (
                <p className="text-amber-700 font-medium">{tx('onlyOneInterviewDocumentsThisArea')}</p>
              )}
            </div>
          )}
        </div>
      </div>
    </button>
  );
}

export function ExpertiseMap({ initialData }: { initialData?: ExpertiseMapData }) {
  const tx = useTranslations('screens.expertiseMap');
  const uiLocale = useLocale();
  const [data, setData] = useState<ExpertiseMapData | null>(initialData ?? null);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [riskFilter, setRiskFilter] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    if (initialData) return;
    async function load() {
      try {
        const res = await fetch('/api/exit-interviews/expertise-map', { cache: 'no-store' });
        if (!res.ok) {
          if (res.status === 403) { setLoading(false); return; }
          throw new Error('Failed to load expertise map');
        }
        const payload = await res.json() as { data: ExpertiseMapData };
        setData(payload.data);
      } catch (e) {
        setError(userFailureText(e, tx('unknownError'), failureLanguage(uiLocale)));
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [initialData, uiLocale]);

  const categories = useMemo(
    () => [...new Set(data?.domains.map((d) => d.category) ?? [])],
    [data],
  );

  const filtered = useMemo(() => {
    if (!data) return [];
    return data.domains.filter(
      (d) =>
        (!categoryFilter || d.category === categoryFilter) &&
        (!riskFilter || d.coverageConcentrationLevel === riskFilter),
    );
  }, [data, categoryFilter, riskFilter]);

  if (loading) {
    return (
      <div className="space-y-2">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-16 rounded-lg bg-muted/30 animate-pulse" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{tx('unableToLoadExpertiseMap')}</div>
    );
  }

  if (!data) return null;

  if (data.domains.length === 0) {
    return (
      <div className="rounded-lg border bg-muted/20 p-8 text-center text-sm text-muted-foreground">
        <p className="font-medium">{tx('noExpertiseDataYet')}</p>
        <p className="mt-1">{tx('publishExitInterviewsToBuildThe')}</p>
      </div>
    );
  }

  const criticalCount = data.domains.filter((d) => d.coverageConcentrationLevel === 'critical').length;
  const highCount = data.domains.filter((d) => d.coverageConcentrationLevel === 'high').length;

  return (
    <div className="space-y-4">
      {/* Summary bar */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: tx('totalDomains'), value: data.domains.length, color: '' },
          { label: tx('singleSource'), value: data.singleSourceDomains.length, color: 'text-red-600' },
          { label: tx('wellCovered'), value: data.wellCoveredDomains.length, color: 'text-green-600' },
          { label: tx('publishedInterviews'), value: data.totalPublishedInterviews, color: '' },
        ].map(({ label, value, color }) => (
          <div key={label} className="rounded-md border bg-card p-3 text-center">
            <p className={`text-xl font-bold tabular-nums ${color}`}>{value}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{label}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => { setCategoryFilter(null); setRiskFilter(null); }}
          className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
            !categoryFilter && !riskFilter ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >{tx('all')}</button>
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategoryFilter(cat === categoryFilter ? null : cat)}
            className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
              categoryFilter === cat ? 'bg-slate-700 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {cat}
          </button>
        ))}
        {criticalCount > 0 && (
          <button
            type="button"
            onClick={() => setRiskFilter(riskFilter === 'critical' ? null : 'critical')}
            className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
              riskFilter === 'critical' ? 'bg-red-600 text-white' : 'bg-red-50 text-red-700 hover:bg-red-100'
            }`}
          >{tx('criticalOnlyCriticalcount', { criticalCount })}</button>
        )}
        {highCount > 0 && (
          <button
            type="button"
            onClick={() => setRiskFilter(riskFilter === 'high' ? null : 'high')}
            className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
              riskFilter === 'high' ? 'bg-orange-600 text-white' : 'bg-orange-50 text-orange-700 hover:bg-orange-100'
            }`}
          >{tx('highOnlyHighcount', { highCount })}</button>
        )}
      </div>

      {/* Domain grid */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((domain) => (
          <DomainCard
            key={domain.domain}
            domain={domain}
            isExpanded={expandedId === domain.domain}
            onToggle={() => setExpandedId(expandedId === domain.domain ? null : domain.domain)}
          />
        ))}
      </div>

      {filtered.length === 0 && (
        <p className="text-sm text-muted-foreground text-center py-6">{tx('noDomainsMatchTheCurrentFilters')}</p>
      )}

      <p className="text-xs text-muted-foreground">
        {tx('countExpertiseAreasAcrossTotalpublishedinterviewsPublished', { count: data.domains.length, totalPublishedInterviews: data.totalPublishedInterviews, value: new Date(data.generatedAt).toLocaleString(uiLocale) })}</p>
    </div>
  );
}
