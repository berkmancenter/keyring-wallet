/**
 * Setting up approvals on this phone for one identity at one community, start to end. No screens: the setup screens
 * will call it.
 *
 * Order, all inside one session with the identity's agent:
 * 1. the invite link is read on the phone: `https`, on the website the community's own document lists, at
 *    `/admin/enrol-approver`, with the token after `#`. Anything else sends nothing;
 * 2. the stored links are read (holds), and the session opens: the agent answers first, so its yes counts;
 * 3. `redeem/start` goes out, signed by the identity's agent, and the community's signed reply is checked;
 * 4. this phone's approver key is made (or one left from an enrolment that didn't finish is used again), and marked
 *    sent before anything is signed with it;
 * 5. the key signs the enrolment statement (Face ID), and `redeem/finish` goes out, signed by the identity's agent;
 * 6. the community's signed reply must name this key and this identity: then the key is enrolled.
 *
 * The community's expiry is checked before Face ID and after it (signEnrolStatement), and again before the agent signs
 * `redeem/finish` and before it is sent (the gate, from the expiry `redeem/finish` carries). Once it has passed,
 * nothing more is sent.
 *
 * The invite's token and claim code are secrets: they go only into the one document that carries them. No error,
 * log line or record here holds them.
 *
 * @module trust-tasks/vtcApprover/enrolFlow
 */
import type { Agent } from '@credo-ts/core'

import { TRUST_TASK_HTTPS } from '../module/oobSignIn'
import type { PersonaSignInIdentity } from '../module/signInSteps'
import { serviceEndpointOfType } from '../module/triggerLink'

import type { ApproverKeys } from './approverKey'
import { signEnrolStatement, type Enrolment } from './approverStatement'
import { sendToTheCommunity, type CommunityReader } from './communityPost'
import { isObject, readCommunityReply, type SentDocument } from './communityReply'
import { ENROL_TYPE, redeemFinishRequest, redeemStartRequest } from './enrolRequest'
import { withIdentityAgent } from './identitySignature'
import { readHolds } from './linkReads'

export type NotEnrolledReason =
  /** Not an invite link for this community's own website. */
  | 'badLink'
  /** No claim code was given. */
  | 'noClaimCode'
  /** The stored links could not be read: nothing is signed while that is unknown. */
  | 'linksUnread'

/** Certain: nothing more was sent. Its message never names the invite's token or claim code. */
export class NotEnrolled extends Error {
  constructor(readonly reason: NotEnrolledReason) {
    super(`approver not set up: ${reason}`)
    this.name = 'NotEnrolled'
  }
}

export type Enrolling = {
  agent: Agent
  /** The identity this phone's approver is for, as this phone keeps it. */
  identity: Pick<PersonaSignInIdentity, 'vtaDid' | 'did' | 'contextId' | 'entryId'>
  communityDid: string
  keys: ApproverKeys
  communities: CommunityReader
  clock?: () => number
}

export type EnrolResult =
  /** The community bound this phone's key as the identity's approver. */
  | { kind: 'enrolled'; approverDid: string }
  /** The community signed a refusal. `theirWords` is its message, if it gave one. */
  | { kind: 'notAccepted'; theirWords?: string }
  /** Sending began and nothing can be checked. The key stays sent, so a retry uses it again. */
  | { kind: 'mayHaveGone' }

const INVITE_PATH = '/admin/enrol-approver'
const TOKEN = /^(?:.*&)?token=([^&]+)(?:&.*)?$/

/** `scheme://host` of an `https` address, lower-cased, or nothing. */
function originOf(address: string): string | undefined {
  const match = /^https:\/\/([^/?#@]+)(?:[/?#]|$)/i.exec(address.trim())
  return match ? `https://${match[1].toLowerCase()}` : undefined
}

/**
 * The token of an invite link to this community's own website. Read on the phone, before anything is sent. Throws
 * `badLink` for anything else, without the link in its message.
 */
export function inviteToken(link: string, communityDocument: Parameters<typeof serviceEndpointOfType>[0]): string {
  const trimmed = link.trim()
  const origin = originOf(trimmed)
  const site = serviceEndpointOfType(communityDocument, TRUST_TASK_HTTPS)
  if (!origin || !site || originOf(site) !== origin) throw new NotEnrolled('badLink')
  const hash = trimmed.indexOf('#')
  const query = trimmed.indexOf('?')
  // The path ends at a query or at the token's `#`; a query is never where the token is.
  const pathEnd = [query, hash].filter((at) => at >= 0).sort((a, b) => a - b)[0] ?? trimmed.length
  if (trimmed.slice(origin.length, pathEnd) !== INVITE_PATH || hash < 0 || query >= 0) {
    throw new NotEnrolled('badLink')
  }
  const token = TOKEN.exec(trimmed.slice(hash + 1))?.[1]
  if (!token) throw new NotEnrolled('badLink')
  try {
    return decodeURIComponent(token)
  } catch {
    throw new NotEnrolled('badLink')
  }
}

/** The enrolment the community's signed reply to `redeem/start` opens, or nothing if it is not one. */
function enrolmentOf(
  payload: Record<string, unknown>,
  communityDid: string,
  identityDid: string
): Enrolment | undefined {
  const { enrollmentId, challenge, audience, expiresAt } = payload
  if (typeof enrollmentId !== 'string' || !enrollmentId || enrollmentId.length > 256) return undefined
  if (typeof challenge !== 'string' || challenge.length < 16 || challenge.length > 512) return undefined
  if (audience !== communityDid || typeof expiresAt !== 'string') return undefined
  const expires = Date.parse(expiresAt)
  if (!Number.isFinite(expires)) return undefined
  return { subject: identityDid, communityDid, challenge, enrollmentId, expiresAt: expires }
}

const sentOf = (type: string, signed: Readonly<Record<string, unknown>>): SentDocument | undefined =>
  typeof signed.id === 'string'
    ? {
        replyType: `${type}#response`,
        id: signed.id,
        ...(typeof signed.threadId === 'string' ? { threadId: signed.threadId } : {}),
      }
    : undefined

/**
 * Set up this phone as an approver for the identity at the community, from the invite link and its claim code. Face
 * ID asks with the words in `prompt`.
 */
export async function enrolApprover(
  invite: { link: string; claimCode: string },
  enrolling: Enrolling,
  prompt: string
): Promise<EnrolResult> {
  const { agent, identity, communityDid, keys, communities, clock = Date.now } = enrolling
  const claimCode = invite.claimCode.trim()
  if (!claimCode) throw new NotEnrolled('noClaimCode')
  const token = inviteToken(invite.link, await communities.read(communityDid))
  if (!(await readHolds(agent, keys))) throw new NotEnrolled('linksUnread')

  const place = { communityDid, identityDid: identity.did }
  return withIdentityAgent(agent, communityDid, identity, { keys, clock }, async (signOne) => {
    const startSigned = await signOne(redeemStartRequest(place, { token, claimCode }, clock()))
    const startSent = sentOf(ENROL_TYPE.redeemStart, startSigned)
    const startReply = await readCommunityReply(
      await sendToTheCommunity(startSigned, { communities, keys, clock }),
      startSent ?? { replyType: '', id: '' },
      place,
      communities
    )
    if (startReply.kind === 'error') return { kind: 'notAccepted', theirWords: startReply.message }
    const enrolment =
      startReply.kind === 'response' ? enrolmentOf(startReply.payload, communityDid, identity.did) : undefined
    // The invite is spent or not, unknown: nothing more is signed for it.
    if (!startSent || !enrolment) return { kind: 'mayHaveGone' }

    const approverDid = await keys.toEnrol({ ...place, vtaDid: identity.vtaDid })
    // From here the community may have bound it: the key is kept until it is known.
    await keys.markSent(approverDid)
    const approver = await keys.signer(place, approverDid, 'enrol', prompt)
    const statement = await signEnrolStatement(enrolment, approver, clock)

    const finishSigned = await signOne(redeemFinishRequest(statement, undefined, clock()))
    const finishSent = sentOf(ENROL_TYPE.redeemFinish, finishSigned)
    const finishReply = await readCommunityReply(
      await sendToTheCommunity(finishSigned, { communities, keys, clock }),
      finishSent ?? { replyType: '', id: '' },
      place,
      communities
    )
    if (finishReply.kind === 'error') return { kind: 'notAccepted', theirWords: finishReply.message }
    if (!finishSent || finishReply.kind !== 'response') return { kind: 'mayHaveGone' }
    const bound = finishReply.payload.approver
    if (!isObject(bound) || bound.approverDid !== approverDid || bound.subject !== identity.did) {
      return { kind: 'mayHaveGone' }
    }
    await keys.markEnrolled(approverDid)
    return { kind: 'enrolled', approverDid }
  })
}
