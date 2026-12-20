/**
 * CE-05/06 — hypothetical operational dependency projection, not a score,
 * survival probability, observed exercise result or institutional authorization.
 * Structural inputs only; the runtime must establish scope, consent and provenance.
 */
import { createHash } from 'node:crypto';

export const OPERATIONAL_DEPENDENCY_VERSION = '1.0.0';

export type DependencyKind = 'service' | 'role' | 'authority' | 'records' | 'technology' | 'finance' | 'supplier' | 'obligation' | 'communications';
export type Availability = 'available' | 'unavailable' | 'unknown';

export interface DependencyResource {
  readonly id: string;
  readonly kind: DependencyKind;
  readonly baseline: Availability;
  readonly complete: boolean;
  /** All groups are required; at least one alternative within each group. */
  readonly requires: readonly (readonly string[])[];
}

export interface OperationalDependencyMap {
  readonly institutionId: string;
  readonly workbookId: string;
  readonly nodes: readonly DependencyResource[];
}

export interface DisruptionScenario {
  readonly mapHash: string;
  readonly unavailable: readonly string[];
}

export interface ProjectedService {
  readonly id: string;
  readonly availability: Availability;
}

export type OperationalDisruptionProjection =
  | { readonly status: 'invalid'; readonly reason: 'invalid_map' | 'invalid_scenario' | 'map_mismatch' | 'circular_dependency'; readonly observed: false }
  | { readonly status: 'hypothetical'; readonly mapHash: string; readonly scenarioHash: string; readonly observed: false;
      readonly services: readonly ProjectedService[] };

const KINDS: readonly DependencyKind[] = ['service', 'role', 'authority', 'records', 'technology', 'finance', 'supplier', 'obligation', 'communications'];
const STATES: readonly Availability[] = ['available', 'unavailable', 'unknown'];
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function isId(value: unknown): value is string {
  return typeof value === 'string' && idPattern.test(value);
}
function exactKeys(value: unknown, keys: readonly string[]): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}
function digest(parts: readonly unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
function lexical(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Fixed-field encoding of the exact map, including declaration order. Not an authorization proof. */
export function hashOperationalDependencyMap(map: OperationalDependencyMap): string {
  return digest([OPERATIONAL_DEPENDENCY_VERSION, 'map', map.institutionId, map.workbookId,
    map.nodes.map((node) => [node.id, node.kind, node.baseline, node.complete, node.requires])]);
}

function refuse(reason: Extract<OperationalDisruptionProjection, { status: 'invalid' }>['reason']): Extract<OperationalDisruptionProjection,{status:'invalid'}> {
  return Object.freeze({ status: 'invalid', reason, observed: false });
}

function and(left: Availability, right: Availability): Availability {
  if (left === 'unavailable' || right === 'unavailable') return 'unavailable';
  return left === 'available' && right === 'available' ? 'available' : 'unknown';
}
function or(left: Availability, right: Availability): Availability {
  if (left === 'available' || right === 'available') return 'available';
  return left === 'unavailable' && right === 'unavailable' ? 'unavailable' : 'unknown';
}

export type OperationalResourceProjection =
  | Extract<OperationalDisruptionProjection,{status:'invalid'}>
  | (Extract<OperationalDisruptionProjection,{status:'hypothetical'}> & {readonly resources:readonly ProjectedService[]});

/** Same validated dependency evaluation, with resource-level results for recovery planning. */
export function projectOperationalResources(
  map: OperationalDependencyMap,
  scenario: DisruptionScenario,
): OperationalResourceProjection {
  if (!exactKeys(map, ['institutionId', 'workbookId', 'nodes']) ||
      !isId(map.institutionId) || !isId(map.workbookId) ||
      !Array.isArray(map.nodes) || map.nodes.length === 0 || map.nodes.length > 500) {
    return refuse('invalid_map');
  }

  const byId = new Map<string, DependencyResource>();
  let edgeCount = 0;
  for (const node of map.nodes as readonly DependencyResource[]) {
    if (!exactKeys(node, ['id', 'kind', 'baseline', 'complete', 'requires']) ||
        !isId(node.id) || byId.has(node.id) || !KINDS.includes(node.kind) ||
        !STATES.includes(node.baseline) || typeof node.complete !== 'boolean' ||
        !Array.isArray(node.requires) || node.requires.length > 100) return refuse('invalid_map');
    const seenGroups = new Set<string>();
    for (const group of node.requires as readonly (readonly string[])[]) {
      if (!Array.isArray(group) || group.length === 0 || group.length > 100 ||
          ![...group].every(isId) || new Set(group).size !== group.length) return refuse('invalid_map');
      edgeCount += group.length;
      if (edgeCount > 20_000) return refuse('invalid_map');
      const key = JSON.stringify([...group].sort(lexical));
      if (seenGroups.has(key)) return refuse('invalid_map');
      seenGroups.add(key);
    }
    byId.set(node.id, node);
  }
  if (![...byId.values()].some((node) => node.kind === 'service')) return refuse('invalid_map');
  for (const node of byId.values()) {
    for (const group of node.requires) {
      if (group.some((id) => !byId.has(id))) return refuse('invalid_map');
    }
  }

  if (!exactKeys(scenario, ['mapHash', 'unavailable']) ||
      typeof scenario.mapHash !== 'string' || !/^[a-f0-9]{64}$/.test(scenario.mapHash) ||
      !Array.isArray(scenario.unavailable) || scenario.unavailable.length > byId.size || ![...scenario.unavailable].every(isId) ||
      new Set(scenario.unavailable).size !== scenario.unavailable.length ||
      scenario.unavailable.some((id) => !byId.has(id))) return refuse('invalid_scenario');

  const mapHash = hashOperationalDependencyMap(map);
  if (scenario.mapHash !== mapHash) return refuse('map_mismatch');
  const failed = new Set(scenario.unavailable);
  const visiting = new Set<string>();
  const resolved = new Map<string, Availability>();
  let circular = false;

  function evaluate(id: string): Availability {
    const existing = resolved.get(id);
    if (existing !== undefined) return existing;
    if (visiting.has(id)) {
      circular = true;
      return 'unknown';
    }
    visiting.add(id);
    const node = byId.get(id)!;
    let state = failed.has(id) ? 'unavailable' as Availability : node.baseline;
    if (!node.complete) state = and(state, 'unknown');
    // Traverse every declared edge, even if an earlier dependency already failed.
    for (const group of node.requires) {
      let alternative: Availability = 'unavailable';
      for (const dependency of group) alternative = or(alternative, evaluate(dependency));
      state = and(state, alternative);
    }
    visiting.delete(id);
    resolved.set(id, state);
    return state;
  }

  for (const id of byId.keys()) evaluate(id);
  if (circular) return refuse('circular_dependency');

  const services = [...byId.values()].filter((node) => node.kind === 'service')
    .sort((a, b) => lexical(a.id, b.id))
    .map((node) => Object.freeze({ id: node.id, availability: resolved.get(node.id)! }));

  return Object.freeze({
    status: 'hypothetical', mapHash,
    scenarioHash: digest([OPERATIONAL_DEPENDENCY_VERSION, 'scenario', mapHash, [...failed].sort(lexical)]),
    observed: false, services: Object.freeze(services),
    resources: Object.freeze([...resolved.entries()].sort(([a],[b])=>lexical(a,b)).map(([id,availability])=>Object.freeze({id,availability}))),
  });
}

/** Preserve the original service-only projection contract and scenario digest. */
export function projectOperationalDisruption(map:OperationalDependencyMap,scenario:DisruptionScenario):OperationalDisruptionProjection {
  const p=projectOperationalResources(map,scenario);
  if(p.status==='invalid')return p;
  return Object.freeze({status:p.status,mapHash:p.mapHash,scenarioHash:p.scenarioHash,observed:p.observed,services:p.services});
}
