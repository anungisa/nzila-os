/** Security and governance approvals name the reviewed commit and the reviewer, and end when a sensitive file changes (tooling/security/sha-bound-approval.cjs). */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import approval from '../security/sha-bound-approval.cjs'

const ROOT = resolve(__dirname, '../..')
const OLD = 'a'.repeat(40)
const HEAD = 'b'.repeat(40)
const FILE = 'apps/x/lib/auth/session.ts'
const comment = (body: string, login = 'owner', edited = false) => ({ body, user: { login }, created_at: '2026-12-01T00:00:00Z', updated_at: edited ? '2026-12-02T00:00:00Z' : '2026-12-01T00:00:00Z' })
const review = (state: string, commit_id: string, login = 'owner') => ({ state, commit_id, user: { login }, submitted_at: '2026-12-01T00:00:00Z' })

async function gate(options: { reviews?: unknown[]; comments?: unknown[]; changed?: string[]; status?: string; reviewers?: object | null; author?: string; sensitive?: string[]; listed?: number; total?: number } = {}) {
  const out = { failed: '', info: '', warning: '' }
  const listReviews = Symbol('reviews'); const listComments = Symbol('comments')
  const github = {
    paginate: async (endpoint: symbol) => (endpoint === listReviews ? options.reviews ?? [] : options.comments ?? []),
    rest: {
      pulls: { get: async () => ({ data: { user: { login: options.author ?? 'author' }, base: { ref: 'main' }, changed_files: options.total ?? 1 } }), listReviews },
      issues: { listComments },
      repos: {
        getContent: async ({ ref, path }: { ref: string; path: string }) => {
          expect([ref, path]).toEqual(['main', approval.REVIEWERS_FILE])
          if (!options.reviewers) throw Object.assign(new Error('missing'), { status: 404 })
          return { data: { content: Buffer.from(JSON.stringify(options.reviewers)).toString('base64') } }
        },
        compareCommitsWithBasehead: async () => {
          if (options.status === 'missing') throw Object.assign(new Error('missing'), { status: 404 })
          return { data: { status: options.status ?? 'ahead', files: (options.changed ?? []).map((filename) => ({ filename })) } }
        },
      },
    },
  }
  const core = { setFailed: (text: string) => { out.failed = text }, info: (text: string) => { out.info = text }, warning: (text: string) => { out.warning = text } }
  const context = { repo: { owner: 'owner', repo: 'r' }, payload: { pull_request: { number: 1, head: { sha: HEAD } } } }
  const passed = await approval.requireApproval({ github, core, context, gate: 'security', statement: 'security-design-reviewed', sensitive: options.sensitive ?? [FILE], listed: options.listed ?? 1 })
  expect(passed).toBe(out.failed === '')
  return out
}

describe('approval bound to a commit', () => {
  it('passes on an approval of the head, by review or by comment', async () => {
    expect((await gate({ reviews: [review('APPROVED', HEAD)] })).info).toContain(`Approved by owner (review, 2026-12-01T00:00:00Z) at ${HEAD}`)
    expect((await gate({ comments: [comment(`security-design-reviewed ${HEAD}`)] })).failed).toBe('')
  })

  it('turns red when a sensitive file changes after the approval, and stays green when another file does', async () => {
    const comments = [comment(`security-design-reviewed ${OLD}`)]
    expect((await gate({ comments, changed: [FILE] })).failed).toContain(`changed after the approval: ${FILE}`)
    expect((await gate({ comments, changed: ['docs/a.md'] })).failed).toBe('')
    expect((await gate({ comments: [...comments, comment(`security-design-reviewed ${HEAD}`)], changed: [FILE] })).failed).toBe('')
  })

  it('refuses an approval that cannot be tied to the head', async () => {
    const reviews = [review('APPROVED', OLD)]
    expect((await gate({ reviews, status: 'diverged' })).failed).toContain('not an ancestor')
    expect((await gate({ reviews, status: 'missing' })).failed).toContain('not in this repository')
    expect((await gate({ reviews, changed: Array.from({ length: 300 }, (_, index) => `f${index}`) })).failed).toContain('too many files')
    expect((await gate({ reviews, listed: 3000, total: 3500 })).failed).toContain('must name the head commit')
    expect((await gate({ reviews: [review('APPROVED', HEAD)], listed: 3000, total: 3500 })).failed).toBe('')
  })

  it('refuses a stranger, an edited comment, a short SHA, a refusal and silence', async () => {
    for (const comments of [[comment(`security-design-reviewed ${HEAD}`, 'stranger')], [comment(`security-design-reviewed ${HEAD}`, 'owner', true)], [comment(`security-design-reviewed ${HEAD.slice(0, 12)}`)], [comment(`I did not check security-design-reviewed ${HEAD}`)], []])
      expect((await gate({ comments })).failed).toContain('A label does not approve')
    expect((await gate({ reviews: [review('APPROVED', HEAD), review('CHANGES_REQUESTED', HEAD)] })).failed).toContain('asked for changes')
  })

  it('takes the reviewers from the base branch and can require an independent one', async () => {
    const reviews = [review('APPROVED', HEAD, 'second')]
    expect((await gate({ reviews })).failed).toContain('Named reviewers: owner')
    expect((await gate({ reviews, reviewers: { security: ['Second'] } })).failed).toBe('')
    const own = { reviews, author: 'second', reviewers: { security: ['second'] } }
    expect((await gate(own)).warning).toContain('approved their own pull request')
    expect((await gate({ ...own, reviewers: { security: ['second'], independent: true } })).failed).toContain('Named reviewers: none')
  })

  it.each([
    ['.github/workflows/security-design-review.yml', 'security-design-reviewed'],
    ['.github/workflows/compliance-drift.yml', 'governance-approved'],
  ])('%s asks for it and reads no label', (file, statement) => {
    const source = readFileSync(join(ROOT, file), 'utf8')
    const steps = Object.values((parse(source) as { jobs: Record<string, { steps: { uses?: string; with?: { script?: string } }[] }> }).jobs).flatMap((job) => job.steps)
    const index = steps.findIndex((step) => step.with?.script?.includes(`statement: '${statement}'`))
    expect(steps[index]!.with!.script).toContain('await requireApproval({')
    expect(steps.slice(0, index).some((step) => step.uses?.startsWith('actions/checkout@'))).toBe(true)
    expect(source).not.toMatch(/listLabelsOnIssue|\.labels\b/)
    // The script body is valid JavaScript.
    expect(() => new Function('github', 'core', 'context', 'require', `return (async () => {${steps[index]!.with!.script}})`)).not.toThrow()
  })
})
