import { EmptyState } from '@/components/EmptyState'
import { evaluateConsequentialAction } from '@/lib/permissions'
import { withProtectedPage } from '@/lib/protected-page'
import { listClaims, listQuestions, methodContract } from '@/lib/sage-runtime'

export default async function ReviewsPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string; operator?: string }>
}) {
  return withProtectedPage('/reviews', searchParams, ({ messages, persona }) => {
    const claims = listClaims()
    const questions = listQuestions()
    const adopt = evaluateConsequentialAction(persona, 'adopt_interpretation')
    const method = methodContract()
    return (
      <>
        <h1>{messages.reviewsTitle}</h1>
        <p>{messages.reviewsLead}</p>
        <p className="warn">
          {messages.noClearScore}. clearAddsScore={String(method.clearAddsScore)}.
        </p>
        {!adopt.allowed ? (
          <p className="deny">
            {messages.actions.adopt}: {messages.permissionDenied}. {adopt.message}
          </p>
        ) : (
          <p>
            {messages.actions.review}: {messages.available}
          </p>
        )}
        {claims.length === 0 && questions.length === 0 ? (
          <EmptyState message={messages.emptyReviews} />
        ) : (
          <div className="stack">
            {questions.map((question) => (
              <article key={question.questionId} className="panel">
                <h2>{question.institutionalQuestion}</h2>
                <p>{question.humanReviewBoundary}</p>
                <p className="muted">
                  Required functions: {question.requiredReviewFunctions.join(', ') || messages.pending}
                </p>
              </article>
            ))}
            {claims.map((claim) => (
              <article key={claim.claimId} className="panel">
                <h2>{claim.claimId}</h2>
                <p>{claim.statement}</p>
                <p className="muted">
                  {claim.assertionKind} · {claim.disposition}
                </p>
              </article>
            ))}
          </div>
        )}
      </>
    )
  })
}
