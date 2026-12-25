/**
 * The appendix register of an agreement edition (REP-19): which appendix governs each bargaining group, and the dated option and
 * cohort decisions that moved a group, or one cohort of it, to another appendix.
 *
 * The register is part of the immutable, reviewed rule definition. A rule set states the appendices it encodes and lists the groups
 * it governs; both must agree with the register on every day the rule set is in force. A decision that moves a group therefore ends
 * the old appendix's rules for that group on its date and starts the new appendix's on the same day, and the group list alone, which
 * is also what the database's case-decision guard reads, already selects the right rule.
 */
import type { AppendixDecision, CalendarDay, RuleSet } from './types';

export type AppendixRegister = Pick<RuleSet, 'appendixRefs' | 'appendixGroups' | 'appendixDecisions'>;

export interface AppendixPlacement {
  appendixRef: string;
  /** The dated decision that placed the group there; null: the agreement's own mapping. */
  decision: AppendixDecision | null;
}

const latest = (decisions: AppendixDecision[], day: CalendarDay): AppendixDecision | null =>
  decisions.filter((d) => d.effectiveFrom <= day).sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0] ?? null;

/**
 * The appendix that governs a recorded reference (a bargaining group, or a cohort of one) on a day; null: the register does not map
 * it. A cohort's own latest decision governs it; before the first one it follows its bargaining group.
 */
export function appendixOn(register: AppendixRegister, reference: string, day: CalendarDay): AppendixPlacement | null {
  const decisions = register.appendixDecisions ?? [];
  const own = decisions.filter((d) => d.kind === 'cohort' && d.cohort === reference);
  if (own.length > 0) {
    const decided = latest(own, day);
    return decided ? { appendixRef: decided.appendixRef, decision: decided } : appendixOn(register, own[0].bargainingGroup, day);
  }
  const option = latest(decisions.filter((d) => d.kind === 'option' && d.bargainingGroup === reference), day);
  if (option) return { appendixRef: option.appendixRef, decision: option };
  const base = register.appendixGroups?.find((a) => a.bargainingGroups.includes(reference));
  return base ? { appendixRef: base.appendixRef, decision: null } : null;
}

/** Every reference a case may record under the register: the groups, then the cohorts. */
export function registeredReferences(register: AppendixRegister): string[] {
  return [
    ...new Set([
      ...(register.appendixGroups ?? []).flatMap((a) => a.bargainingGroups),
      ...(register.appendixDecisions ?? []).flatMap((d) => (d.cohort ? [d.cohort] : [])),
    ]),
  ];
}

const repeated = (values: string[]) => [...new Set(values.filter((v, i) => values.indexOf(v) !== i))];

/** What is wrong with a register on its own. Empty: it is well formed, or the definition carries none. */
export function registerProblems(d: AppendixRegister & { agreementEdition?: unknown }): string[] {
  if (!d.appendixGroups) {
    return d.appendixRefs || d.appendixDecisions ? ['appendix references and decisions need the appendix register of the agreement edition'] : [];
  }
  const problems: string[] = [];
  const appendices = d.appendixGroups.map((a) => a.appendixRef);
  const groups = d.appendixGroups.flatMap((a) => a.bargainingGroups);
  if (!d.agreementEdition) problems.push('an appendix register names the agreement edition it belongs to');
  if (!d.appendixRefs) problems.push('a rule set with an appendix register states which appendices it encodes');
  for (const ref of repeated(appendices)) problems.push(`appendix "${ref}" is listed twice`);
  for (const group of repeated(groups)) problems.push(`bargaining group "${group}" is mapped to more than one appendix; a later move is a dated decision`);
  for (const ref of d.appendixRefs ?? []) if (!appendices.includes(ref)) problems.push(`the register has no appendix "${ref}"`);
  const seen = new Set<string>();
  const cohortGroup = new Map<string, string>();
  for (const decision of d.appendixDecisions ?? []) {
    if (!groups.includes(decision.bargainingGroup)) problems.push(`a decision names bargaining group "${decision.bargainingGroup}", which the register does not map`);
    if (!appendices.includes(decision.appendixRef)) problems.push(`a decision names appendix "${decision.appendixRef}", which the register does not have`);
    if (decision.kind === 'cohort') {
      if (!decision.cohort) problems.push('a cohort decision names its cohort');
      else {
        if (groups.includes(decision.cohort)) problems.push(`cohort "${decision.cohort}" has the name of a bargaining group`);
        if ((cohortGroup.get(decision.cohort) ?? decision.bargainingGroup) !== decision.bargainingGroup) problems.push(`cohort "${decision.cohort}" belongs to more than one bargaining group`);
        cohortGroup.set(decision.cohort, decision.bargainingGroup);
      }
    } else if (decision.cohort) problems.push('an option decision covers the whole bargaining group; record a cohort decision for a cohort');
    const subject = JSON.stringify([decision.kind, decision.cohort ?? decision.bargainingGroup, decision.effectiveFrom]);
    if (seen.has(subject)) problems.push(`two decisions for "${decision.cohort ?? decision.bargainingGroup}" take effect on ${decision.effectiveFrom}`);
    seen.add(subject);
  }
  return problems;
}

/** Where a rule set's group list and dates disagree with its register. Read only for a register without problems of its own. */
export function applicabilityProblems(
  register: AppendixRegister,
  bargainingGroups: string[] | '*',
  effectiveFrom: CalendarDay,
  effectiveTo: CalendarDay | null,
): string[] {
  if (!register.appendixGroups || !register.appendixRefs) return [];
  if (bargainingGroups === '*') return ['a rule set with an appendix register lists the bargaining groups it governs'];
  // Placement changes only on a decision's own date, so the first day and those dates cover the whole period.
  const days = [effectiveFrom, ...(register.appendixDecisions ?? []).map((d) => d.effectiveFrom).filter((d) => d > effectiveFrom && (effectiveTo === null || d < effectiveTo)).sort()];
  const problems: string[] = [];
  for (const group of bargainingGroups) {
    for (const day of days) {
      const placed = appendixOn(register, group, day);
      if (placed && register.appendixRefs.includes(placed.appendixRef)) continue;
      problems.push(placed
        ? `"${group}" is governed by "${placed.appendixRef}" from ${day}, which this rule set does not encode; end this rule set that day for the group`
        : `the appendix register does not map "${group}"`);
      break;
    }
  }
  return problems;
}
