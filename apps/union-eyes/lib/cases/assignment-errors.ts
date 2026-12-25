import { AuthorityStoreError } from '@/lib/authority/store/executor'

/** The person chosen cannot take another case. The officer's authority is not in question, so an assignment route answers with this reason rather than a refusal of it. */
export class RepresentativeUnavailableError extends AuthorityStoreError {
  constructor(message: string) {
    super('PRECONDITION', message)
  }
}
