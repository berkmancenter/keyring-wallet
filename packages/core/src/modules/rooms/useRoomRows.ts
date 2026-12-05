/**
 * The member's rooms as Messages rows (rooms in Messages, R1, approved 2026-10-30): each room the member holds, with
 * its newest post, when, and how many posts by others came after the last one the member saw. The Messages list
 * merges these rows with its conversations; the Messages tab's badge adds their unread ({@link useRoomsUnreadCount}).
 *
 * Nothing pushes a post to a phone, and every read is a task the member's agent sends one at a time, ahead of the
 * member's own posts. So the rooms are read gently, by one poll for the whole app ({@link useRoomRowsPoll}, from the
 * tab navigator), never per screen:
 * - at once when the app starts with an agent linked, and on coming back to the app (not within
 *   {@link ROWS_RETURN_FLOOR_MS} of the last read);
 * - when Messages comes into view (not within {@link ROWS_FOCUS_FLOOR_MS}), and every {@link ROWS_POLL_MS} only while
 *   it is in view; also while it is in view, when a community a listing skipped can be read again (`onReadable`);
 * - the moment the agent is back, if a read is out or left rooms unread or failed: that read went to a session now
 *   gone, so nothing waits for its next retry;
 * - one room after another, each asked only for what came after the newest post already read; the newest of
 *   that is read in full, and only when it is newer than the post the row already shows. A room's first read is a
 *   window of its newest ROOM_HEAD_WINDOW records (rooms/newestFirstSwitch; the whole room, off), so its unread count
 *   is at most what that window holds: while the member has not seen down to the window's lowest record, the row says
 *   "N+" ({@link RoomRow.unreadMore}).
 *
 * "Seen" is the newest post the member has had on screen in the room (markRoomSeen, from the room screen). It is kept
 * on this phone, per room, as a short hash of the room's ID, so a relaunch neither loses it nor counts old posts as
 * new. A room met for the first time starts seen up to its newest post: nothing written before Messages showed rooms
 * counts as unread. The member's own posts never count.
 *
 * Where the person's agent keeps read markers (real/readMarkers.ts, readMarkerSwitch.ts), what the room screen shows is
 * told to it too, and what it holds is taken here: a room read in the person's browser is read here, a room first met
 * on this phone starts from where they had read it elsewhere, and one marked unread elsewhere is unread here.
 *
 * A room can be hidden from Messages until someone posts in it again ({@link hideRoom}), or until the member shows it
 * again ({@link showRoom}); that is kept on this phone the same way.
 *
 * The rows show as soon as the member's rooms are listed, before any room's posts are read: a room whose posts haven't
 * been read yet is a row that says it is reading, never "No posts yet", and each row fills in as its room is read. A
 * room whose first read failed (on a cold launch the agent may not be ready) stays reading, and the rows are read
 * again soon ({@link ROWS_RETRY_MS}), not only at the next return or Messages coming into view. A read asked for while
 * one is out (Messages coming into view, a return, another agent) runs once that one ends, not never.
 *
 * Each listing of the member's rooms is also handed, whole, to whoever asked for it ({@link onRoomsListed}): the room
 * notices read access ending and access gone from it, including the rooms Messages leaves out.
 *
 * Everything else is in memory only, per rooms service, and not named `*Store`: tier.mjs reads a `.delete(` on such a
 * name as deleting stored records.
 *
 * @module rooms/useRoomRows
 */
import AsyncStorage from '@react-native-async-storage/async-storage'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { useFocusEffect } from '@react-navigation/native'
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'

import { RUN_STARTED_AT } from '../../utils/runStart'
import { onSessionOpened } from './agentSession'
import { toInertText, type InertText } from './inertText'
import { askOffersAgain } from './useRoomOffersCount'
import { failureCategory, logRef } from './roomsLogWords'
import { readNotComing, refusedVersionsWords, type RowCannotRead } from './readNotComing'
import {
  emptyRowsAtStart,
  isRowsAtStartOn,
  isRowsWallet,
  keepRowsAtStart,
  readRowsAtStart,
  type RowAtStart,
} from './rowsAtStart'
import { isNote, newestFirst, placeOf, postOf } from './roomPosts'
import {
  MEMBER_PROFILE_KIND,
  RoomsRefused,
  type Identity,
  type NoteSummary,
  type RoomsService,
  type RoomSummary,
} from './types'
import { isRoomWatchWheneverOpenOn } from './watchWheneverOpenSwitch'
import { isRoomsPartialListingOn } from './partialListingSwitch'
import { isRoomsRowsTogetherOn, ROWS_READ_TOGETHER } from './rowsTogetherSwitch'
import { isRoomsNewestFirstOn, ROOM_HEAD_WINDOW } from './newestFirstSwitch'

/** While Messages is in view: about the offers poll's idle pace, never faster. */
export const ROWS_POLL_MS = 120_000
/** How many of a room's newest records are read to find what its row shows, when the newest are shown nowhere. */
const ROW_READS_MAX = 10
/** Coming back to the app reads again, unless the last read is this recent. */
export const ROWS_RETURN_FLOOR_MS = 60_000
/** Messages coming into view reads again, unless the last read is this recent. */
export const ROWS_FOCUS_FLOOR_MS = 10_000
/** After a read that left a room unread, or failed: read again after each of these in turn, then wait as usual. */
export const ROWS_RETRY_MS = [15_000, 30_000, 60_000] as const
/**
 * How many of Messages' rooms are watched at their hosts (live delivery, `real/roomWatches.ts`): the most recently
 * active, while Messages is in view. The rest are read at {@link ROWS_POLL_MS} as before. An agent holds 64 watches a
 * member and 256 in all; 32 leaves the room screen and other clients room (Alberto's word, L2, 11-11).
 */
export const ROWS_WATCHED_MAX = 32

/** Where the newest post seen in each room is kept: by a hash of the room's ID. */
export const ROOMS_SEEN_KEY = 'rooms.seenVersions'
/** Where hidden rooms are kept, by a hash of the room's ID: the newest post when it was hidden. */
export const ROOMS_HIDDEN_KEY = 'rooms.hiddenUntil'

export interface RoomRowPost {
  /** Who wrote it; absent when the host didn't say. */
  by?: Identity
  mine: boolean
  /** A chat message's words, a note's title, or a file's name. Empty when it couldn't be read. */
  text: string
  kind: 'chat' | 'note' | 'file'
}

export interface RoomRow {
  /** The room's ID: unique among rows, and never a contact's key. */
  key: string
  roomId: string
  roomName: InertText
  /** An ID is shown as an ID ("Room 3f9a…"), never as if the community named it. */
  nameFrom: RoomSummary['nameFrom']
  communityDid: string
  communityName?: InertText
  /** The newest post's time; what Messages sorts by. Undefined for a room with no posts read yet. */
  lastActivityAt?: Date
  /** Posts by others after the newest one the member has seen. */
  unread: number
  /**
   * There may be more unread than `unread`: the room's first read was a window, and the member has not seen down to
   * its lowest record, so records below it after the newest seen were never counted. Shown as "N+".
   */
  unreadMore?: boolean
  lastPost?: RoomRowPost
  /** Its posts not read yet: the row says it is reading, not that there are none. */
  reading?: boolean
  /** A sealed room not joined yet (`RoomSummary.joined`): never read, and the row says so rather than reading. */
  notJoined?: boolean
  /**
   * Its read was refused for a reason asking again will not change (readNotComing): the row says who needs an update
   * rather than reading for ever. Never beside `reading`.
   */
  cannotRead?: RowCannotRead
  /**
   * The row is the last run's (rowsAtStart), not yet replaced by this run's listing: it is `reading`, quietly. Messages
   * shows no spinner on a row it already had (Alberto, 11-24: "in real apps that do messaging we dont see this lag").
   */
  fromLastTime?: boolean
  /** The room's tier and the end of the member's access: what the room's header says before the room is read (Room). */
  tier?: RoomSummary['tier']
  validUntil?: string
}

interface Track {
  newest: number
  seen: number
  /** Others' posts after `seen`: key → version. */
  unread: Map<string, number>
  last?: RoomRowPost
  /** The record `last` came from: if its author takes it back, the row stops quoting it. */
  lastKey?: string
  at?: Date
  actingAs?: Identity
  /**
   * The lowest version the room's first read held, when that read was a window with older records below it: records
   * under it were never counted, so while `seen` is below it the count is a floor ({@link moreUnread}).
   */
  windowFloor?: number
  /**
   * Records the row could not read, and those after them not tried yet, newest first: a later listing asks only what
   * came after `newest`, so it would never list them again. Read again at the next read of the room (review of #1451).
   */
  retry?: NoteSummary[]
}

/** Whether records the first read left below its window may be unread: the member has not seen down to its floor. */
const moreUnread = (track: Track | undefined): boolean =>
  track?.windowFloor !== undefined && track.seen < track.windowFloor - 1

interface Feed {
  service?: RoomsService
  /** Every room read; `rows` leaves out the hidden ones. */
  all?: RoomRow[]
  rows?: RoomRow[]
  /** The rows in `all` kept from a community the last listing skipped for now, by room ID: shown, never read. */
  keptRooms: Set<string>
  failed: boolean
  asking: boolean
  /** A read was asked for while one was out: it runs when that one ends. */
  again: boolean
  lastAsk: number
  /** How many Messages screens are in view: the poll runs only while one is. */
  inView: number
  listeners: Set<() => void>
  /** The rooms the last listing showed, by room ID: a signal reads one of them alone. */
  listed?: Map<string, RoomSummary & { communityDid: string }>
  /** Rooms being read alone on a signal: one at a time each. */
  readingAlone: Set<string>
  /**
   * Rooms signalled while a read of every room was out: read alone once it ends. That read may have read the room
   * before its change, and the signal is spent (one arming, one signal), so dropping it would leave the change to the
   * next two-minute read.
   */
  signalledWhileReading: Set<string>
}

const feed: Feed = {
  keptRooms: new Set(),
  failed: false,
  asking: false,
  again: false,
  lastAsk: 0,
  inView: 0,
  listeners: new Set(),
  readingAlone: new Set(),
  signalledWhileReading: new Set(),
}
// The app's log, from the poll: one line per read, so a tester's report says when the rows came and why not.
let log: ((line: string) => void) | undefined
/**
 * Whether this run said when Messages first had rows to show, which no line marked: the listed line comes only once
 * every room's posts are read, after the rows are shown (11-17). It says how long after launch (runStart), so a cold
 * start's sign-ins and session waits before the read are in the number, and how far into this read, as the listed
 * line counts.
 */
let firstRowsSaid = false
/** Whether this run looked for the last run's rows (rowsAtStart): once, before its first listing. */
let rowsAtStartLooked = false
let keepTimer: ReturnType<typeof setTimeout> | undefined
/** How long the rows settle before they are kept for the next start: a listing publishes once per room read. */
export const ROWS_KEEP_DELAY_MS = 2_000
// Per service, so another agent (and its service) starts with none.
let tracks = new WeakMap<RoomsService, Map<string, Track>>()

const hashOf = (roomId: string) => bytesToHex(sha256(utf8ToBytes(roomId))).slice(0, 16)

/** How many times each room was marked unread on another device this run (adoptReadMarker): a read out across one is stale. */
const markedBack = new Map<string, number>()
let seenVersions: Record<string, number> | undefined
let hiddenUntil: Record<string, number> | undefined
let seenRead: Promise<void> | undefined

const versionsAt = async (key: string): Promise<Record<string, number>> => {
  const versions: Record<string, number> = {}
  try {
    const raw = await AsyncStorage.getItem(key)
    const kept: unknown = raw ? JSON.parse(raw) : {}
    if (kept && typeof kept === 'object')
      for (const [k, v] of Object.entries(kept as Record<string, unknown>)) if (typeof v === 'number') versions[k] = v
  } catch {
    // Nothing kept, or not readable: start from nothing.
  }
  return versions
}

const readSeen = () =>
  (seenRead ??= (async () => {
    seenVersions = await versionsAt(ROOMS_SEEN_KEY)
    hiddenUntil = await versionsAt(ROOMS_HIDDEN_KEY)
  })())

// Written whole each time, never removed key by key: a room's entry goes by writing the rest. One write of a key at a
// time, so the newest lands last whatever the storage's own order: a write asked while one is out waits for it, and
// only the newest of those asked meanwhile is written (rooms read together ask at once).
const writing = new Map<string, Promise<void>>()
const toWrite = new Map<string, string>()
const write = (key: string, value: string): Promise<void> => {
  const done = (async () => {
    try {
      await AsyncStorage.setItem(key, value)
    } catch {
      // Kept in memory for this run; a relaunch starts from what was last kept.
    }
    const next = toWrite.get(key)
    toWrite.delete(key)
    if (next === undefined) writing.delete(key)
    else await write(key, next)
  })()
  writing.set(key, done)
  return done
}
const keep = (key: string, versions: Record<string, number> | undefined): Promise<void> => {
  const value = JSON.stringify(versions ?? {})
  const out = writing.get(key)
  if (!out) return write(key, value)
  toWrite.set(key, value)
  return out
}
const keepSeen = () => keep(ROOMS_SEEN_KEY, seenVersions)
const keepHidden = () => keep(ROOMS_HIDDEN_KEY, hiddenUntil)

const without = (versions: Record<string, number> | undefined, hash: string): Record<string, number> => {
  const { [hash]: _gone, ...rest } = versions ?? {}
  return rest
}

const publish = () => feed.listeners.forEach((listener) => listener())

const rowPostOf = (note: NoteSummary, actingAs: Identity | undefined): RoomRowPost => {
  const post = postOf(note, actingAs)
  const file = post.files[0]
  if (isNote(post)) return { by: post.author, mine: post.mine, text: String(post.title ?? ''), kind: 'note' }
  if (!String(post.text) && file) return { by: post.author, mine: post.mine, text: String(file.name), kind: 'file' }
  return { by: post.author, mine: post.mine, text: String(post.text), kind: 'chat' }
}

/** Reads one room: what came after the newest post already read, and the newest post in full when it changed. */
async function readRoom(service: RoomsService, room: RoomSummary, track: Track | undefined): Promise<Track> {
  const marksBefore = markedBack.get(room.roomId) ?? 0
  const actingAs = track?.actingAs ?? (await service.getRoom(room.roomId)).actingAs
  // A first read is a window of the newest records while rooms/newestFirstSwitch is on; off, the whole room, asked
  // exactly as before. Later reads ask only what came after the newest held, as before.
  const listing = track
    ? await service.listNotes(room.roomId, { sinceVersion: track.newest })
    : isRoomsNewestFirstOn()
      ? await service.listNotes(room.roomId, { head: ROOM_HEAD_WINDOW })
      : await service.listNotes(room.roomId)
  // The room was marked unread on another device while this read was out: the track carried in is from before the
  // mark, and building on it would put back the "seen" the mark took away. Read it afresh, as a room met for the first
  // time is. Asked by the count of marks, not by whether the track is there now: adoptReadMarker drops it and starts a
  // read that refills it at once, so a slower read out across both found a track and put the stale one back. Found in
  // review of #1007.
  if (track && (markedBack.get(room.roomId) ?? 0) !== marksBefore) return readRoom(service, room, undefined)
  // A first listing that stopped early with nothing in it says nothing about the room: still unread, not empty. Only a
  // first read: a listing asked with `sinceVersion` is never complete (types.ts), so this on a refresh would leave every
  // room unread for ever. readAll catches it per room, so the other rooms read on.
  if (!track && listing.notes.length === 0 && !listing.complete) throw new Error('first listing stopped early')
  // What this phone kept, or what the person's agent says they have read on any device, whichever is further on: a
  // phone that never opened the room starts from the marker, not from "all read" (real/readMarkers.ts).
  const here = seenVersions?.[hashOf(room.roomId)]
  const marker = service.roomReadMarker?.(room.roomId)?.version
  const kept = here === undefined ? marker : marker === undefined ? here : Math.max(here, marker)
  if (kept !== undefined && kept !== here) {
    seenVersions = { ...(seenVersions ?? {}), [hashOf(room.roomId)]: kept }
    void keepSeen()
  }
  const next: Track = track
    ? { ...track, unread: new Map(track.unread) }
    : { newest: 0, seen: kept ?? Number.MAX_SAFE_INTEGER, unread: new Map(), actingAs }
  // A member's name record is never counted, nor read for the row: an open room's listing says which records are one
  // (`NoteSummary.kind`); on a sealed room it is told once read, below.
  const isName = (n: NoteSummary) => n.kind === MEMBER_PROFILE_KIND
  const standing = listing.notes.filter((n) => n.status !== 'retracted' && !isName(n))
  for (const note of listing.notes) next.newest = Math.max(next.newest, note.version)
  if (!track && listing.older && listing.notes.length > 0)
    next.windowFloor = listing.notes.reduce((lowest, n) => Math.min(lowest, n.version), Number.POSITIVE_INFINITY)
  // Met for the first time with nothing kept: seen up to its newest post.
  if (next.seen === Number.MAX_SAFE_INTEGER) {
    next.seen = next.newest
    seenVersions = { ...(seenVersions ?? {}), [hashOf(room.roomId)]: next.seen }
    void keepSeen()
  }
  for (const note of standing) {
    if (note.version <= next.seen) continue
    if (postOf(note, actingAs).mine) continue
    next.unread.set(note.key, note.version)
  }
  for (const note of listing.notes) if (note.status === 'retracted') next.unread.delete(note.key)
  // The newest of what came, read in full only if it is newer than the post the row shows: an edit to an older
  // post (a higher version, an earlier time) never takes the row back.
  // A record shown nowhere (a reaction, a withdrawn message) is not the row's: the last thing that is shows instead, or
  // what the row had. A listing's entry can't tell one on a sealed room, so it takes a read each, a few at most.
  // With them, those an earlier read could not read: listed again, the listing's entry is the one used.
  const retried = (track?.retry ?? []).filter((r) => !listing.notes.some((n) => n.key === r.key))
  const candidates = newestFirst([...standing, ...retried]).slice(0, ROW_READS_MAX)
  next.retry = undefined
  for (const [i, candidate] of candidates.entries()) {
    const at = candidate.updatedAt ? new Date(candidate.updatedAt) : undefined
    if (next.at && at && at.getTime() < next.at.getTime()) break
    let read: NoteSummary
    try {
      read = await service.readNote(room.roomId, candidate.key)
    } catch (error) {
      // Refused for good (sealed in an epoch this member was not in, or beyond the history the agent can reach):
      // reading it again changes nothing, so it is passed over, as a record shown nowhere is, and the older ones are
      // read. Kept for the next read, the row would stay reading for ever (review of #1451). Still counted.
      if (error instanceof RoomsRefused && !error.retryable) continue
      // Not read: its listing entry alone would be quoted as an empty chat post, "Message" (283.7: "Member …: Message",
      // and nothing new in the room). Still counted, by design: it is most likely a real post not opened yet, and the
      // room's own screen clears it as it does any. The reads stop here, so an agent that does not answer costs one
      // wait, not ten; this and the older ones not tried are read again next time (review of #1451). Until then the row
      // keeps what it quoted, and with nothing quoted yet it is still reading, never "No posts yet".
      next.retry = candidates.slice(i)
      break
    }
    const post = postOf(read, actingAs)
    const place = placeOf(post)
    // Read, and nothing the room would draw: shown nowhere, or a chat post with no words and no file. Not counted, so
    // the badge says only what the room shows.
    const blank = place === 'chat' && !post.notShown && !String(post.text ?? '') && post.files.length === 0
    if (place === 'nowhere' || blank) next.unread.delete(candidate.key)
    // Nor is one this client can't show: the row quotes words, and it has none.
    if (place === 'nowhere' || blank || post.notShown) {
      if (candidate.key === next.lastKey) {
        next.last = undefined
        next.lastKey = undefined
      }
      continue
    }
    next.last = rowPostOf(read, actingAs)
    next.lastKey = candidate.key
    next.at = at ?? next.at
    break
  }
  return next
}

const rowOf = (
  room: RoomSummary & { communityDid: string },
  track: Track | undefined,
  cannotRead?: RowCannotRead
): RoomRow => ({
  key: room.roomId,
  roomId: room.roomId,
  roomName: room.name,
  nameFrom: room.nameFrom,
  communityDid: room.communityDid,
  communityName: room.communityName,
  lastActivityAt: track?.at && !Number.isNaN(track.at.getTime()) ? track.at : undefined,
  unread: track?.unread.size ?? 0,
  ...(moreUnread(track) ? { unreadMore: true } : {}),
  lastPost: track?.last,
  // Never read: it is reading, unless its read was refused for good, which the row says instead.
  // Read, but its newest post not read yet (that read failed, and is asked again): still reading, not "No posts yet".
  ...(room.joined === false
    ? { notJoined: true }
    : track
      ? !track.last && track.retry?.length
        ? { reading: true }
        : {}
      : cannotRead
        ? { cannotRead }
        : { reading: true }),
  tier: room.tier,
  ...(room.validUntil !== undefined ? { validUntil: room.validUntil } : {}),
})

/**
 * The rooms whose read was refused for a reason asking again will not change, and why, per service. Kept apart from
 * the tracks: a track is what a read found, and such a room has none. A room is taken out when a read of it succeeds.
 */
const refusedReads = new WeakMap<RoomsService, Map<string, RowCannotRead>>()
const cannotReadOf = (service: RoomsService, roomId: string): RowCannotRead | undefined =>
  refusedReads.get(service)?.get(roomId)

/** The line for a room that was not read: why by kind, and for a version refusal who refused and the versions named. */
const notReadLine = (room: { roomId: string; communityDid?: string }, e: unknown): string =>
  `[Rooms:rows] ${logRef(room.roomId)} of ${logRef(room.communityDid)} not read: ${failureCategory(e)}${refusedVersionsWords(e)}`

/** A read of `roomId` ended: with `e` when it failed. Notes a refusal that will not change, and forgets one on success. */
function readEnded(service: RoomsService, roomId: string, e?: unknown): void {
  const why = e === undefined ? undefined : readNotComing(e)
  if (!why) {
    // A success, or a failure the next read may get past: either way the row is not held as refused. A failure after
    // a refusal means something changed (the one behind was updated, and now another thing is in the way).
    refusedReads.get(service)?.delete(roomId)
    return
  }
  let rooms = refusedReads.get(service)
  if (!rooms) refusedReads.set(service, (rooms = new Map()))
  rooms.set(roomId, why)
}

const TIERS: readonly NonNullable<RoomRow['tier']>[] = ['open', 'attributed', 'private', 'unknown']

/**
 * A listed room's row. Until its posts are read, a room the last run's rows already showed keeps that row's time and
 * stays quiet (`fromLastTime`): the listing answering put a spinner on a row the member was already looking at, and
 * took its time away, until the room was read.
 */
const listedRow = (
  room: RoomSummary & { communityDid: string },
  track: Track | undefined,
  before: readonly RoomRow[] | undefined,
  cannotRead?: RowCannotRead
): RoomRow => {
  const row = rowOf(room, track, cannotRead)
  if (!row.reading) return row
  const last = before?.find((shown) => shown.roomId === room.roomId && shown.fromLastTime)
  if (!last) return row
  return { ...row, fromLastTime: true, ...(last.lastActivityAt ? { lastActivityAt: last.lastActivityAt } : {}) }
}

const NAMES_FROM: readonly RoomRow['nameFrom'][] = ['community', 'personal', 'roomId']

/** A row as kept for the next start: what it names, never its newest post's words. */
const keptRowOf = (row: RoomRow): RowAtStart => ({
  key: row.key,
  roomId: row.roomId,
  roomName: row.roomName,
  nameFrom: row.nameFrom,
  communityDid: row.communityDid,
  ...(row.communityName !== undefined ? { communityName: row.communityName } : {}),
  ...(row.lastActivityAt ? { lastActivityAt: row.lastActivityAt.toISOString() } : {}),
  ...(row.notJoined ? { notJoined: true } : {}),
  ...(row.tier !== undefined ? { tier: row.tier } : {}),
  ...(row.validUntil !== undefined ? { validUntil: row.validUntil } : {}),
})

/** A row kept by the last run, shown as reading until the first listing replaces it. Its words read as inert again. */
const rowFromKept = (kept: RowAtStart): RoomRow => ({
  key: kept.key,
  roomId: kept.roomId,
  roomName: toInertText(kept.roomName),
  nameFrom: NAMES_FROM.find((n) => n === kept.nameFrom) ?? 'roomId',
  communityDid: kept.communityDid,
  ...(kept.communityName !== undefined ? { communityName: toInertText(kept.communityName) } : {}),
  ...(kept.lastActivityAt ? { lastActivityAt: new Date(kept.lastActivityAt) } : {}),
  // None until the first listing reads the room: a count kept from the last run is not this run's (Alberto, 11-18).
  unread: 0,
  ...(kept.notJoined ? { notJoined: true } : { reading: true }),
  fromLastTime: true,
  // A tier this build does not name is no tier: the header shows no badge, as for a room whose tier is unknown.
  ...(TIERS.some((tier) => tier === kept.tier) ? { tier: kept.tier as RoomRow['tier'] } : {}),
  ...(kept.validUntil !== undefined ? { validUntil: kept.validUntil } : {}),
})

/**
 * The last run's rows, shown at once on a cold start while the first listing reads (rowsAtStart): once a run, and only
 * while Messages has no rows of this run yet, so a listing that answered first is never replaced by them.
 */
function showRowsAtStart(service: RoomsService): void {
  if (rowsAtStartLooked) return
  rowsAtStartLooked = true
  const agent = service.runsOn
  if (!isRowsWallet(agent)) return
  // Off: nothing is shown, and what an earlier run kept is emptied, so the kill undoes the names at rest too.
  if (!isRowsAtStartOn()) {
    emptyRowsAtStart(agent).catch((e: unknown) =>
      log?.(`[Rooms:rows] the last run's rows were not emptied: ${failureCategory(e)}`)
    )
    return
  }
  readRowsAtStart(agent).then(
    (kept) => {
      if (!kept || feed.service !== service || feed.all !== undefined) return
      feed.all = kept.map(rowFromKept)
      showRows(service)
      publish()
      log?.(
        `[Rooms:rows] ${feed.rows?.length ?? 0} rows from the last run shown, ${Date.now() - RUN_STARTED_AT} ms after launch`
      )
    },
    (e: unknown) => log?.(`[Rooms:rows] the last run's rows were not read: ${failureCategory(e)}`)
  )
}

/** Keeps the rows for the next start once they settle, the most recently active first (rowsAtStart). */
function keepRowsSoon(service: RoomsService): void {
  const agent = service.runsOn
  if (!isRowsWallet(agent) || !isRowsAtStartOn()) return
  if (keepTimer) clearTimeout(keepTimer)
  keepTimer = setTimeout(() => {
    keepTimer = undefined
    if (feed.service !== service || !feed.all) return
    const rows = [...feed.all].sort((a, b) => (b.lastActivityAt?.getTime() ?? 0) - (a.lastActivityAt?.getTime() ?? 0))
    keepRowsAtStart(agent, rows.map(keptRowOf)).catch((e: unknown) =>
      log?.(`[Rooms:rows] the rows were not kept for the next start: ${failureCategory(e)}`)
    )
  }, ROWS_KEEP_DELAY_MS)
}

/**
 * Whether two rows read the same: the room and its community (the row reads names and petnames by the community, and
 * Messages' chips are built from it), its newest post, when, its unread and whether it is reading. `key` is the room's
 * ID.
 */
const sameRow = (a: RoomRow, b: RoomRow): boolean =>
  a.key === b.key &&
  a.communityDid === b.communityDid &&
  a.roomName === b.roomName &&
  a.communityName === b.communityName &&
  a.nameFrom === b.nameFrom &&
  !!a.reading === !!b.reading &&
  a.cannotRead === b.cannotRead &&
  !!a.fromLastTime === !!b.fromLastTime &&
  a.tier === b.tier &&
  a.validUntil === b.validUntil &&
  !!a.notJoined === !!b.notJoined &&
  a.unread === b.unread &&
  !!a.unreadMore === !!b.unreadMore &&
  a.lastActivityAt?.getTime() === b.lastActivityAt?.getTime() &&
  a.lastPost?.text === b.lastPost?.text &&
  a.lastPost?.kind === b.lastPost?.kind &&
  a.lastPost?.mine === b.lastPost?.mine &&
  a.lastPost?.by?.did === b.lastPost?.by?.did &&
  a.lastPost?.by?.identityWords === b.lastPost?.by?.identityWords

/**
 * The rows Messages shows: every room read but the hidden ones. A hidden room someone has posted in since is back,
 * and its entry goes.
 */
function showRows(service: RoomsService): void {
  const byRoom = tracks.get(service)
  let back = false
  feed.rows = (feed.all ?? [])
    .filter((row) => {
      const hash = hashOf(row.roomId)
      const until = hiddenUntil?.[hash]
      if (until === undefined) return true
      if ((byRoom?.get(row.roomId)?.newest ?? 0) <= until) return false
      hiddenUntil = without(hiddenUntil, hash)
      back = true
      return true
    })
    .map(withPreview)
  if (back) void keepHidden()
  lookForPreviews(service)
}

/** A row's newest post as the wallet's kept copy of its room holds it (rooms/messageCache), and when it was written. */
export interface RowPreview {
  post: RoomRowPost
  at: Date
}
/**
 * Reads a kept copy's newest post for a room, given by rooms/messageCache when it is bound (no import cycle): what
 * `service`'s agent holds of the member's communities is read once, then each room as its row comes due.
 */
export type RowPreviewReader = (
  service: RoomsService
) => Promise<((roomId: string) => Promise<RowPreview | undefined>) | undefined>
let previewReader: RowPreviewReader | undefined
let previews: ReadonlyMap<string, RowPreview> = new Map()
/** The rooms whose copies this run (and service) looked at: each once, when its row first reads. */
let previewsAsked = new Set<string>()
/** Rooms whose copies were emptied this run: a read of one already out draws nothing (the review of #1011). */
let previewsDropped = new Set<string>()
/** How many times each room's copy failed to be read this run, and how many tries a room gets. */
let previewTries = new Map<string, number>()
const PREVIEW_TRIES = 2
/** Moves on when every preview comes down and when the service changes: a read already out draws nothing after it. */
let previewGen = 0
/** One room's copy read at a time, so the room screen's own read of its copy waits behind one of these at most. */
let previewChain: Promise<void> = Promise.resolve()

/**
 * A row not read yet this run shows its room's newest post from the wallet's kept copy, at once, instead of an empty
 * line until the room is read (Alberto, 11-25: "Yes, show it at once"). It reads message words at launch, which the
 * rows themselves never keep (rowsAtStart keeps names and times only, 11-17): only what the copy holds, under every
 * check the copy's own read makes (its switch, biometric unlock, the journal, the room's end, the copy's age, one
 * identity). The room's read replaces it, and an emptying of a room's copy takes its preview down
 * ({@link dropRowPreviews}).
 */
function withPreview(row: RoomRow): RoomRow {
  if (row.lastPost || !row.reading || row.notJoined) return row
  const preview = previews.get(row.roomId)
  if (!preview) return row
  const at =
    row.lastActivityAt && row.lastActivityAt.getTime() >= preview.at.getTime() ? row.lastActivityAt : preview.at
  return { ...row, lastPost: preview.post, lastActivityAt: at }
}

/** Gives the reader of the kept copies' newest posts (rooms/messageCache `bindMessageCache`); read at once if due. */
export function readRowPreviewsWith(reader: RowPreviewReader | undefined): void {
  previewReader = reader
  if (reader && feed.service) lookForPreviews(feed.service)
}

const stillReading = (roomId: string): boolean =>
  (feed.rows ?? []).some((row) => row.roomId === roomId && row.reading && !row.notJoined)

/**
 * Looks at the copies of the rows reading now and not looked at yet, the most recently active first (Messages' own
 * order, so the rows on screen fill first), and draws each row as soon as its own copy is read (the review of #1011): no row
 * waits for another's. A row read meanwhile is passed by.
 */
function lookForPreviews(service: RoomsService): void {
  const reader = previewReader
  if (!reader || feed.service !== service) return
  const due = (feed.rows ?? [])
    .filter((row) => row.reading && !row.lastPost && !row.notJoined && !previewsAsked.has(row.roomId))
    .sort((a, b) => (b.lastActivityAt?.getTime() ?? 0) - (a.lastActivityAt?.getTime() ?? 0))
    .map((row) => row.roomId)
  if (due.length === 0) return
  for (const roomId of due) previewsAsked.add(roomId)
  const gen = previewGen
  const current = () => gen === previewGen && feed.service === service
  previewChain = previewChain.then(async () => {
    let found = 0
    let drawn = 0
    let failed = 0
    let failure = ''
    let first: number | undefined
    // A read that fails gives its room back, to be looked at again at the rows' next drawing, twice at most this run;
    // the rooms after it are still read (the review of #1011).
    const failedOn = (roomId: string, e: unknown) => {
      failed++
      failure ||= failureCategory(e)
      const tries = (previewTries.get(roomId) ?? 0) + 1
      previewTries.set(roomId, tries)
      if (tries < PREVIEW_TRIES) previewsAsked.delete(roomId)
    }
    let read: ((roomId: string) => Promise<RowPreview | undefined>) | undefined
    try {
      read = await reader(service)
    } catch (e) {
      for (const roomId of due) failedOn(roomId, e)
    }
    for (const roomId of due) {
      if (!read || !current()) break
      if (!stillReading(roomId)) continue
      let preview: RowPreview | undefined
      try {
        preview = await read(roomId)
      } catch (e) {
        failedOn(roomId, e)
        continue
      }
      if (!preview || !current() || previewsDropped.has(roomId)) continue
      found++
      previews = new Map(previews).set(roomId, preview)
      if (!stillReading(roomId)) continue
      showRows(service)
      publish()
      drawn++
      first ??= Date.now() - RUN_STARTED_AT
    }
    if (failed > 0) log?.(`[Rooms:rows] ${failed} saved copies' newest posts were not read: ${failure}`)
    if (found > 0)
      log?.(
        `[Rooms:rows] ${found} of ${due.length} rooms' newest posts read from the saved copies, ${drawn} rows drawn, the first ${first ?? '-'} ms and the last ${Date.now() - RUN_STARTED_AT} ms after launch`
      )
  })
}

/**
 * A kept copy is being emptied (rooms/messageCache): those rooms' previews come down at once, and a read of one already
 * out draws nothing. Without the rooms (a copy that does not say its room), every preview comes down, and no read
 * already out draws anything; rows listed later are still read from the copies.
 */
export function dropRowPreviews(roomIds?: Iterable<string>): void {
  let next: Map<string, RowPreview>
  if (roomIds === undefined) {
    previewGen++
    next = new Map()
  } else {
    next = new Map(previews)
    for (const roomId of roomIds) {
      previewsDropped.add(roomId)
      next.delete(roomId)
    }
  }
  // Only after the rooms are marked: a room whose read is still out has no preview yet, and the mark is what stops it.
  if (next.size === previews.size) return
  previews = next
  const service = feed.service
  if (!service) return
  showRows(service)
  publish()
}

/** Every preview, its rooms looked at and its reads out, gone: at a change of service and for tests. */
function resetPreviews(): void {
  previews = new Map()
  previewsAsked = new Set()
  previewsDropped = new Set()
  previewTries = new Map()
  previewGen++
}

const shown = (room: RoomSummary): room is RoomSummary & { communityDid: string } =>
  room.source === 'community' && room.standing === 'member' && !!room.communityDid

type Listed = (service: RoomsService, rooms: RoomSummary[]) => void
const listedListeners = new Set<Listed>()

/**
 * The order rooms are read in: the room open on screen first (its reads go ahead of the agent's queue too:
 * RoomsService.roomInView), then the most recently active as last read or last kept, so the rows at the top of Messages
 * stop reading first; the rest as listed.
 */
function readOrder<R extends { roomId: string }>(
  service: RoomsService,
  rooms: readonly R[],
  known: Map<string, Track>
) {
  const shownAt = new Map((feed.all ?? []).map((row) => [row.roomId, row.lastActivityAt?.getTime() ?? 0]))
  const at = (roomId: string) => known.get(roomId)?.at?.getTime() ?? shownAt.get(roomId) ?? 0
  const inView = (roomId: string) => (service.isRoomInView?.(roomId) === true ? 1 : 0)
  return rooms
    .map((room, i) => ({ room, i }))
    .sort((a, b) => inView(b.room.roomId) - inView(a.room.roomId) || at(b.room.roomId) - at(a.room.roomId) || a.i - b.i)
    .map(({ room }) => room)
}

/**
 * Reads `rooms` with `read`: up to {@link ROWS_READ_TOGETHER} at once in {@link readOrder}'s order while
 * rooms/rowsTogetherSwitch is on, and one after another as listed, as before, when it is off.
 */
function readRooms<R extends { roomId: string }>(
  service: RoomsService,
  rooms: readonly R[],
  known: Map<string, Track>,
  read: (room: R) => Promise<void>
): Promise<void> {
  return isRoomsRowsTogetherOn()
    ? readTogether(readOrder(service, rooms, known), ROWS_READ_TOGETHER, read)
    : readTogether(rooms, 1, read)
}

/** Runs `read` over `items`, at most `together` at once, in their order; settles when every one has. */
async function readTogether<T>(items: readonly T[], together: number, read: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const lane = async () => {
    while (next < items.length) await read(items[next++])
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(together, items.length)) }, lane))
}

/** Told of each listing of the member's rooms the poll reads, all of it, the rooms Messages leaves out included. */
export function onRoomsListed(listener: Listed): () => void {
  listedListeners.add(listener)
  return () => void listedListeners.delete(listener)
}

/** Reads every room once (rooms/rowsTogetherSwitch: how many at once). A room that can't be read keeps what was read of it before. */
async function readAll(service: RoomsService): Promise<void> {
  feed.asking = true
  feed.lastAsk = Date.now()
  const began = feed.lastAsk
  try {
    await readSeen()
    showRowsAtStart(service)
    lookForPreviews(service)
    let byRoom = tracks.get(service)
    if (!byRoom) tracks.set(service, (byRoom = new Map()))
    const known = byRoom
    // While the listing waits for every community, each that answers puts its rooms on screen and has them read
    // (rooms/partialListingSwitch); the rows of the communities still to answer stay as they were. Drawn only: nothing
    // is kept for the next start, no listener is told, and the listing that ends replaces it all, as before.
    const readThisAsk = new Set<string>()
    let listingEnded = false
    let partial: { rooms: (RoomSummary & { communityDid: string })[]; answered: Set<string> } | undefined
    let readingPartial: Promise<void> = Promise.resolve()
    // Draws this listing's rows once it has ended (set below): what a partial read that ends after it calls.
    let showListed: () => void = () => undefined
    const showPartial = () => {
      if (!partial || listingEnded || feed.service !== service) return
      const { rooms: answeredRooms, answered } = partial
      const ids = new Set(answeredRooms.map((room) => room.roomId))
      const waiting = (feed.all ?? []).filter((row) => !answered.has(row.communityDid) && !ids.has(row.roomId))
      const next = [
        ...answeredRooms.map((room) =>
          listedRow(room, known.get(room.roomId), feed.all, cannotReadOf(service, room.roomId))
        ),
        ...waiting,
      ]
      const before = feed.all
      if (before && next.length === before.length && next.every((row, i) => sameRow(row, before[i]))) return
      feed.all = next
      feed.failed = false
      showRows(service)
      publish()
      const shownNow = feed.rows ?? []
      if (!firstRowsSaid && shownNow.length > 0) {
        firstRowsSaid = true
        const reading = shownNow.filter((row) => row.reading).length
        log?.(
          `[Rooms:rows] first rows shown: ${shownNow.length}, ${reading} reading, ${Date.now() - RUN_STARTED_AT} ms after launch (${Date.now() - began} ms into this read; ${answered.size} communities answered so far)`
        )
      }
    }
    const onPartial = (rooms: RoomSummary[], answered: readonly string[]) => {
      if (listingEnded || feed.service !== service || !isRoomsPartialListingOn()) return
      const answeredRooms = rooms.filter(shown)
      partial = { rooms: answeredRooms, answered: new Set(answered) }
      showPartial()
      readingPartial = readingPartial.then(() =>
        readRooms(service, answeredRooms, known, async (room) => {
          if (listingEnded || feed.service !== service) return
          if (room.joined === false || readThisAsk.has(room.roomId)) return
          readThisAsk.add(room.roomId)
          try {
            known.set(room.roomId, await readRoom(service, room, known.get(room.roomId)))
            readEnded(service, room.roomId)
          } catch (e) {
            // Read again with the rest once the listing ends.
            readThisAsk.delete(room.roomId)
            readEnded(service, room.roomId, e)
            log?.(notReadLine(room, e))
          }
          // Drawn as it ends, the listing ended or not: a read that ended after it waited for the others in flight.
          if (listingEnded) showListed()
          else showPartial()
        })
      )
    }
    const listed = await service.listMyRooms(isRoomsPartialListingOn() ? { onPartial } : {})
    listingEnded = true
    const rooms = listed.filter(shown)
    // A community this listing skipped for now (a step kept its session as another identity: `heldBack`) keeps the
    // rows already read of it, as they were, until a listing reads it again. Without them its rooms and its chip went
    // from Messages at every such listing, so two communities seldom showed together (1 listing in 12, 277.11). By the
    // community's DID, whichever it is. Nothing more is asked for them: they are shown, not read.
    const skipped = new Set((service.heldBack?.() ?? []).map((c) => c.communityDid))
    const listedIds = new Set(rooms.map((room) => room.roomId))
    // Shown as listed, then again as each room is read: a slow agent delays a room's posts, never its row.
    // Messages and the tab's badge re-render on each publish, so a room whose row reads the same publishes nothing. A
    // failure shown before still clears: the read's `finally` publishes once it ends.
    const show = () => {
      const kept = (feed.all ?? []).filter((row) => skipped.has(row.communityDid) && !listedIds.has(row.roomId))
      feed.keptRooms = new Set(kept.map((row) => row.roomId))
      const next = [
        ...rooms.map((room) => listedRow(room, known.get(room.roomId), feed.all, cannotReadOf(service, room.roomId))),
        ...kept,
      ]
      const before = feed.all
      feed.failed = false
      if (before && next.length === before.length && next.every((row, i) => sameRow(row, before[i]))) return
      feed.all = next
      showRows(service)
      publish()
      keepRowsSoon(service)
      const shownNow = feed.rows ?? []
      if (!firstRowsSaid && shownNow.length > 0) {
        firstRowsSaid = true
        const reading = shownNow.filter((row) => row.reading).length
        log?.(
          `[Rooms:rows] first rows shown: ${shownNow.length}, ${reading} reading, ${Date.now() - RUN_STARTED_AT} ms after launch (${Date.now() - began} ms into this read)`
        )
      }
    }
    // A room read for a partial answer that ends from here on is drawn with this listing's rows.
    showListed = () => {
      if (feed.service === service) show()
    }
    // A room being read for a partial answer finishes before the rooms are read again: never two reads of one room.
    await readingPartial
    if (feed.service === service)
      for (const listener of listedListeners) {
        try {
          listener(service, listed)
        } catch {
          // A listener's failure is its own; the rows read on.
        }
      }
    if (feed.service === service) feed.listed = new Map(rooms.map((room) => [room.roomId, room]))
    if (feed.service !== service) return
    show()
    await readRooms(service, rooms, byRoom, async (room) => {
      if (feed.service !== service) return
      // Not joined: there are no keys to read it with, and asking again every poll only fails again. Read already for
      // a partial answer of this listing: once is enough.
      if (room.joined === false || readThisAsk.has(room.roomId)) return
      try {
        byRoom.set(room.roomId, await readRoom(service, room, byRoom.get(room.roomId)))
        readEnded(service, room.roomId)
      } catch (e) {
        // The next read tries again. Why it did not read is said, by kind only: a row that stayed "reading" through a
        // whole report said nothing of why (34VR-Y58H, 11-03). A refusal asking again will not change ends the row's
        // spinner instead (readNotComing), and the line says who refused and the versions it named.
        readEnded(service, room.roomId, e)
        log?.(notReadLine(room, e))
      }
      if (feed.service !== service) return
      show()
    })
    if (feed.service !== service) return
    watchActive(service)
    // A kept row is not this listing's: it neither asks a retry nor counts as not read, as it did not when it went.
    const reading = (feed.all ?? []).filter((row) => row.reading && !feed.keptRooms.has(row.roomId)).length
    const keptLine = feed.keptRooms.size > 0 ? `, ${feed.keptRooms.size} kept as read before` : ''
    const refused = (feed.all ?? []).filter((row) => row.cannotRead && !feed.keptRooms.has(row.roomId)).length
    const refusedLine = refused > 0 ? `, ${refused} that an update has to come for` : ''
    log?.(
      `[Rooms:rows] ${rooms.length} rooms listed, ${reading} not read yet${refusedLine}${keptLine}, in ${Date.now() - began} ms`
    )
    retrySoon(service, reading > 0)
  } catch {
    if (feed.service === service) {
      log?.(`[Rooms:rows] the rooms were not listed (${Date.now() - began} ms); the rows read before stay`)
      feed.failed = true
      retrySoon(service, true)
    }
  } finally {
    feed.asking = false
    publish()
    if (feed.again) {
      feed.again = false
      // The read asked for reads every room; what was signalled meanwhile waits for it to end, then reads alone.
      refreshRoomRows()
    } else readSignalledWhileReading(service)
  }
}

/** The rooms signalled during a read of every room, each read alone now that it has ended (readOneOnSignal). */
function readSignalledWhileReading(service: RoomsService): void {
  if (feed.service !== service) return
  const signalled = [...feed.signalledWhileReading]
  feed.signalledWhileReading.clear()
  for (const roomId of signalled) void readOneOnSignal(service, roomId)
}

/**
 * While the app is open (or only while Messages is in view, with `watchWheneverOpenSwitch` off), the
 * {@link ROWS_WATCHED_MAX} most recently active rooms read are armed at their hosts, from the newest version read, so a post in one reaches its row on the agent's signal rather than at the next two-minute
 * read. Arming one already armed from that version sends nothing (roomWatches). Where the agent, the host or the release
 * switch can't watch, nothing is armed and the rows read as before.
 *
 * The cap bounds what each call arms, not what stays armed: a room that leaves the top ones, or Messages closing, leaves
 * its watch to lapse at its lease (a week) or fire once. Past the agent's 64 a member, it refuses with `limitReached`
 * and that room is polled (roomWatches), so the cost of a residue is polling, never a missed post.
 */
function watchActive(service: RoomsService): void {
  if (!service.watchRoom || AppState.currentState !== 'active') return
  // Out of view too, where the release says so: else a read that ends on another tab arms nothing, and the unread
  // count waits for Messages to be opened (watchWheneverOpenSwitch).
  if (feed.inView === 0 && !isRoomWatchWheneverOpenOn()) return
  const byRoom = tracks.get(service)
  if (!byRoom) return
  const active = [...(feed.listed?.keys() ?? [])]
    .flatMap((roomId) => {
      const track = byRoom.get(roomId)
      return track ? [{ roomId, track }] : []
    })
    .sort((a, b) => (b.track.at?.getTime() ?? -Infinity) - (a.track.at?.getTime() ?? -Infinity))
    .slice(0, ROWS_WATCHED_MAX)
  for (const { roomId, track } of active) service.watchRoom(roomId, track.newest)
}

/**
 * A room's watch said it changed: read that room alone, show its row, and arm it again from what was read. One read at a
 * time for each room. While a read of every room is out, the room is kept and read alone once that read ends, as any
 * read asked for meanwhile is (`feed.again`): the pass may already have read it before the change.
 *
 * A signal is acted on whenever it comes, Messages in view or not, for as long as the watch armed in view lasts: it
 * costs one read of a room the member is in. A read that fails leaves the room unarmed, on the two-minute read, which
 * arms it again in view (watchActive); nothing retries it sooner.
 */
async function readOneOnSignal(service: RoomsService, roomId: string): Promise<void> {
  const room = feed.listed?.get(roomId)
  const byRoom = tracks.get(service)
  if (feed.service !== service || !room || !byRoom) return
  // Kept, never dropped: the signal is spent, so a change it names would otherwise wait for the two-minute read. During
  // a pass, the pass's end reads it; during this room's own read (a read lane that runs reads side by side lets a pass
  // re-arm it meanwhile), that read's end does.
  if (feed.asking || feed.readingAlone.has(roomId)) {
    feed.signalledWhileReading.add(roomId)
    return
  }
  if (room.joined === false) return
  feed.readingAlone.add(roomId)
  try {
    const track = await readRoom(service, room, byRoom.get(roomId))
    if (feed.service !== service) return
    byRoom.set(roomId, track)
    readEnded(service, roomId)
    const all = feed.all ?? []
    const at = all.findIndex((row) => row.roomId === roomId)
    if (at >= 0) {
      const next = rowOf(room, track)
      if (!sameRow(next, all[at])) {
        feed.all = [...all.slice(0, at), next, ...all.slice(at + 1)]
        showRows(service)
        publish()
      }
    }
    service.watchRoom?.(roomId, track.newest)
  } catch (e) {
    log?.(`[Rooms:rows] ${logRef(roomId)} not read on its signal: ${failureCategory(e)}`)
  } finally {
    feed.readingAlone.delete(roomId)
    // Signalled again while this read was out, and no pass is out to read it: read it again now.
    if (!feed.asking && feed.service === service && feed.signalledWhileReading.delete(roomId))
      void readOneOnSignal(service, roomId)
  }
}

const retry: { timer?: ReturnType<typeof setTimeout>; tries: number; pending?: boolean } = { tries: 0 }

/**
 * After a read that left a room unread, or failed, reads again after the next of {@link ROWS_RETRY_MS}; after the
 * last, it waits for the usual moments. A read that has every room read starts the count again. A retry due while a
 * read is out reads nothing and isn't counted: that read ends by arming the next retry itself, so a retry never queues
 * a read behind one that has just done its work (an ask does: {@link refreshRoomRows}). One due while the app is away reads
 * nothing and waits, with no timer, for the app to come back, which then reads at once (no return floor) and counts it:
 * a cold launch sent straight to the background still has its retries, and nothing wakes the app while it is away.
 */
function retrySoon(service: RoomsService, needed: boolean): void {
  if (retry.timer) clearTimeout(retry.timer)
  retry.timer = undefined
  if (!needed) {
    retry.tries = 0
    return
  }
  if (retry.tries >= ROWS_RETRY_MS.length) return
  const delay = ROWS_RETRY_MS[retry.tries]
  const due = () => {
    retry.timer = undefined
    if (feed.service !== service || feed.asking) return
    if (AppState.currentState !== 'active') {
      retry.pending = true
      return
    }
    retry.tries++
    refreshRoomRows()
  }
  retry.timer = setTimeout(due, delay)
}

const stopRetrying = () => {
  if (retry.timer) clearTimeout(retry.timer)
  retry.timer = undefined
  retry.tries = 0
  retry.pending = false
}

/** Coming back to the app: a retry that came due while away reads now, else a read unless the last is recent. */
const readOnReturn = () => {
  if (!retry.pending) return refreshRoomRows(ROWS_RETURN_FLOOR_MS)
  retry.pending = false
  retry.tries++
  refreshRoomRows()
}

/** The two-minute read, and the same read when a skipped community can be read: only in view, with the app open. */
const readInView = () => {
  if (feed.inView > 0 && AppState.currentState === 'active') refreshRoomRows()
}

/**
 * The agent is back: a read that failed or left a room unread reads now rather than at its retry, and one still out
 * reads again when it ends, since it may have gone to the session just replaced. Rows all read ask nothing.
 */
const readOnAgentBack = () => {
  if (AppState.currentState !== 'active') return
  if (feed.asking || feed.failed || feed.all?.some((row) => row.reading && !feed.keptRooms.has(row.roomId)))
    refreshRoomRows()
}

/** Reads again, unless the last one is under `floor` old. With one out, again once it ends. */
export function refreshRoomRows(floor = 0): void {
  const service = feed.service
  if (!service) return
  if (Date.now() - feed.lastAsk < floor) return
  if (feed.asking) {
    feed.again = true
    return
  }
  void readAll(service)
}

/**
 * The room screen tells the rows the newest post it has shown: the posts up to it are seen. Kept on this phone, so
 * the count is right after a relaunch too.
 */
export function markRoomSeen(
  service: RoomsService | undefined,
  roomId: string,
  version: number,
  createdAt?: string
): void {
  if (!service || service !== feed.service) return
  // Marked unread on another device, and not looked at again here: a screen left open on the room says nothing.
  if (service.roomMarkedUnread?.(roomId)) return
  // The person's agent is told too, so their other devices count the same posts as read. Before the check below: a
  // room already seen this far here may not be at the agent yet, and the service sends nothing the agent already holds.
  service.markRoomRead?.(roomId, { version, ...(createdAt ? { createdAt } : {}) })
  seenTo(service, roomId, version)
}

/** `roomId` is seen up to `version`: kept on this phone, and the row counts only what came after. Forward only. */
function seenTo(service: RoomsService, roomId: string, version: number): void {
  const track = tracks.get(service)?.get(roomId)
  const before = seenVersions?.[hashOf(roomId)] ?? 0
  if (version <= before && (!track || version <= track.seen)) return
  seenVersions = { ...(seenVersions ?? {}), [hashOf(roomId)]: Math.max(version, before) }
  void keepSeen()
  if (!track) return
  track.seen = Math.max(track.seen, version)
  for (const [key, v] of [...track.unread]) if (v <= track.seen) track.unread.delete(key)
  recount(service, roomId, track)
}

/**
 * Where the person's agent says they have read `roomId` to (real/readMarkers.ts). Further on than this phone holds, or
 * told as `further`: the room is seen up to it, as if its screen here had shown it. Behind, and told as `moved`: the
 * room was marked unread on another device, so it is seen only up to there, and read afresh, since the posts between
 * the two were never counted here.
 */
function adoptReadMarker(service: RoomsService, roomId: string, version: number, how: 'further' | 'moved'): void {
  if (service !== feed.service) return
  const hash = hashOf(roomId)
  const track = tracks.get(service)?.get(roomId)
  const before = Math.max(seenVersions?.[hash] ?? 0, track?.seen ?? 0)
  if (how === 'further' || version >= before) return seenTo(service, roomId, version)
  seenVersions = { ...(seenVersions ?? {}), [hash]: version }
  void keepSeen()
  // Counted whether or not a track is held: a read out now carries the track from before this, and must not keep it.
  markedBack.set(roomId, (markedBack.get(roomId) ?? 0) + 1)
  if (!track) return
  tracks.get(service)?.delete(roomId)
  refreshRoomRows()
}

function recount(service: RoomsService, roomId: string, track: Track): void {
  feed.all = feed.all?.map((row) => {
    if (row.roomId !== roomId) return row
    const { unreadMore: _was, ...rest } = row
    return { ...rest, unread: track.unread.size, ...(moreUnread(track) ? { unreadMore: true } : {}) }
  })
  showRows(service)
  publish()
}

/**
 * Hide: takes a room off Messages until someone posts in it again (rooms in Messages, R3). Put away as read: when it
 * comes back, only what came after counts. Kept on this phone. The room stays under My Agent and on its community.
 * Returns the Undo, which puts back exactly what was there.
 */
/** Whether Messages has this room as a row, so that hiding it there means something. */
export const canHideRoom = (roomId: string): boolean => {
  const service = feed.service
  return !!service && !!tracks.get(service)?.has(roomId)
}

export function hideRoom(roomId: string): (() => void) | undefined {
  const service = feed.service
  const track = service ? tracks.get(service)?.get(roomId) : undefined
  if (!service || !track) return undefined
  const hash = hashOf(roomId)
  const before = { hidden: hiddenUntil?.[hash], seen: track.seen, kept: seenVersions?.[hash], unread: track.unread }
  hiddenUntil = { ...(hiddenUntil ?? {}), [hash]: track.newest }
  track.seen = Math.max(track.seen, track.newest)
  track.unread = new Map()
  seenVersions = { ...(seenVersions ?? {}), [hash]: track.seen }
  void keepHidden()
  void keepSeen()
  recount(service, roomId, track)
  return () => {
    hiddenUntil = before.hidden === undefined ? without(hiddenUntil, hash) : { ...hiddenUntil, [hash]: before.hidden }
    seenVersions = before.kept === undefined ? without(seenVersions, hash) : { ...seenVersions, [hash]: before.kept }
    track.seen = before.seen
    track.unread = before.unread
    void keepHidden()
    void keepSeen()
    if (feed.service === service) recount(service, roomId, track)
  }
}

/**
 * Show: puts a hidden room back on Messages now, rather than at the next post (tester feedback, 11-02: there was no
 * way back). What was put away as read stays read. False when the room isn't hidden.
 */
export function showRoom(roomId: string): boolean {
  const hash = hashOf(roomId)
  if (hiddenUntil?.[hash] === undefined) return false
  hiddenUntil = without(hiddenUntil, hash)
  void keepHidden()
  const service = feed.service
  if (service) showRows(service)
  publish()
  return true
}

/** Whether the member hid this room from Messages and nobody has posted in it since. */
export const isRoomHidden = (roomId: string): boolean => hiddenUntil?.[hashOf(roomId)] !== undefined

/** {@link isRoomHidden}, kept current for a screen. */
export function useRoomHidden(roomId: string): boolean {
  return useSyncExternalStore(subscribe, () => isRoomHidden(roomId))
}

/** How many of the member's rooms Messages leaves out because they are hidden: for its "rooms hidden" line. */
export function useHiddenRoomCount(): number {
  return useSyncExternalStore(subscribe, () => (feed.all ?? NO_ROWS).filter((row) => isRoomHidden(row.roomId)).length)
}

/** For tests: forget everything read and kept in memory. */
export function resetRoomRows(): void {
  feed.service = undefined
  feed.all = undefined
  feed.rows = undefined
  feed.keptRooms = new Set()
  feed.failed = false
  feed.asking = false
  feed.again = false
  feed.lastAsk = 0
  feed.inView = 0
  log = undefined
  firstRowsSaid = false
  rowsAtStartLooked = false
  resetPreviews()
  previewReader = undefined
  previewChain = Promise.resolve()
  if (keepTimer) clearTimeout(keepTimer)
  keepTimer = undefined
  tracks = new WeakMap()
  stopRetrying()
  seenVersions = undefined
  hiddenUntil = undefined
  seenRead = undefined
  // A write still out from before ends on its own; what this run keeps does not wait behind it.
  writing.clear()
  toWrite.clear()
}

const subscribe = (listener: () => void) => {
  feed.listeners.add(listener)
  return () => void feed.listeners.delete(listener)
}

/**
 * The one poll, from the tab navigator: starts reading when an agent is linked and the rooms flag is on (a service
 * exists), reads again on coming back to the app, every {@link ROWS_POLL_MS} while Messages is in view, and when the
 * agent is back or a skipped community can be read. Told, not watched in a render: the tab navigator stays as it is.
 */
export function useRoomRowsPoll(
  service: RoomsService | undefined,
  linked: boolean,
  logLine?: (line: string) => void
): void {
  useEffect(() => {
    log = logLine
  }, [logLine])

  useEffect(() => {
    const next = service && linked ? service : undefined
    if (feed.service === next) return
    feed.service = next
    // Another agent's rooms: none of the last one's previews, and its own looked for at its first read.
    resetPreviews()
    stopRetrying()
    feed.all = undefined
    feed.rows = undefined
    feed.keptRooms = new Set()
    feed.listed = undefined
    feed.readingAlone = new Set()
    feed.signalledWhileReading = new Set()
    feed.failed = false
    feed.lastAsk = 0
    publish()
    if (next) refreshRoomRows()
  }, [service, linked])

  useEffect(() => service?.onReadable?.(readInView), [service])

  // A watched room's change, told by the agent: that row reads at once (watchActive arms them).
  useEffect(() => {
    if (!service || !linked) return
    return service.onRoomChanged?.((roomId) => void readOneOnSignal(service, roomId))
  }, [service, linked])

  // Where the person has read a room to on another device, told by their agent: the row counts from there.
  useEffect(() => {
    if (!service || !linked) return
    return service.onRoomReadMarker?.((roomId, marker, how) => adoptReadMarker(service, roomId, marker.version, how))
  }, [service, linked])

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') readOnReturn()
    })
    const timer = setInterval(readInView, ROWS_POLL_MS)
    const stopWatching = onSessionOpened(readOnAgentBack)
    return () => {
      sub?.remove()
      clearInterval(timer)
      stopWatching()
      // Nothing scheduled outlives the poll: a retry due after it unmounts would read for no one.
      stopRetrying()
    }
  }, [])
}

export interface RoomRows {
  /** Empty until the first read answers, and when no agent is linked or the rooms flag is off. */
  rows: readonly RoomRow[]
  /** Reads again at once (pull to refresh). */
  reload(): void
  /** The last read of the member's rooms failed; the rows read before stay. */
  failed: boolean
}

const NO_ROWS: readonly RoomRow[] = []

/** The rows, for Messages: in view, it reads again (within a floor) and keeps the poll going. */
export function useRoomRows(): RoomRows {
  const rows = useSyncExternalStore(subscribe, () => feed.rows ?? NO_ROWS)
  const failed = useSyncExternalStore(subscribe, () => feed.failed)
  useFocusEffect(
    useCallback(() => {
      feed.inView++
      refreshRoomRows(ROWS_FOCUS_FLOOR_MS)
      // A new invite shows where the member looks for it, not at the poll's next two-minute ask (11-17).
      askOffersAgain()
      return () => {
        feed.inView = Math.max(0, feed.inView - 1)
      }
    }, [])
  )
  const reload = useCallback(() => {
    refreshRoomRows()
    askOffersAgain()
  }, [])
  return { rows, reload, failed }
}

/** What the rooms add to the Messages tab's badge: their posts by others the member hasn't seen. */
export function useRoomsUnreadCount(): number {
  return useSyncExternalStore(subscribe, () => (feed.rows ?? NO_ROWS).reduce((sum, row) => sum + row.unread, 0))
}
