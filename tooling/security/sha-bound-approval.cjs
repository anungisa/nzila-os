/**
 * An approval that names the commit it covers and the person who gave it.
 *
 * A label says neither, and it stays on the pull request after new commits. Here a named reviewer approves one commit, in one of two ways:
 *   - an approving pull-request review, which GitHub ties to a commit;
 *   - a comment whose only text is `<statement> <full commit SHA>`, for example `security-design-reviewed 0123...` (an edited comment does not count).
 * The approval holds for a later head only while no sensitive file of the pull request changed after the approved commit.
 *
 * The named reviewers come from governance/approval-reviewers.json on the BASE branch, so a pull request cannot add its own reviewer. While the base
 * has no such file, the repository owner is the only named reviewer.
 */
const REVIEWERS_FILE = 'governance/approval-reviewers.json'
const FULL_SHA = /^[0-9a-f]{40}$/
/** GitHub returns at most this many files in one comparison. */
const COMPARE_LIMIT = 300

function approvalsOf({ statement, reviews, comments, reviewers }) {
  const named = new Set(reviewers.map((login) => login.toLowerCase()))
  const byReviewer = (user) => Boolean(user?.login) && named.has(user.login.toLowerCase())
  // The last review of a reviewer that approves or refuses is the one that counts.
  const latest = new Map()
  for (const review of reviews) if (byReviewer(review.user) && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state)) latest.set(review.user.login.toLowerCase(), review)
  const refusals = [...latest.values()].filter((review) => review.state === 'CHANGES_REQUESTED').map((review) => review.user.login)
  const approvals = [...latest.values()].filter((review) => review.state === 'APPROVED' && FULL_SHA.test(review.commit_id ?? ''))
    .map((review) => ({ sha: review.commit_id, reviewer: review.user.login, how: 'review', at: review.submitted_at }))
  for (const comment of comments) {
    const [word, sha, ...rest] = String(comment.body ?? '').trim().split(/\s+/)
    if (byReviewer(comment.user) && word === statement && FULL_SHA.test(sha ?? '') && rest.length === 0 && comment.updated_at === comment.created_at)
      approvals.push({ sha, reviewer: comment.user.login, how: 'comment', at: comment.created_at })
  }
  return { approvals: approvals.sort((a, b) => String(b.at).localeCompare(String(a.at))), refusals }
}

/** Why the approval of `sha` does not cover the head, or null when it does. */
function changedSince({ sha, head, comparison, sensitive, complete = true }) {
  if (sha === head) return null
  if (!complete) return 'GitHub lists only part of the changed files, so the approval must name the head commit'
  if (!comparison) return 'the approved commit is not in this repository'
  if (!['ahead', 'identical'].includes(comparison.status)) return 'the approved commit is not an ancestor of the head'
  const files = comparison.files ?? []
  if (files.length >= COMPARE_LIMIT) return 'too many files changed after the approval to compare them'
  const paths = new Set(sensitive)
  const changed = files.filter((file) => paths.has(file.filename) || paths.has(file.previous_filename)).map((file) => file.filename)
  return changed.length ? `changed after the approval: ${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ` and ${changed.length - 5} more` : ''}` : null
}

async function reviewersOf({ github, owner, repo, base, gate }) {
  try {
    const { data } = await github.rest.repos.getContent({ owner, repo, path: REVIEWERS_FILE, ref: base })
    const list = JSON.parse(Buffer.from(data.content, 'base64').toString('utf8'))
    return { reviewers: Array.isArray(list[gate]) ? list[gate].filter((login) => typeof login === 'string') : [], independent: list.independent === true }
  } catch (error) {
    if (error.status !== 404) throw error
    return { reviewers: [owner], independent: false }
  }
}

/** Fails the job unless a named reviewer approved the sensitive files as they are at the head. `listed` is the number of files GitHub returned. */
async function requireApproval({ github, core, context, gate, statement, sensitive, listed }) {
  const { owner, repo } = context.repo
  const pull_number = context.payload.pull_request.number
  const { data: pull } = await github.rest.pulls.get({ owner, repo, pull_number })
  const head = context.payload.pull_request.head.sha
  const named = await reviewersOf({ github, owner, repo, base: pull.base.ref, gate })
  const author = pull.user.login.toLowerCase()
  const reviewers = named.independent ? named.reviewers.filter((login) => login.toLowerCase() !== author) : named.reviewers
  const [reviews, comments] = await Promise.all([
    github.paginate(github.rest.pulls.listReviews, { owner, repo, pull_number, per_page: 100 }),
    github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: pull_number, per_page: 100 }),
  ])
  const { approvals, refusals } = approvalsOf({ statement, reviews, comments, reviewers })
  const complete = listed >= (pull.changed_files ?? Infinity)
  if (!sensitive.length && complete) { core.info('No sensitive file changed.'); return true }
  const reasons = []
  if (refusals.length) reasons.push(`${refusals.join(', ')} asked for changes`)
  else for (const approval of approvals) {
    const comparison = approval.sha === head || !complete ? undefined
      : await github.rest.repos.compareCommitsWithBasehead({ owner, repo, basehead: `${approval.sha}...${head}` }).then((result) => result.data, (error) => {
        if (error.status === 404) return undefined
        throw error
      })
    const reason = changedSince({ sha: approval.sha, head, comparison, sensitive, complete })
    if (reason) { reasons.push(`${approval.reviewer} approved ${approval.sha.slice(0, 12)}: ${reason}`); continue }
    if (approval.reviewer.toLowerCase() === author) core.warning(`${approval.reviewer} approved their own pull request. No independent reviewer is on record.`)
    core.info(`Approved by ${approval.reviewer} (${approval.how}, ${approval.at}) at ${approval.sha}; ${sensitive.length} sensitive file(s) unchanged at ${head}.`)
    return true
  }
  core.setFailed(`This pull request changes ${sensitive.length} sensitive file(s) and no approval of a named reviewer covers ${head}.\n${reasons.map((reason) => `  - ${reason}\n`).join('')}`
    + `Named reviewers: ${reviewers.join(', ') || 'none'}.\nTo approve: review the files, then approve the pull request or comment "${statement} ${head}", and run this check again. A label does not approve.`)
  return false
}

module.exports = { approvalsOf, changedSince, requireApproval, reviewersOf, REVIEWERS_FILE }
