import { describe, expect, it } from 'vitest';
import {
  hashOperationalDependencyMap, projectOperationalDisruption,
  type OperationalDependencyMap, type DependencyResource, type DisruptionScenario,
} from '../operationalDependencyExercise';

function node(id: string, kind: DependencyResource['kind'], groups: readonly (readonly string[])[] = [], baseline: DependencyResource['baseline'] = 'available', complete = true): DependencyResource {
  return { id, kind, baseline, complete, requires: groups };
}

const map: OperationalDependencyMap = {
  institutionId: 'org-a', workbookId: 'workbook-a',
  nodes: [
    node('bank', 'finance'),
    node('bank-api', 'technology', [['bank']]),
    node('backup-api', 'technology', [['bank']]),
    node('cash-path', 'finance', [['authority']]),
    node('authority', 'authority'),
    node('payroll', 'service', [['bank-api', 'backup-api'], ['authority']]),
    node('procurement', 'service', [['bank-api', 'cash-path'], ['authority']]),
  ],
};

function scenario(m: OperationalDependencyMap, unavailable: readonly string[]): DisruptionScenario {
  return { mapHash: hashOperationalDependencyMap(m), unavailable };
}

function run(m: OperationalDependencyMap, unavailable: readonly string[]) {
  return projectOperationalDisruption(m, scenario(m, unavailable));
}

describe('OCI operational dependency exercise', () => {
  it('propagates common prerequisites across apparent alternative providers', () => {
    const result = run(map, ['bank']);
    expect(result).toMatchObject({ status: 'hypothetical', observed: false, services: [
      { id: 'payroll', availability: 'unavailable' }, { id: 'procurement', availability: 'available' },
    ] });
  });

  it('handles combined disruptions without treating alternatives as independent', () => {
    expect(run(map, ['bank', 'authority'])).toMatchObject({ services: [
      { id: 'payroll', availability: 'unavailable' }, { id: 'procurement', availability: 'unavailable' },
    ] });
  });

  it('retains unknown baseline and incomplete dependency declarations', () => {
    const m: OperationalDependencyMap = { ...map, nodes: [
      node('unknown-resource', 'technology', [], 'unknown'),
      node('unknown-service', 'service', [['unknown-resource']]),
      node('incomplete', 'service', [], 'available', false),
      node('blocked-incomplete', 'service', [['unknown-resource']], 'available', false),
    ] };
    expect(run(m, [])).toMatchObject({ services: [
      { id: 'blocked-incomplete', availability: 'unknown' },
      { id: 'incomplete', availability: 'unknown' },
      { id: 'unknown-service', availability: 'unknown' },
    ] });
    expect(run(m, ['unknown-resource'])).toMatchObject({ services: [
      { id: 'blocked-incomplete', availability: 'unavailable' },
      { id: 'incomplete', availability: 'unknown' },
      { id: 'unknown-service', availability: 'unavailable' },
    ] });
  });

  it('refuses duplicate nodes, dangling or circular requirements, and unknown failures', () => {
    for (const nodes of [
      [...map.nodes, map.nodes[0]!],
      [node('a', 'service', [['missing']])],
      [node('a', 'service', [['b']]), node('b', 'technology', [['a']])],
      [node('a', 'service', [[]])],
    ]) expect(run({ ...map, nodes }, [])).toMatchObject({ status: 'invalid', observed: false });
    expect(run(map, ['not-a-node'])).toMatchObject({ status: 'invalid', observed: false });
    expect(run(map, ['bank', 'bank'])).toMatchObject({ status: 'invalid', observed: false });
  });

  it('refuses cross-scope and changed-map replay', () => {
    const s = scenario(map, ['bank']);
    expect(projectOperationalDisruption({ ...map, institutionId: 'org-b' }, s)).toMatchObject({ status: 'invalid' });
    expect(projectOperationalDisruption({ ...map, nodes: map.nodes.filter((n) => n.id !== 'payroll') }, s)).toMatchObject({ status: 'invalid' });
  });

  it('keeps the result deterministic and detached from mutable input', () => {
    const input = structuredClone(map);
    const before = JSON.stringify(input);
    const result = run(input, ['bank']);
    expect(run(input, ['bank'])).toEqual(result);
    expect(JSON.stringify(input)).toBe(before);
    expect(Object.isFrozen(result)).toBe(true);
    if (result.status === 'hypothetical') {
      expect(Object.isFrozen(result.services)).toBe(true);
      expect(Object.isFrozen(result.services[0])).toBe(true);
    }
  });
});
