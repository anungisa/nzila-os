/**
 * One synthetic institution, reached only through the served application: real sign-ins, real routes, the real database behind them.
 *
 * It adopts the authority rules it needs, installs an accepted executive office and a board seat, and adopts its governed-matters policy, each through the ceremony
 * the product requires (independent approvers, acceptance by the holder). Nothing is written to the database directly, and no answer is substituted.
 */
import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext } from '@playwright/test';
import { DEFAULT_ISSUANCE_TEMPLATES } from '../../lib/authority/issuance';
import { UE_TEST_ORGS } from '../../tests/fixtures/test-orgs';
import { UE_TEST_USERS as U } from '../../tests/fixtures/test-users';
import { runtimeRequestAs } from './runtime-auth';

export const PEOPLE = {
  president: U.executivePrimary,
  vicePresident: U.governanceApprover,
  treasurer: U.financePreparer,
  boardMember: U.stewardPrimaryTwo,
  officer: U.officerPrimary,
  steward: U.stewardPrimary, handler: U.groupDemoSteward,
  administrator: U.adminPrimary,
  secondAdministrator: U.adminReviewer,
  member: U.memberPrimary,
  otherMember: U.bargainingPrimary,
  foreigner: U.memberSecondary,
} as const;
export type Person = keyof typeof PEOPLE;

export interface Answer {
  status: number;
  /** The payload inside the envelope. */
  data: any;
  /** The refusal code, or undefined on success. */
  code: string | undefined;
}

type Decision = { mandateKind: string; power: string };
export type MatterPolicies = Record<string, { decisions: Record<string, Decision>; parameters?: Record<string, number> }>;

export const OFFICE: Decision = { mandateKind: 'executive_office', power: 'approve' };
export const BOARD: Decision = { mandateKind: 'governance_review', power: 'issue_finding' };
/** A convention's own seat: not the power the board decides under. */
export const CONVENTION: Decision = { mandateKind: 'governance_review', power: 'request_corrective_action' };
export const daysAhead = (days: number): string => new Date(Date.now() + days * 86_400_000).toISOString();
export const dayAhead = (days: number): string => daysAhead(days).slice(0, 10);

export class ServedInstitution {
  readonly organizationId = UE_TEST_ORGS.primary.id;
  readonly runId = randomUUID().slice(0, 8);
  officeMandateId = '';
  boardMandateId = '';
  private readonly clients = new Map<Person, Promise<APIRequestContext>>();
  private readonly rules: string[] = [];
  private readonly mandates: string[] = [];
  private supervises = false;

  api(who: Person): Promise<APIRequestContext> {
    const known = this.clients.get(who) ?? runtimeRequestAs(PEOPLE[who].userId, PEOPLE[who].orgId);
    this.clients.set(who, known);
    return known;
  }

  async call(who: Person, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, headers?: Record<string, string>): Promise<Answer> {
    const response = await (await this.api(who)).fetch(path, { method, maxRedirects: 0, ...(body === undefined ? {} : { data: body }), ...(headers ? { headers } : {}) });
    const text = await response.text();
    const json = text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : {};
    expect(response.status(), `${method} ${path} is never a server fault: ${text.slice(0, 300)}`).not.toBe(500);
    // Some routes put their answer inside a second envelope.
    let data = json?.data ?? json;
    while (data && typeof data === 'object' && Object.keys(data).length === 1 && data.data && typeof data.data === 'object') data = data.data;
    return { status: response.status(), data, code: json?.code ?? json?.error?.code ?? (response.ok() ? undefined : typeof json?.error === 'string' ? json.error : undefined) };
  }
  get = (who: Person, path: string) => this.call(who, 'GET', path);
  post = (who: Person, path: string, body: unknown = {}) => this.call(who, 'POST', path, body);

  /** The call, which must answer `status`. */
  async must(who: Person, path: string, body: unknown = {}, status = 201, method: 'POST' | 'PUT' | 'PATCH' = 'POST'): Promise<any> {
    const answer = await this.call(who, method, path, body);
    expect(answer.status, `${method} ${path} by ${who}: ${answer.code ?? ''} ${JSON.stringify(answer.data).slice(0, 300)}`).toBe(status);
    return answer.data;
  }

  approve = (who: Person, approvalRequestId: string) => this.must(who, `/api/governance/authority/approvals/${approvalRequestId}/decisions`, { decision: 'approved' });

  /** Adopts one of the product's issuance rules, as it is or with some terms changed: drafted by the president, approved by two others, activated by one of them. */
  async adoptRule(domain: string, operation: string, over: Record<string, unknown> = {}): Promise<void> {
    const key = `${domain}/${operation}`;
    const active = ((await this.get('president', '/api/governance/authority/rules')).data as { domain: string; operation: string; status: string; allowedPowers?: string[] }[])
      .find((rule) => rule.domain === domain && rule.operation === operation && rule.status === 'active');
    // A rule another journey adopted stands, unless this one needs powers it does not confer.
    if (active && !((over.allowedPowers as string[] | undefined) ?? []).some((power) => !active.allowedPowers?.includes(power))) return;
    const { rationale: _rationale, ...template } = DEFAULT_ISSUANCE_TEMPLATES.find((entry) => entry.domain === domain && entry.operation === operation)!;
    const draft = await this.must('president', '/api/governance/authority/rules', { ...template, ...over });
    const ruleId = String(draft.ruleIds[0]);
    this.rules.push(ruleId);
    const request = await this.must('president', `/api/governance/authority/rules/${ruleId}/adoption`, {
      sourceInstrument: `Synthetic bylaw ${key} ${this.runId}`, namedApproverIds: [PEOPLE.vicePresident.userId, PEOPLE.treasurer.userId] });
    await this.approve('vicePresident', request.approvalRequestId);
    await this.approve('treasurer', request.approvalRequestId);
    await this.must('vicePresident', `/api/governance/authority/rules/${ruleId}/activate`, { approvalRequestId: request.approvalRequestId }, 200);
  }

  /** Issues a mandate through an independent approval and has its holder accept it. */
  async mandate(holder: Person, kind: string, powers: string[], approver: Person, over: Record<string, unknown> = {}, accept = true): Promise<string> {
    const id = randomUUID();
    const fields = { holderUserId: PEOPLE[holder].userId, kind, powers, sourceInstrument: `Synthetic instrument ${this.runId} ${kind}`,
      effectiveAt: new Date(Date.now() - 60_000).toISOString(), expiresAt: daysAhead(200), ...over };
    const request = await this.must('president', `/api/governance/authority/mandates/${id}/approval-request`, { ...fields, namedApproverIds: [PEOPLE[approver].userId] });
    await this.approve(approver, request.approvalRequestId);
    await this.must('president', '/api/governance/authority/mandates', { ...fields, id, approvalRequestId: request.approvalRequestId });
    this.mandates.push(id);
    this.supervises ||= kind === 'supervisory';
    if (accept) await this.must(holder, `/api/governance/authority/mandates/${id}/accept`, {}, 200);
    return id;
  }

  /** The vice-president's accepted executive office, and a board seat held by someone else. */
  async installOffices(): Promise<void> {
    await this.adoptRule('executive_office', 'issue');
    this.officeMandateId = await this.mandate('vicePresident', 'executive_office', ['approve'], 'treasurer');
    await this.adoptRule('governance_review', 'issue');
    this.boardMandateId = await this.mandate('boardMember', 'governance_review', ['issue_finding'], 'vicePresident', { scope: { resourceIds: [this.organizationId] } });
  }

  /** Cases the member files, under an officer's supervision that covers exactly these and may assign them. Needs the supervisory issuance rule. */
  async fileCases(count: number): Promise<string[]> {
    const cases: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const { claimId } = await this.must('member', '/api/cases/intake', { memberId: PEOPLE.member.userId, caseType: 'discipline', priority: 'medium',
        title: `Synthetic case ${this.runId} ${index}`, description: 'Synthetic matter; no actual dispute or deadline.', incidentDate: dayAhead(-3), location: 'Synthetic workplace' });
      cases.push(String(claimId));
    }
    await this.mandate('officer', 'supervisory', ['read', 'assign'], 'treasurer', { sourceInstrument: `Synthetic supervision ${randomUUID().slice(0, 8)}`, scope: { resourceIds: cases } });
    return cases;
  }

  /** Adopts the organization's own governed-matters policy as a new version of its instrument. */
  async adoptMatters(types: MatterPolicies): Promise<void> {
    const versions = '/api/governance/instruments/policy/governed-matters/versions';
    const version = await this.must('president', versions, { content: { schema: 'ue.governed-matters.v1', types }, sourceInstrument: `Synthetic executive resolution ${this.runId}`, namedApproverIds: [PEOPLE.vicePresident.userId] });
    await this.approve('vicePresident', version.approvalRequestId);
    await this.must('president', `${versions}/${version.versionId}/approve`, {}, 200);
  }

  openMatter = (who: Person, body: Record<string, unknown>) => this.post(who, '/api/governed-matters', { operationId: randomUUID(), ...body });
  readMatter = (who: Person, id: string) => this.get(who, `/api/governed-matters/${id}`);
  listMatters = async (who: Person): Promise<string[]> => ((await this.get(who, '/api/governed-matters')).data as { id: string }[]).map((matter) => matter.id);

  /** Records one act at the matter's current revision: 201, or the refusal's code. */
  async act(who: Person, id: string, name: string, payload: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): Promise<number | string | undefined> {
    const { data } = await this.readMatter('president', id);
    const answer = await this.post(who, `/api/governed-matters/${id}/acts`, {
      operationId: randomUUID(), expectedRevision: data.revision, evidenceRef: 'synthetic:evidence', decisionMandateId: null, payload, act: name, ...extra });
    return answer.status === 201 ? 201 : answer.code;
  }
  byOffice = () => ({ decisionMandateId: this.officeMandateId });
  byBoard = () => ({ decisionMandateId: this.boardMandateId });

  /** A matter opened by the president, with the people who sit on it. */
  async begin(matterType: string, opening: Record<string, unknown>, subject: Person | null = null, parties: Person[] = ['vicePresident']): Promise<string> {
    const opened = await this.openMatter('president', { matterType, title: `Synthetic ${matterType} ${this.runId}`, subjectMemberUserId: subject ? PEOPLE[subject].userId : null, opening });
    expect(opened.status, `${matterType} opens: ${opened.code}`).toBe(201);
    const id = String(opened.data.id);
    for (const party of parties) expect(await this.act('president', id, 'party_granted', { principalUserId: PEOPLE[party].userId, role: 'body_member' })).toBe(201);
    return id;
  }

  /** Ends every office and rule this institution made, so the next journey finds none: they stay in the record, revoked and retired. */
  async close(): Promise<void> {
    try {
      if (this.mandates.length) await this.adoptRule('executive_office', 'revoke');
      if (this.boardMandateId) await this.adoptRule('governance_review', 'revoke');
      if (this.supervises) await this.adoptRule('supervisory', 'revoke');
      for (const mandate of this.mandates.reverse()) await this.must('president', `/api/governance/authority/mandates/${mandate}/state`, { change: 'revoke' }, 200);
      for (const rule of this.rules.reverse()) await this.must('president', `/api/governance/authority/rules/${rule}/retire`, {}, 200);
    } finally {
      for (const client of this.clients.values()) await (await client).dispose();
      this.clients.clear();
    }
  }
}
