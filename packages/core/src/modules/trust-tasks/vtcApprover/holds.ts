/**
 * Which agents' approver keys are held. A held key signs nothing, and nothing is signed or sent for its agent. A hold
 * does not end a key: it works again once the hold is lifted.
 *
 * An agent is held:
 * - unless a session with it is open in which it has let this phone in: it answered a request, with no refusal before
 *   the answer ({@link noteAccepted}). The yes ends with that session;
 * - once it refuses this phone, until a session after that earns a new yes;
 * - while an unlink of it is under way, and after it, until the stored links are read again;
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
/** For each agent, the yes of each open session in which it let this phone in, and has not refused it since. */
const accepted = new Map<string, Set<object>>()
/** How many refusals each agent has sent; under {@link EVERY}, those that named no agent. */
const refusals = new Map<string, number>()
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

/**
 * The agent refused this phone: every yes it gave is taken back, and a request in flight to it no longer counts. With
 * no agent named, every agent's. Said by the session that was refused, and by the link (`revoked`).
 */
export function noteRefused(vtaDid: string | undefined): void {
  const named = vtaDid || EVERY
  refusals.set(named, (refusals.get(named) ?? 0) + 1)
  if (named === EVERY) accepted.clear()
  else accepted.delete(named)
  started++
}

DeviceEventEmitter.addListener(VTA_UNLINKING_EVENT, ({ vtaDid, revoked }: { vtaDid?: string; revoked?: boolean }) => {
  if (revoked) noteRefused(vtaDid)
})

/** How many holds have started since the app started. */
export const holdCount = (): number => started

/** Whether an agent's approver keys are held now. */
export function isHeld(vtaDid: string): boolean {
  if (!read || !accepted.get(vtaDid)?.size || toRead.has(EVERY) || toRead.has(vtaDid)) return true
  for (const named of unlinking.values()) if (named === EVERY || named === vtaDid) return true
  return false
}

declare const ticket: unique symbol
/** Taken before a request is sent to an agent, so that its answer counts only if no refusal came meanwhile. */
export type AcceptTicket = { readonly vtaDid: string; readonly refusals: number; readonly any: number } & {
  readonly [ticket]: true
}

const refusalsOf = (vtaDid: string) => refusals.get(vtaDid) ?? 0

/** Take before sending the request whose answer will say the agent lets this phone in. */
export const acceptTicket = (vtaDid: string): AcceptTicket =>
  ({ vtaDid, refusals: refusalsOf(vtaDid), any: refusalsOf(EVERY) }) as AcceptTicket

/**
 * The agent answered the ticket's request with no refusal: it lets this phone in, for as long as the session the
 * request was sent in. Gives back what ends that yes, for the session to call when it ends. Undefined, and nothing
 * counted, when a refusal came after the ticket was taken.
 */
export function noteAccepted(given: AcceptTicket): (() => void) | undefined {
  if (refusalsOf(given.vtaDid) !== given.refusals || refusalsOf(EVERY) !== given.any) return undefined
  const yes = {}
  const yeses = accepted.get(given.vtaDid) ?? new Set<object>()
  yeses.add(yes)
  accepted.set(given.vtaDid, yeses)
  return () => {
    // A refusal meanwhile has already taken it back; a yes earned after it is another session's.
    const now = accepted.get(given.vtaDid)
    if (now?.delete(yes) && now.size === 0) accepted.delete(given.vtaDid)
  }
}

/** Ends the keys of an agent proven unlinked (ApproverKeys). */
export type EndsKeys = { endForAgent(vtaDid: string): Promise<void> }

/**
 * Read the stored links again, and lift or end what that settles. `links` must throw when the read fails, never answer
 * with an empty list. False when they could not be read: then nothing changes. An agent whose keys could not be ended
 * stays held.
 */
export async function refreshHolds(
  links: () => Promise<ReadonlyArray<{ vtaDid: string }>>,
  keys: EndsKeys
): Promise<boolean> {
  // Noted before the read: an unlink over during it waits for the next read, as this one may not show it.
  const asked = new Map(toRead)
  let linked: Set<string>
  try {
    linked = new Set((await links()).map((link) => link.vtaDid))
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
    }
    if (toRead.get(vtaDid) === over) toRead.delete(vtaDid)
  }
  read = true
  return true
}
