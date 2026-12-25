'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCodeLabel } from '@/lib/client/code-labels';
import { useEffect, useState } from 'react';
import { failureLanguage, userFailureText } from '@/lib/client/api-envelope';

interface RiskFlag {
  flag: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  affectedRoles: string[];
  topicAreas: string[];
  recommendation: string;
}

interface ContinuityRiskReport {
  organizationId: string;
  generatedAt: string;
  totalPublishedInterviews: number;
  /** Null when there are no published interviews: nothing has been assessed yet. */
  overallRiskScore: number | null;
  /** The score is a fixed-rule index over interview counts, never a measured risk. */
  scoreBasis: 'fixed_rule_index_over_interview_counts';
  methodologyNote: string;
  riskFlags: RiskFlag[];
  singleSourceTopics: string[];
  coverageGaps: string[];
  isolatedExpertise: string[];
  executiveSummary: string;
}

const RISK_COLOR: Record<string, string> = {
  low: 'bg-green-100 text-green-800',
  medium: 'bg-yellow-100 text-yellow-800',
  high: 'bg-orange-100 text-orange-800',
  critical: 'bg-red-100 text-red-800',
};

function RiskScore({ score }: { score: number | null }) {
  const tx = useTranslations('screens.continuityHealthPanel');
  if (score === null) {
    return (
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium text-muted-foreground">{tx('notYetAssessed')}</span>
      </div>
    );
  }
  const color = score >= 70 ? 'text-red-700' : score >= 40 ? 'text-orange-700' : 'text-green-700';
  // A fixed-rule index over interview counts: it says how thin coverage looks, not that the organization is at high or
  // low risk (DEF-0B7-COGA-RISK-RATINGS-ARE-FIXED-RULES-OVER-TAG-COUNTS).
  const label = score >= 70 ? tx('thinCoverage') : score >= 40 ? tx('partialCoverage') : tx('broadCoverage');
  return (
    <div className="flex items-center gap-2">
      <span className={`text-3xl font-bold tabular-nums ${color}`}>{score}</span>
      <span className={`text-sm font-medium ${color}`}>{label}</span>
      <span className="text-xs text-muted-foreground">{tx('ruleBasedIndex')}</span>
    </div>
  );
}

export function ContinuityHealthPanel() {
  const tx = useTranslations('screens.continuityHealthPanel');
  const code = useCodeLabel();
  const uiLocale = useLocale();
  const [report, setReport] = useState<ContinuityRiskReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    async function fetchReport() {
      try {
        const res = await fetch('/api/exit-interviews/continuity-risk', { cache: 'no-store' });
        if (!res.ok) {
          if (res.status === 403) {
            setError(null);
            setReport(null);
            setLoading(false);
            return;
          }
          throw new Error('Failed to fetch continuity report');
        }
        const payload = (await res.json()) as { data?: ContinuityRiskReport };
        if (!payload.data) throw new Error('Unexpected continuity report response');
        setReport(payload.data);
      } catch (e) {
        setError(userFailureText(e, tx('unknownError'), failureLanguage(uiLocale)));
      } finally {
        setLoading(false);
      }
    }
    void fetchReport();
  }, [uiLocale]);

  if (loading) {
    return (
      <div className="rounded-lg border bg-card p-4 animate-pulse">
        <div className="h-4 w-40 rounded bg-muted mb-2" />
        <div className="h-8 w-24 rounded bg-muted" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{tx('unableToLoadContinuityHealthData')}</div>
    );
  }

  // No access (403) — silently hide panel
  if (!report) return null;

  return (
    <div className="rounded-lg border bg-card p-5 space-y-4">
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-base font-semibold">{tx('continuityHealth')}</h2>
          <p className="text-xs text-muted-foreground">{tx('basedOnTotalpublishedinterviewsPublishedInterviewTotalpublishedinterviews', { totalPublishedInterviews: report.totalPublishedInterviews })}
          </p>
        </div>
        <RiskScore score={report.overallRiskScore} />
      </div>

      {report.overallRiskScore !== null && (
        <p className="text-xs text-muted-foreground">{report.methodologyNote}</p>
      )}

      {report.executiveSummary && (
        <p className="text-sm text-muted-foreground border-l-2 border-primary/30 pl-3">
          {report.executiveSummary}
        </p>
      )}

      {/* Quick stats row */}
      <div className="grid grid-cols-3 gap-3">
        <StatTile
          label={tx('singleSourceTopics')}
          value={report.singleSourceTopics.length}
          warn={report.singleSourceTopics.length > 3}
        />
        <StatTile
          label={tx('coverageGaps')}
          value={report.coverageGaps.length}
          warn={report.coverageGaps.length > 0}
        />
        <StatTile
          label={tx('isolatedExpertise')}
          value={report.isolatedExpertise.length}
          warn={report.isolatedExpertise.length > 5}
        />
      </div>

      {/* Risk flags — collapsed by default */}
      {report.riskFlags.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="text-sm font-medium text-primary hover:underline"
          >
            {expanded ? tx('hide') : tx('show')}{' '}{tx('riskFlag', { count: report.riskFlags.length })}
          </button>

          {expanded && (
            <ul className="mt-3 space-y-2">
              {report.riskFlags.map((flag, idx) => (
                <li key={idx} className="rounded-md border p-3 text-sm space-y-1">
                  <div className="flex items-center gap-2">
                    <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${RISK_COLOR[flag.severity]}`}>
                      {code('level', flag.severity)}
                    </span>
                    <span className="font-medium">{flag.flag}</span>
                  </div>
                  {flag.recommendation && (
                    <p className="text-muted-foreground">{flag.recommendation}</p>
                  )}
                  {flag.topicAreas.length > 0 && (
                    <p className="text-xs text-muted-foreground">{tx('areasTopicareas', { topicAreas: flag.topicAreas.join(', ') })}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <p className="text-xs text-muted-foreground">{tx('updatedValueOrganizationalRiskOnlyNot', { value: new Date(report.generatedAt).toLocaleString(uiLocale) })}</p>
    </div>
  );
}

function StatTile({ label, value, warn }: { label: string; value: number; warn: boolean }) {
  return (
    <div className={`rounded-md border p-3 text-center ${warn ? 'border-orange-200 bg-orange-50' : 'bg-muted/30'}`}>
      <p className={`text-xl font-bold tabular-nums ${warn ? 'text-orange-600' : ''}`}>{value}</p>
      <p className="text-xs text-muted-foreground mt-0.5">{label}</p>
    </div>
  );
}
