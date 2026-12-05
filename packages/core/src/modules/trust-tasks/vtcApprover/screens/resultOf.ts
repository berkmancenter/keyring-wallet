/**
 * What the result screen says after an approve or a decline, from what the steps threw (approveFlow). Each refusal
 * has plain words, and a next step where there is one the person can take. After sending began, the answer is never
 * "not approved": it may have gone through.
 *
 * @module trust-tasks/vtcApprover/screens/resultOf
 */
import type { CheckedAnswer } from '../answerCheck'
import { NotAnswered } from '../approveFlow'
import { ApproverKeyError } from '../approverKey'
import { StatementError } from '../approverStatement'
import { NotSent, OutcomeUnknown } from '../communityPost'
import { NotAllowed } from '../gate'
import { StepUpRefused } from '../shownStepUp'

/** The words for why it was not approved. */
export type RefusalKey =
  | 'refusalExpired'
  | 'refusalOtherIdentity'
  | 'refusalMismatch'
  | 'refusalClock'
  | 'refusalIphoneOnly'
  | 'refusalKeyLost'
  | 'refusalLocked'
  | 'refusalAgentRefused'
  | 'refusalAgentUnreachable'
  | 'refusalAgentLeaving'
  | 'refusalAgentNeedsUpdate'
  | 'refusalCommunityUnread'
  /** The community signed a refusal of the approval. */
  | 'refusalNotAccepted'
  | 'refusalOther'

/** A step the person can take from a refusal, besides Done. */
export type NextStep = 'tryAgain' | 'startAgain' | 'setUpAgain'

export type ApprovalResult =
  | { kind: 'approved' }
  | { kind: 'declined' }
  /** Sending began: what came of it is not known. No way to approve again from here. */
  | { kind: 'mayHaveGone' }
  /** The stored links could not be read: nothing was sent. */
  | { kind: 'linksUnread' }
  /** The request names a community this phone has no record of: nothing was sent. */
  | { kind: 'unknownCommunity' }
  /** Face ID was cancelled: back to the request, not a refusal. */
  | { kind: 'cancelled' }
  /** `theirWords`: the community's own reason, when it gave one. Shown as theirs, never as Keyring's. */
  | { kind: 'refused'; words: RefusalKey; next?: NextStep; theirWords?: string }

const refused = (words: RefusalKey, next?: NextStep): ApprovalResult =>
  next ? { kind: 'refused', words, next } : { kind: 'refused', words }

/** Signing as the identity fails with this name (identitySignature, which only the flow may import). */
const IDENTITY_SIGN_ERROR = 'IdentitySignError'

function fromIdentitySigning(reason: unknown): ApprovalResult {
  switch (reason) {
    case 'agentUnreachable':
      return refused('refusalAgentUnreachable', 'tryAgain')
    case 'agentRefused':
      return refused('refusalAgentRefused')
    case 'agentNeedsUpdate':
      return refused('refusalAgentNeedsUpdate')
    case 'notThisIdentity':
      return refused('refusalOtherIdentity')
    default:
      return refused('refusalOther')
  }
}

/** The result screen for the community's reply, once checked (answerCheck). "Approved" comes only from here. */
export function resultOfAnswer(checked: CheckedAnswer): ApprovalResult {
  switch (checked.kind) {
    case 'approved':
      return { kind: 'approved' }
    case 'declined':
      return { kind: 'declined' }
    case 'notAccepted':
      return checked.theirWords
        ? { kind: 'refused', words: 'refusalNotAccepted', theirWords: checked.theirWords }
        : { kind: 'refused', words: 'refusalNotAccepted' }
    default:
      return { kind: 'mayHaveGone' }
  }
}

/** The result screen for what an approve or a decline threw. */
export function resultOfError(error: unknown): ApprovalResult {
  if (error instanceof OutcomeUnknown) return { kind: 'mayHaveGone' }
  if (error instanceof NotAnswered) {
    if (error.reason === 'linksUnread') return { kind: 'linksUnread' }
    return refused(error.reason === 'otherIdentity' ? 'refusalOtherIdentity' : 'refusalMismatch')
  }
  if (error instanceof ApproverKeyError) {
    switch (error.reason) {
      case 'cancelled':
        return { kind: 'cancelled' }
      case 'lost':
        return refused('refusalKeyLost', 'setUpAgain')
      case 'notAvailable':
        return refused('refusalIphoneOnly')
      case 'held':
        return refused('refusalAgentRefused')
      default:
        return refused('refusalOther')
    }
  }
  if (error instanceof NotAllowed) {
    switch (error.reason) {
      case 'expired':
        return refused('refusalExpired')
      case 'locked':
        return refused('refusalLocked', 'startAgain')
      case 'notAvailable':
        return refused('refusalIphoneOnly')
      case 'agentLeaving':
        return refused('refusalAgentLeaving')
      case 'held':
        return refused('refusalAgentRefused')
      default:
        return refused('refusalOther')
    }
  }
  if (error instanceof StatementError) {
    if (error.reason === 'expired') return refused('refusalExpired')
    return refused(error.reason === 'badSignature' || error.reason === 'badTerms' ? 'refusalOther' : 'refusalMismatch')
  }
  if (error instanceof NotSent) {
    const unread = error.reason === 'communityUnread' || error.reason === 'noAddress'
    return unread ? refused('refusalCommunityUnread', 'tryAgain') : refused('refusalOther')
  }
  if (error instanceof StepUpRefused) {
    switch (error.reason) {
      case 'expired':
        return refused('refusalExpired')
      case 'otherIdentity':
        return refused('refusalOtherIdentity')
      case 'clock':
        return refused('refusalClock', 'tryAgain')
      default:
        return refused('refusalMismatch')
    }
  }
  if (error instanceof Error && error.name === IDENTITY_SIGN_ERROR) {
    return fromIdentitySigning((error as Error & { reason?: unknown }).reason)
  }
  return refused('refusalOther')
}
