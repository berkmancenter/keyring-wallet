/**
 * Whether a document of this flow may still be signed or sent. Asked just before the agent signs, and again just
 * before sending: the agent can take half a minute, and Face ID as long as the person leaves it open.
 *
 * @module trust-tasks/vtcApprover/gate
 */
import { vtaAgent } from '../module/vtaAgent'

import { ApproverKeys } from './approverKey'
import { approverKeysAvailable } from './availability'
import { holdCount, isHeld } from './holds'
import { lockCount } from './lockCount'
import type { MadeAbout } from './outgoing'
import { isVtcApproverEnabled } from './vtcApproverFlag'

export type NotAllowedReason =
  /** Not on this kind of phone. */
  | 'notAvailable'
  /** The wallet has been locked since it was made. */
  | 'locked'
  /** The agent that signed it is not among this phone's agents now. */
  | 'agentGone'
  /** Switched off. */
  | 'off'
  | 'expired'
  /** The agent that holds the identity is being unlinked, or no longer accepts this phone. */
  | 'agentLeaving'
  /** The agent's approver keys are held (holds), or a hold started since it was made. */
  | 'held'

export class NotAllowed extends Error {
  constructor(readonly reason: NotAllowedReason) {
    super(`not allowed any more: ${reason}`)
    this.name = 'NotAllowed'
  }
}

/** Throws while this phone is letting the agent go, or the agent has let this phone go. */
export function refuseLeavingAgent(vtaDid: string): void {
  const { link, unlinking, unlinkingOthers } = vtaAgent.getState()
  const current = 'vtaDid' in link && link.vtaDid === vtaDid
  // Which agent an unlink under way is for may not be told any more, so every one waits for it.
  if (unlinking || unlinkingOthers?.[vtaDid] === 'unlinking' || (current && link.kind === 'revoked')) {
    throw new NotAllowed('agentLeaving')
  }
}

/** Whether the agent refuses this phone now, for a read of the holds (holds `refusedNow`). */
export function agentRefuses(vtaDid: string): boolean {
  const { link } = vtaAgent.getState()
  return 'vtaDid' in link && link.vtaDid === vtaDid && link.kind === 'revoked'
}

/** The key first, as it must be waited for; then what is known at once, with nothing awaited after it. */
export async function assertStillAllowed(about: MadeAbout, keys: ApproverKeys, clock: () => number): Promise<void> {
  const { communityDid, identityDid, approver, vtaDid, expiresAt, locks, holds } = about
  // The real ones: nothing shaped like them answers for them.
  if (!(keys instanceof ApproverKeys)) throw new TypeError('the gate asks the phone’s own approver keys')
  if (approver && identityDid) await keys.assertUsable({ communityDid, identityDid }, approver.did, approver.use)
  if (!approverKeysAvailable()) throw new NotAllowed('notAvailable')
  if (expiresAt !== undefined && clock() >= expiresAt) throw new NotAllowed('expired')
  if (lockCount() !== locks) throw new NotAllowed('locked')
  if (holdCount() !== holds) throw new NotAllowed('held')
  if (vtaDid) {
    refuseLeavingAgent(vtaDid)
    if (isHeld(vtaDid)) throw new NotAllowed('held')
    if (!vtaAgent.hasAgent(vtaDid)) throw new NotAllowed('agentGone')
  }
  if (!isVtcApproverEnabled()) throw new NotAllowed('off')
}
