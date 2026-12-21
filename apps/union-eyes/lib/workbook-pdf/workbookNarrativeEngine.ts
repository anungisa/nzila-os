import { workbookCopy, workbookProductText } from './workbook-copy';
/**
 * Workbook narrative engine — deterministic prose for the PDF.
 *
 * NEVER calls an LLM. Every sentence is rule-driven from engine
 * aggregates so the same workbook always produces the same prose.
 */
import type { CartographyResult } from '@/lib/workbook/engines/stewardshipCartography';
import type { ContinuityLandscapeResult } from '@/lib/workbook/engines/continuityMappingEngine';
import type { ContinuityLineageResult } from '@/lib/workbook/engines/continuityLineageEngine';
import type { ContinuityBreakpointResult } from '@/lib/workbook/engines/continuityBreakpointEngine';
import type { ModernizationAlignmentResult } from '@/lib/workbook/engines/modernizationAlignmentEngine';
import type { TransformationRoadmapResult } from '@/lib/workbook/engines/transformationRoadmapEngine';
import type { WorkbookSynthesisResult } from '@/lib/workbook/engines/workbookSynthesisEngine';
import type { StewardshipRedistributionResult } from '@/lib/workbook/engines/stewardshipRedistributionEngine';
import type { GovernanceRecoveryResult } from '@/lib/workbook/engines/governanceRecoveryEngine';
export interface WorkbookNarrative {
    density: string;
    posture: string;
    concentration: string;
}
export interface ModuleNarrative {
    opening: string;
    body: string;
    signalsHeading: string;
}
const BAND_LABELS: Record<string, string> = {
    distributed: 'distributed',
    balanced: 'balanced',
    concentrated: 'concentrated',
    fragile: 'fragile',
    critical: 'critical',
};
const BAND_POSTURES: Record<string, string> = {
    distributed: 'Continuity is broadly distributed. Loss of any single carrier would not interrupt institutional memory.',
    balanced: 'Continuity is reasonably balanced, with manageable concentration risk in a few load-bearing roles.',
    concentrated: 'Continuity is concentrated in a small number of carriers. Departure of any one would expose the institution.',
    fragile: 'Continuity is fragile. Several institution-critical responsibilities are carried by individuals without identified successors.',
    critical: 'Continuity is in a critical state. The institution would not absorb the loss of one or more current carriers without rupture.',
};
export function buildWorkbookNarrative(cartography: CartographyResult, locale: string = "en-CA"): WorkbookNarrative {
    const { density } = cartography;
    const bandId = density.band.id;
    const label = BAND_LABELS[bandId] ?? bandId;
    const densitySentence = density.totalCarriers === 0
        ? workbookCopy("No memory holders have been recorded yet. The cartography will begin when carriers are added.", locale, []) : workbookCopy("Stewardship density stands at {0} across {1} mapped carrier{2} \u2014 {3}.", locale, [density.index.toFixed(2), density.totalCarriers, density.totalCarriers === 1 ? '' : 's', label]);
    const posture = BAND_POSTURES[bandId] ?? BAND_POSTURES.balanced;
    let concentration = '';
    if (density.institutionCriticalCount > 0) {
        concentration += workbookCopy("{0} institution-critical responsibility{1} currently mapped. ", locale, [density.institutionCriticalCount, density.institutionCriticalCount === 1 ? ' is' : 'ies are']);
    }
    if (density.unsuccessedInstitutionCriticalCount > 0) {
        concentration += workbookCopy("{0} of these carry no identified successor. ", locale, [density.unsuccessedInstitutionCriticalCount]);
    }
    if (density.loadBearingCount > 0) {
        concentration += workbookCopy("{0} load-bearing role{1} {2} also mapped", locale, [density.loadBearingCount, density.loadBearingCount === 1 ? '' : 's', density.loadBearingCount === 1 ? 'is' : 'are']);
        if (density.unsuccessedLoadBearingCount > 0) {
            concentration += workbookCopy("; {0} without successor.", locale, [density.unsuccessedLoadBearingCount]);
        }
        else {
            concentration += '.';
        }
    }
    if (concentration.length === 0) {
        concentration = workbookCopy("No load-bearing or institution-critical concentrations have been recorded.", locale, []);
    }
    return { density: densitySentence, posture: workbookProductText(posture, locale), concentration: concentration.trim() };
}
export function buildLandscapeNarrative(result: ContinuityLandscapeResult, locale: string = "en-CA"): ModuleNarrative {
    return {
        opening: workbookProductText(result.preview, locale),
        body: workbookCopy("The continuity landscape is read across five axes \u2014 stewardship density, successor readiness, governance coherence, operational surface, and dependency concentration. Overall posture is {0}.", locale, [humanize(result.overallPosture)]),
        signalsHeading: workbookCopy("Landscape signals", locale, []),
    };
}
export function buildLineageNarrative(result: ContinuityLineageResult, locale: string = "en-CA"): ModuleNarrative {
    const s = result.survivability;
    return {
        opening: workbookProductText(result.preview, locale),
        body: workbookCopy("Of {0} mapped precedent{1}, {2} remain living in current practice, {3} are observed, {4} are fading, and {5} are lapsed. Aggregate interpretation drift across governance domains is {6}.", locale, [s.total, s.total === 1 ? '' : 's', s.living, s.observed, s.fading, s.lapsed, result.aggregateInterpretationDrift.toFixed(2)]),
        signalsHeading: workbookCopy("Lineage signals", locale, []),
    };
}
export function buildBreakpointNarrative(result: ContinuityBreakpointResult, locale: string = "en-CA"): ModuleNarrative {
    return {
        opening: locale === 'fr-CA' && result.breakpoints.length > 0
            ? `Le point de rupture le plus exposé se situe à ${result.breakpoints[0].subject}; ${workbookProductText(result.breakpoints[0].posture, locale)} ${workbookProductText(result.onboarding.reading, locale)}`
            : workbookProductText(result.preview, locale),
        body: workbookCopy("Onboarding fragility and reconstruction burden read together: {0} role{1} critical onboarding fragility, and aggregate reconstruction burden across breakpoints stands at {2}.", locale, [result.onboarding.criticalCount, result.onboarding.criticalCount === 1 ? ' has' : 's have', result.reconstructionAggregate.meanScore.toFixed(2)]),
        signalsHeading: workbookCopy("Breakpoint signals", locale, []),
    };
}
export function buildModernizationNarrative(result: ModernizationAlignmentResult, locale: string = "en-CA"): ModuleNarrative {
    const erodingCount = result.modernizationMatrix.filter((c) => c.posture === 'continuity_eroding').length;
    const safeCount = result.modernizationMatrix.filter((c) => c.posture === 'continuity_safe').length;
    return {
        opening: workbookProductText(result.preview, locale),
        body: workbookCopy("Across {0} modernization initiative{1}, {2} are continuity-safe and {3} are continuity-eroding. {4} compound modernization\u2013governance gap{5} {6} recorded.", locale, [result.modernizationMatrix.length, result.modernizationMatrix.length === 1 ? '' : 's', safeCount, erodingCount, result.continuityGaps.length, result.continuityGaps.length === 1 ? '' : 's', result.continuityGaps.length === 1 ? 'is' : 'are']),
        signalsHeading: workbookCopy("Modernization signals", locale, []),
    };
}
export function buildRoadmapNarrative(result: TransformationRoadmapResult, locale: string = "en-CA"): ModuleNarrative {
    const top = result.stabilization.find((m) => m.priority === 1);
    return {
        opening: workbookProductText(result.preview, locale),
        body: workbookCopy("{0} stabilization move{1} {2} sequenced; {3} redistribution target{4} cross carriers, processes, and lineage. {5}", locale, [result.stabilization.length, result.stabilization.length === 1 ? '' : 's', result.stabilization.length === 1 ? 'is' : 'are', result.redistribution.targets.length, result.redistribution.targets.length === 1 ? '' : 's', top ? workbookCopy("First move: {0}", locale, [top.summary]) : workbookCopy("No stabilization moves required at this time.", locale, [])]),
        signalsHeading: workbookCopy("Roadmap signals", locale, []),
    };
}
export function buildSynthesisNarrative(result: WorkbookSynthesisResult, locale: string = "en-CA"): ModuleNarrative {
    return {
        opening: workbookProductText(result.profile.reading, locale),
        body: workbookCopy("Composite continuity posture is {0} (index {1}). Stewardship facet {2}, governance {3}, breakpoint {4}, modernization {5}, lineage {6}.", locale, [humanize(result.profile.posture), result.profile.compositeIndex.toFixed(2), result.profile.facets.stewardship.toFixed(2), result.profile.facets.governance.toFixed(2), result.profile.facets.breakpoint.toFixed(2), result.profile.facets.modernization.toFixed(2), result.profile.facets.lineage.toFixed(2)]),
        signalsHeading: workbookCopy("Cross-module signals", locale, []),
    };
}
export function buildStewardshipRedistributionNarrative(result: StewardshipRedistributionResult, locale: string = "en-CA"): ModuleNarrative {
    const targetCount = result.plan.targets.length;
    return {
        opening: workbookProductText(result.preview, locale),
        body: workbookCopy("{0} redistribution target{1} identified across carriers, processes, and lineage entries. Reciprocity terms {2}.", locale, [targetCount, targetCount === 1 ? '' : 's', result.signals.some((s) => s.category === 'broadening_ready') ? workbookCopy("are ratified", locale, []) : workbookCopy("remain to be ratified before redistribution begins", locale, [])]),
        signalsHeading: workbookCopy("Redistribution signals", locale, []),
    };
}
export function buildGovernanceRecoveryNarrative(result: GovernanceRecoveryResult, locale: string = "en-CA"): ModuleNarrative {
    const precedentCount = result.lineage.precedents.length;
    const livingShare = result.lineage.survivability.livingShare;
    return {
        opening: workbookProductText(result.preview, locale),
        body: workbookCopy("{0} precedent{1} read across the institution's lineage surface; living-lineage share is {2}. Governance ratification {3}.", locale, [precedentCount, precedentCount === 1 ? '' : 's', livingShare.toFixed(2), result.signals.some((s) => s.category === 'governance_ratification_pending') ? workbookCopy("remains pending", locale, []) : workbookCopy("is committed", locale, [])]),
        signalsHeading: workbookCopy("Recovery signals", locale, []),
    };
}
function humanize(s: string): string {
    return s.replace(/_/g, ' ');
}
