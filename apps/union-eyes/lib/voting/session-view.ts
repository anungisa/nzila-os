/**
 * A voting session as the session routes return it to a member. The row's metadata holds the certified counts of a vote conducted outside the system;
 * counts are read by officers from the results route alone, so here the row says only that a result is recorded.
 */
export function sessionView<T extends { metadata?: unknown }>(session: T): Omit<T, 'metadata'> & { externalResultRecorded: boolean } {
  const { metadata, ...rest } = session
  return { ...rest, externalResultRecorded: Boolean((metadata as Record<string, unknown> | null | undefined)?.externalResult) }
}
