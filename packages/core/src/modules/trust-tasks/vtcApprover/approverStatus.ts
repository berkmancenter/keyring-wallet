/**
 * Whether this phone approves for an identity at a community, checked against the community's own list of approvers.
 * No screens: the "Approvals on this phone" screen will call it.
 *
 * A key wrongly deleted locks the person out: the community would count an approver nobody holds, and their ordinary
 * passkeys would no longer approve. So a key is deleted only when all of this is certain, and kept otherwise:
 * - the community signed the list, as a reply to this request, and it is a whole list as `list/0.1` defines it;
 * - the key is not on it;
 * - the key is as it was before the request left: a setup that finished meanwhile may be newer than the list;
 * - a key whose setup never finished was sent at least {@link SETTLED_AFTER_MS} before the community's reply, by the
 *   time the community signed: a `redeem/finish` that seemed lost can arrive late, but no invite lives longer.
 *
 * What the list says (VTI 97fda9813, vtc-service `step_up_approver::list`): every live approver of the identity, at
 * most five, never a page of them, and never a revoked one.
 *
 * @module trust-tasks/vtcApprover/approverStatus
 */
import type { Agent } from '@credo-ts/core'

import type { PersonaSignInIdentity } from '../module/signInSteps'

import type { ApproverKeys } from './approverKey'
import { sendToTheCommunity, type CommunityReader } from './communityPost'
import { isObject, readCommunityReply, sentDocument } from './communityReply'
import { ENROL_TYPE, listRequest } from './enrolRequest'
import { withIdentityAgent } from './identitySignature'
import { readHolds } from './linkReads'

/** The longest an invite lives (vtc-service `MAX_INVITE_TTL_SECS`). One setup under it lives five minutes. */
export const SETTLED_AFTER_MS = 24 * 60 * 60 * 1000

/** The most approvers a community keeps for one identity (vtc-service `MAX_PER_SUBJECT`). */
const MOST_APPROVERS = 5
const LIST_MEMBERS = ['approvers', 'ext']
const APPROVER_MEMBERS = ['approverDid', 'subject', 'enrolledAt', 'enrolledVia', 'label', 'lastUsedAt']

export type Checking = {
  agent: Agent
  identity: Pick<PersonaSignInIdentity, 'vtaDid' | 'did' | 'contextId' | 'entryId'>
  communityDid: string
  keys: ApproverKeys
  communities: CommunityReader
  clock?: () => number
}

export type ApproverStatus = {
  /** This phone holds a key the community has bound, as far as this phone knows. */
  approves: boolean
  /** The community's list was read for it just now, or there was nothing to ask. */
  checked: boolean
}

/**
 * The approvers a list names, or nothing when it is not a whole `list/0.1` list for this identity. A member that
 * version does not have could say that the list is one page, or that an approver is revoked: nothing is read past it.
 */
function listedApprovers(payload: Record<string, unknown>, identityDid: string): Set<string> | undefined {
  const { approvers } = payload
  if (!Object.keys(payload).every((name) => LIST_MEMBERS.includes(name))) return undefined
  if (!Array.isArray(approvers) || approvers.length > MOST_APPROVERS) return undefined
  const listed = new Set<string>()
  for (const approver of approvers) {
    if (!isObject(approver) || !Object.keys(approver).every((name) => APPROVER_MEMBERS.includes(name))) return undefined
    if (typeof approver.approverDid !== 'string' || approver.subject !== identityDid) return undefined
    listed.add(approver.approverDid)
  }
  return listed
}

/** Ask the community, and settle this phone's keys by its answer. True when a whole, signed list was read. */
async function settle({ agent, identity, communityDid, keys, communities, clock = Date.now }: Checking) {
  if (!(await readHolds(agent, keys))) return false
  const place = { communityDid, identityDid: identity.did }
  return withIdentityAgent(agent, communityDid, identity, { keys, clock }, async (signOne) => {
    // As they are before the request leaves: a later change is newer than the list may be.
    const seen = await keys.unsettledAt(place)
    const signed = await signOne(listRequest(place, clock()))
    const sent = sentDocument(ENROL_TYPE.list, signed)
    if (!sent) return false
    const answer = await sendToTheCommunity(signed, { communities, keys, clock })
    const reply = await readCommunityReply(answer, sent, place, communities)
    const listed = reply.kind === 'response' ? listedApprovers(reply.payload, identity.did) : undefined
    if (reply.kind !== 'response' || !listed) return false
    for (const key of seen) {
      if (listed.has(key.did)) {
        if (key.state === 'sent') await keys.settleAs(key, 'enrolled')
      } else if (key.state === 'enrolled' || longSent(key.sentAt, reply.issuedAt)) {
        await keys.settleAs(key, 'gone')
      }
    }
    return true
  })
}

/** Whether a key was sent so long before the community signed that nothing sent with it can still bind it. */
const longSent = (sentAt: unknown, signedAt: number | undefined): boolean =>
  typeof sentAt === 'number' && signedAt !== undefined && signedAt - sentAt >= SETTLED_AFTER_MS

/**
 * Check this phone's approver with the community, then say whether it approves. When the community can't be asked, or
 * its answer can't be checked, nothing changes and the answer is what this phone knew.
 */
export async function checkApproverStatus(checking: Checking): Promise<ApproverStatus> {
  const { identity, communityDid, keys } = checking
  const place = { communityDid, identityDid: identity.did }
  const checked = !(await keys.unsettledAt(place)).length || (await settle(checking).catch(() => false))
  return { approves: (await keys.enrolledAt(place)) !== undefined, checked }
}
