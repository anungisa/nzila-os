export function EmptyState({ message }: { message: string }) {
  return (
    <p className="panel muted" role="status">
      {message}
    </p>
  )
}
