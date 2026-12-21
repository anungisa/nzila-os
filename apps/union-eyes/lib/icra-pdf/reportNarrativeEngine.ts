import { icraCopy } from './report-copy';
/**
 * ARTIFACT TYPE: Narrative Engine
 * DOCTRINE_VERSION: 1.0.0
 * CHANGE CLASS: Commercial
 *
 * Leadership Briefing Report — Report Narrative Engine
 *
 * The heart of the PDF system.
 *
 * This engine synthesizes institutional prose from dimension scores, signals,
 * burden index, and persona context. Output must feel authored, not assembled.
 *
 * Principles:
 * - No LLM. Fully deterministic. Every paragraph traces to scores.
 * - Prose varies genuinely because institutional situations differ genuinely.
 * - Tone: calm, observational, institutionally serious. Never alarming.
 * - Language: OCI doctrine vocabulary. No tech-company, no consulting boilerplate.
 * - Persona adaptation: subtle word-level, not structural. Doctrine is consistent.
 */
import type { ContinuityBurdenIndex, ContinuityInsight, ContinuitySignal, DimensionId, DimensionScore, ExecutivePersonaId, MaturityBand, MaturityBandId, StewardshipSignal, } from '../icra/types';
// ─────────────────────────────────────────────────────────────────────────────
// Score helpers
// ─────────────────────────────────────────────────────────────────────────────
function dim(scores: DimensionScore[], id: DimensionId): number {
    return scores.find((d) => d.dimension === id)?.score ?? 50;
}
type Band = 1 | 2 | 3 | 4 | 5;
function scoreBand(score: number): Band {
    if (score < 30)
        return 1;
    if (score < 50)
        return 2;
    if (score < 65)
        return 3;
    if (score < 80)
        return 4;
    return 5;
}
/** Pick from a pool deterministically using a score as index seed */
function pick<T>(pool: T[], seed: number): T {
    return pool[Math.abs(Math.floor(seed)) % pool.length];
}
/** Observed-signal label list (only observed ones) */
function observedSignals(signals: ContinuitySignal[]): string[] {
    return signals.filter((s) => s.observed).map((s) => s.label);
}
// ─────────────────────────────────────────────────────────────────────────────
// Persona vocabulary adaptation
// ─────────────────────────────────────────────────────────────────────────────
const PERSONA_INSTITUTION: Record<ExecutivePersonaId | '__default', string> = {
    union_leadership: 'local',
    healthcare_ops: 'organization',
    governance_board: 'organization',
    federated_org: 'federation',
    executive_director: 'organization',
    cio_coo: 'organization',
    __default: 'institution',
};
const PERSONA_LEADERSHIP: Record<ExecutivePersonaId | '__default', string> = {
    union_leadership: 'officer body',
    healthcare_ops: 'leadership team',
    governance_board: 'board',
    federated_org: 'national leadership',
    executive_director: 'leadership',
    cio_coo: 'executive team',
    __default: 'leadership',
};
const PERSONA_CONTINUITY_HOLDER: Record<ExecutivePersonaId | '__default', string> = {
    union_leadership: 'stewards, officers, and grievance coordinators',
    healthcare_ops: 'care coordinators, unit leads, and clinical administrators',
    governance_board: 'committee chairs, executive directors, and governance administrators',
    federated_org: 'local representatives, regional coordinators, and national officers',
    executive_director: 'coordinators, program leads, and administrative staff',
    cio_coo: 'technical leads, system administrators, and operations coordinators',
    __default: 'coordinators, administrators, and operational stewards',
};
function institution(p?: ExecutivePersonaId): string {
    return PERSONA_INSTITUTION[p ?? '__default'];
}
function leadership(p?: ExecutivePersonaId): string {
    return PERSONA_LEADERSHIP[p ?? '__default'];
}
function continuityHolders(p?: ExecutivePersonaId): string {
    return PERSONA_CONTINUITY_HOLDER[p ?? '__default'];
}
// ─────────────────────────────────────────────────────────────────────────────
// PART 1 — Executive Summary
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Generates the executive summary: 3–4 paragraphs that frame the assessment,
 * synthesize the continuity posture, surface the primary tension, and orient
 * the reader toward what this brief contains.
 */
export function generateExecutiveSummary(band: MaturityBand, composite: number, dimensions: DimensionScore[], insights: ContinuityInsight[], burden?: ContinuityBurdenIndex, persona?: ExecutivePersonaId, locale: string = "en-CA"): string[] {
    const inst = institution(persona);
    const lead = leadership(persona);
    const icScore = dim(dimensions, 'institutional_continuity');
    const opMemScore = dim(dimensions, 'operational_memory');
    const govFragScore = dim(dimensions, 'governance_fragility');
    const trScore = dim(dimensions, 'transition_readiness');
    const bandId = band.id as MaturityBandId;
    const burdenScore = burden?.score ?? 50;
    // ── Paragraph 1: Opening framing ──────────────────────────────────────────
    const openings: Record<MaturityBandId, string> = {
        personality_dependent: icraCopy("8", locale, [inst]),
        fragmented_coordination: icraCopy("9", locale, [inst]),
        structured_governance: icraCopy("10", locale, []),
        continuity_aware: icraCopy("11", locale, [lead, inst]),
        continuity_intelligence: icraCopy("12", locale, [inst]),
    };
    const p1 = openings[bandId];
    // ── Paragraph 2: Continuity posture synthesis ─────────────────────────────
    const continuityScore = dim(dimensions, 'institutional_continuity');
    const compositeLabel = composite < 35 ? 'early-stage' : composite < 55 ? 'developing' : composite < 70 ? 'structured' : 'mature';
    const p2_high_burden = icraCopy("13", locale, [composite, compositeLabel, burdenScore, burdenScore >= 65 ? 'substantial' : 'meaningful', inst, governance(govFragScore, inst, locale), burdenScore >= 65 ? icraCopy("14", locale, []) : icraCopy("15", locale, [])]);
    const p2_low_burden = icraCopy("16", locale, [composite, compositeLabel, burdenScore, burdenScore < 30 ? 'a well-distributed' : icraCopy("17", locale, []), inst, governance(govFragScore, inst, locale), icScore >= 65 ? icraCopy("18", locale, []) : icraCopy("19", locale, [])]);
    const p2 = burdenScore >= 45 ? p2_high_burden : p2_low_burden;
    // ── Paragraph 3: Primary tension ──────────────────────────────────────────
    const materialInsights = insights.filter((i) => i.severity === 'material');
    const notableInsights = insights.filter((i) => i.severity === 'notable');
    const topInsight = materialInsights[0] ?? notableInsights[0];
    let p3: string;
    if (topInsight) {
        const insightBody = topInsight.body;
        const insightCat = topInsight.category;
        const catContext: Record<string, string> = {
            modernization_continuity_gap: icraCopy("20", locale, []),
            invisible_labour: icraCopy("21", locale, []),
            governance_drift: icraCopy("22", locale, []),
            reconstruction_burden: icraCopy("23", locale, []),
            institutional_forgetting: icraCopy("24", locale, []),
        };
        p3 = `${insightBody} ${catContext[insightCat] ?? ''}`.trim();
    }
    else if (opMemScore < 45) {
        p3 = icraCopy("26", locale, [inst]);
    }
    else if (trScore < 40) {
        p3 = icraCopy("27", locale, [inst]);
    }
    else {
        p3 = icraCopy("28", locale, [inst, continuityScore < 55 ? icraCopy("29", locale, []) : icraCopy("30", locale, [])]);
    }
    // ── Paragraph 4: Brief orientation ───────────────────────────────────────
    const p4Variants = [
        icraCopy("31", locale, [inst, lead]),
        icraCopy("32", locale, [lead, inst]),
        icraCopy("33", locale, [inst]),
    ];
    const p4 = pick(p4Variants, composite + (opMemScore ?? 0));
    return [p1, p2, p3, p4];
}
function governance(govFragScore: number, inst: string, locale: string = "en-CA"): string {
    if (govFragScore < 35)
        return icraCopy("34", locale, [inst]);
    if (govFragScore < 55)
        return icraCopy("35", locale, [inst]);
    return icraCopy("36", locale, [inst]);
}
// ─────────────────────────────────────────────────────────────────────────────
// PART 2 — Governance Entropy Analysis
// ─────────────────────────────────────────────────────────────────────────────
export function generateGovernanceEntropyAnalysis(dimensions: DimensionScore[], insights: ContinuityInsight[], signals: ContinuitySignal[], persona?: ExecutivePersonaId, locale: string = "en-CA"): string[] {
    const inst = institution(persona);
    const lead = leadership(persona);
    const govFragScore = dim(dimensions, 'governance_fragility');
    const icScore = dim(dimensions, 'institutional_continuity');
    const trustDebtScore = dim(dimensions, 'trust_debt');
    const govBand = scoreBand(govFragScore);
    const driftInsight = insights.find((i) => i.category === 'governance_drift');
    const observedSigs = observedSignals(signals);
    // ── Paragraph 1: Entropy framing ──────────────────────────────────────────
    const entropyFramings: Partial<Record<Band, string>> = {
        1: icraCopy("37", locale, [inst]),
        2: icraCopy("38", locale, [inst]),
        3: icraCopy("39", locale, [inst]),
        4: icraCopy("40", locale, [inst, inst]),
        5: icraCopy("41", locale, [inst, lead, inst]),
    };
    const p1 = entropyFramings[govBand] ?? entropyFramings[3]!;
    // ── Paragraph 2: Drift patterns ───────────────────────────────────────────
    const driftPatterns: Partial<Record<Band, string>> = {
        1: icraCopy("42", locale, [driftInsight ? driftInsight.body : icraCopy("43", locale, []), inst]),
        2: icraCopy("44", locale, [icScore < 45 ? icraCopy("45", locale, []) : icraCopy("46", locale, [])]),
        3: `${trustDebtScore < 55 ? icraCopy("48", locale, [inst]) : icraCopy("49", locale, [])}`,
        4: icraCopy("50", locale, []),
        5: icraCopy("51", locale, [inst]),
    };
    const p2 = driftPatterns[govBand] ?? driftPatterns[3]!;
    // ── Paragraph 3: Operational implications ─────────────────────────────────
    const implications: Partial<Record<Band, string>> = {
        1: icraCopy("52", locale, []),
        2: icraCopy("53", locale, []),
        3: icraCopy("54", locale, [inst]),
        4: icraCopy("55", locale, [inst]),
        5: icraCopy("56", locale, [inst, inst]),
    };
    const p3 = implications[govBand] ?? implications[3]!;
    const paras = [p1, p2, p3];
    if (observedSigs.length > 0 && govBand <= 3) {
        paras.push(icraCopy("57", locale, [observedSigs.slice(0, 3).join('; '), lead, inst]));
    }
    return paras;
}
// ─────────────────────────────────────────────────────────────────────────────
// PART 3 — Institutional Memory & Continuity Holders
// ─────────────────────────────────────────────────────────────────────────────
export function generateMemoryHoldersAnalysis(dimensions: DimensionScore[], signals: ContinuitySignal[], stewardshipSignals: StewardshipSignal[], burden?: ContinuityBurdenIndex, persona?: ExecutivePersonaId, locale: string = "en-CA"): string[] {
    const inst = institution(persona);
    const lead = leadership(persona);
    const holders = continuityHolders(persona);
    const opMemScore = dim(dimensions, 'operational_memory');
    const trScore = dim(dimensions, 'transition_readiness');
    const burdenScore = burden?.score ?? 50;
    const elevatedSignals = stewardshipSignals.filter((s) => s.severity === 'elevated');
    const memBand = scoreBand(opMemScore);
    // ── Paragraph 1: Memory concentration ─────────────────────────────────────
    const concentrationFramings: Partial<Record<Band, string>> = {
        1: icraCopy("58", locale, [inst, inst, inst]),
        2: icraCopy("59", locale, [inst, inst]),
        3: icraCopy("60", locale, [inst]),
        4: icraCopy("61", locale, [inst]),
        5: icraCopy("62", locale, [inst, inst]),
    };
    const p1 = concentrationFramings[memBand] ?? concentrationFramings[3]!;
    // ── Paragraph 2: The soul layer — burden and dignity ─────────────────────
    let p2: string;
    if (burdenScore >= 65) {
        p2 = icraCopy("63", locale, [inst, inst, burdenScore]);
    }
    else if (burdenScore >= 40) {
        p2 = icraCopy("64", locale, [burdenScore, lead, inst]);
    }
    else {
        p2 = icraCopy("65", locale, [burdenScore, holders]);
    }
    // ── Paragraph 3: Transition fragility ─────────────────────────────────────
    const trBand = scoreBand(trScore);
    const transitionAnalysis: Partial<Record<Band, string>> = {
        1: icraCopy("66", locale, [inst, trScore]),
        2: icraCopy("67", locale, [trScore, inst]),
        3: icraCopy("68", locale, [trScore, inst]),
        4: icraCopy("69", locale, [trScore, inst]),
        5: icraCopy("70", locale, [trScore, inst]),
    };
    const p3 = transitionAnalysis[trBand] ?? transitionAnalysis[3]!;
    const paras = [p1, p2, p3];
    if (elevatedSignals.length > 0) {
        const sigLabels = elevatedSignals.map((s) => s.label).join('; ');
        paras.push(icraCopy("71", locale, [sigLabels, inst]));
    }
    return paras;
}
// ─────────────────────────────────────────────────────────────────────────────
// PART 4 — Modernization & Continuity Review
// ─────────────────────────────────────────────────────────────────────────────
export function generateModernizationReview(dimensions: DimensionScore[], insights: ContinuityInsight[], persona?: ExecutivePersonaId, locale: string = "en-CA"): string[] {
    const inst = institution(persona);
    const lead = leadership(persona);
    const icScore = dim(dimensions, 'institutional_continuity');
    const opMemScore = dim(dimensions, 'operational_memory');
    const trustDebtScore = dim(dimensions, 'trust_debt');
    const modernizationInsight = insights.find((i) => i.category === 'modernization_continuity_gap');
    const modernizationBand = scoreBand(icScore);
    // ── Paragraph 1: Modernization posture ────────────────────────────────────
    const modernizationPostures: Partial<Record<Band, string>> = {
        1: icraCopy("73", locale, [inst, inst]),
        2: icraCopy("74", locale, [inst]),
        3: icraCopy("75", locale, [inst]),
        4: icraCopy("76", locale, [inst, inst]),
        5: icraCopy("77", locale, [inst, lead, inst]),
    };
    const p1 = modernizationPostures[modernizationBand] ?? modernizationPostures[3]!;
    // ── Paragraph 2: Continuity risk in modernization ─────────────────────────
    let p2: string;
    if (modernizationInsight) {
        p2 = icraCopy("78", locale, [modernizationInsight.body]);
    }
    else if (opMemScore < 45) {
        p2 = icraCopy("79", locale, [inst, inst]);
    }
    else if (trustDebtScore < 50) {
        p2 = icraCopy("80", locale, [inst]);
    }
    else {
        p2 = icraCopy("81", locale, [inst, lead]);
    }
    // ── Paragraph 3: Continuity-safe path ─────────────────────────────────────
    const p3Variants = [
        icraCopy("82", locale, [lead, inst]),
        icraCopy("83", locale, [inst]),
        icraCopy("84", locale, [inst]),
    ];
    const p3 = pick(p3Variants, icScore + opMemScore);
    return [p1, p2, p3];
}
// ─────────────────────────────────────────────────────────────────────────────
// PART 5 — Recommendations
// ─────────────────────────────────────────────────────────────────────────────
export interface PdfRecommendation {
    horizon: 'immediate' | 'structural' | 'transformational';
    title: string;
    body: string;
}
export function generateRecommendations(band: MaturityBand, dimensions: DimensionScore[], burden?: ContinuityBurdenIndex, persona?: ExecutivePersonaId, locale: string = "en-CA"): PdfRecommendation[] {
    const inst = institution(persona);
    const lead = leadership(persona);
    const bandId = band.id as MaturityBandId;
    const opMemScore = dim(dimensions, 'operational_memory');
    const govFragScore = dim(dimensions, 'governance_fragility');
    const trScore = dim(dimensions, 'transition_readiness');
    const burdenScore = burden?.score ?? 50;
    const immediate: PdfRecommendation[] = [];
    const structural: PdfRecommendation[] = [];
    const transformational: PdfRecommendation[] = [];
    // ── Immediate ─────────────────────────────────────────────────────────────
    if (bandId === 'personality_dependent' || opMemScore < 35) {
        immediate.push({
            horizon: 'immediate',
            title: icraCopy("86", locale, []),
            body: icraCopy("87", locale, [inst]),
        });
    }
    if (burdenScore >= 55) {
        immediate.push({
            horizon: 'immediate',
            title: icraCopy("88", locale, []),
            body: icraCopy("89", locale, [inst, lead]),
        });
    }
    if (govFragScore < 45) {
        immediate.push({
            horizon: 'immediate',
            title: icraCopy("90", locale, []),
            body: icraCopy("91", locale, []),
        });
    }
    if (immediate.length === 0) {
        immediate.push({
            horizon: 'immediate',
            title: icraCopy("92", locale, []),
            body: icraCopy("93", locale, [lead]),
        });
    }
    // ── Structural ────────────────────────────────────────────────────────────
    if (trScore < 55) {
        structural.push({
            horizon: 'structural',
            title: icraCopy("94", locale, []),
            body: icraCopy("95", locale, [inst]),
        });
    }
    if (opMemScore < 60 || bandId === 'fragmented_coordination') {
        structural.push({
            horizon: 'structural',
            title: icraCopy("97", locale, []),
            body: icraCopy("98", locale, [inst, inst]),
        });
    }
    if (govFragScore < 60) {
        structural.push({
            horizon: 'structural',
            title: icraCopy("99", locale, []),
            body: icraCopy("100", locale, []),
        });
    }
    if (structural.length === 0) {
        structural.push({
            horizon: 'structural',
            title: icraCopy("101", locale, []),
            body: icraCopy("102", locale, [inst, lead]),
        });
    }
    // ── Transformational ──────────────────────────────────────────────────────
    const transformationalByBand: Record<MaturityBandId, PdfRecommendation> = {
        personality_dependent: {
            horizon: 'transformational',
            title: icraCopy("103", locale, []),
            body: icraCopy("104", locale, [inst]),
        },
        fragmented_coordination: {
            horizon: 'transformational',
            title: icraCopy("105", locale, []),
            body: icraCopy("106", locale, [inst, lead]),
        },
        structured_governance: {
            horizon: 'transformational',
            title: icraCopy("107", locale, []),
            body: icraCopy("108", locale, [inst, inst, inst]),
        },
        continuity_aware: {
            horizon: 'transformational',
            title: icraCopy("109", locale, []),
            body: icraCopy("110", locale, [inst, inst]),
        },
        continuity_intelligence: {
            horizon: 'transformational',
            title: icraCopy("111", locale, []),
            body: icraCopy("112", locale, [inst, inst]),
        },
    };
    transformational.push(transformationalByBand[bandId]);
    return [...immediate, ...structural, ...transformational];
}
// ─────────────────────────────────────────────────────────────────────────────
// PART 6 — Executive Reflection
// ─────────────────────────────────────────────────────────────────────────────
export function generateExecutiveReflection(band: MaturityBand, composite: number, persona?: ExecutivePersonaId, locale: string = "en-CA"): string[] {
    const inst = institution(persona);
    const bandId = band.id as MaturityBandId;
    // ── Paragraph 1: Institutional acknowledgment ─────────────────────────────
    const acknowledgments: Record<MaturityBandId, string> = {
        personality_dependent: icraCopy("113", locale, [inst]),
        fragmented_coordination: icraCopy("114", locale, [inst]),
        structured_governance: icraCopy("115", locale, []),
        continuity_aware: icraCopy("116", locale, []),
        continuity_intelligence: icraCopy("117", locale, [inst, inst]),
    };
    const p1 = acknowledgments[bandId];
    // ── Paragraph 2: Stewardship dimension ────────────────────────────────────
    const p2Variants = [
        icraCopy("118", locale, []),
        icraCopy("119", locale, []),
        icraCopy("120", locale, []),
    ];
    const p2 = pick(p2Variants, composite);
    // ── Paragraph 3: Closing commitment ───────────────────────────────────────
    //
    // The final line — "Technology should help institutions remember their
    // obligations to people." — is rendered separately by the template, as a
    // standalone italic line at the foot of the closing page. It must not be
    // duplicated here. Let p3 hand the reader gently toward it.
    const p3 = icraCopy("121", locale, []);
    return [p1, p2, p3];
}
// ─────────────────────────────────────────────────────────────────────────────
// Phase 8 — Stabilization Movement appendix builders
//
// These builders read the executive stabilization model output and produce
// short, observational paragraphs for the optional Stabilization Movement
// appendix in the Leadership Briefing Report PDF. They are facilitated-edition
// only: the appendix is gated on the presence of an ExecutiveStabilizationResult
// being supplied to the data mapper.
//
// Tone discipline matches the rest of this engine: calm, observational, no
// forbidden vocabulary, no blame framing. Output is fully deterministic and
// traces back to the engine bands and counts.
// ─────────────────────────────────────────────────────────────────────────────
import type { ExecutiveDomainBand, ExecutiveDomainId, ExecutiveStabilizationResult, } from '../workbook/engines/executive/executiveStabilizationModel';
export interface StabilizationAppendixParagraph {
    readonly heading: string;
    readonly body: string;
}
function bandFor(result: ExecutiveStabilizationResult, domain: ExecutiveDomainId): ExecutiveDomainBand {
    return result.domains.find((d) => d.domain === domain)?.band ?? 'not_yet_readable';
}
function describeBand(band: ExecutiveDomainBand, locale: string = "en-CA"): string {
    switch (band) {
        case 'not_yet_readable':
            return icraCopy("123", locale, []);
        case 'holding':
            return icraCopy("124", locale, []);
        case 'stabilizing':
            return icraCopy("125", locale, []);
        case 'regressing':
            return icraCopy("126", locale, []);
    }
}
export function buildStabilizationMovementNarrative(result: ExecutiveStabilizationResult, locale: string = "en-CA"): StabilizationAppendixParagraph {
    const composite = result.compositeBand;
    const body = icraCopy("127", locale, [describeBand(composite, locale)]) + icraCopy("128", locale, []);
    return { heading: icraCopy("129", locale, []), body };
}
export function buildContinuityDebtReductionNarrative(result: ExecutiveStabilizationResult, locale: string = "en-CA"): StabilizationAppendixParagraph {
    const band = bandFor(result, 'intervention_ledger_health');
    const body = icraCopy("131", locale, [describeBand(band, locale)]) + icraCopy("132", locale, []);
    return { heading: icraCopy("133", locale, []), body };
}
export function buildGovernanceRecoveryTrajectoryNarrative(result: ExecutiveStabilizationResult, locale: string = "en-CA"): StabilizationAppendixParagraph {
    const band = bandFor(result, 'governance_recovery');
    const body = icraCopy("134", locale, [describeBand(band, locale)]) + icraCopy("135", locale, []);
    return { heading: icraCopy("136", locale, []), body };
}
export function buildOnboardingSurvivabilityNarrative(result: ExecutiveStabilizationResult, locale: string = "en-CA"): StabilizationAppendixParagraph {
    const band = bandFor(result, 'onboarding_survivability');
    const body = icraCopy("138", locale, [describeBand(band, locale)]) + icraCopy("139", locale, []);
    return { heading: icraCopy("140", locale, []), body };
}
export function buildStewardshipRedistributionEvolutionNarrative(result: ExecutiveStabilizationResult, locale: string = "en-CA"): StabilizationAppendixParagraph {
    const band = bandFor(result, 'stewardship_redistribution');
    const body = icraCopy("142", locale, [describeBand(band, locale)]) + icraCopy("143", locale, []);
    return { heading: icraCopy("144", locale, []), body };
}
