import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  queue: [] as unknown[],
  contexts: [] as Array<{ organizationId: string }>,
  /** The where condition of every select, in order, with the context it ran in (null: outside any). */
  statements: [] as Array<{ where: unknown; context: string | null }>,
  activeContext: { current: null as string | null },
  computeCaseRisk: vi.fn(() => ({ risk: 'high' })),
  computeStewardWorkload: vi.fn(() => ({ load: 0.5 })),
}));

function chain() {
  const c: Record<string, unknown> = {};
  for (const m of ['select', 'from', 'limit', 'orderBy']) {
    c[m] = vi.fn(() => c);
  }
  c.where = vi.fn((condition: unknown) => {
    h.statements.push({ where: condition, context: h.activeContext.current });
    return c;
  });
  (c as { then: (r: (v: unknown) => void) => void }).then = (resolve) => {
    resolve(h.queue.shift() ?? []);
  };
  return c;
}

// The adapter reads only through the transaction of the organization's context; the module-level handle must not be loaded.
vi.mock('@/db/db', () => {
  throw new Error('the cognition adapter must not use the module-level database handle');
});
vi.mock('@/db', () => {
  throw new Error('the cognition adapter must not use the module-level database handle');
});
vi.mock('@/lib/db/with-rls-context', () => ({
  withRLSContext: async (context: { organizationId: string }, work: (tx: unknown) => Promise<unknown>) => {
    h.contexts.push(context);
    const outer = h.activeContext.current;
    h.activeContext.current = context.organizationId;
    try {
      return await work({ select: vi.fn(() => chain()) });
    } finally {
      h.activeContext.current = outer;
    }
  },
}));

vi.mock('drizzle-orm', () => ({
  and: vi.fn((...conditions: unknown[]) => ({ and: conditions })),
  asc: vi.fn(() => 'asc'),
  inArray: vi.fn((column: unknown, values: unknown) => ({ inArray: [column, values] })),
  desc: vi.fn(() => 'desc'),
  eq: vi.fn((column: unknown, value: unknown) => ({ eq: [column, value] })),
  gte: vi.fn(() => 'gte'),
  sql: vi.fn(() => 'sql'),
  isNull: vi.fn((column: unknown) => ({ isNull: column })),
  relations: vi.fn(() => ({})),
}));

// The adapter uses the core package for its types only. Its event memory is a file store, so loading it here is an error.
vi.mock('@nzila/platform-cognition-core', () => {
  throw new Error('the cognition adapter must not load the event memory');
});

vi.mock('@nzila/ue-cognition', () => ({
  computeCaseRisk: h.computeCaseRisk,
  computeStewardWorkload: h.computeStewardWorkload,
}));

vi.mock('@/db/schema/domains/claims/grievances', () => ({
  grievances: { id: 'id', organizationId: 'orgId', updatedAt: 'updatedAt' },
}));
vi.mock('@/db/schema/domains/claims/grievance-lifecycle', () => ({
  grievanceEvents: { id: 'id', eventType: 'eventType', createdAt: 'createdAt', grievanceId: 'grievanceId' },
}));
vi.mock('@/db/schema/domains/member/stewards', () => ({
  stewards: {
    id: 'id', userId: 'userId', currentCaseload: 'cur', maxCaseload: 'max',
    orgId: 'orgId', active: 'active',
  },
}));
vi.mock('@/db/schema/union-structure-schema', () => ({
  stewardAssignments: { grievanceId: 'grievanceId', stewardId: 'stewardId', organizationId: 'assignmentOrgId' },
}));

import {
  caseSubject,
  memberSubject,
  scoreGrievanceRisk,
  scoreOrgRecentCases,
  scoreStewardWorkloads,
  stewardSubject,
} from '../ue-adapter';

beforeEach(() => {
  h.queue = [];
  h.contexts.length = 0;
  h.statements.length = 0;
  h.activeContext.current = null;
  h.computeCaseRisk.mockReset().mockReturnValue({ risk: 'high' });
  h.computeStewardWorkload.mockReset().mockReturnValue({ load: 0.5 });
});

describe('subject builders', () => {
  it('build subjects for case, steward and member', () => {
    expect(caseSubject('o', 'c').entityType).toBe('grievance');
    expect(stewardSubject('o', 's').entityType).toBe('steward');
    expect(memberSubject('o', 'm').entityType).toBe('member');
  });
});

describe('scoreGrievanceRisk', () => {
  it('returns null when grievance not found', async () => {
    h.queue = [[]];
    expect(await scoreGrievanceRisk('o', 'g')).toBeNull();
  });

  it('reads the grievance in the organization and only the grievance of that organization', async () => {
    h.queue = [[]];

    await scoreGrievanceRisk('org-1', 'g1');

    expect(h.contexts).toEqual([{ organizationId: 'org-1' }]);
    expect(h.statements).toEqual([
      { where: { and: [{ eq: ['id', 'g1'] }, { eq: ['orgId', 'org-1'] }, { isNull: undefined }] }, context: 'org-1' },
    ]);
  });

  it('scores risk from the case events and the workload of its steward, and keeps neither', async () => {
    h.queue = [
      [{ id: 'g1', unionRepId: 'rep1', status: 'open', step: 2, filedDate: new Date(), responseDeadline: new Date() }],
      [
        { id: 'e1', grievanceId: 'g1', eventType: 'sla_missed', createdAt: new Date() },
        { id: 'e2', grievanceId: 'g1', eventType: 'settled', createdAt: new Date() },
        { id: 'e3', grievanceId: 'g1', eventType: 'escalated', createdAt: new Date() },
        { id: 'e4', grievanceId: 'g1', eventType: null, createdAt: null },
      ],
      [{ userId: 'rep1', current: 3, max: 6 }], // steward workload
    ];
    const result = await scoreGrievanceRisk('o', 'g1');
    expect(result).toEqual({ risk: 'high' });
    const input = h.computeCaseRisk.mock.calls[0][0];
    expect(input.assignedStewardWorkloadRatio).toBeCloseTo(0.5);
    expect(input.events.length).toBe(4);
    // grievance, events and steward are three statements of the one context
    expect(h.contexts).toHaveLength(1);
    expect(h.statements.filter((statement) => statement.where !== undefined && statement.context === 'o')).toHaveLength(3);
  });

  it('reads the steward of the case in the same organization', async () => {
    h.queue = [
      [{ id: 'g1', unionRepId: 'rep1', filedDate: new Date() }],
      [],
      [{ userId: 'rep1', current: 1, max: 4 }],
    ];

    await scoreGrievanceRisk('org-1', 'g1');

    expect(h.statements[2].where).toEqual({ and: [{ inArray: ['userId', ['rep1']] }, { eq: ['orgId', 'org-1'] }] });
  });

  it('scores a case that has no steward', async () => {
    h.queue = [
      [{ id: 'g2', unionRepId: null, incidentDate: new Date() }],
      [{ id: 'e1', grievanceId: 'g2', eventType: 'rejected', createdAt: new Date() }],
    ];
    const result = await scoreGrievanceRisk('o', 'g2');
    expect(result).toEqual({ risk: 'high' });
    expect(h.computeCaseRisk.mock.calls[0][0].assignedStewardWorkloadRatio).toBeNull();
  });

  it('does not turn a failed read into a case with no risk', async () => {
    h.queue = [Promise.reject(new Error('connection lost'))];

    await expect(scoreGrievanceRisk('o', 'g1')).rejects.toThrow('connection lost');
  });
});

describe('scoreStewardWorkloads', () => {
  it('computes workload per active steward', async () => {
    h.queue = [
      [
        { stewardId: 's1', userId: 'u1', current: 2, max: 5 },
        { stewardId: 's2', userId: 'u2', current: null, max: null },
      ],
      [{ grievanceId: 'g1' }, { grievanceId: null }], // s1 assignments
      [], // s2 assignments
    ];
    const out = await scoreStewardWorkloads('o');
    expect(out.length).toBe(2);
    expect(h.computeStewardWorkload).toHaveBeenCalledTimes(2);
    expect(h.computeStewardWorkload.mock.calls[0][0].assignedCaseIds).toEqual(['g1']);
  });

  it('reads the stewards and their assignments of the organization, in its context', async () => {
    h.queue = [[{ stewardId: 's1', userId: 'u1', current: 2, max: 5 }], []];

    await scoreStewardWorkloads('org-1');

    expect(h.contexts).toEqual([{ organizationId: 'org-1' }]);
    expect(h.statements).toEqual([
      { where: { and: [{ eq: ['orgId', 'org-1'] }, { eq: ['active', true] }] }, context: 'org-1' },
      { where: { and: [{ eq: ['assignmentOrgId', 'org-1'] }, { eq: ['stewardId', 's1'] }] }, context: 'org-1' },
    ]);
  });
});

describe('scoreOrgRecentCases', () => {
  const recent = [
    { id: 'g1', unionRepId: 'rep1', filedDate: new Date() },
    { id: 'g2', unionRepId: null, filedDate: new Date() },
    { id: 'g3', unionRepId: 'rep1', filedDate: new Date() },
  ];

  it('gives each case its own events and its own steward', async () => {
    h.queue = [
      recent,
      [
        { id: 'e1', grievanceId: 'g1', eventType: 'escalated', createdAt: new Date() },
        { id: 'e2', grievanceId: 'g3', eventType: 'settled', createdAt: new Date() },
        { id: 'e3', grievanceId: 'g3', eventType: 'filed', createdAt: new Date() },
      ],
      [{ userId: 'rep1', current: 4, max: 8 }],
    ];

    const out = await scoreOrgRecentCases('org-1', 30);

    expect(out).toHaveLength(3);
    const inputs = h.computeCaseRisk.mock.calls.map(([input]: any[]) => [input.caseId, input.events.map((e: { id: string }) => e.id), input.assignedStewardWorkloadRatio]);
    expect(inputs).toEqual([['g1', ['e1'], 0.5], ['g2', [], null], ['g3', ['e2', 'e3'], 0.5]]);
  });

  it('reads the cases, their events and their stewards once each, in one transaction of the organization', async () => {
    h.queue = [recent, [], []];

    await scoreOrgRecentCases('org-1', 7);

    expect(h.contexts).toEqual([{ organizationId: 'org-1' }]);
    expect(h.statements).toHaveLength(3);
    expect(h.statements.every((statement) => statement.context === 'org-1')).toBe(true);
    expect(h.statements[1].where).toEqual({ inArray: ['grievanceId', ['g1', 'g2', 'g3']] });
  });

  it('reads nothing more when no case changed in the window', async () => {
    h.queue = [[]];

    expect(await scoreOrgRecentCases('org-1', 7)).toEqual([]);
    expect(h.statements).toHaveLength(1);
  });
});
