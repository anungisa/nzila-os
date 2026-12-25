import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = (path: string) => readFileSync(join(__dirname, '..', path, 'route.ts'), 'utf8');

describe('Gate 0 incident and personal calendar disclosure controls', () => {
  it('incident eligibility routes delegate every sensitive read to current restricted case authority', () => {
    const collection = source('health-safety/incidents');
    const item = source('health-safety/incidents/[id]');
    expect(collection).toContain("auth:{required:true}");expect(collection).not.toContain("minRole");
    expect(collection).toContain('listIncidents');
    expect(item).toContain("auth:{required:true}");expect(item).not.toContain("minRole");
    expect(item).toContain('readIncident');
    const records=readFileSync(join(__dirname,'../../../lib/health-safety/incident-records.ts'),'utf8');
    expect(records).toContain("public.ue_hs_incident_authorized(");expect(records).toContain("'case:read_third_party_restricted'");expect(records).toContain('eq(workplaceIncidents.organizationId,actor.organizationId)');
    expect(item).not.toMatch(/readRole:\s*['"]member['"]/);
  });

  it('incident trends use authenticated organization in both RLS context and aggregate SQL', () => {
    const trends = source('health-safety/incidents/trends');
    expect(trends).toContain('withRLSContext({ organizationId, userId }');
    expect((trends.match(/WHERE organization_id = \$\{organizationId\}/g) ?? []).length).toBe(2);
    expect((trends.match(/public\.ue_hs_incident_authorized/g)??[]).length).toBe(2);
    expect(trends).not.toMatch(/searchParams\.get\(['"]organizationId['"]\)/);
  });

  it('personal calendar listing and item access enforce owner, visibility and tenant predicates', () => {
    const collection = source('calendar/events');
    const item = source('calendar/events/[id]');
    // Every list of events takes the one rule (lib/calendar/visible-events.ts; its cases are in lib/calendar/__tests__/visible-events.pglite.test.ts).
    expect(collection).toContain('visibleCalendarEvents(organizationId, userId)');
    const rule = readFileSync(join(__dirname, '../../../lib/calendar/visible-events.ts'), 'utf8');
    expect(rule).toContain('eq(calendarEvents.organizationId, organizationId)');
    expect(rule).toContain('eq(calendars.organizationId, organizationId)');
    expect(rule).toContain('eq(calendars.ownerId, userId)');
    expect(rule).toContain('eq(calendarEvents.organizerId, userId)');
    expect(item).toContain('canSeeCalendarEvent(event, userId)');
    expect(item).toContain('canModifyCalendarEvent(event, userId)');
    expect(item).toContain('withRLSContext({ organizationId, userId }');
  });
});
