/**
 * What the community's reply says, once it is checked. "Approved" only when the community signed a reply to the
 * very document this phone sent, saying it recorded the approval for the operation the person saw. Anything Keyring
 * can't check says "may have gone through".
 *
 * What the community sends back (VTI 97fda9813): every reply is signed for `authentication` (vtc-service
 * `sign_response`). A success is `approve-response/0.7#response`, with `status` `recorded` (and the request's own
 * `boundTo`) or `rejected` (with a `reason`, which is also what a decline gets back). An error is a signed
 * `trust-task-error`. Both are linked to what was sent: `threadId` is its `id`, `issuer` is the community, and
 * `recipient` is the identity (trust-tasks-rs `respond_with`, `reject_with`).
 *
 * @module trust-tasks/vtcApprover/answerCheck
 */
import type { Agent } from '@credo-ts/core'

import { verifyDocumentProof } from '../documentProof'

import { APPROVE_RESPONSE_TYPE } from './approverStatement'
import type { CommunityReader } from './communityPost'
import type { ShownStepUp } from './shownStepUp'

const RESPONSE_TYPE = `${APPROVE_RESPONSE_TYPE}#response`
const ERROR_TYPE_PREFIX = 'https://trusttasks.org/spec/trust-task-error/'

/** What this phone sent: its answer, and the document's own id and thread. */
export type SentAnswer = { decision: 'approved' | 'declined'; id: string; threadId?: string }

export type CheckedAnswer =
  /** The community recorded the approval for this operation. */
  | { kind: 'approved' }
  /** The community took the decline. */
  | { kind: 'declined' }
  /** The community refused the approval. `theirWords` is its reason or error message, if it gave one. */
  | { kind: 'notAccepted'; theirWords?: string }
  /** Nothing Keyring can check: it may or may not have gone through. */
  | { kind: 'mayHaveGone' }

const MAY_HAVE_GONE: CheckedAnswer = { kind: 'mayHaveGone' }

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

/** The proof, held to the community's own document, read afresh: no second look-up of anything else. */
async function signedByCommunity(reply: Record<string, unknown>, communityDid: string, communities: CommunityReader) {
  const communityDocument = await communities.read(communityDid)
  if (communityDocument.id !== communityDid) return false
  const resolver = { dids: { resolveDidDocument: async () => communityDocument } } as unknown as Agent
  return verifyDocumentProof(resolver, reply, communityDid, { proofPurpose: 'authentication' })
}

/** Check the community's reply to what this phone sent. Never throws: what can't be checked may have gone through. */
export async function checkAnswer(
  reply: unknown,
  shown: ShownStepUp,
  sent: SentAnswer,
  communities: CommunityReader
): Promise<CheckedAnswer> {
  try {
    if (!isObject(reply)) return MAY_HAVE_GONE
    // The reply is to this document, from this community, for this identity.
    if (reply.threadId !== (sent.threadId ?? sent.id)) return MAY_HAVE_GONE
    if (reply.issuer !== shown.communityDid || reply.recipient !== shown.subject) return MAY_HAVE_GONE
    if (!(await signedByCommunity(reply, shown.communityDid, communities))) return MAY_HAVE_GONE

    const payload = isObject(reply.payload) ? reply.payload : undefined
    if (!payload) return MAY_HAVE_GONE

    if (typeof reply.type === 'string' && reply.type.startsWith(ERROR_TYPE_PREFIX)) {
      // A signed refusal: nothing was recorded, whichever answer was sent.
      return { kind: 'notAccepted', theirWords: text(payload.message) }
    }
    if (reply.type !== RESPONSE_TYPE) return MAY_HAVE_GONE

    if (payload.status === 'recorded') {
      // Recorded for the operation the person saw, and only ever after an approval.
      return sent.decision === 'approved' && payload.boundTo === shown.boundTo ? { kind: 'approved' } : MAY_HAVE_GONE
    }
    if (payload.status === 'rejected') {
      // A decline is answered "rejected" too: what was sent says which.
      return sent.decision === 'declined'
        ? { kind: 'declined' }
        : { kind: 'notAccepted', theirWords: text(payload.reason) }
    }
    return MAY_HAVE_GONE
  } catch {
    return MAY_HAVE_GONE
  }
}
