import Link from 'next/link'
import { EmptyState } from '@/components/EmptyState'
import { withProtectedPage } from '@/lib/protected-page'
import { listQuestions } from '@/lib/sage-runtime'

export default async function QuestionsPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string; operator?: string }>
}) {
  return withProtectedPage('/questions', searchParams, ({ messages }) => {
    const questions = listQuestions()
    return (
      <>
        <h1>{messages.questionsTitle}</h1>
        <p>{messages.questionsLead}</p>
        <p className="warn">{messages.noClearScore}</p>
        {questions.length === 0 ? (
          <EmptyState message={messages.emptyQuestions} />
        ) : (
          <ul className="stack">
            {questions.map((question) => (
              <li key={question.questionId} className="panel">
                <Link href={`/questions/${question.questionId}`}>{question.institutionalQuestion}</Link>
                <p className="muted">
                  {question.questionId} · tier {question.tier} · {messages.pending}
                </p>
              </li>
            ))}
          </ul>
        )}
      </>
    )
  })
}
