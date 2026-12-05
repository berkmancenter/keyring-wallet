/**
 * One answer to a community's step-up request, start to end: approved with this phone's approver key, or declined.
 *
 * Order, all inside one session with the identity's agent:
 * 1. the stored links are read (holds);
 * 2. the session opens, and the agent answers its first request: from then on its yes counts (holds);
 * 3. to approve, the approver key signs the statement (Face ID);
 * 4. the agent signs the answer as the identity;
 * 5. the answer is sent to the community;
 * 6. the session ends, and the agent's yes with it.
 *
 * Nothing calls it yet: the screens will.
 *
 * @module trust-tasks/vtcApprover/approveFlow
 */
import type { Agent } from '@credo-ts/core'

import type { PersonaSignInIdentity } from '../module/signInSteps'

import type { ApproverKeys } from './approverKey'
import type { SentAnswer } from './answerCheck'
import { approvedAnswer, declinedAnswer, signStepUpStatement } from './approverStatement'
import { sendToTheCommunity, type CommunityReader } from './communityPost'
import { withIdentityAgent } from './identitySignature'
import { readHolds } from './linkReads'
import { isCheckedStepUp, type ShownStepUp } from './shownStepUp'

export type NotAnsweredReason =
  /** Not a request the checks let through. */
  | 'notChecked'
  /** The request is for another identity than the one given. */
  | 'otherIdentity'
  /** The stored links could not be read: nothing is signed while that is unknown. */
  | 'linksUnread'

export class NotAnswered extends Error {
  constructor(readonly reason: NotAnsweredReason) {
    super(`not answered: ${reason}`)
    this.name = 'NotAnswered'
  }
}

export type Answering = {
  agent: Agent
  /** The identity the request is for, as this phone keeps it. */
  identity: Pick<PersonaSignInIdentity, 'vtaDid' | 'did' | 'contextId' | 'entryId'>
  keys: ApproverKeys
  communities: CommunityReader
  clock?: () => number
}

/** The community's reply, as it came, and what this phone sent, for `checkAnswer` to match the reply to. */
export type Answered = { answer: unknown; sent: SentAnswer }

/** The sent document's own id and thread, for the reply to be matched to it. */
function sentOf(decision: SentAnswer['decision'], signed: Readonly<Record<string, unknown>>): SentAnswer {
  const { id, threadId } = signed
  if (typeof id !== 'string') throw new NotAnswered('notChecked')
  return typeof threadId === 'string' ? { decision, id, threadId } : { decision, id }
}

/** Steps 1 and 2's checks, before the session: nothing is asked of the agent until they pass. */
async function before(shown: ShownStepUp, { agent, identity, keys }: Answering): Promise<void> {
  if (!isCheckedStepUp(shown)) throw new NotAnswered('notChecked')
  if (identity.did !== shown.subject) throw new NotAnswered('otherIdentity')
  if (!(await readHolds(agent, keys))) throw new NotAnswered('linksUnread')
}

/** Approve: Face ID with the words in `prompt`. */
export async function approveStepUp(shown: ShownStepUp, answering: Answering, prompt: string): Promise<Answered> {
  const { agent, identity, keys, communities, clock = Date.now } = answering
  await before(shown, answering)
  return withIdentityAgent(agent, shown.communityDid, identity, { keys, clock }, async (signOne) => {
    const place = { communityDid: shown.communityDid, identityDid: shown.subject }
    const approver = await keys.signer(place, shown.approverDid, 'stepUp', prompt)
    const statement = await signStepUpStatement(shown, approver, clock)
    const signed = await signOne(approvedAnswer(shown, statement, clock()))
    const sent = sentOf('approved', signed)
    return { answer: await sendToTheCommunity(signed, { communities, keys, clock }), sent }
  })
}

/** Decline: no Face ID, as nothing is approved. */
export async function declineStepUp(shown: ShownStepUp, answering: Answering): Promise<Answered> {
  const { agent, identity, keys, communities, clock = Date.now } = answering
  await before(shown, answering)
  return withIdentityAgent(agent, shown.communityDid, identity, { keys, clock }, async (signOne) => {
    const signed = await signOne(declinedAnswer(shown, clock()))
    const sent = sentOf('declined', signed)
    return { answer: await sendToTheCommunity(signed, { communities, keys, clock }), sent }
  })
}
