/**
 * The checks on a step-up a community shows this phone (`auth/step-up/requests/show/0.1`), made before the person
 * is asked anything.
 *
 * All of them come first because the community uses the request up before it looks at the answer: one bad answer
 * ends it (VTI 97fda9813, `bound_step_up.rs` `approve_with_statement`). Nothing here prompts, signs or sends.
 *
 * @module trust-tasks/vtcApprover/shownStepUp
 */
import type { Agent } from '@credo-ts/core'

import { verifyDocumentProof } from '../documentProof'
import type { SignInDidDocument } from '../module/oobSignIn'

import { SPECIAL_MEMBERS } from './exactJson'
import { stepUpDigest } from './stepUpDigest'

/** What a hand-off returns the request as, in the one version the community serves. */
export const SHOWN_REQUEST_TYPE = 'https://trusttasks.org/spec/auth/step-up/approve-request/0.5'

/**
 * How far the phone's clock may be from the community's. The community takes a statement made up to 60 seconds
 * outside the request's life; 45 keeps inside that.
 */
export const MAX_CLOCK_DIFFERENCE_MS = 45_000

/** Why a step-up is not put to the person. */
export type StepUpRefusal =
  /** Not the document it should be, or a value in it cannot be read. */
  | 'malformed'
  /** Not signed by the community the code named. */
  | 'notFromCommunity'
  /** For an identity this phone does not have there. */
  | 'otherIdentity'
  /** The phone's clock and the community's differ too much. */
  | 'clock'
  | 'expired'
  /** For a whole session, or with no operation named. */
  | 'notOneOperation'
  /** The community does not take an approver's signature for it. */
  | 'approverNotAccepted'
  /** The community does not list this phone's approver. */
  | 'approverNotListed'
  /** The operation shown is not the one the request is bound to. */
  | 'bindingMismatch'
  /** A number in the operation is one the phone can't hold exactly. */
  | 'numberNotExact'

export class StepUpRefused extends Error {
  constructor(readonly reason: StepUpRefusal) {
    super(`step-up not shown: ${reason}`)
    this.name = 'StepUpRefused'
  }
}

declare const checked: unique symbol

/**
 * A step-up that passed every check: what the person reads, and what the answer copies. Only {@link checkShownStepUp}
 * makes one, and it cannot be changed after.
 */
export type ShownStepUp = {
  readonly [checked]: true
} & Readonly<{
  communityDid: string
  /** The identity the operation acts as. */
  subject: string
  approverDid: string
  challenge: string
  boundTo: string
  /** The community's own words for why it asks. */
  reason: string
  operation: { type: string; payload: Record<string, unknown> }
  /** When the request stops being answerable, in milliseconds. */
  expiresAt: number
}>

export type ShownStepUpExpectations = {
  communityDid: string
  /** The community's DID document, already resolved and verified. */
  communityDocument: SignInDidDocument
  /** This phone's identities at the community. */
  identities: string[]
  /** This phone's approver there for an identity, if it has one. */
  approverOf: (identityDid: string) => string | undefined
  /** The phone's time when the request arrived, in milliseconds: not after the person has read it. */
  receivedAt: number
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/** Counted in characters, as the schemas count, not in the halves JavaScript stores them in. */
const isText = (value: unknown, min: number, max: number): value is string => {
  if (typeof value !== 'string') return false
  const length = [...value].length
  return length >= min && length <= max
}

const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/

function instant(value: unknown): number {
  if (typeof value !== 'string' || !RFC3339.test(value)) throw new StepUpRefused('malformed')
  const time = Date.parse(value)
  if (!Number.isFinite(time)) throw new StepUpRefused('malformed')
  return time
}

/** Whether the phone holds every number in a value exactly, at every level. `readExactJson` is the first check. */
function numbersAreExact(value: unknown): boolean {
  if (typeof value === 'number')
    return Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value))
  if (Array.isArray(value)) return value.every(numbersAreExact)
  if (isObject(value)) return Object.values(value).every(numbersAreExact)
  return true
}

/** Whether a value names a member JavaScript gives a meaning of its own, at any level. */
function namesSpecialMember(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(namesSpecialMember)
  if (!isObject(value)) return false
  return Object.keys(value).some((name) => SPECIAL_MEMBERS.includes(name) || namesSpecialMember(value[name]))
}

const MADE = new WeakSet<object>()

/** Whether a step-up came from {@link checkShownStepUp}, as it left it. */
export const isCheckedStepUp = (step: unknown): step is ShownStepUp => isObject(step) && MADE.has(step)

function frozen<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(frozen)
    Object.freeze(value)
  }
  return value
}

/** The proof's signer, held to the document the caller already resolved: no second look-up. */
function signedByCommunity(document: Record<string, unknown>, expected: ShownStepUpExpectations): Promise<boolean> {
  const resolver = { dids: { resolveDidDocument: async () => expected.communityDocument } } as unknown as Agent
  return verifyDocumentProof(resolver, document, expected.communityDid, { proofPurpose: 'authentication' })
}

/** Check the community's reply to `requests/show`, read with `readExactJson`; the step-up to put to the person, or a {@link StepUpRefused}. */
export async function checkShownStepUp(reply: unknown, expected: ShownStepUpExpectations): Promise<ShownStepUp> {
  if (!isObject(reply) || !isObject(reply.request) || !isObject(reply.operation)) throw new StepUpRefused('malformed')
  const { request, operation } = reply
  if (request.type !== SHOWN_REQUEST_TYPE || !isObject(request.payload)) throw new StepUpRefused('malformed')

  // Who sent it, before anything it says is used.
  if (request.issuer !== expected.communityDid || expected.communityDocument.id !== expected.communityDid) {
    throw new StepUpRefused('notFromCommunity')
  }
  if (!(await signedByCommunity(request, expected))) throw new StepUpRefused('notFromCommunity')

  const { subject, challenge, boundTo, reason, sessionId, accepts, approvers } = request.payload
  if (!isText(subject, 5, 2048) || !isText(challenge, 16, 512) || !isText(reason, 1, 500)) {
    throw new StepUpRefused('malformed')
  }
  if (request.recipient !== subject) throw new StepUpRefused('malformed')
  if (!expected.identities.includes(subject)) throw new StepUpRefused('otherIdentity')

  // The clock before the expiry: on a phone with the wrong time, "expired" would be the wrong thing to say.
  const issuedAt = instant(request.issuedAt)
  const expiresAt = instant(request.expiresAt)
  if (Math.abs(expected.receivedAt - issuedAt) > MAX_CLOCK_DIFFERENCE_MS) throw new StepUpRefused('clock')
  if (expiresAt <= expected.receivedAt) throw new StepUpRefused('expired')

  if (sessionId !== undefined || boundTo === undefined) throw new StepUpRefused('notOneOperation')
  if (!isText(boundTo, 1, 256)) throw new StepUpRefused('malformed')
  if (!Array.isArray(accepts) || !accepts.includes('approverSigned')) throw new StepUpRefused('approverNotAccepted')
  const approverDid = expected.approverOf(subject)
  if (!approverDid || approverDid === subject || !Array.isArray(approvers) || !approvers.includes(approverDid)) {
    throw new StepUpRefused('approverNotListed')
  }

  const { type, payload } = operation
  if (!isText(type, 1, 2048) || !isObject(payload)) throw new StepUpRefused('malformed')
  let recomputed: string
  try {
    if (namesSpecialMember(payload)) throw new StepUpRefused('malformed')
    if (!numbersAreExact(payload)) throw new StepUpRefused('numberNotExact')
    recomputed = stepUpDigest(type, payload, challenge)
  } catch (error) {
    // No canonical form, or nested too deep to walk.
    throw error instanceof StepUpRefused ? error : new StepUpRefused('malformed')
  }
  if (recomputed !== boundTo) throw new StepUpRefused('bindingMismatch')

  const step = frozen({
    communityDid: expected.communityDid,
    subject,
    approverDid,
    challenge,
    boundTo,
    reason,
    operation: { type, payload },
    expiresAt,
  }) as ShownStepUp
  MADE.add(step)
  return step
}
