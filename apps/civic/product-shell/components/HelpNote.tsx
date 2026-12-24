export function HelpNote({ title, body }: { title: string; body: string }) {
  return (
    <aside className="panel help" aria-labelledby="civic-help-title">
      <h2 id="civic-help-title">{title}</h2>
      <p>{body}</p>
    </aside>
  )
}
