import { DeviceEventEmitter } from 'react-native'

import { WALLET_LOCKED_EVENT } from '../../utils/walletLocked'

import { MEMBER_PROFILE_KIND, type NoteSummary } from './types'

/**
 * Members' names for themselves in a room: the `title` of their `memberProfile` record (`rooms/_shared/0.3`
 * `MemberProfileRecord`, trust-tasks-tf at the pin, `specs/rooms/_shared/0.3/member-profile.schema.json`). A name is
 * the member's own claim, not checked by anyone, and applies only in the room it was written in and only to its author.
 *
 * Read from the records the room screen already holds: a sealed room's records once read, and an open room's listing,
 * which shows each name record's kind and title. Nothing more is read for them.
 *
 * Kept in memory while the app runs, per service and room, so the room's other screens (its Members part) can name
 * people too. Nothing is written to the phone; a lock forgets them all, as it does the kept listings.
 *
 * @module rooms/roomNames
 */

/** A record as the choosing rule weighs it: a listing's entry, or the record as read. */
export type NameRecord = Pick<
  NoteSummary,
  'key' | 'version' | 'status' | 'author' | 'kind' | 'title' | 'updatedAt' | 'bodyStoredAt'
>

/** At most this many code points, after Unicode Normalization Form C (`MemberName`). */
export const MEMBER_NAME_MAX = 64
// One line, no control characters (`MemberName`'s pattern): none of U+0000 to U+001F, U+007F to U+009F, U+2028, U+2029.
const notInAName = (char: string): boolean => {
  const n = char.codePointAt(0) ?? 0
  return n <= 0x1f || (n >= 0x7f && n <= 0x9f) || n === 0x2028 || n === 0x2029
}

/**
 * The name a record's title gives, or undefined for none: an empty title, or one of only white space, withdraws the
 * name; one longer than {@link MEMBER_NAME_MAX} code points or holding a control character is no name.
 */
export function memberNameOf(title: unknown): string | undefined {
  if (typeof title !== 'string') return undefined
  const name = title.normalize('NFC').trim()
  const chars = [...name]
  if (!name || chars.length > MEMBER_NAME_MAX || chars.some(notInAName)) return undefined
  return name
}

const storedAt = (r: NameRecord): number => {
  const at = Date.parse(r.bodyStoredAt ?? r.updatedAt ?? '')
  return Number.isNaN(at) ? Number.NEGATIVE_INFINITY : at
}

/**
 * Each author's name in a room, by DID (the spec's reading rule 2): of every `memberProfile` record whose current
 * version is by that author, whatever its key, the one the host stored most recently gives it (`bodyStoredAt`, else
 * `updatedAt`; of two stored at the same time, the greater `version`), and there is no name where that one's title is
 * empty or not a name. A retracted record gives none. A version is its own author's claim, never the record's first
 * author's (rule 3). The order the records come in does not change the answer.
 */
export function roomNamesOf(records: readonly NameRecord[]): ReadonlyMap<string, string> {
  const newest = new Map<string, NameRecord>()
  for (const r of records) {
    const did = r.author?.did
    if (r.kind !== MEMBER_PROFILE_KIND || r.status === 'retracted' || !did) continue
    const held = newest.get(did)
    const later = !held || storedAt(r) > storedAt(held) || (storedAt(r) === storedAt(held) && r.version > held.version)
    if (later) newest.set(did, r)
  }
  const names = new Map<string, string>()
  for (const [did, r] of newest) {
    const name = memberNameOf(r.title)
    if (name) names.set(did, name)
  }
  return names
}

/** How many rooms' names are kept at most. */
export const KEPT_NAMES_MAX = 32

const NONE: ReadonlyMap<string, string> = new Map()
let kept = new WeakMap<object, Map<string, ReadonlyMap<string, string>>>()
let hearingLock = false
const dropAll = () => {
  kept = new WeakMap()
}

/** Keeps the room's names for `service`, for its other screens, until the app stops or the wallet locks. */
export function keepRoomNames(service: object | undefined, roomId: string, names: ReadonlyMap<string, string>): void {
  if (!service) return
  if (!hearingLock) {
    hearingLock = true
    DeviceEventEmitter.addListener(WALLET_LOCKED_EVENT, dropAll)
  }
  let byRoom = kept.get(service)
  if (!byRoom) kept.set(service, (byRoom = new Map()))
  byRoom.delete(roomId)
  byRoom.set(roomId, names)
  while (byRoom.size > KEPT_NAMES_MAX) byRoom.delete(byRoom.keys().next().value as string)
}

/** The room's names kept for `service`: empty when none are. */
export function keptRoomNames(service: object | undefined, roomId: string): ReadonlyMap<string, string> {
  return (service && kept.get(service)?.get(roomId)) || NONE
}

/** For tests: forget every room's names. */
export function resetRoomNames(): void {
  dropAll()
}
