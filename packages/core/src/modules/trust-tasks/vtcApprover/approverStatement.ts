/**
 * The approver's statement (`auth/step-up/approver/attest/0.1`) and the answer that carries it
 * (`auth/step-up/approve-response/0.7`).
 *
 * Two signatures, for two purposes: the statement is the approver key's, made for `authentication`; the answer is
 * the identity's, made by the person's agent for `assertionMethod`. This file makes the first and builds the second
 * unsigned. An unsigned answer is never sent: the caller signs it.
 *
 * @module trust-tasks/vtcApprover/approverStatement
 */
import { TypedArrayEncoder, utils } from '@credo-ts/core'
import { ed25519 } from '@noble/curves/ed25519.js'

import { wireTimestamp } from '../documentProof'
import { signWithSigner } from '../module/oobSignIn'

import { frozen, outgoing, type About, type Outgoing } from './outgoing'
import { isCheckedStepUp, type ShownStepUp } from './shownStepUp'

export const ATTEST_TYPE = 'https://trusttasks.org/spec/auth/step-up/approver/attest/0.1'
/** The one version a community answers (VTI 97fda9813, `step_up_response_tasks.rs`). */
export const APPROVE_RESPONSE_TYPE = 'https://trusttasks.org/spec/auth/step-up/approve-response/0.7'

/** What a refusal says when the person gave no words of their own: `deniedReason` is required then. */
export const DECLINED_REASON = 'Declined on this phone'

/** What an approver signs: for this identity, at this community, over this challenge, bound to this value. */
type StatementTerms = {
  /** `stepUp` to approve an action, `enrol` to show this phone holds the key being added. */
  purpose: 'stepUp' | 'enrol'
  subject: string
  audience: string
  challenge: string
  boundTo: string
}

/** The approver key: `sign` asks for Face ID or the fingerprint, and gets the bytes to sign. */
export type Approver = { did: string; sign: (bytes: Uint8Array) => Promise<Uint8Array> }

/** Why a statement was not made. Nothing was sent. */
export type StatementFailure =
  /** Not a step-up that passed every check. */
  | 'notChecked'
  /** Not the statement signed for this step-up. */
  | 'otherStatement'
  /** The request stopped being answerable. */
  | 'expired'
  /** A value the community would refuse. */
  | 'badTerms'
  /** The approver is not an Ed25519 `did:key`, is the identity itself, or is not the one the request was checked for. */
  | 'badApprover'
  /** The key did not make the signature its name promises. */
  | 'badSignature'

export class StatementError extends Error {
  constructor(readonly reason: StatementFailure) {
    super(`approver statement not made: ${reason}`)
    this.name = 'StatementError'
  }
}

const isDid = (value: string) => value.startsWith('did:') && value.length >= 5 && value.length <= 2048
const isText = (value: unknown, min: number, max: number) =>
  typeof value === 'string' && [...value].length >= min && [...value].length <= max

/** The public key an Ed25519 `did:key` names, or undefined for any other. */
function ed25519PublicKeyOf(did: string): Uint8Array | undefined {
  if (!did.startsWith('did:key:z')) return undefined
  try {
    const bytes = TypedArrayEncoder.fromBase58(did.slice('did:key:z'.length))
    return bytes.length === 34 && bytes[0] === 0xed && bytes[1] === 0x01 ? bytes.slice(2) : undefined
  } catch {
    return undefined
  }
}

const wholeSecond = (now: number) => wireTimestamp(new Date(Math.floor(now / 1000) * 1000))

/** A document as the community and the person's agent both require one: the agent signs none with a member missing. */
function envelope(type: string, issuer: string, recipient: string, payload: Record<string, unknown>, now: number) {
  return { id: `urn:uuid:${utils.uuid()}`, type, issuer, recipient, issuedAt: wholeSecond(now), payload }
}

/**
 * A signed statement. The signature is checked here: the community uses the request up before it looks, so a bad one
 * would cost the person the request.
 */
async function signStatement(terms: StatementTerms, approver: Approver, now: number): Promise<Record<string, unknown>> {
  const { purpose, subject, audience, challenge, boundTo } = terms
  if (!isDid(subject) || !isDid(audience) || !isText(challenge, 16, 512) || !isText(boundTo, 1, 256)) {
    throw new StatementError('badTerms')
  }
  const publicKey = ed25519PublicKeyOf(approver.did)
  if (!publicKey || approver.did === subject) throw new StatementError('badApprover')

  const payload = { purpose, subject, audience, challenge, boundTo }
  return signWithSigner(
    envelope(ATTEST_TYPE, approver.did, audience, payload, now),
    async (bytes) => {
      const signature = await approver.sign(bytes)
      if (!isSignatureBy(publicKey, signature, bytes)) throw new StatementError('badSignature')
      return signature
    },
    `${approver.did}#${approver.did.slice('did:key:'.length)}`,
    'authentication'
  )
}

/** Which step-up each statement was signed for, until it is used. */
const SIGNED_FOR = new WeakMap<object, ShownStepUp>()

/**
 * The statement that approves a checked step-up. Its time is looked at before the prompt, and again after: a person
 * may leave the prompt open.
 */
export async function signStepUpStatement(
  shown: ShownStepUp,
  approver: Approver,
  clock: () => number = Date.now
): Promise<Record<string, unknown>> {
  if (!isCheckedStepUp(shown)) throw new StatementError('notChecked')
  if (approver.did !== shown.approverDid) throw new StatementError('badApprover')
  const now = clock()
  if (now >= shown.expiresAt) throw new StatementError('expired')
  const statement = await signStatement(
    {
      purpose: 'stepUp',
      subject: shown.subject,
      audience: shown.communityDid,
      challenge: shown.challenge,
      boundTo: shown.boundTo,
    },
    approver,
    now
  )
  if (clock() >= shown.expiresAt) throw new StatementError('expired')
  SIGNED_FOR.set(frozen(statement), shown)
  return statement
}

export type Enrolment = {
  subject: string
  communityDid: string
  challenge: string
  enrollmentId: string
  /** When the community stops taking it, in milliseconds. */
  expiresAt: number
}

/** Which enrolment each statement was signed for, until it is used. */
const ENROLS = new WeakMap<object, Enrolment & { approverDid: string }>()

/** The enrolment a statement was signed for; asked once, as a statement is used once. */
export function takeEnrolmentOf(statement: object) {
  const enrolment = ENROLS.get(statement)
  ENROLS.delete(statement)
  return enrolment
}

/** The statement that shows this phone holds the key being added, bound to the enrolment's id. */
export async function signEnrolStatement(
  enrolment: Enrolment,
  approver: Approver,
  clock: () => number = Date.now
): Promise<Record<string, unknown>> {
  const { subject, communityDid, challenge, enrollmentId, expiresAt } = enrolment
  // An expiry that is not a time at all would never come.
  if (!Number.isFinite(expiresAt)) throw new StatementError('badTerms')
  const now = clock()
  if (now >= expiresAt) throw new StatementError('expired')
  const statement = await signStatement(
    { purpose: 'enrol', subject, audience: communityDid, challenge, boundTo: enrollmentId },
    approver,
    now
  )
  if (clock() >= expiresAt) throw new StatementError('expired')
  ENROLS.set(frozen(statement), {
    subject,
    communityDid,
    challenge,
    enrollmentId,
    expiresAt,
    approverDid: approver.did,
  })
  return statement
}

function isSignatureBy(publicKey: Uint8Array, signature: Uint8Array, bytes: Uint8Array): boolean {
  try {
    return ed25519.verify(signature, bytes, publicKey)
  } catch {
    return false
  }
}

/** An answer to a checked step-up, unsigned. */
function answer(
  shown: ShownStepUp,
  rest: Record<string, unknown>,
  now: number,
  approver?: About['approver']
): Outgoing {
  if (!isCheckedStepUp(shown)) throw new StatementError('notChecked')
  const payload = { subject: shown.subject, challenge: shown.challenge, ...rest }
  // version-pinned: a community answers 0.7 only (VTI 97fda9813, step_up_response_tasks.rs)
  const document = envelope(APPROVE_RESPONSE_TYPE, shown.subject, shown.communityDid, payload, now)
  return outgoing(document, {
    communityDid: shown.communityDid,
    identityDid: shown.subject,
    expiresAt: shown.expiresAt,
    ...(approver ? { approver } : {}),
  })
}

/** The yes, unsigned: the identity's agent signs it. Only with the statement signed for this step-up, once. */
export function approvedAnswer(shown: ShownStepUp, statement: Record<string, unknown>, now: number = Date.now()) {
  if (SIGNED_FOR.get(statement) !== shown) throw new StatementError('otherStatement')
  SIGNED_FOR.delete(statement)
  const evidence = { kind: 'approverSigned', statement }
  return answer(shown, { decision: 'approved', evidence }, now, { did: shown.approverDid, use: 'stepUp' })
}

/** The no, unsigned: the identity's own signature is all a refusal carries, and it ends the request. */
export const declinedAnswer = (shown: ShownStepUp, now: number = Date.now()) =>
  answer(shown, { decision: 'denied', deniedReason: DECLINED_REASON, evidence: { kind: 'didSigned' } }, now)
