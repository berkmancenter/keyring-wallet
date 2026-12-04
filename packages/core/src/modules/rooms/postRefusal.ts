/**
 * A post that cannot go however often it is sent again: refused on this phone for a reason that will not pass (no
 * right to write, a kind of room Keyring does not write to yet), or refused by the agent or the room's host as not
 * worth retrying. Its bubble and notice say why, and offer no "Tap to try again": a tester tapped one for an hour on
 * 277.8, each tap refused the same way (11-03).
 *
 * A refusal that may pass (the agent or the community not reached, a host's rate limit) is not one of these: the post
 * is offered again as before. Nor is a room's details not loaded: a room's write is offered only while it has them,
 * so at send time it means its community did not answer this listing, or the session was held for another identity,
 * and a later listing reads them again (agentRoomsService `readMyRooms`).
 *
 * @module rooms/postRefusal
 */
import type { TFunction } from 'i18next'

import { roomsStatusText } from './components/roomsStatusText'
import { type RecordFeatures, RoomsHostRefused, RoomsRefused, RoomsUnavailable, type RoomsReason } from './types'

/** Why a post can't be sent: a reason found on this phone, or the code an agent or host refused it with. */
/** `fromHost`: the room's host itself refused it, not the member's agent or Keyring. */
export type PostRefusal = { reason: RoomsReason } | { code: string; twoAuthorities: boolean; fromHost?: true }

/** Reasons that may pass by themselves: a post refused for one of these is offered again. */
const PASSING: ReadonlySet<RoomsReason> = new Set([
  'ok',
  'sample',
  'agentUnknown',
  'communityUnreachable',
  'detailsNotLoaded',
  // The agent hands the identity's keys over when it next connects.
  'keysNotHeld',
])

/**
 * The agent holds two of the room's authority credentials for one persona and will not choose between them
 * (vta `rooms` attenuation, 277.8). It refuses every read and write in that room until one is gone, so no retry helps.
 */
export const holdsTwoAuthorities = (words: string): boolean => /more than one AuthorityCredential/i.test(words)

/** The refusal when it is one no retry can pass; undefined for anything worth sending again. */
export function permanentRefusal(e: unknown): PostRefusal | undefined {
  if (e instanceof RoomsUnavailable) return PASSING.has(e.reason) ? undefined : { reason: e.reason }
  if (e instanceof RoomsRefused && !e.retryable)
    return {
      code: e.code,
      twoAuthorities: holdsTwoAuthorities(e.message),
      ...(e instanceof RoomsHostRefused ? { fromHost: true as const } : {}),
    }
  // The room's rule turned it down before anything was sent (`RecordMembersNotPermitted`): sent again, it is turned down
  // the same way. Only a room whose settings could not be read may take it on a later try.
  if (e instanceof Error && e.name === 'RecordMembersNotPermitted') {
    const features = (e as Error & { features?: RecordFeatures }).features
    if (!features || features.unresolved) return undefined
    // The member's agent is what can't send it (it seals nothing, or won't complete the put): the words say so.
    if (!features.canSeal && !features.hostTakesNone) return { reason: 'agentDoesNotServe' }
    return {
      code: 'recordMembersNotPermitted',
      twoAuthorities: false,
      // The room's server takes no replies (`hostTakesNone`): it is the room that did not accept it.
      ...(features.hostTakesNone ? { fromHost: true as const } : {}),
    }
  }
  return undefined
}

/** Why, in plain words: under a notice that has already said the post did not send. */
export function postRefusalWhy(t: TFunction, refusal: PostRefusal): string {
  return 'reason' in refusal
    ? (roomsStatusText(t, { status: 'unavailable', reason: refusal.reason, detail: '' }, 'write') ??
        (t('Rooms.PostNotTaken') as string))
    : (t(refusal.twoAuthorities ? 'Rooms.PostTwoAuthorities' : 'Rooms.PostNotTaken') as string)
}

/** "Not sent." and why, on the post itself. */
export function postRefusalText(t: TFunction, refusal: PostRefusal): string {
  return t('Rooms.PostNotSentWhy', { why: postRefusalWhy(t, refusal), interpolation: { escapeValue: false } }) as string
}
