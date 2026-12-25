/**
 * ARTIFACT TYPE: React Component
 * DOCTRINE_VERSION: 1.0.0
 *
 * ICRAProfile — results display for the Institutional Continuity Profile.
 *
 * Implements tiered output:
 *   - Free Readiness Check (free): band + insights + signals + burden index
 *   - Leadership Briefing Report: unlocks governance entropy, continuity debt,
 *     dependency review, modernization risk, full recommendations
 *   - Institutional Continuity Diagnostic: full access
 *
 * Tone: calm, institutional, emotionally intelligent.
 * No AI language anywhere in this component.
 *
 * Server component — receives profile and tier as props.
 */

import { useTranslations } from 'next-intl';
import { useCodeLabel } from '@/lib/client/code-labels';
import type {
  ContinuityInsight,
  ContinuityObservation,
  ContinuitySignal,
  InstitutionalContinuityProfile,
  DimensionScore,
  InsightCategory,
  ReportTierId,
  SectionId,
  StewardshipSignal,
} from '@/lib/icra/types';
import { COPY } from '@/lib/icra/copy';
import { isSectionVisible } from '@/lib/icra/tiers';
import { ICRAReportGate } from './ICRAReportGate';

// ─────────────────────────────────────────────────────────────────────────────
// Editorial framing — small, calibrated annotations that turn raw insights and
// observations into a published-document register. Doctrine-aligned, not LLM.
// ─────────────────────────────────────────────────────────────────────────────

function useInsightCategoryMeta(): Record<
  InsightCategory,
  { label: string; framing: string }
> {
  const tx = useTranslations('screens.iCRAProfile');
  return {
    institutional_forgetting: {
      label: tx('institutionalForgetting'),
      framing:
        tx('whenMultipleContinuityDimensionsDegrade'),
    },
    invisible_labour: {
      label: tx('invisibleLabour'),
      framing:
        tx('continuityThatDependsOnPeople'),
    },
    governance_drift: {
      label: tx('governanceDrift'),
      framing:
        tx('governanceThatCannotReconstructHow'),
    },
    reconstruction_burden: {
      label: tx('reconstructionBurden'),
      framing:
        tx('whenInstitutionalUnderstandingHasTo'),
    },
    stewardship_concentration: {
      label: tx('stewardshipConcentration'),
      framing:
        tx('aReasonableOperationalPostureCan'),
    },
    evidence_governance_gap: {
      label: tx('evidenceGovernanceGap'),
      framing:
        tx('structuredGovernanceWithoutTraceableEvidence'),
    },
    modernization_continuity_gap: {
      label: tx('modernizationContinuityGap'),
      framing:
        tx('modernizationThatOutpacesContinuityInfrastructure'),
    },
    contradiction_detected: {
      label: tx('contradictionDetected'),
      framing:
        tx('whenAffirmedContinuitySignalsPoint'),
    },
  };
}

function useObservationCategoryMeta(): Record<
  ContinuityObservation['category'],
  { label: string; framing: string }
> {
  const tx = useTranslations('screens.iCRAProfile');
  return {
    governance: {
      label: tx('governance'),
      framing: tx('howDecisionsAreMadeRecorded'),
    },
    operational: {
      label: tx('operational'),
      framing: tx('howDailyInstitutionalWorkIs'),
    },
    memory: {
      label: tx('institutionalMemory'),
      framing: tx('howPrecedentContextAndOperational'),
    },
    transition: {
      label: tx('transition'),
      framing: tx('howLeadershipAndRoleChanges'),
    },
    trust: {
      label: tx('trustExplainability'),
      framing: tx('howTheInstitutionMakesIts'),
    },
    sovereignty: {
      label: tx('sovereigntyData'),
      framing: tx('howInstitutionalInformationRemainsUnder'),
    },
  };
}

const OBSERVATION_SEVERITY_ORDER: Record<ContinuityObservation['severity'], number> = {
  material: 0,
  attention: 1,
  informational: 2,
};

interface ICRAProfileProps {
  profile: InstitutionalContinuityProfile;
  tierId?: ReportTierId;
  locale?: 'en-CA' | 'fr-CA';
}

function useDimensionLabels(): Record<string, string> {
  const tx = useTranslations('screens.iCRAProfile');
  return {
    institutional_continuity: tx('organizationalContinuity'),
    governance_fragility: tx('governanceResilience'),
    trust_debt: tx('trustResilience'),
    operational_memory: tx('operationalMemory'),
    transition_readiness: tx('transitionReadiness'),
  };
}

const RISK_DIMENSIONS = new Set(['governance_fragility', 'trust_debt']);

function useSectionLabels(): Record<SectionId, string> {
  const tx = useTranslations('screens.iCRAProfile');
  return {
    organizational_context: tx('organizationalContext'),
    operational_dependency: tx('operationalDependency'),
    governance_visibility: tx('governanceVisibility'),
    institutional_memory: tx('organizationalMemory'),
    transition_readiness: tx('transitionReadiness'),
    operational_coordination: tx('operationalCoordination'),
    explainability_trust: tx('explainabilityTrust'),
    sovereignty_governance: tx('sovereigntyDataGovernance'),
  };
}

function scoreColor(score: number): string {
  if (score >= 75) return 'bg-emerald-500';
  if (score >= 50) return 'bg-amber-400';
  if (score >= 25) return 'bg-orange-400';
  return 'bg-red-500';
}

function DimensionBar({ dim }: { dim: DimensionScore }) {
  const tx = useTranslations('screens.iCRAProfile');
  const isRisk = RISK_DIMENSIONS.has(dim.dimension);
  const dimensionLabels = useDimensionLabels();
  const label = dimensionLabels[dim.dimension] ?? dim.dimension;
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <span className="font-medium text-stone-700">
          {label}
          {isRisk && (
            <span className="ml-1.5 rounded-full bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600">{tx('riskAdjusted')}</span>
          )}
        </span>
        <span className="tabular-nums text-stone-500">{dim.score}/100</span>
      </div>
      <div className="h-2 w-full rounded-full bg-stone-100">
        <div
          className={`h-2 rounded-full transition-all ${scoreColor(dim.score)}`}
          style={{ width: `${dim.score}%` }}
        />
      </div>
    </div>
  );
}

function InsightBlock({
  insight,
  index,
  total,
}: {
  insight: ContinuityInsight;
  index: number;
  total: number;
}) {
  const tx = useTranslations('screens.iCRAProfile');
  const isMaterial = insight.severity === 'material';
  const isNotable = insight.severity === 'notable';
  const meta = useInsightCategoryMeta()[insight.category];
  const dimensionLabels = useDimensionLabels();
  const sectionLabels = useSectionLabels();

  const severityLabel = isMaterial
    ? tx('material')
    : isNotable
    ? tx('notable')
    : tx('observed');

  const accentBar = isMaterial
    ? 'bg-stone-900'
    : isNotable
    ? 'bg-stone-600'
    : 'bg-stone-400';

  const severityChip = isMaterial
    ? 'bg-stone-900 text-white'
    : isNotable
    ? 'bg-stone-200 text-stone-800'
    : 'bg-stone-100 text-stone-600';

  return (
    <article
      className="group relative overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-[0_1px_0_0_rgba(0,0,0,0.03)] transition hover:border-stone-300 hover:shadow-[0_1px_0_0_rgba(0,0,0,0.03),0_18px_36px_-28px_rgba(28,25,23,0.18)]"
      aria-label={tx('insightIndexOfTotalLabel', { index: index + 1, total, label: meta.label })}
    >
      {/* Severity accent rail */}
      <span aria-hidden className={`absolute inset-y-0 left-0 w-0.75 ${accentBar}`} />

      <div className="space-y-5 px-7 py-7 md:px-8">
        {/* Eyebrow row */}
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[10px] font-semibold uppercase tracking-[0.22em]">
          <span className="font-mono tabular-nums text-stone-500">{tx('insightValueValue2', { value: String(index + 1).padStart(2, '0'), value2: String(total).padStart(2, '0') })}
          </span>
          <span className="text-stone-500">·</span>
          <span className="text-stone-600">{meta.label}</span>
          <span className={`ml-auto rounded-full px-2.5 py-1 ${severityChip}`}>
            {severityLabel}
          </span>
        </header>

        {/* Headline */}
        <h3 className="font-sans text-[19px] font-semibold leading-snug tracking-tight text-stone-900 md:text-[20px]">
          {insight.headline}
        </h3>

        {/* Body */}
        <p className="text-[15px] leading-relaxed text-stone-700">{insight.body}</p>

        {/* Doctrine framing line — what this pattern means */}
        <p className="border-l-2 border-stone-200 pl-4 text-[13px] italic leading-relaxed text-stone-500">
          {meta.framing}
        </p>

        {/* Dimensions involved + affected sections + evidence */}
        <footer className="space-y-3 border-t border-stone-100 pt-4">
          {insight.dimensionsInvolved.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-stone-500">{tx('dimensions')}</span>
              {insight.dimensionsInvolved.map((d) => (
                <span
                  key={d}
                  className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 text-[11px] font-medium text-stone-700"
                >
                  {dimensionLabels[d] ?? d}
                </span>
              ))}
            </div>
          )}
          {insight.affectedSections && insight.affectedSections.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-stone-500">{tx('surfacesIn')}</span>
              {insight.affectedSections.map((s) => (
                <span
                  key={s}
                  className="text-[11px] text-stone-500"
                >
                  {sectionLabels[s] ?? s}
                </span>
              ))}
            </div>
          )}
          {insight.evidenceBasis && (
            <p className="font-mono text-[10.5px] leading-relaxed text-stone-500">{tx('evidenceBasisEvidencebasis', { evidenceBasis: insight.evidenceBasis })}
            </p>
          )}
        </footer>
      </div>
    </article>
  );
}

function ContinuitySignalList({ signals }: { signals: ContinuitySignal[] }) {
  const tx = useTranslations('screens.iCRAProfile');
  const observed = signals.filter((s) => s.observed);
  if (observed.length === 0) return null;
  return (
    <div className="space-y-3">
      <h2 className="font-sans text-xl font-semibold tracking-tight text-stone-900">
        {COPY.results.continuitySignalsTitle}
      </h2>
      <p className="text-sm text-stone-500">{tx('recognizableInstitutionalPatternsObservedInThis')}</p>
      <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200 overflow-hidden">
        {observed.map((sig) => (
          <li key={sig.id} className="flex items-center gap-3 px-5 py-3 bg-white">
            <span className="h-1.5 w-1.5 rounded-full bg-stone-400 shrink-0" />
            <span className="text-sm text-stone-800">{sig.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StewardshipSignalList({ signals }: { signals: StewardshipSignal[] }) {
  const tx = useTranslations('screens.iCRAProfile');
  const code = useCodeLabel();
  if (signals.length === 0) return null;
  const dotColor = (severity: StewardshipSignal['severity']) =>
    severity === 'elevated' ? 'bg-red-400' : severity === 'moderate' ? 'bg-amber-400' : 'bg-stone-300';
  return (
    <div className="space-y-3">
      <h2 className="font-sans text-xl font-semibold tracking-tight text-stone-900">
        {COPY.results.stewardshipSignalsTitle}
      </h2>
      <p className="text-sm text-stone-500">{tx('stewardshipLayerSignalsWhereInstitutionalObligations')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {signals.map((sig) => (
          <div
            key={sig.id}
            className="flex items-center gap-3 rounded-lg border border-stone-200 bg-white px-4 py-3"
          >
            <span className={`h-2 w-2 rounded-full shrink-0 ${dotColor(sig.severity)}`} />
            <span className="text-sm text-stone-800">{sig.label}</span>
            <span className="ml-auto text-[10px] uppercase tracking-wide text-stone-500">
              {code('signalSeverity', sig.severity)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ICRAProfile({
  profile,
  tierId = 'continuity_reflection',
  locale = 'en-CA',
}: ICRAProfileProps) {
  const tx = useTranslations('screens.iCRAProfile');
  const sectionLabels = useSectionLabels();
  const observationCategoryMeta = useObservationCategoryMeta();
  const { maturityBand, composite, dimensions, sections, observations, recommendations } = profile;
  const assessmentId = profile.assessmentId;
  const insights = profile.insights ?? [];
  const continuitySignals = profile.continuitySignals ?? [];
  const stewardshipSignals = profile.stewardshipSignals ?? [];
  const burdenIndex = profile.burdenIndex;

  const scoredSections = sections.filter((s) => s.section !== 'organizational_context');
  const visible = (section: string) => isSectionVisible(section, tierId);
  const visibleRecommendations = visible('full_recommendations')
    ? recommendations
    : recommendations.slice(0, 1);

  return (
    <div className="mx-auto max-w-4xl space-y-14 py-12">
      {/* ── Composite + Band ── */}
      <div className="rounded-xl border border-stone-200 bg-stone-50 p-8 text-center space-y-4">
        <p className="text-xs font-semibold uppercase tracking-widest text-stone-500">{tx('organizationalContinuityProfile')}</p>
        <div className="text-7xl font-bold tabular-nums text-stone-900">{composite}</div>
        <div className="space-y-1">
          <div className="text-xl font-sans font-semibold tracking-tight text-stone-800">
            {maturityBand.ociBandName ?? maturityBand.name}
          </div>
          {maturityBand.operationalPattern && (
            <div className="text-xs text-stone-500 tracking-wide">
              {COPY.results.operationalPatternLabel}:{' '}
              <span className="font-medium text-stone-500">{maturityBand.operationalPattern}</span>
            </div>
          )}
        </div>
        <p className="mx-auto max-w-xl text-sm text-stone-600 leading-relaxed">
          {maturityBand.summary}
        </p>
        <p className="text-xs text-stone-500">
          {tx('answeredquestioncountQuestionsAnsweredQuestionBankV', { answeredQuestionCount: profile.answeredQuestionCount, questionBankVersion: profile.questionBankVersion })}
        </p>
      </div>

      {/* ── Continuity Insights ── */}
      {insights.length > 0 && (
        <section className="space-y-6">
          <header className="space-y-3 border-b border-stone-200 pb-5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-stone-500">{tx('partICrossDimensionalFindings')}</p>
            <h2 className="font-sans text-2xl font-semibold leading-tight tracking-tight text-stone-900 md:text-[1.7rem]">
              {COPY.results.insightsTitle}
            </h2>
            <p className="max-w-2xl text-sm leading-relaxed text-stone-600">{tx('theseAreTheInstitutionalPatternsThis')}</p>
          </header>
          <div className="space-y-5">
            {insights.map((insight, i) => (
              <InsightBlock
                key={insight.id}
                insight={insight}
                index={i}
                total={insights.length}
              />
            ))}
          </div>
        </section>
      )}

      {/* ── Continuity Signals ── */}
      {visible('continuity_signals') && (
        <ContinuitySignalList signals={continuitySignals} />
      )}

      {/* ── Stewardship Signals ── */}
      {visible('stewardship_signals') && stewardshipSignals.length > 0 && (
        <StewardshipSignalList signals={stewardshipSignals} />
      )}

      {/* ── Continuity Burden Index ── */}
      {burdenIndex && visible('burden_index_summary') && (
        <div className="space-y-4">
          <div className="flex items-baseline justify-between">
            <h2 className="font-sans text-xl font-semibold tracking-tight text-stone-900">
              {COPY.results.burdenIndexTitle}
            </h2>
            <span className="text-2xl font-bold tabular-nums text-stone-700">
              {burdenIndex.score}
              <span className="text-sm font-normal text-stone-500">/100</span>
            </span>
          </div>
          <p className="text-xs text-stone-500">{COPY.results.burdenIndexSub}</p>
          <div className="rounded-xl border border-stone-200 bg-stone-50 p-6 space-y-3">
            <div className="h-2 w-full rounded-full bg-stone-200">
              <div
                className={`h-2 rounded-full ${scoreColor(burdenIndex.score)}`}
                style={{ width: `${burdenIndex.score}%` }}
              />
            </div>
            <p className="text-sm text-stone-700 leading-relaxed">{burdenIndex.interpretation}</p>
          </div>
          {!visible('burden_index_full') && burdenIndex.humanCompensationIndicators.length > 0 && (
            <ICRAReportGate
              sectionName={tx('continuityBurdenHumanCompensationTopography')}
              teaser={tx('theFullAnalysisNamesThe')}
              requiredTier="executive_continuity_brief"
              assessmentId={assessmentId}
              locale={locale}
              chapterNumber={5}
              chapters={[
                tx('aRankedListOfThe'),
                tx('theNamedOperationalAreasWhere'),
                tx('aReadOfHowConcentrated'),
                tx('whereInstitutionalInfrastructureWouldMost'),
              ]}
            />
          )}
        </div>
      )}

      {/* ── Maturity band characteristics ── */}
      <section className="space-y-6">
        <header className="space-y-3 border-b border-stone-200 pb-5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-stone-500">{tx('partIiTheStructuralRealityOf')}</p>
          <h2 className="font-sans text-2xl font-semibold leading-tight tracking-tight text-stone-900 md:text-[1.7rem]">{tx('howInstitutionsInTheNameBand', { name: maturityBand.ociBandName ?? maturityBand.name })}</h2>
          <p className="max-w-2xl text-sm leading-relaxed text-stone-600">{tx('theseThreeLensesOperationalGovernanceAnd')}</p>
        </header>
        <div className="grid gap-5 md:grid-cols-3">
          {[
            {
              kicker: tx('iOperational'),
              title: tx('operationalCharacteristics'),
              intro: tx('howDailyWorkIsSustained'),
              items: maturityBand.operationalCharacteristics,
              accent: 'before:bg-stone-700',
            },
            {
              kicker: tx('iiGovernance'),
              title: tx('governanceImplications'),
              intro: tx('whatTheGovernanceBodyShould'),
              items: maturityBand.governanceImplications,
              accent: 'before:bg-stone-500',
            },
            {
              kicker: tx('iiiContinuity'),
              title: tx('continuityImplications'),
              intro: tx('whatThisPostureMeansOver'),
              items: maturityBand.continuityImplications,
              accent: 'before:bg-stone-300',
            },
          ].map((col) => (
            <article
              key={col.title}
              className={`group relative overflow-hidden rounded-2xl border border-stone-200 bg-white px-6 py-6 shadow-[0_1px_0_0_rgba(0,0,0,0.02)] before:absolute before:inset-y-0 before:left-0 before:w-0.75 ${col.accent}`}
            >
              <header className="mb-4 space-y-1.5">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-stone-500">
                  {col.kicker}
                </p>
                <h3 className="font-sans text-base font-semibold tracking-tight text-stone-900">
                  {col.title}
                </h3>
                <p className="text-[12px] italic text-stone-500">{col.intro}</p>
              </header>
              <ol className="space-y-3 text-[13.5px] leading-relaxed text-stone-700">
                {col.items.map((c, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="mt-0.75 inline-block w-5 shrink-0 font-mono text-[11px] tabular-nums text-stone-500">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    <span>{c}</span>
                  </li>
                ))}
              </ol>
            </article>
          ))}
        </div>
      </section>

      {/* ── Dimension scores ── */}
      <div className="space-y-4">
        <h2 className="font-sans text-xl font-semibold tracking-tight text-stone-900">{tx('continuityDimensions')}</h2>
        <p className="text-sm text-stone-600">{tx('eachDimensionScoreIsComputedDirectly')}</p>
        <div className="space-y-4">
          {dimensions.map((dim) => (
            <DimensionBar key={dim.dimension} dim={dim} />
          ))}
        </div>
      </div>

      {/* ── Section scores ── */}
      <div className="space-y-4">
        <h2 className="font-sans text-xl font-semibold tracking-tight text-stone-900">{tx('sectionResults')}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {scoredSections.map((sec) => (
            <div
              key={sec.section}
              className="rounded-lg border border-stone-200 p-4 space-y-2"
            >
              <div className="flex justify-between">
                <span className="text-sm font-medium text-stone-800">
                  {sectionLabels[sec.section] ?? sec.section}
                </span>
                <span className="tabular-nums text-sm text-stone-500">{sec.score}/100</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-stone-100">
                <div
                  className={`h-1.5 rounded-full ${scoreColor(sec.score)}`}
                  style={{ width: `${sec.score}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Gated sections ── */}
      {(!visible('governance_entropy') ||
        !visible('continuity_debt') ||
        !visible('dependency_review') ||
        !visible('modernization_risk')) && (
        <section className="space-y-6">
          <header className="space-y-3 border-b border-stone-200 pb-5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-stone-500">{tx('partIvLeadershipBriefingReportChapter')}</p>
            <h2 className="font-sans text-2xl font-semibold leading-tight tracking-tight text-stone-900 md:text-[1.7rem]">{tx('theChaptersOfYourFullContinuity')}</h2>
            <p className="max-w-2xl text-sm leading-relaxed text-stone-600">{tx('theReflectionAboveNamesWhatIs')}</p>
          </header>
          <div className="space-y-6">
            {!visible('governance_entropy') && (
              <ICRAReportGate
                sectionName={tx('governanceEntropyMap')}
                teaser={tx('governanceProceduresAreInPlace')}
                requiredTier="executive_continuity_brief"
                assessmentId={assessmentId}
                locale={locale}
                chapterNumber={1}
                chapters={[
                  tx('whereGovernanceInterpretationHasQuietly'),
                  tx('decisionsForWhichTheInstitution'),
                  tx('patternsOfDriftBetweenDocumented'),
                  tx('specificExposuresDuringAuditRegulator'),
                ]}
              />
            )}
            {!visible('continuity_debt') && (
              <ICRAReportGate
                sectionName={tx('continuityDebtTopography')}
                teaser={tx('aMeaningfulPortionOfInstitutional')}
                requiredTier="executive_continuity_brief"
                assessmentId={assessmentId}
                locale={locale}
                chapterNumber={2}
                chapters={[
                  tx('whereContinuityIsCurrentlyHeld'),
                  tx('theHiddenOperationalCostBeing'),
                  tx('aRankedMapOfWhich'),
                  tx('whereTargetedInstitutionalInvestmentWould'),
                ]}
              />
            )}
            {!visible('dependency_review') && (
              <ICRAReportGate
                sectionName={tx('institutionalDependencyReview')}
                teaser={tx('operationalCoherenceMayCurrentlyDepend')}
                requiredTier="executive_continuity_brief"
                assessmentId={assessmentId}
                locale={locale}
                chapterNumber={3}
                chapters={[
                  tx('aMapOfWhereCritical'),
                  tx('rolesRelationshipsAndUndocumentedStewardship'),
                  tx('theExposureProfileIfA'),
                  tx('whereDependencyIsHealthyStewardship'),
                ]}
              />
            )}
            {!visible('modernization_risk') && (
              <ICRAReportGate
                sectionName={tx('modernizationRiskLayer')}
                teaser={tx('modernizationThatOutpacesContinuityInfrastructure')}
                requiredTier="executive_continuity_brief"
                assessmentId={assessmentId}
                locale={locale}
                chapterNumber={4}
                chapters={[
                  tx('whereCurrentModernizationPlansMay'),
                  tx('continuityPreconditionsThatShouldBe'),
                  tx('decisionsThatAreReversibleAnd'),
                  tx('aSequencingPrincipleForModernization'),
                ]}
              />
            )}
          </div>
        </section>
      )}

      {/* ── Observations ── */}
      {observations.length > 0 && (
        <section className="space-y-6">
          <header className="space-y-3 border-b border-stone-200 pb-5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-stone-500">{tx('partIiiSectionLevelObservations')}</p>
            <h2 className="font-sans text-2xl font-semibold leading-tight tracking-tight text-stone-900 md:text-[1.7rem]">
              {COPY.results.observationsTitle}
            </h2>
            <p className="max-w-2xl text-sm leading-relaxed text-stone-600">{tx('theseObservationsAreDerivedDirectlyFrom')}</p>
          </header>
          <ol className="space-y-4">
            {[...observations]
              .sort(
                (a, b) =>
                  OBSERVATION_SEVERITY_ORDER[a.severity] -
                  OBSERVATION_SEVERITY_ORDER[b.severity],
              )
              .map((obs, i, arr) => {
                const isMaterial = obs.severity === 'material';
                const isAttention = obs.severity === 'attention';
                const accent = isMaterial
                  ? 'bg-stone-900'
                  : isAttention
                  ? 'bg-amber-500'
                  : 'bg-stone-300';
                const sevChip = isMaterial
                  ? 'bg-stone-900 text-white'
                  : isAttention
                  ? 'bg-amber-100 text-amber-900'
                  : 'bg-stone-100 text-stone-600';
                const sevLabel = isMaterial
                  ? tx('material')
                  : isAttention
                  ? tx('attention')
                  : tx('observed');
                const meta = observationCategoryMeta[obs.category];
                return (
                  <li
                    key={obs.id}
                    className="group relative overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-[0_1px_0_0_rgba(0,0,0,0.02)]"
                  >
                    <span aria-hidden className={`absolute inset-y-0 left-0 w-0.75 ${accent}`} />
                    <div className="space-y-3 px-7 py-6 md:px-8">
                      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[10px] font-semibold uppercase tracking-[0.22em]">
                        <span className="font-mono tabular-nums text-stone-500">{tx('observationValueCount', { value: String(i + 1).padStart(2, '0'), count: String(arr.length).padStart(2, '0') })}
                        </span>
                        <span className="text-stone-500">·</span>
                        <span className="text-stone-600">{meta.label}</span>
                        <span className={`ml-auto rounded-full px-2.5 py-1 ${sevChip}`}>
                          {sevLabel}
                        </span>
                      </header>
                      <p className="text-[15px] leading-relaxed text-stone-800">{obs.statement}</p>
                      <p className="border-l-2 border-stone-200 pl-4 text-[12.5px] italic leading-relaxed text-stone-500">
                        {meta.framing}
                      </p>
                      {obs.evidence && obs.evidence.length > 0 && (
                        <p className="font-mono text-[10.5px] leading-relaxed text-stone-500">{tx('evidenceEvidence', { evidence: obs.evidence.join('; ') })}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
          </ol>
        </section>
      )}

      {/* ── Recommendations ── */}
      {visibleRecommendations.length > 0 && (
        <div className="space-y-4">
          <h2 className="font-sans text-xl font-semibold tracking-tight text-stone-900">
            {COPY.results.recommendationsTitle}
          </h2>
          <div className="grid gap-4 md:grid-cols-2">
            {visibleRecommendations.map((rec) => (
              <div
                key={rec.id}
                className="rounded-xl border border-stone-200 bg-white p-6 space-y-3"
              >
                <h3 className="font-semibold text-stone-900">{rec.title}</h3>
                <p className="text-sm text-stone-600 leading-relaxed">{rec.description}</p>
                <a
                  href={rec.ctaHref}
                  className="inline-flex items-center text-sm font-medium text-stone-800 underline underline-offset-4 hover:text-stone-600"
                >
                  {rec.ctaLabel} →
                </a>
              </div>
            ))}
          </div>
          {!visible('full_recommendations') && recommendations.length > 1 && (
            <ICRAReportGate
              sectionName={tx('continuityTransformationSequence')}
              teaser={tx('additionalRecommendationsImmediateMediumTerm')}
              requiredTier="executive_continuity_brief"
              assessmentId={assessmentId}
              locale={locale}
              chapterNumber={6}
              chapters={[
                tx('aSequencedListOfImmediate'),
                tx('doctrineAlignedRationaleForThe'),
                tx('preconditionsThatShouldBeMet'),
                tx('howToBriefTheBoard'),
              ]}
            />
          )}
        </div>
      )}

      {/* ── OCI Motif ── */}
      <div className="border-t border-stone-200 pt-10 text-center space-y-3">
        <p className="mx-auto max-w-lg font-sans text-base italic text-stone-500 leading-relaxed">
          &ldquo;{COPY.ociMotif}&rdquo;
        </p>
      </div>

      {/* ── Scoring explainability footer ── */}
      <div className="rounded-lg border border-stone-200 bg-stone-50 p-5 text-xs text-stone-500 space-y-1">
        <p className="font-semibold text-stone-700">{tx('aboutThisProfile')}</p>
        <p>{tx('allScoresAreComputedDeterministicallyUsing')}</p>
        <p>{tx('assessmentId')}{' '}<code className="font-mono">{profile.assessmentId}</code>
        </p>
      </div>
    </div>
  );
}
