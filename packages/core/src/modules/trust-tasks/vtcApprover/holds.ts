/**
 * Which agents' approver keys are held. A held key signs nothing, and nothing is signed or sent for its agent. A hold
 * does not end a key: it works again once the hold is lifted.
 *
 * An agent is held:
 * - while an unlink of it is under way, and after it, until the stored links are read again;
 * - once it has refused this phone, until the refusal is undone;
 * - every agent, while an unlink that names no agent is under way, and after it until the links are read again;
 * - every agent, from the start, until the stored links have been read once.
 *
 * A read that worked, and has no link to an agent whose unlink is over, ends that agent's keys. A read that failed
 * changes nothing. A refusal alone never ends a key.
 *
 * Every hold started is counted. What was made before a hold started is not signed or sent after it, even once the
 * hold is over: whoever asks starts again.
 *
 * @module trust-tasks/vtcApprover/holds
 */
import { DeviceEventEmitter } from 'react-native'

import {
  VTA_UNLINK_BEGUN_EVENT,
  VTA_UNLINK_OVER_EVENT,
  VTA_UNLINKING_EVENT,
  type UnlinkPair,
} from '../module/unlinkEvent'

/** A name for "every agent", where an unlink names none. Never a DID. */
const EVERY = ''

/** Unlinks under way, by token, with the agent each names. */
const unlinking = new Map<string, string>()
/** Agents whose unlink is over, waiting for a read of the stored links, each with when it was over. */
const toRead = new Map<string, number>()
/** Agents that refused this phone. */
const refused = new Set<string>()
/** The stored links have been read once since the app started. */
let read = false
let started = 0
let overs = 0

DeviceEventEmitter.addListener(VTA_UNLINK_BEGUN_EVENT, ({ token, vtaDid }: UnlinkPair) => {
  unlinking.set(token, vtaDid ?? EVERY)
  started++
})

DeviceEventEmitter.addListener(VTA_UNLINK_OVER_EVENT, ({ token }: UnlinkPair) => {
  // The agent comes from the start, never from the end: an end closes only what its own start opened.
  const vtaDid = unlinking.get(token)
  if (vtaDid === undefined) return
  unlinking.delete(token)
  toRead.set(vtaDid, ++overs)
})

DeviceEventEmitter.addListener(VTA_UNLINKING_EVENT, ({ vtaDid, revoked }: { vtaDid?: string; revoked?: boolean }) => {
  if (!revoked) return
  if (vtaDid) refused.add(vtaDid)
  else toRead.set(EVERY, ++overs)
  started++
})

/** How many holds have started since the app started. */
export const holdCount = (): number => started

/** Whether an agent's approver keys are held now. */
export function isHeld(vtaDid: string): boolean {
  if (!read || toRead.has(EVERY) || toRead.has(vtaDid) || refused.has(vtaDid)) return true
  for (const named of unlinking.values()) if (named === EVERY || named === vtaDid) return true
  return false
}

/** What a read of the hold needs. */
export type HoldReads = {
  /** The stored links, read again. It must throw when the read fails, never answer with an empty list. */
  links: () => Promise<ReadonlyArray<{ vtaDid: string }>>
  /** Whether an agent refuses this phone now. */
  refusedNow: (vtaDid: string) => boolean
}

/** Ends the keys of an agent proven unlinked (ApproverKeys). */
export type EndsKeys = { endForAgent(vtaDid: string): Promise<void> }

/**
 * Read the stored links again, and lift or end what that settles. False when they could not be read: then nothing
 * changes. An agent whose keys could not be ended stays held.
 */
export async function refreshHolds(reads: HoldReads, keys: EndsKeys): Promise<boolean> {
  // Noted before the read: an unlink over during it waits for the next read, as this one may not show it.
  const asked = new Map(toRead)
  let linked: Set<string>
  try {
    linked = new Set((await reads.links()).map((link) => link.vtaDid))
  } catch {
    return false
  }
  for (const [vtaDid, over] of asked) {
    if (vtaDid !== EVERY && !linked.has(vtaDid)) {
      try {
        await keys.endForAgent(vtaDid)
      } catch {
        continue
      }
      refused.delete(vtaDid)
    }
    if (toRead.get(vtaDid) === over) toRead.delete(vtaDid)
  }
  for (const vtaDid of refused) if (linked.has(vtaDid) && !reads.refusedNow(vtaDid)) refused.delete(vtaDid)
  read = true
  return true
}
