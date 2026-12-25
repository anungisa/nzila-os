import { createHash } from 'node:crypto'
import { PRIVATE_AUTHOR_TRANSITION_PREFIX } from './private-author-transition-contract'
export const privateAuthorTransitionKey = (namespace: string) => PRIVATE_AUTHOR_TRANSITION_PREFIX + createHash('sha256').update(namespace).digest('hex')
