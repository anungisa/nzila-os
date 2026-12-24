export function PermissionDenied({
  title,
  message,
}: {
  title: string
  message: string
}) {
  return (
    <section className="panel" role="alert" aria-live="assertive">
      <h1>{title}</h1>
      <p className="deny">{message}</p>
    </section>
  )
}
