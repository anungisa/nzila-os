import { PermissionDenied } from '@/components/PermissionDenied'
import { withProtectedPage } from '@/lib/protected-page'
import { listQuestions, methodContract } from '@/lib/sage-runtime'
import {
  SAGE_CLEAR_PILLAR_QUESTIONS,
  missingMinimumPackage,
} from '@nzila/sage-core'

export default async function QuestionDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ lang?: string; operator?: string }>
}) {
  const { id } = await params
  return withProtectedPage(`/questions/${id}`, searchParams, ({ messages }) => {
    const question = listQuestions().find((item) => item.questionId === id)
    if (!question) {
      return <PermissionDenied title={messages.permissionDenied} message={messages.emptyQuestions} />
    }
    const method = methodContract()
    const missing = missingMinimumPackage(question.tier, question.packageElements)
    return (
      <>
        <h1>{question.institutionalQuestion}</h1>
        <p>{messages.questionsLead}</p>
        <section className="panel">
          <p>
            {question.questionId} · tier {question.tier}
          </p>
          <p>{question.scopeAndExclusions}</p>
          <p>{question.humanReviewBoundary}</p>
          <p>
            {messages.noClearScore}. clearAddsScore={String(question.clearAddsScore)}. bindsInstitution=
            {String(question.bindsInstitution)}.
          </p>
          <p>{messages.humanOwnsConclusion}</p>
          <p>
            {messages.pending}: {missing.length ? missing.join(', ') : messages.available}
          </p>
        </section>
        <section className="panel">
          <h2>{messages.reviewsTitle}</h2>
          <ul>
            {method.clearPillars.map((pillar) => (
              <li key={pillar}>
                <strong>{messages.pillars[pillar]}:</strong> {SAGE_CLEAR_PILLAR_QUESTIONS[pillar]}
              </li>
            ))}
          </ul>
          {question.pillarFindings.map((finding) => (
            <article key={finding.pillar}>
              <h3>{messages.pillars[finding.pillar]}</h3>
              <p>{finding.statement}</p>
              <p className="muted">
                {finding.confidence} · {finding.uncertainty}
              </p>
            </article>
          ))}
        </section>
      </>
    )
  })
}
