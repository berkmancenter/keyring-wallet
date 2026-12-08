/**
 * The real rooms service, R1: what a member reads. The phone talks only to its own agent and to its
 * communities, over the legs it already has (wallet docs/plans/openvtc-rooms-plan/2026-10-25-al.md):
 *
 * - **My rooms** is the community's record (`vtc/rooms/memberships/list`, sent as the persona the phone
 *   joined with) joined with the agent's key custody (`rooms/keys/list`). A room the agent holds keys for
 *   but no community lists is `source: 'custody'`.
 * - **Notes**: the agent lists and opens them (`rooms/keys/browse`, `rooms/keys/read`). The agent makes the
 *   host call itself, and the host comes from the membership. The phone never talks to a host and never
 *   holds a room key.
 *
 * - **Offers** are the community's (`vtc/rooms/offers/list`, sent as the persona). Accepting stores the offer's
 *   credentials in the agent's vault and, on a sealed room, has the agent mint the KeyPackage and join from the
 *   Welcome the community answers with. The phone never holds a room key or a KeyPackage's private half.
 *   Renewals the listing carries are stored in place of the credentials they renew; they are never accepted.
 *
 * - **Writes and curation** are requests to the room's host, completed as the member by the agent
 *   (`rooms/keys/act`), which inserts the member's presentation and signs; the phone sends the completed document
 *   to the host unchanged, over the same DIDComm session it reaches the community on. The phone adds nothing to it
 *   and holds no key that could. On an `attributed` room the record is first signed as the member and sealed by
 *   the agent (`rooms/keys/seal/0.2`), so the host holds only ciphertext. `private` rooms are not written to yet.
 *
 * Files and agent access are later phases and report `clientNotBuilt`.
 */
import { TypedArrayEncoder } from '@credo-ts/core'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { DeviceEventEmitter } from 'react-native'

import { WALLET_LOCKED_EVENT } from '../../../utils/walletLocked'
import { sizeFailure } from '../../chat/media/checkAttachment'
import { readImageHeader } from '../../chat/media/imageHeader'
import { deriveCapabilities, deriveRoomCapabilities } from '../capabilities'
import { inertFlags, toInertText } from '../inertText'
import { chatMessageText, reactionValueOfBody } from '../roomPosts'
import { newThrowawayKey } from '../../trust-tasks/module/oobSignIn'
import { consentPendingOf } from '../../trust-tasks/module/VtaClient'
import { VtiRefusal } from '../../trust-tasks/module/vtiAgent'
import { roomRef } from '../roomRef'
import { ACCEPT_FROM_PREVIEW_MAX_AGE_MS, isAcceptFromPreviewOn } from '../acceptFromPreviewSwitch'
import { holdsTwoAuthorities, permanentRefusal } from '../postRefusal'
import { emptyMessageCache, isCacheWallet } from '../messageCache'
import { type SentListing, sentListing } from '../listingOrder'
import { windowOf } from '../listingWindow'
import { isRoomsNewestFirstOn } from '../newestFirstSwitch'
import { isRoomsPartialListingOn } from '../partialListingSwitch'
import { nobodyAnswered } from '../readNoAnswer'
import { failureCategory, logRef } from '../roomsLogWords'
import { takesRepliesOrReactions } from '../recordPermits'
import { keepRecordsOn, recordsWereOnAt } from '../recordsWereOn'
import type {
  AgentContextOptOutRecord,
  AgentGrant,
  CommunityRoomMember,
  HeldBackCommunity,
  Identity,
  Note,
  ListNotesOptions,
  NoteList,
  NoteSummary,
  OfferPreview,
  OpenedFile,
  Room,
  RoomCapabilities,
  RoomFile,
  RoomOffer,
  RoomReadMarker,
  RoomsCapabilities,
  RoomsOperation,
  RoomsService,
  RoomsTransferOptions,
  RoomSummary,
  WriteDraft,
  WritePreview,
  RecordFeatures,
  RecordWrite,
} from '../types'
import {
  NOTE_BODY_MAX,
  NOTE_TITLE_MAX,
  PREVIEW_TOKEN_TTL_MS,
  RoomsConflict,
  RoomsHostRefused,
  RoomsPreviewExpired,
  RoomsRefused,
  RoomsNoAnswer,
  RoomsUnavailable,
} from '../types'

import type { ConsentHolds } from './consentHolds'
import { RoomWatches } from './roomWatches'
import { isRoomLiveWatchOn } from '../liveWatchSwitch'
import { isRoomReadMarkerOn } from '../readMarkerSwitch'
import { RoomReadMarkers } from './readMarkers'
import { OPEN_FILE_BYTES, openRoomFile, type OpenFileCopy } from './files/open'
import { checkSender, type ResolveSender } from './files/sender'
import { TextSenderCount } from './files/textSenderCount'
import {
  GOVERNED_BODY_MEMBERS,
  governedMembersIn,
  keptMembers,
  listsAgentNotice,
  listsMemberNames,
  messageMembers,
  RecordMembersNotPermitted,
  recordTime,
  RecordSendingOff,
  requirePermitted,
  requireReactionValue,
  type WrittenMembers,
} from './recordWrites'
import { mentionsMember } from '../../connected-agents/rooms/mentions'
import { isRoomReadsEnabled } from '../../connected-agents/roomReadsFlag'
import { AGENT_CONTEXT_MEMBER, listsOptOut, OPT_OUT_KIND, optOutMembers } from '../../connected-agents/rooms/roomOptOut'
import { memberNameOf } from '../roomNames'
import {
  isRoomNameWritingOn,
  ROOM_NAME_RESEND_DISTANCE,
  ROOM_NAME_RESENDS_ON_ITS_OWN,
  ROOM_NAMES_IN_OPEN_ROOMS,
} from '../roomNameWritingSwitch'
import { holdRoomFileTransfer, sweepRoomFileCopiesOnce } from './files/tempCopies'
import {
  KEYS_ACT_TYPES,
  OFFERS_LIST_TYPES,
  parseAccept,
  parseActed,
  parseBlobChunk,
  parseBlobDownload,
  parseBrowse,
  parseCurate,
  parseFileKey,
  parseKeyPackage,
  KEYS_LIST_TYPES,
  parseKeysList,
  parseMemberships,
  parseOffers,
  parsePut,
  parseRead,
  parseReadBatch,
  parseSealed,
  parseVaultQuery,
  recordUnopenedReason,
  refusalCode,
  ROOMS_TASK,
  vaultCredentialSubject,
  type FileManifest,
  type HeldRoom,
  MEMBER_PROFILE_KIND,
  type OfferRecord,
  type OpenedRecord,
  type RecordMeta,
  parseProfileRead,
  type RenewalRecord,
  type RoomMembershipRecord,
} from './wire'
import type { DoorAnswer, RoomDoors } from './files/door'
import { SLOW_HOST_FILE_BYTES, UPLOAD_TASK, uploadFile, uploadLimitFor, uploadSegmentFor } from './files/upload'

/** A community this phone belongs to, and the persona it belongs as. */
export interface RoomsCommunity {
  did: string
  name?: string
  personaDid: string
  /** The community's identity words for the persona, when it supplied them. */
  identityWords?: string
}

/** What the service needs from the rest of the app. The adapter wires it to VtaClient and vtiAgent. */
export interface RoomsBackend {
  /**
   * The app's agent this backend talks through. An unlock restarts that same agent, and a service registered
   * again for it is the one already registered (register.ts).
   */
  readonly runsOn?: object
  agentLinked(): boolean
  /** The agent's `trust-task-discovery` answer; undefined when it could not be asked. */
  agentServedTypes(): Promise<readonly string[] | undefined>
  /**
   * Moves when the backend's answer to `agentServedTypes` has changed since it was last given (the real backend gives
   * the agent's last answer at once and asks again behind, agentLastKnownSwitch.ts). The answer held here is read
   * again when it has moved. Absent: an answer, once held, stands until a refresh.
   */
  agentServedStamp?(): number
  /** Send a Trust Task to the person's own agent; resolves with the response payload. */
  agentTask(
    type: string,
    payload: Record<string, unknown>,
    /**
     * `waitForConsent: false`: a task held for consent is refused at once, instead of waiting for the grant.
     * `inView`: a read the open room's screen asks, which may go ahead of the agent's queue (VtaClient `Priority`).
     * `personStarted`: a step of an action the person started and is watching (accepting an offer, joining from its
     * Welcome), which may go ahead of the agent's queue (VtaClient `Priority.person`).
     */
    options?: { timeoutMs?: number; waitForConsent?: boolean; inView?: boolean; personStarted?: boolean }
  ): Promise<unknown>
  communities(): Promise<RoomsCommunity[]>
  /** Send a Trust Task to a community as this phone's persona for it; resolves with the response payload. */
  communityTask(communityDid: string, type: string, payload: Record<string, unknown>): Promise<unknown>
  /**
   * Deliver a document the agent completed (`rooms/keys/act`) to `recipientDid` unchanged, over the session to
   * `communityDid`; resolves with the response payload.
   */
  sendCompleted(communityDid: string, recipientDid: string, document: Record<string, unknown>): Promise<unknown>
  /** A fresh random identifier (a UUID). */
  newId(): string
  leaveCommunity(communityDid: string): Promise<void>
  /**
   * The identities this phone left a community as and holds no more, and those a community removed that are a member
   * of no other. The agent keeps its keys to their rooms after a leave or a removal (no task drops them), so those
   * rooms are not shown from custody. Absent: every held room is.
   */
  departedPersonas?(): Promise<string[]>
  decodeBase64Url(value: string): string
  encodeBase64Url(text: string): string
  /** The offers hidden on this phone, by `offerId`. Upstream has no decline, so this is all hiding is. */
  hiddenOffers(): Promise<string[]>
  hideOffer(offerId: string): Promise<void>
  /**
   * A step worth a line in the log: one that went wrong without failing the operation, or one whose outcome a report
   * could not otherwise tell.
   */
  warn(message: string): void
  /**
   * True for a community task refused because a step keeps this phone's community session as another identity
   * (vtiAgent `VtiSessionHeld`): not now, rather than unreachable. Absent: no refusal is.
   */
  sessionKept?(error: unknown): boolean
  /** Resolves once a task to `communityDid` would no longer be refused that way (vtiAgent `whenFree`). */
  sessionFree?(communityDid: string): Promise<void>
  /** What uploading a file needs besides the agent and the community session. Absent: uploads are not built here. */
  uploads?: RoomsUploadBackend
  /** Where an opened file's copy lives while it is shown. */
  fileCopies?: RoomFileCopies
  /**
   * A file's author's DID document, to check who shared it (`files/sender.ts`). Fetching it tells the author's host
   * this phone is reading, so each author's is fetched at most once until the wallet locks. Absent: who shared a file
   * is never confirmed.
   */
  resolveSender?: ResolveSender
  /**
   * Lets `sendRecord` send. The real backend reads it from the release's switch (`recordSendingSwitch.ts`) each time it
   * is asked, so a release that turns sending off has it off everywhere; tests set it themselves.
   */
  readonly recordSending?: boolean
  /**
   * When the agent last held a rooms task for consent, kept across launches (consentHolds.ts): a task it held is not
   * sent to it again for a day. Absent (a backend with nowhere to keep it): a hold stops that task for this session only.
   */
  readonly consentHolds?: ConsentHolds
  /**
   * Hear the agent's room change signals (`rooms/keys/changed/0.1`), as pushed. Returns the way to stop hearing. Absent:
   * no signal arrives, and every room is polled.
   */
  onRoomSignal?(listener: (payload: Record<string, unknown>) => void): () => void
  /**
   * Hear each renewal of the session to the agent (its socket reopened, the session replaced, the link back after a
   * drop): a watch asked on the old socket may never be answered, so every watch held is asked again. Returns the way
   * to stop hearing. Absent: watches are left as they are.
   */
  onAgentSessionRenewed?(listener: () => void): () => void
  /**
   * Hear the agent's notice that a read marker moved on another of the person's devices
   * (`rooms/keys/read-marker/moved/0.1`), as pushed. Returns the way to stop hearing. Absent: a marker changed elsewhere
   * is learned at the next key list.
   */
  onRoomReadMarkerMoved?(listener: (payload: Record<string, unknown>) => void): () => void
  /**
   * Lets rooms be watched and their signals read (live delivery). The real backend reads it from the release's switch
   * (`liveDeliverySwitch.ts`) each time it is asked. Anything but `true`, absent included, is off: every room polls.
   */
  readonly liveDelivery?: boolean
}

/** The picked file, and the room host's HTTPS Trust Task door, which an upload's single-use key sends to. */
export interface RoomsUploadBackend extends RoomDoors {
  /** A picked file's bytes, whole. */
  readFile(uri: string): Promise<Uint8Array>
}

/** The local copies of opened files. */
export interface RoomFileCopies {
  /** A new, empty copy for a file of this untrusted `name`. */
  create(name: string): Promise<OpenFileCopy>
  /** Deletes a finished copy. Never rejects. */
  release(localUri: string): Promise<void>
}

/** What the service needs besides the backend. Tests replace the clock and the wait between retries. */
export interface AgentRoomsOptions {
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/** How long a room whose listing was refused as `unsupportedVersion` is answered from that refusal: 30 minutes. */
export const UNSERVED_LISTING_MS = 30 * 60 * 1000

/**
 * The custody tasks that pick the member they act as (vta-service `room_member.rs`, MEMBER_EXT): browse, read, open,
 * file-key, backfill, chain, commit, profile read and seal, at any version (Keyring sends no profile write). Not `read-marker`, `key-package`, `welcome`,
 * `list`, `watch` or `act` (which names its member as the document's issuer).
 */
/** A read of a room's records: what the open room's screen waits for (roomInView). */
const ROOM_READ_TASK = /\/rooms\/keys\/(browse|read)\/\d/
const CUSTODY_TASK = /\/rooms\/keys\/((browse|read|open|file-key|backfill|chain|commit|seal)|profile\/read)\/\d/

/** Keyring's and the agent's extension namespace on rooms tasks. */
const ROOMS_EXT = 'org.openvtc.rooms'

/** A member the agent takes: a DID, never a DID URL. */
const MEMBER_DID = /^did:[^#]+$/

const asRecord = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined

/** The operations this phase implements. */
export const R1_BUILT: ReadonlySet<RoomsOperation> = new Set<RoomsOperation>([
  'listMyRooms',
  'getRoom',
  'listNotes',
  'readNote',
  'leaveViaCommunity',
])

/** The operations this build implements: R1, joining by a community's offer, and writing notes. */
export const BUILT: ReadonlySet<RoomsOperation> = new Set<RoomsOperation>([
  ...R1_BUILT,
  'listOffers',
  'acceptOffer',
  'hideOffer',
  'write',
  'curate',
  'listFiles',
  'openFile',
  'uploadFile',
])

/**
 * A post's record key, from its idempotency key: the same on every retry, so a post sent again after its answer
 * was lost meets itself (create-only) instead of landing twice. Opaque, as a sealed room's keys must be: "a random
 * identifier, never a descriptive slug" (room schema `RecordMetadata.key`). It began "note/" before 277.8.
 */
export function postKey(idempotencyKey: string): string {
  return bytesToHex(sha256(utf8ToBytes(`keyring.rooms.post|${idempotencyKey}`))).slice(0, 32)
}

/**
 * How many times a sealed note is sealed again when another write took the version it was sealed for, as upstream's
 * CLI does (`pnm rooms put`, VTA 0.67).
 */
const SEALED_WRITE_ATTEMPTS = 4

/**
 * How long the agent's key list, as last read, answers a write's question "which epoch is this room at?"
 * (recordFeaturesIn) without asking again. An epoch moves only when the room's membership does. A write that fails
 * forgets the list (writeSealed), so the next asks afresh. Each list asked for any reason refreshes it. A key list on
 * every write was one of five trips in a row for each message in a room that takes records (IN-776).
 */
export const HELD_FRESH_MS = 5 * 60_000

/**
 * How long a room's newest version, as a listing of the service found it, stands for the room's head when a sealed
 * write is sent, in place of a listing of the whole room (writeSealed). Only while the room is watched, so a change
 * since would have been signalled; not always read: a signal that comes while a failed poll still owes its skipped
 * ticks is not read early (useRoomPosts), and a room left and come back to may have moved between its watches. A
 * wrong guess is a version race: the host stores the record at its next
 * version, sealed for another, and the write seals and puts it again at the version the host gave
 * (SEALED_WRITE_ATTEMPTS). Such a record opens anyway on the reader's agent since VTI #2452 (vta-service 0.75.0,
 * 2026-11-05): a stored seal with no `version` (this phone's puts send none, wire.ts `parseSealed`) is read at its
 * version and then each earlier one (`rooms/keys/read`, `Search::Earlier`), so it opens at the version it was sealed
 * for (`sealedAt`). Only an agent older than that cannot open it, so a write cut short between the two puts costs
 * nothing on current agents. Read at source (vta-service 0.75.0 through 0.87.2 and VTI main), not measured on a phone.
 * Two minutes is the watched room's own poll.
 */
export const HEAD_FRESH_MS = 120_000

/** How many times a file's chunk is asked for when no answer comes. A long file meets a dropped answer sooner or later. */
const FILE_CHUNK_ATTEMPTS = 3

/**
 * Whether a file can be drawn in its sheet: its first bytes, not what the post claims, say it is an image, in the
 * bounds chat holds a received image to, before any native decoder sees it.
 */
const isShowableImage = (head: Uint8Array): boolean => {
  const image = readImageHeader(head)
  return !!image && !sizeFailure(image.width, image.height, image.frames)
}

/** How many pages of a community's membership record, or of its offers, to read before stopping. */
const MAX_MEMBERSHIP_PAGES = 10
/**
 * How soon an agent that could not say what it serves is asked again. Its answer was kept until a pull to refresh:
 * one lost while the session reopened after an unlock left a room on "Couldn't reach your agent" (#772, 10-30).
 */
export const SERVED_UNKNOWN_RETRY_MS = 10_000

/**
 * The least time between two "readable again" calls (`onReadable`): a vetting step's asks come in bursts, and a read
 * refused again the moment the session was free waits this long before the next.
 */
export const KEPT_RETRY_FLOOR_MS = 10_000

/**
 * How long a listing waits for one community's list of this member's rooms before it ends without it (report
 * 4ATE-SXGE: one slow host held the whole listing for its 30 s clock, and with it the final rows, the rows' watches and
 * the retry, at 30, 33 and 123 s). Past it the community is read as one a step keeps (`heldBack`): its rows stay as
 * last read and it shows as still loading. Its late answer is kept for the next listing ({@link LATE_LIST_KEPT_MS}),
 * and `onReadable` is told, so the room list in view reads again and draws it.
 */
export const HOST_LIST_CAP_MS = 8_000
/** How long a community's late answer is taken as its list by the next listing, instead of asking it again. */
export const LATE_LIST_KEPT_MS = 60_000

/**
 * How often an accept the community answers `admissionPending` is sent again, identically, before the refusal
 * reaches the screen, and the wait before each. The community is settling the admission with its own agent;
 * the same KeyPackage is answered with the same Welcome (`vtc/rooms/offers/accept/0.1`).
 */
const ADMISSION_PENDING_WAITS_MS = [1000, 2000, 4000]

/**
 * Operations the person started and is watching: their agent steps may go ahead of what a background refresh queued on
 * the agent (vtaReadLane VTA_PERSON_ACTION_FIRST). Accepting an offer, which joins the room, only for now: its first
 * credential store waited behind a queued device list on a tester's phone (8SGA-SEZ8, 12-05).
 */
const PERSON_STARTED: ReadonlySet<RoomsOperation> = new Set<RoomsOperation>(['acceptOffer'])

const isSealed = (tier: OfferRecord['tier']) => tier !== 'open'

/** An offer's name for screens: opaque, and a valid route parameter. */
export const offerIdOf = (communityDid: string, roomId: string) =>
  `offer:${encodeURIComponent(communityDid)}:${encodeURIComponent(roomId)}`

const parseOfferId = (offerId: string): { communityDid: string; roomId: string } | undefined => {
  const [tag, community, room, ...rest] = offerId.split(':')
  if (tag !== 'offer' || !community || !room || rest.length > 0) return undefined
  try {
    return { communityDid: decodeURIComponent(community), roomId: decodeURIComponent(room) }
  } catch {
    return undefined
  }
}

/** Refusals of an accept that the same request may get past: the community or its key holder is still settling. */
const RETRYABLE = new Set(['admissionPending', 'keyHolderRefused'])

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Whether the agent holds `roomId`'s group as `member`. A 0.1 listing names no member: it holds it for someone. */
const holdsAs = (held: HeldRoom, roomId: string, member: string) =>
  held.roomId === roomId && (held.member === undefined || held.member === member)

/** A credential the community sent as JSON text, as the object the vault takes. */
function credentialOf(text: string, what: string): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(`the ${what} credential is not JSON`)
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error(`the ${what} credential is not a credential`)
  return parsed as Record<string, unknown>
}

/** The credential types a room issues a member, by the tag the vault is queried with. */
const RENEWED = [
  ['membership', 'MembershipCredential'],
  ['authority', 'AuthorityCredential'],
] as const

/** Where an opened record is kept: a record's version never changes once written, so key and version name it. */
const openedKey = (roomId: string, key: string, version: number) => `${roomId}\n${key}@${version}`
/** A record in a room, whatever its version: what the room's last listing said its version is. */
const listedKey = (roomId: string, key: string) => `${roomId}\n${key}`

/**
 * The most opened records a service keeps. An opened record is a decrypted body, kept in memory only; past this the
 * least recently used goes. Ten rooms of fifty posts each fit.
 */
export const MAX_OPENED_RECORDS = 500

/** The record members the room-profile log line names: those Keyring writes, and the name record's. */
const LOGGED_RECORD_MEMBERS: readonly string[] = [...GOVERNED_BODY_MEMBERS, MEMBER_PROFILE_KIND]

/** The member's own name record in a room: what a new version of it starts from. */
interface OwnName {
  key: string
  version: number
  /** The name as written; empty when the member removed it. */
  title: string
  /** The epoch its current version was sealed under, where known (sealed rooms). */
  epoch?: number
  writtenAt?: string
  editedAt?: string
}

/** Room reads R6: a message's opt-out marker, only with the room reads switch on. */
const markerOf = (write: { agentContext?: 'exclude' }): 'exclude' | undefined =>
  write.agentContext === 'exclude' && isRoomReadsEnabled() ? 'exclude' : undefined

/** The most member opt-out records `agentContextOptOuts` opens in one room (decided there). */
export const OPT_OUT_READS = 200

/** The most of one author's records `memberProfileOf` opens looking for its name record (decided there). */
export const MEMBER_PROFILE_READS = 50

/** Listing rows, the one the host stored last first (`bodyStoredAt`, else `updatedAt`), then the greater version. */
const storedAt = (r: RecordMeta) => {
  const at = Date.parse(r.bodyStoredAt ?? r.updatedAt ?? '')
  return Number.isNaN(at) ? -Infinity : at
}
const newestStoredFirst = (a: RecordMeta, b: RecordMeta) => storedAt(b) - storedAt(a) || b.version - a.version

/** The most keys one read may name (`rooms/keys/read/0.2`, *Why 32*). */
export const READ_BATCH_MAX = 32

/**
 * How long a batch is waited for. An agent stops starting keys at 15 s, then finishes the key it began and a repair
 * (vta-service room_read.rs `Budget`), so a task's usual 30 s can run out on an answer on its way. Upstream's SDK waits this.
 */
export const READ_BATCH_TIMEOUT_MS = 60_000

// The services that hold opened records. When the wallet locks or the person logs out, each forgets them and the set
// is emptied, so it never keeps a service alive past a lock; a service joins again the next time it keeps a record.
const holdingOpened = new Set<{ dropOpenedRecords(): void }>()
DeviceEventEmitter.addListener(WALLET_LOCKED_EVENT, () => {
  for (const service of holdingOpened) service.dropOpenedRecords()
  holdingOpened.clear()
})

/**
 * A record's file as a screen lists it: the name is untrusted text, shown inert. Who shared it is said only once the
 * record's signature is checked (`files/sender.ts`): the author a record names is otherwise only claimed.
 */
const roomFileOf = (file: FileManifest, record: Pick<OpenedRecord, 'author' | 'updatedAt' | 'sender'>): RoomFile => ({
  fileId: file.fileId,
  name: toInertText(file.name),
  ...(file.mediaType ? { mediaType: file.mediaType } : {}),
  size: file.size,
  sender: record.sender ?? 'unconfirmed',
  ...(record.sender === 'confirmed' && record.author ? { sharedBy: { did: record.author } } : {}),
  ...(record.updatedAt ? { sharedAt: record.updatedAt } : {}),
})

/** A record's host times and first writer, as a note carries them: only those the agent passed on. */
const hostTimesOf = (r: RecordMeta): Pick<NoteSummary, 'createdAt' | 'createdBy' | 'bodyStoredAt'> => ({
  ...(r.createdAt ? { createdAt: r.createdAt } : {}),
  ...(r.createdBy ? { createdBy: { did: r.createdBy } } : {}),
  ...(r.bodyStoredAt ? { bodyStoredAt: r.bodyStoredAt } : {}),
})

interface KnownRoom extends Room {
  community?: RoomsCommunity
}

export class AgentRoomsService implements RoomsService {
  public readonly isSample = false
  public note(line: string): void {
    this.backend.warn(line)
  }

  /** The communities the last rooms listing skipped because the session was kept for another identity. */
  private keptBack: HeldBackCommunity[] = []
  /** The last rooms listing heard from every community: a room it does not hold is not among this member's rooms. */
  private listedWhole = false
  /** The last listing is short, and only of these communities, which did not answer. Else undefined. */
  private shortOnlyOf: readonly string[] | undefined
  public heldBack(): HeldBackCommunity[] {
    return this.keptBack
  }
  public readonly label = 'rooms: the person’s own agent and communities'
  public get runsOn(): object | undefined {
    return this.backend.runsOn
  }

  /** The backend's communities, read from the wallet alone: a room's kept posts are drawn by them before it is known. */
  public async localCommunities(): Promise<ReadonlyArray<{ did: string; personaDid: string }>> {
    return (await this.backend.communities()).map(({ did, personaDid }) => ({ did, personaDid }))
  }

  /** What the agent serves, when it was read, and the backend's stamp from before the read (`agentServedStamp`). */
  private served?: { types: readonly string[] | undefined; at: number; stamp?: number }
  private servedInFlight?: Promise<void>
  /** How many asks of what the agent serves were started: only the latest one's answer is kept. */
  private servedAsks = 0
  private heldInFlight?: Promise<HeldRoom[]>
  /** The last key list read, and when: a write's epoch question is answered from it while fresh (HELD_FRESH_MS). */
  private heldLast?: { rooms: HeldRoom[]; at: number }
  /** Each room's newest version as a listing found it, and when: a sealed write's head while fresh (HEAD_FRESH_MS). */
  private readonly heads = new Map<string, { version: number; at: number }>()
  /**
   * Records this phone left stored under a seal for another version, by room and key: the version each is stored at.
   * An agent since vta-service 0.75.0 opens one anyway, at the version it was sealed for ({@link HEAD_FRESH_MS}); an
   * older one cannot, and this is for that one. Set when a put lands at a version other than the one sealed for, and taken off when one lands
   * at its own. A retry of the post finds its record there, and must seal and put it again, not take it as sent.
   * Kept through a lock: it says what the host holds, nothing that was read.
   */
  private readonly wrongSeals = new Map<string, number>()
  /**
   * The member's own name record in each room, by room and member, once found or written this run: what the next
   * change of name rewrites, and what {@link keepNameCurrent} checks. Its title is the member's own words.
   */
  private readonly ownNames = new Map<string, OwnName>()
  /**
   * Which of this phone's identities the agent holds each room's keys as, from its last key list (`rooms/keys/list`
   * 0.2 names the member). A room held as two of them is one the agent cannot pick a member for by itself.
   */
  private heldBy = new Map<string, Set<string>>()
  /** The rooms already said to be held as more than one identity, so it is said once. */
  private namedSaid = new Set<string>()
  /** The rooms open on a screen and in view, by how many screens (roomInView). */
  private readonly inView = new Map<string, number>()
  private roomsInFlight?: Promise<RoomSummary[]>
  /** Counts the accepts and leaves: a listing asked before one is neither joined nor kept after it. */
  private roomsChanged = 0
  private rooms = new Map<string, KnownRoom>()
  /** Rooms watched at their hosts, so a room in view is told of a change rather than polled (roomWatches.ts). */
  private readonly watches: RoomWatches
  private readonly changedListeners = new Set<(roomId: string) => void>()
  private stopSignals?: () => void
  private stopRenewals?: () => void
  /** Where the person has read each room to, kept by their agent for all their devices (readMarkers.ts). */
  private readonly readMarkers: RoomReadMarkers
  private readonly readMarkerListeners = new Set<
    (roomId: string, marker: RoomReadMarker, how: 'further' | 'moved') => void
  >()
  private stopReadMarkers?: () => void
  /** The agent refused the key list at 0.3, whatever its list says: asked at the one before for this session. */
  private keysList03Refused = false
  /** Each offer as last read, and when: an accept goes ahead on one read moments ago (acceptFromPreviewSwitch). */
  private offers = new Map<string, { community: RoomsCommunity; offer: OfferRecord; readAt: number }>()
  /** Each community's offers listing still out, by community and persona (offersReadOnce). */
  private readonly offersReading = new Map<string, Promise<{ items: OfferRecord[]; renewals: RenewalRecord[] }>>()
  private previews = new Map<string, { offerId: string; at: number }>()
  private writes = new Map<string, { roomId: string; draft: WriteDraft; at: number; replacedVersion?: number }>()
  // Records opened through the agent, by room, key and version: what a file listing and a second read of a post
  // reuse. Kept through keepOpened, oldest use first, within MAX_OPENED_RECORDS; forgotten on lock and on leaving.
  private opened = new Map<string, OpenedRecord>()
  /** Each record's version as the room's last listing gave it, so a read knows which opened copy is current. */
  private listed = new Map<string, number>()
  /**
   * A room's listing being asked now, by room and the version it starts from. Opening a room lists it twice at once
   * (its posts and its notes tab), and the agent client sends one task at a time, so the posts waited a whole second
   * listing before their first read (+0.6–0.9 s on each open, lab sim 10-30).
   */
  private listingInFlight = new Map<string, Promise<NoteList>>()
  /**
   * A room whose listing came back `unsupportedVersion`, by room: the browse type asked, when, and the refusal. Asked
   * again at the same type within {@link UNSERVED_LISTING_MS}, it is answered with that same refusal and nothing is sent.
   */
  private unservedListings = new Map<string, { type: string; at: number; refusal: unknown }>()
  /**
   * A room whose window could not be asked newest first (`unsupportedType` from a host without records/list 0.7 or
   * 0.8, `unsupportedVersion` from the agent), by room and kind (`head`, `older`): the type asked and when. Within
   * {@link UNSERVED_LISTING_MS}, at the same type, the window is cut from the whole room without asking again.
   */
  private unservedWindows = new Map<string, { type: string; at: number }>()
  /** A record's read being asked now, by room and key: every caller that reads it meanwhile waits for the same one. */
  private readsInFlight = new Map<string, Promise<OpenedRecord>>()
  /** A batch was refused for being a batch (readBatches): this session reads one at a time, as before. */
  private batchRefused = false
  /** How many times opened records were dropped (a lock, a leave): a read asked before the last one is not kept. */
  private drops = 0
  /** Each room's `recordMembers`, for the epoch it was read at: a writer may rely on it until the epoch moves. */
  private recordMembers = new Map<string, { epoch: number; listed: string[]; current: boolean }>()
  /** Rooms whose dropped replies and reactions were logged this run: once per room and member until a lock. */
  private recordsDroppedSaid = new Set<string>()
  /** The log-only count of text posts' signatures; made on the first post read, by a build that fetches documents. */
  private textSenders?: TextSenderCount
  /** Renewals stored this run, by room and issue time: a renewal stays listed until the authority it renews lapses. */
  private renewed = new Set<string>()
  /** The offers list each community answered, so the badge's poll asks it once a session, not twice a minute. */
  private offersType = new Map<string, string>()
  /** The `rooms/records/put` each host took, so a host that refused 0.3 is not asked it on every post. */
  private putTypeOf = new Map<string, string>()
  /** The hosts, or their members' agents, that did not take an open room's reply (`rooms/records/put/0.5`) this run. */
  private readonly hostsWithoutReplies = new Set<string>()
  /** The agent refused to complete an open room's reply (`typeNotActable`): not asked again this run. */
  private agentRefusedOpenReplies = false
  private nextToken = 1
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  /** Told when a community skipped because a step kept the session can be read again (`onReadable`). */
  private readonly readable = new Set<() => void>()
  /** The communities skipped that way and waited on, one wait each; and when the last "readable again" was said. */
  private readonly keptWaits = new Set<string>()
  /** Communities whose list came after its listing ended (`HOST_LIST_CAP_MS`): their answer, for the next listing. */
  private readonly lateLists = new Map<string, { records: RoomMembershipRecord[]; at: number; changes: number }>()
  /** Communities whose list is still being waited on past a listing's cap: one wait each. */
  private readonly lateWaits = new Set<string>()
  private readableAt = -Infinity

  public constructor(
    private readonly backend: RoomsBackend,
    private readonly built: ReadonlySet<RoomsOperation> = BUILT,
    options: AgentRoomsOptions = {}
  ) {
    this.now = options.now ?? (() => Date.now())
    this.watches = new RoomWatches({
      served: () => this.served?.types,
      agentTask: (type, payload, opts) => this.agentTask(type, payload, opts),
      consentHolds: backend.consentHolds,
      now: () => this.now(),
      warn: (line) => this.backend.warn(line),
      logRef,
      on: () => this.backend.liveDelivery === true,
      liveOn: isRoomLiveWatchOn,
    })
    this.readMarkers = new RoomReadMarkers({
      served: () => this.served?.types,
      agentTask: (type, payload, opts) => this.agentTask(type, payload, opts),
      consentHolds: backend.consentHolds,
      now: () => this.now(),
      warn: (line) => this.backend.warn(line),
      on: isRoomReadMarkerOn,
      holds: (roomId, member) => this.heldBy.get(roomId)?.has(member) === true,
    })
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    // Before any room can open: a killed app's copy of a file does not wait for the next file to be opened. Once per
    // launch: no transfer exists before the first service, and that latch is what keeps a later service from sweeping one.
    void sweepRoomFileCopiesOnce().catch(() => undefined)
  }

  public async capabilities(options: { refresh?: boolean } = {}): Promise<RoomsCapabilities> {
    const linked = this.backend.agentLinked()
    const unknownAged = !this.served?.types && this.now() - (this.served?.at ?? -Infinity) >= SERVED_UNKNOWN_RETRY_MS
    // The backend's answer moved since the one held was read: read it again. Whoever asks while that read is out
    // waits for the same one.
    const moved = this.served !== undefined && this.backend.agentServedStamp?.() !== this.served.stamp
    if (linked && (options.refresh || unknownAged || moved)) await this.askServed(options.refresh)
    return deriveCapabilities({ agentLinked: linked, servedTypes: this.served?.types, built: this.built })
  }

  /**
   * One ask of what the agent serves at a time: every caller that needs it while it is out waits for the same one.
   * The agent's client sends one task at a time, and an agent that does not answer would otherwise be asked once per
   * caller (each operation's check, every screen's read) and hold everything queued behind those asks.
   *
   * A refresh starts its own ask and does not join one already out: that one may have been sent to the agent before
   * a switch, and its answer would be kept as the new agent's. Only the latest ask's answer is kept, whichever answers
   * first.
   */
  private askServed(refresh = false): Promise<void> {
    if (this.servedInFlight && !refresh) return this.servedInFlight
    const asked = ++this.servedAsks
    const latest = () => asked === this.servedAsks
    this.servedInFlight = (async () => {
      // Read before the ask: an answer that moves while this one is out is read again by the next caller.
      const stamp = this.backend.agentServedStamp?.()
      const types = await this.backend.agentServedTypes()
      if (latest()) this.served = { types, at: this.now(), stamp }
    })().finally(() => {
      if (latest()) this.servedInFlight = undefined
    })
    return this.servedInFlight
  }

  private async require(operation: RoomsOperation): Promise<void> {
    const status = (await this.capabilities())[operation]
    if (status.status !== 'available') throw new RoomsUnavailable(operation, status.reason, status.detail)
  }

  /**
   * The member's rooms, one listing shared by every caller while it is out. Each surface that lists rooms (the
   * Messages rows' poll, My Agent, a community's screen, a room met before it was listed) asked on its own, and a
   * community is sent its membership list again for each, as a read (six answers at once in a tester's run, 10-30).
   * A listing that starts after one settles asks again, and so does one after an accept or a leave.
   */
  /**
   * `listener` is called when a community a listing skipped — because a step kept this phone's community session as
   * another identity — can be read again, so a screen can read again without being asked. Returns the unsubscribe.
   */
  public onReadable(listener: () => void): () => void {
    this.readable.add(listener)
    return () => {
      this.readable.delete(listener)
    }
  }

  /**
   * Whether `error` is a step keeping the session (not now, not unreachable). When it is, the community is waited on
   * — once, however many listings skipped it — and `onReadable` is told when it is free, no sooner than
   * `KEPT_RETRY_FLOOR_MS` after it was last told.
   */
  private sessionKept(community: RoomsCommunity, error: unknown): boolean {
    if (!this.backend.sessionKept?.(error)) return false
    const free = this.backend.sessionFree
    if (free && !this.keptWaits.has(community.did)) {
      this.keptWaits.add(community.did)
      void (async () => {
        try {
          await free(community.did)
          const wait = this.readableAt + KEPT_RETRY_FLOOR_MS - this.now()
          if (wait > 0) await this.sleep(wait)
        } catch {
          // Nothing to say: the next listing asks afresh.
          this.keptWaits.delete(community.did)
          return
        }
        this.keptWaits.delete(community.did)
        this.readableAt = this.now()
        for (const listener of [...this.readable]) listener()
      })()
    }
    return true
  }

  /** Who asked the listing in flight for its partial answers (rooms/partialListingSwitch); joiners included. */
  private partialListeners = new Set<(rooms: RoomSummary[], answered: readonly string[]) => void>()

  public listMyRooms(
    options: { onPartial?: (rooms: RoomSummary[], answered: readonly string[]) => void } = {}
  ): Promise<RoomSummary[]> {
    if (options.onPartial) this.partialListeners.add(options.onPartial)
    if (this.roomsInFlight) return this.roomsInFlight
    const listing = this.readMyRooms().finally(() => {
      if (this.roomsInFlight === listing) {
        this.roomsInFlight = undefined
        this.partialListeners.clear()
      }
    })
    this.roomsInFlight = listing
    return listing
  }

  /** A room as the listing summarises it: what a screen is given, never the community or the identity it acts as. */
  private summaryOf({ community: _community, actingAs: _actingAs, ...summary }: KnownRoom): RoomSummary {
    return summary
  }

  private async readMyRooms(): Promise<RoomSummary[]> {
    await this.require('listMyRooms')
    const changes = this.roomsChanged
    // The agent's key list is asked beside the communities' lists, not after them: they are other parties, and
    // the key list waited out a whole community sign-in first (12 s in a tester's run, 10-30). When no community
    // answers, the listing fails on that, and the key list's own failure is not left unhandled.
    const heldAsked = this.heldRooms()
    heldAsked.catch(() => undefined)
    // A failed read of the departures hides nothing: a room left shows by its keys, not a room missing.
    const departedAsked = this.backend.departedPersonas?.().catch((): string[] => []) ?? Promise.resolve([])
    const communities = await this.backend.communities()
    // A community that cannot answer loses only its own details: its rooms still show from custody,
    // as `detailsNotLoaded`, and the other communities' rooms are unaffected. Why it did not answer is logged.
    // One skipped because a step keeps the session as another identity is not unreachable: it is read again when the
    // session is free (`onReadable`), and meanwhile its rooms show from custody too. One that answers it has no such
    // task was reached, and is too old for rooms; `unsupportedVersion` is not read so, as Keyring may be the one behind.
    const unreachable: string[] = []
    /** Those that did not answer in time, or at all: not one that refused, is held back, or is asked in another way. */
    const silent = new Set<string>()
    const tooOld: string[] = []
    const kept: RoomsCommunity[] = []
    // Its identity's keys are not on the phone yet (sharedIdentity's VtiKeysNotHeld, read by name): not unreached.
    const awaitingKeys: string[] = []
    // Each community that answers, its rooms told at once to whoever asked for partial answers (useRoomRows), with
    // those of every community that answered before it, in the listing's order. Only while the listing waits: nothing
    // here is kept as the member's rooms, and nothing is told once it has ended. A key list that fails tells nothing.
    const answered = new Map<string, RoomMembershipRecord[]>()
    let ended = false
    const tellPartial = async (community: RoomsCommunity, records: RoomMembershipRecord[]) => {
      if (!isRoomsPartialListingOn() || this.partialListeners.size === 0) return
      answered.set(community.did, records)
      const held = await heldAsked.catch(() => undefined)
      if (!held || ended || this.partialListeners.size === 0) return
      const rooms: RoomSummary[] = []
      for (const c of communities)
        for (const record of answered.get(c.did) ?? [])
          if (record.state !== 'offered')
            rooms.push(
              this.summaryOf(
                this.fromMembership(
                  c,
                  record,
                  held.find((h) => holdsAs(h, record.roomId, c.personaDid))
                )
              )
            )
      const dids = communities.filter((c) => answered.has(c.did)).map((c) => c.did)
      for (const listener of this.partialListeners) {
        try {
          listener(rooms, dids)
        } catch {
          // A listener's failure is its own.
        }
      }
    }
    const memberships = await Promise.all(
      communities.map(async (community) => ({
        community,
        records: await this.cappedMembershipsOf(community, kept, silent)
          .then((records) => {
            // Past its cap: nothing said of it in part, so its rows are not drawn empty meanwhile.
            if (!records) return []
            void tellPartial(community, records)
            return records
          })
          .catch((e: unknown): RoomMembershipRecord[] => {
            // By short id, and why by kind alone: no error's words beside a community (roomsLogWords).
            this.backend.warn(`rooms: ${logRef(community.did)} did not list this member's rooms: ${failureCategory(e)}`)
            if (this.sessionKept(community, e)) kept.push(community)
            else if (e instanceof Error && e.name === 'VtiKeysNotHeld') awaitingKeys.push(community.did)
            else if (refusalCode(e) === 'unsupportedType') tooOld.push(community.did)
            else {
              unreachable.push(community.did)
              if (nobodyAnswered(e)) silent.add(community.did)
            }
            // Refused as no member: what was kept of its rooms goes, whether or not a removal notice ever came (b0).
            const wallet = this.backend.runsOn
            if (refusalCode(e) === 'notAMember' && isCacheWallet(wallet))
              void emptyMessageCache(wallet, { community: community.did }, 'not a member').catch(() => undefined)
            return []
          }),
      }))
    )
    // When none answered, custody alone is not the member's rooms: an open room holds no keys and would be
    // missing, and every other room would show by its id. The read fails instead, and the screen says why — unless
    // only a kept session stopped them: that is not a failure, and the read again follows.
    ended = true
    const missing = () => [...unreachable, ...tooOld, ...kept.map((c) => c.did), ...awaitingKeys]
    const failedAll = unreachable.length + tooOld.length + kept.length + awaitingKeys.length === communities.length
    if (unreachable.length > 0 && failedAll)
      throw new RoomsUnavailable(
        'listMyRooms',
        'communityUnreachable',
        `no community answered for this member's rooms (${unreachable.join(', ')})`,
        missing().every((did) => silent.has(did))
      )
    // None reached because none can sign yet: said as that, with what to do, not as communities that didn't answer.
    // After `communityUnreachable` on purpose: a mix of the two is rare, as only a record naming no key-agreement copy
    // at all is caught here (one brought back, or shared while the first held stored copies). After a restart a record
    // still names its in-memory copies, so a phone just restarted is not this case, and the order is not reversed for it.
    if (awaitingKeys.length > 0 && failedAll && kept.length === 0)
      throw new RoomsUnavailable(
        'listMyRooms',
        'keysNotHeld',
        `this member's identity keys are not on the phone yet (${awaitingKeys.join(', ')})`
      )
    if (tooOld.length > 0 && tooOld.length === communities.length)
      throw new RoomsUnavailable(
        'listMyRooms',
        'communityDoesNotServe',
        `no community serves this member's rooms (${tooOld.join(', ')})`
      )
    const held = await heldAsked

    const next = new Map<string, KnownRoom>()
    for (const { community, records } of memberships) {
      for (const record of records) {
        if (record.state === 'offered') continue // an offer, not a room yet: listOffers shows it
        next.set(
          record.roomId,
          // Held as this identity, not as any: keys an old, removed identity of the same community still has are
          // not this member's (34VR-Y58H, 11-03).
          this.fromMembership(
            community,
            record,
            held.find((h) => holdsAs(h, record.roomId, community.personaDid))
          )
        )
      }
    }
    // A community skipped because a step keeps the session as another identity was not read now, not found empty: its
    // rooms stay as they were last read, as the rows keep them (useRoomRows), until a listing reads it again. Left to
    // the custody stand-ins below, which have no name and no rights, a room of it opened meanwhile said "Unnamed room"
    // and "Details not loaded" while its row still showed its name (278.12, 11-10). A community that couldn't be
    // reached gets no such keeping: that is not known to be passing.
    const keptDids = new Set(kept.map((c) => c.did))
    for (const [roomId, room] of this.rooms)
      if (room.communityDid && keptDids.has(room.communityDid) && !next.has(roomId)) next.set(roomId, room)
    // Keys held as an identity the phone left a community as are what the leave left behind, not a room.
    const departed = new Set(await departedAsked)
    for (const custody of held)
      if (!next.has(custody.roomId) && !(custody.member && departed.has(custody.member)))
        next.set(custody.roomId, this.fromCustody(custody))
    // A listing asked before an accept or a leave answers its callers, but does not undo what that changed. Its
    // callers may see a room just left once more: the next listing, asked afresh after the leave, drops it. Answering
    // them from this.rooms instead would give them a list this read did not make: the cache as the accept or leave
    // since changed it.
    if (changes === this.roomsChanged) this.rooms = next
    this.listedWhole =
      changes === this.roomsChanged && unreachable.length + tooOld.length + kept.length + awaitingKeys.length === 0
    this.shortOnlyOf =
      !this.listedWhole && changes === this.roomsChanged && missing().every((did) => silent.has(did))
        ? missing()
        : undefined
    this.keptBack = kept.map((c) => ({
      communityDid: c.did,
      ...(c.name !== undefined ? { communityName: toInertText(c.name) } : {}),
    }))
    return [...next.values()].map(({ community: _community, actingAs: _actingAs, ...summary }) => summary)
  }

  /**
   * A community's list of this member's rooms, waited on for at most {@link HOST_LIST_CAP_MS}. A late answer kept from
   * the listing before is taken first, once. Past the cap the community is added to `kept` (read as one a step keeps:
   * rows as last read, shown as still loading) and its empty answer ends this listing's wait; the ask goes on, and its
   * answer is kept and `onReadable` told. A failure within the cap is the failure, as before. Undefined: no answer
   * this listing (capped, or still waited on from one before).
   */
  private async cappedMembershipsOf(
    community: RoomsCommunity,
    kept: RoomsCommunity[],
    silent: Set<string>
  ): Promise<RoomMembershipRecord[] | undefined> {
    const late = this.lateLists.get(community.did)
    if (late) {
      this.lateLists.delete(community.did)
      // Taken only while no room was joined or left since it was asked (`roomsChanged`), however late it came.
      if (this.now() - late.at < LATE_LIST_KEPT_MS && late.changes === this.roomsChanged) return late.records
    }
    // Still waited on from a listing before: not asked again beside it.
    if (this.lateWaits.has(community.did)) {
      kept.push(community)
      silent.add(community.did)
      return undefined
    }
    // A room joined or left after this ask (`roomsChanged`) is newer than its answer: the answer is not kept.
    const changes = this.roomsChanged
    const asked = this.membershipsOf(community)
    let timer: ReturnType<typeof setTimeout> | undefined
    const capped = new Promise<'capped'>((resolve) => {
      timer = setTimeout(() => resolve('capped'), HOST_LIST_CAP_MS)
    })
    const first = await Promise.race([asked, capped]).finally(() => clearTimeout(timer))
    if (first !== 'capped') return first
    this.backend.warn(
      `rooms: ${logRef(community.did)} did not list this member's rooms within ${HOST_LIST_CAP_MS / 1000} s: its rooms kept as last read, and read again when it answers`
    )
    kept.push(community)
    silent.add(community.did)
    this.lateWaits.add(community.did)
    // An answer from before a lock is not this session's: not kept.
    const drops = this.drops
    void asked.then(
      (records) => {
        // From before a lock: its wait was ended by the lock, and one asked since is not this one's to end.
        if (drops !== this.drops) return
        this.lateWaits.delete(community.did)
        // Older than a join or a leave meanwhile: not kept, and the next listing asks it afresh.
        if (changes === this.roomsChanged) this.lateLists.set(community.did, { records, at: this.now(), changes })
        for (const listener of [...this.readable]) listener()
      },
      () => {
        // Nothing kept: the next listing asks it afresh, and says why if it fails again.
        if (drops === this.drops) this.lateWaits.delete(community.did)
      }
    )
    return undefined
  }

  private async membershipsOf(community: RoomsCommunity): Promise<RoomMembershipRecord[]> {
    const out: RoomMembershipRecord[] = []
    let cursor: string | undefined
    for (let page = 0; page < MAX_MEMBERSHIP_PAGES; page++) {
      const answer = parseMemberships(
        await this.backend.communityTask(community.did, ROOMS_TASK.membershipsList, cursor ? { cursor } : {})
      )
      out.push(...answer.items)
      cursor = answer.nextCursor
      if (!cursor) break
    }
    return out
  }

  /**
   * The agent's key list, one read shared by every caller while it is in flight: the screens that list rooms
   * read again on focus, together, and the agent client sends one task at a time, so each copy queued behind the
   * last (five in 4.5 s in a tester's run, 10-29). A read that starts after one settles asks again; `holds`
   * always asks afresh.
   */
  private heldRooms(): Promise<HeldRoom[]> {
    if (this.heldInFlight) return this.heldInFlight
    const read = this.readHeldRooms().finally(() => {
      if (this.heldInFlight === read) this.heldInFlight = undefined
    })
    this.heldInFlight = read
    return read
  }

  /**
   * The newest version the agent serves. 0.3 is the same list with each room's read marker beside its label, so where
   * the release keeps no read markers at the agent (readMarkerSwitch.ts) it is asked only of an agent that serves no
   * older one. An agent that refuses 0.3 as not served, whatever its list says, is asked at the one before from then
   * on: the key list is what every room hangs on, and a marker is not worth losing it.
   *
   * @versionLadder rooms/keys/list
   */
  private async readHeldRooms(): Promise<HeldRoom[]> {
    const served = this.served?.types ?? []
    const askedAt = this.now()
    const usable = KEYS_LIST_TYPES.filter(
      (type) => served.includes(type) && !(type === ROOMS_TASK.keysList03 && this.keysList03Refused)
    )
    const ladder =
      isRoomReadMarkerOn() || usable.length < 2 ? usable : usable.filter((type) => type !== ROOMS_TASK.keysList03)
    let held: HeldRoom[] | undefined
    for (const [i, type] of ladder.entries()) {
      try {
        held = parseKeysList(
          await this.agentTask(type, type === ROOMS_TASK.keysList01 ? {} : { includePersonal: true })
        )
        break
      } catch (e) {
        const code = refusalCode(e)
        const stepsDown = type === ROOMS_TASK.keysList03 && i + 1 < ladder.length
        if (!stepsDown || (code !== 'unsupportedVersion' && code !== 'unsupportedType')) throw e
        this.keysList03Refused = true
        this.backend.warn(
          'rooms: the agent does not serve the key list at the version it lists: asked at the one before'
        )
      }
    }
    // An agent whose list names none of them is asked at 0.1, as it always was.
    held ??= parseKeysList(await this.agentTask(ROOMS_TASK.keysList01, {}))
    const by = new Map<string, Set<string>>()
    for (const h of held) if (h.member) by.set(h.roomId, (by.get(h.roomId) ?? new Set()).add(h.member))
    this.heldBy = by
    this.readMarkers.listed(held, askedAt)
    this.heldLast = { rooms: held, at: this.now() }
    return held
  }

  /**
   * A task to the agent, naming the member it acts as where the agent could not tell which one it is.
   *
   * A room the agent holds keys for as two of this phone's identities (one left and joined again as a new identity)
   * has every custody task refused `conflict`: the agent "acts as the one its caller acts as, and refuses rather than
   * choose" (vta-service `room_member.rs` `acting`). The task then names the room's own identity in
   * `ext["org.openvtc.rooms"].member`, which only narrows: the agent acts as it only if it is one the caller may act as
   * holding the room (`acting_as`). A room held as one identity, or none, is asked exactly as before, and so is any task
   * that is not a custody task. Older agents take `ext` and leave a member they don't know of alone (SPEC 4.5.1).
   */
  private agentTask(
    type: string,
    payload: Record<string, unknown>,
    options?: { timeoutMs?: number; waitForConsent?: boolean; personStarted?: boolean }
  ): Promise<unknown> {
    const sent = this.namingMember(type, payload)
    // A read of the room open on screen says so, and may go ahead of the agent's queue (VtaClient Priority.inView).
    const viewed = ROOM_READ_TASK.test(type) && typeof payload.roomId === 'string' && this.inView.has(payload.roomId)
    const asked = viewed ? { ...(options ?? {}), inView: true } : options
    // Asked with the same arguments as before when no options are given.
    return asked ? this.backend.agentTask(type, sent, asked) : this.backend.agentTask(type, sent)
  }

  /**
   * The room open on a screen, while it is in view (useRoomPosts): its reads go ahead of the agent's queue. Counted, so
   * two screens of one room (its chat and a part) leave it in view until both have gone.
   */
  public roomInView(roomId: string, inView: boolean): void {
    const n = (this.inView.get(roomId) ?? 0) + (inView ? 1 : -1)
    if (n > 0) this.inView.set(roomId, n)
    else this.inView.delete(roomId)
  }

  public isRoomInView(roomId: string): boolean {
    return this.inView.has(roomId)
  }

  private namingMember(type: string, payload: Record<string, unknown>): Record<string, unknown> {
    if (!CUSTODY_TASK.test(type) || typeof payload.roomId !== 'string') return payload
    const roomId = payload.roomId
    const holders = this.heldBy.get(roomId)
    const member = this.rooms.get(roomId)?.actingAs.did
    if (!holders || holders.size < 2 || !member || !holders.has(member) || !MEMBER_DID.test(member)) return payload
    if (!this.namedSaid.has(roomId)) {
      this.namedSaid.add(roomId)
      this.backend.warn(
        `rooms: ${logRef(roomId)} is held as ${holders.size} of this phone's identities: its tasks name the room's`
      )
    }
    const ext = asRecord(payload.ext) ?? {}
    return { ...payload, ext: { ...ext, [ROOMS_EXT]: { ...(asRecord(ext[ROOMS_EXT]) ?? {}), member } } }
  }

  private fromMembership(community: RoomsCommunity, record: RoomMembershipRecord, held?: HeldRoom): KnownRoom {
    const name = record.label ?? held?.personalLabel
    return {
      roomId: record.roomId,
      name: toInertText(name ?? roomRef(record.roomId)),
      nameFrom: record.label ? 'community' : held?.personalLabel ? 'personal' : 'roomId',
      source: 'community',
      communityDid: community.did,
      communityName: community.name !== undefined ? toInertText(community.name) : undefined,
      tier: record.tier,
      verbs: record.state === 'removed' ? [] : record.actions,
      validUntil: record.validUntil,
      host: record.host,
      standing: record.state === 'removed' ? 'removed' : 'member',
      // A sealed room is read with the keys the agent holds: none as this identity, and it is not joined yet.
      ...(isSealed(record.tier) && record.state !== 'removed' && !held ? { joined: false as const } : {}),
      actingAs: { did: community.personaDid, identityWords: community.identityWords },
      community,
    }
  }

  private fromCustody(held: HeldRoom): KnownRoom {
    const me: Identity = { did: held.member ?? '' }
    return {
      roomId: held.roomId,
      name: toInertText(held.personalLabel ?? roomRef(held.roomId)),
      nameFrom: held.personalLabel ? 'personal' : 'roomId',
      source: 'custody',
      tier: 'unknown',
      standing: 'member',
      actingAs: me,
    }
  }

  private async known(roomId: string): Promise<KnownRoom> {
    if (!this.rooms.has(roomId)) await this.listMyRooms()
    const room = this.rooms.get(roomId)
    if (!room) {
      // Listed whole and not among them: its kept posts go too (rooms/messageCache), or a cold start would open on them
      // again before each read says so. Never from a listing some community did not answer (unreachable, held back
      // for another identity, not serving, keys not here yet): the room may be among those.
      const wallet = this.backend.runsOn
      if (this.listedWhole && isCacheWallet(wallet))
        void emptyMessageCache(wallet, { room: roomId }, 'not listed').catch(() => undefined)
      const detail = `no room ${roomId} among this member's rooms`
      throw this.shortOnlyOf ? new RoomsNoAnswer(detail, this.shortOnlyOf) : new Error(detail)
    }
    return room
  }

  public async getRoom(roomId: string): Promise<Room> {
    await this.require('getRoom')
    const { community: _community, ...room } = await this.known(roomId)
    return room
  }

  public async roomCapabilities(roomId: string): Promise<RoomCapabilities> {
    return this.capabilitiesIn(await this.known(roomId))
  }

  /**
   * A room's statuses, and what this build does not yet do in a room of its tier. Writing is built for `open` rooms
   * (cleartext `rooms/records/put`) and `attributed` ones, whose record the agent signs as the member and seals
   * first (`rooms/keys/seal/0.2`), so an agent without it cannot write there. Elsewhere the composer says writing
   * is on its way instead of every post failing.
   */
  private async capabilitiesIn(room: KnownRoom): Promise<RoomCapabilities> {
    const statuses = await this.noteCapabilitiesIn(room)
    statuses.uploadFile = this.uploadStatus(room, statuses)
    return statuses
  }

  private async noteCapabilitiesIn(room: KnownRoom): Promise<RoomCapabilities> {
    const statuses = deriveRoomCapabilities(await this.capabilities(), room)
    // Files exist on attributed and private rooms only: upstream refuses them on an open room.
    if (room.tier === 'open')
      for (const op of ['listFiles', 'openFile', 'uploadFile'] as const)
        statuses[op] = {
          status: 'unavailable',
          reason: 'notOnThisTier',
          detail: 'files are shared in attributed and private rooms',
        }
    if (statuses.write.status !== 'available' || room.tier === 'open') return statuses
    if (room.tier !== 'attributed')
      statuses.write = {
        status: 'comingSoon',
        reason: 'tierNotYet',
        detail: `writing to ${room.tier} rooms is not built yet`,
      }
    else if (!this.sealType(false))
      statuses.write = {
        status: 'unavailable',
        reason: 'agentDoesNotServe',
        detail: `the agent does not serve ${ROOMS_TASK.keysSeal02}`,
      }
    return statuses
  }

  /**
   * Whether a file can be posted here. A file is a sealed record naming a blob, so it needs everything an
   * attributed write needs, and the file key besides; private rooms wait for their writes.
   */
  private uploadStatus(room: KnownRoom, statuses: RoomCapabilities): RoomCapabilities['uploadFile'] {
    const own = statuses.uploadFile
    if (own.status !== 'available') return own
    if (!this.backend.uploads)
      return { status: 'comingSoon', reason: 'clientNotBuilt', detail: 'uploading is not built on this phone' }
    if (statuses.write.status !== 'available') return statuses.write
    // A file's record is put at 0.3, the one version a host still serves that carries `blobs`, and an agent completes
    // that only from act 0.8. Refused here, before anything is sealed or sent, not after the upload.
    if (!this.putsFileRecords())
      return {
        status: 'unavailable',
        reason: 'agentDoesNotServe',
        detail: 'posting a file needs an agent serving rooms/keys/act 0.8',
      }
    if (room.tier !== 'attributed')
      return {
        status: 'comingSoon',
        reason: 'tierNotYet',
        detail: `posting files to ${room.tier} rooms is not built yet`,
      }
    return own
  }

  private async requireInRoom(roomId: string, operation: keyof RoomCapabilities): Promise<KnownRoom> {
    const room = await this.known(roomId)
    const status = (await this.capabilitiesIn(room))[operation]
    if (status.status !== 'available') throw new RoomsUnavailable(operation, status.reason, status.detail)
    if (!room.host) throw new RoomsUnavailable(operation, 'detailsNotLoaded', 'no host is known for this room')
    return room
  }

  public listNotes(roomId: string, options: ListNotesOptions = {}): Promise<NoteList> {
    const { head, beforeVersion } = options
    const flightKey =
      head !== undefined
        ? `${roomId}\nhead ${head} below ${beforeVersion ?? 'none'}`
        : `${roomId}\n${options.sinceVersion ?? 'all'}`
    let flight = this.listingInFlight.get(flightKey)
    if (!flight) {
      const reading =
        head !== undefined
          ? this.readWindow(roomId, head, beforeVersion)
          : this.readListing(roomId, options.sinceVersion)
      const asked = reading.finally(() => {
        if (this.listingInFlight.get(flightKey) === asked) this.listingInFlight.delete(flightKey)
      })
      this.listingInFlight.set(flightKey, asked)
      flight = asked
    }
    // Each caller its own list, so one sorting or trimming it can't change what another holds.
    return flight.then((list) => ({ ...list, notes: [...list.notes] }))
  }

  /** A listing of the room about to be sent, as the identity the room acts as now (the one `namingMember` names). */
  private numbered(roomId: string): SentListing {
    return sentListing(this, roomId, this.rooms.get(roomId)?.actingAs.did)
  }

  private async readListing(roomId: string, sinceVersion: number | undefined): Promise<NoteList> {
    const room = await this.requireInRoom(roomId, 'listNotes')
    const type = this.browseType()
    // A room on a host too old for what the agent asks it was asked again on every listing and refused the same way
    // each time, a round trip on the shared agent queue each (5 in 3 minutes on a tester's phone, 11-16). Within a
    // while, at the same type, it is answered from that refusal. An agent that came to serve another type asks again.
    const unserved = this.unservedListings.get(roomId)
    if (unserved && unserved.type === type && this.now() - unserved.at < UNSERVED_LISTING_MS) throw unserved.refusal
    let answer: unknown
    const sent = this.numbered(roomId)
    try {
      answer = await this.agentTask(type, {
        roomId,
        host: room.host,
        ...(sinceVersion !== undefined ? { sinceVersion } : {}),
      })
    } catch (e) {
      sent.failed(e)
      if (refusalCode(e) === 'unsupportedVersion')
        this.unservedListings.set(roomId, { type, at: this.now(), refusal: e })
      throw e
    }
    const parsed = parseBrowse(answer)
    sent.answered()
    // From the start, or from at or below the head held: a newer record would be here, so this is the room's head now.
    const held = this.heads.get(roomId)
    if (parsed.complete && (sinceVersion === undefined || (held && sinceVersion <= held.version)))
      this.noteHead(roomId, parsed.records)
    return this.noteListOf(roomId, parsed)
  }

  /** The room's newest version as a listing that would show any newer record found it, now. */
  private noteHead(roomId: string, records: readonly { version: number }[]): void {
    const newest = records.reduce((top, r) => Math.max(top, r.version), this.heads.get(roomId)?.version ?? 0)
    this.heads.set(roomId, { version: newest, at: this.now() })
  }

  /** A browse answer as the rooms service lists it, each record's version noted as listed. */
  private noteListOf(roomId: string, listing: ReturnType<typeof parseBrowse>): NoteList {
    for (const r of listing.records) {
      // A version only goes up: an answer that arrives late never takes a record back.
      const k = listedKey(roomId, r.key)
      this.listed.set(k, Math.max(r.version, this.listed.get(k) ?? 0))
    }
    return {
      notes: listing.records.map((r) => ({
        key: r.key,
        version: r.version,
        title: r.title !== undefined ? toInertText(r.title) : undefined,
        author: r.author ? { did: r.author } : undefined,
        ...(r.kind ? { kind: r.kind } : {}),
        updatedAt: r.updatedAt,
        ...hostTimesOf(r),
        status: r.status,
        pinned: false,
      })),
      complete: listing.complete,
      check: listing.check,
      ...(listing.lastPrune ? { lastPrune: listing.lastPrune } : {}),
    }
  }

  /**
   * A window of the room's records (`listNotes`'s `head`): newest first from the agent where it and the room's host
   * can (browse 0.6 or 0.5 with `order: newestFirst`, `limit` and `maxPages: 1`), so the agent stops after one host page
   * rather than following the host's cursor to the room's end. The agent's `complete: false` is then the bound asked
   * for, not a short host: it is said as `older`. Where neither can, the whole room is listed as before and the window
   * cut from it, so a caller is answered the same either way.
   */
  private async readWindow(roomId: string, size: number, beforeVersion: number | undefined): Promise<NoteList> {
    const room = await this.requireInRoom(roomId, 'listNotes')
    const kind = beforeVersion !== undefined ? 'older' : 'head'
    const type = this.windowType(kind)
    const memo = `${roomId}\n${kind}`
    const unserved = this.unservedWindows.get(memo)
    const cut = async () => windowOf(await this.listNotes(roomId), size, beforeVersion)
    if (!type || (unserved && unserved.type === type && this.now() - unserved.at < UNSERVED_LISTING_MS)) return cut()
    let answer: unknown
    const sent = this.numbered(roomId)
    try {
      answer = await this.agentTask(type, {
        roomId,
        host: room.host,
        order: 'newestFirst',
        limit: size,
        maxPages: 1,
        ...(beforeVersion !== undefined ? { beforeVersion } : {}),
      })
    } catch (e) {
      sent.failed(e)
      const code = refusalCode(e)
      if (code !== 'unsupportedType' && code !== 'unsupportedVersion') throw e
      this.unservedWindows.set(memo, { type, at: this.now() })
      return cut()
    }
    const parsed = parseBrowse(answer)
    sent.answered()
    // From the top, newest first: its first rows are the room's newest records, so this is its head now.
    if (beforeVersion === undefined) this.noteHead(roomId, parsed.records)
    const listing = this.noteListOf(roomId, parsed)
    // Newest version first, whatever order the rows came in; and never more than asked, nor at or above the bound.
    const window = windowOf(listing, size, beforeVersion)
    return { ...window, complete: true, older: window.older || !listing.complete }
  }

  /**
   * A post or note, from what was opened before when the room's last listing names that same version, else from the
   * agent. Reopening a room read its whole first page again, one task at a time (ten reads, ~5 s on the lab sim,
   * 10-30); a record at a new version (an edit, a retract) is read afresh. A copy reused this way carries the host
   * check of the read that opened it, not a fresh one: a conflict found since shows on the listing's banner.
   */
  public async readNote(roomId: string, key: string): Promise<Note> {
    const room = await this.requireInRoom(roomId, 'readNote')
    const held = this.openedNow(roomId, key)
    if (held) return this.noteOf(held)
    // One read of a record at a time, shared by every caller while it is out: opening a room reads its newest records
    // for the chat and for its Notes tab at the same moment, so ten of an open's first twenty reads were the same
    // records twice (a tester's run, 10-30). A read that starts after one settles asks again. Shared by the key
    // asked for; readRecord moves the listed version by the key the agent answered with.
    const k = listedKey(roomId, key)
    let read = this.readsInFlight.get(k)
    if (!read) {
      const asked = this.readRecord(room, roomId, key).finally(() => {
        if (this.readsInFlight.get(k) === asked) this.readsInFlight.delete(k)
      })
      this.readsInFlight.set(k, (read = asked))
      // Told of a lock while its first read is still out, not only once one is kept.
      holdingOpened.add(this)
    }
    try {
      return this.noteOf(await read)
    } catch (e) {
      // The agent says why it could not open this record, having already tried to repair its keys (VTI #2231): passed
      // on by reason, so the post can say it is not a passing failure. `notDelivered` alone may pass.
      const reason = recordUnopenedReason(e)
      if (reason) throw new RoomsRefused('readNote', reason, reason === 'notDelivered', message(e), e)
      throw e
    }
  }

  /** One line per post sent, or that failed: how long from Send, and how it went. Never what it said or which post. */
  public notePostSent(roomId: string, ms: number, how: { failed: boolean; asRecord: boolean; file: boolean }): void {
    const kind = how.file ? 'a file' : how.asRecord ? 'a record' : 'a note'
    this.backend.warn(
      `rooms: ${logRef(roomId)} a post as ${kind} ${how.failed ? 'failed' : 'was written'} ${ms} ms after Send`
    )
  }

  /** One line per page that left records unopened: the reasons and how many, never which records. */
  public noteUnread(roomId: string, counts: Readonly<Record<string, number>>): void {
    const parts = Object.entries(counts)
      .filter(([, n]) => n > 0)
      .map(([why, n]) => `${why} ${n}`)
    if (parts.length) this.backend.warn(`rooms: ${logRef(roomId)} records not opened on this page: ${parts.join(', ')}`)
  }

  /**
   * Several records, one promise each, in the order asked. Where the agent serves batches, the ones not held and not
   * already being read go out together, and each promise is the one `readNote` would give: a read of one of them from
   * anywhere else shares the batch's answer. Anywhere else, one `readNote` each, exactly as before.
   */
  public readNotes(roomId: string, keys: readonly string[]): Promise<Note>[] {
    const batchType = this.batchReadType()
    if (batchType) {
      const wanted = [...new Set(keys)].filter(
        (key) => !this.openedNow(roomId, key) && !this.readsInFlight.has(listedKey(roomId, key))
      )
      // One record is one read: read 0.1 answers it as ever, and the batch's class (readBatches) has no part in it.
      if (wanted.length > 1) this.startBatch(batchType, roomId, wanted)
    }
    return keys.map((key) => this.readNote(roomId, key))
  }

  /**
   * The body of `authorDid`'s `memberProfile` record in this room (plan §3.16; VTI `data-rooms.md`, "Which name is an
   * author's"), every member kept, or undefined when none is found. Of the records whose current version is by that
   * author, the one the host stored most recently (`bodyStoredAt`, else `updatedAt`; of two at the same time the
   * greater `version`) gives it: they are opened in that order, a copy already opened at the listed version reused,
   * and the first that reads as a `memberProfile` by that author is the answer, since every one after it was stored
   * before it.
   *
   * **Decided here:** at most {@link MEMBER_PROFILE_READS} of the author's records are opened. An author who wrote more
   * since its name record reads as having none, which no reader treats as more than "not verified". A read that fails
   * fails the whole answer rather than passing over a newer record to an older one.
   */
  public async memberProfileOf(roomId: string, authorDid: string): Promise<Record<string, unknown> | undefined> {
    const room = await this.requireInRoom(roomId, 'listNotes')
    const listing = parseBrowse(await this.agentTask(this.browseType(), { roomId, host: room.host }))
    return this.profileAmong(room, roomId, listing.records, authorDid)
  }

  /**
   * Every author's `memberProfile` body in this room (plan §3.16; backlog 6, DLG-L), each chosen as
   * {@link memberProfileOf} chooses one, from one listing, in the order the authors first appear in it. An author
   * with none is left out. **Decided here:** an author whose read fails is left out too, so one record that cannot be
   * opened does not empty the whole list; `memberProfileOf` for that author still fails.
   */
  public async memberProfiles(roomId: string): Promise<{ authorDid: string; profileBody: Record<string, unknown> }[]> {
    const room = await this.requireInRoom(roomId, 'listNotes')
    const listing = parseBrowse(await this.agentTask(this.browseType(), { roomId, host: room.host }))
    const authors = [...new Set(listing.records.flatMap((r) => (r.author ? [r.author] : [])))]
    const profiles: { authorDid: string; profileBody: Record<string, unknown> }[] = []
    for (const authorDid of authors) {
      const profileBody = await this.profileAmong(room, roomId, listing.records, authorDid).catch(() => undefined)
      if (profileBody) profiles.push({ authorDid, profileBody })
    }
    return profiles
  }

  /**
   * Room reads R6: the room's member opt-out records, each read (`connected-agents/rooms/roomOptOut.ts` applies the
   * reading rule). Only an open room, whose listing names each record's kind (browse 0.4); a listing that names none
   * gives none. **Decided here:** at most {@link OPT_OUT_READS} of them are opened, the ones the host stored last
   * first; a record that cannot be opened is left out, so one bad record does not empty the list.
   */
  public async agentContextOptOuts(roomId: string): Promise<AgentContextOptOutRecord[]> {
    if (!isRoomReadsEnabled()) return []
    const room = await this.requireInRoom(roomId, 'listNotes')
    if (room.tier !== 'open') return []
    const listing = parseBrowse(await this.agentTask(this.browseType(), { roomId, host: room.host }))
    const rows = listing.records
      .filter((r) => r.optOut && r.status !== 'retracted')
      .sort(newestStoredFirst)
      .slice(0, OPT_OUT_READS)
    const out: AgentContextOptOutRecord[] = []
    for (const row of rows) {
      const read =
        this.openedAt(roomId, row.key, row.version) ??
        (await this.readRecord(room, roomId, row.key).catch(() => undefined))
      if (!read?.optOutBody) continue
      const createdBy = read.createdBy ?? row.createdBy
      const createdAt = read.createdAt ?? row.createdAt
      out.push({
        key: row.key,
        version: read.version,
        ...(createdBy ? { createdBy } : {}),
        ...(createdAt ? { createdAt } : {}),
        cleartext: read.optOutBody,
      })
    }
    return out
  }

  /** {@link memberProfileOf}'s pick among one listing's rows. */
  private async profileAmong(
    room: KnownRoom,
    roomId: string,
    records: readonly RecordMeta[],
    authorDid: string
  ): Promise<Record<string, unknown> | undefined> {
    return (await this.nameRecordAmong(room, roomId, records, authorDid))?.read.profileBody
  }

  /** The author's name record among one listing's rows, as {@link memberProfileOf} picks it: its row and its read. */
  private async nameRecordAmong(
    room: KnownRoom,
    roomId: string,
    records: readonly RecordMeta[],
    authorDid: string
  ): Promise<{ row: RecordMeta; read: OpenedRecord } | undefined> {
    const rows = records
      .filter((r) => r.status !== 'retracted' && r.author === authorDid)
      .sort(newestStoredFirst)
      .slice(0, MEMBER_PROFILE_READS)
    for (const row of rows) {
      const read = this.openedAt(roomId, row.key, row.version) ?? (await this.readRecord(room, roomId, row.key))
      if (read.kind === MEMBER_PROFILE_KIND && read.author === authorDid && read.profileBody) return { row, read }
    }
    return undefined
  }

  /**
   * The member's own name record in this room, if they have one: kept from this run once found or written, else
   * looked for as {@link memberProfileOf} looks (a listing, then the member's own records, newest stored first).
   */
  private async ownName(room: KnownRoom, community: RoomsCommunity): Promise<OwnName | undefined> {
    const k = `${room.roomId}\n${community.personaDid}`
    const kept = this.ownNames.get(k)
    if (kept) return kept
    const listing = parseBrowse(await this.agentTask(this.browseType(), { roomId: room.roomId, host: room.host }))
    const found = await this.nameRecordAmong(room, room.roomId, listing.records, community.personaDid)
    if (!found) return undefined
    const { row, read } = found
    const own: OwnName = {
      key: row.key,
      version: row.version,
      title: typeof read.title === 'string' ? read.title : '',
      ...(row.epoch !== undefined ? { epoch: row.epoch } : {}),
      ...(read.writtenAt ? { writtenAt: read.writtenAt } : {}),
      ...(read.editedAt ? { editedAt: read.editedAt } : {}),
    }
    this.ownNames.set(k, own)
    return own
  }

  /** The room's current epoch as the agent's key list says, or undefined where it can't say. */
  private async heldEpoch(room: KnownRoom, community: RoomsCommunity): Promise<number | undefined> {
    const recent = this.heldLast && this.now() - this.heldLast.at < HELD_FRESH_MS ? this.heldLast.rooms : undefined
    return (recent ? Promise.resolve(recent) : this.heldRooms()).then(
      (held) => held.find((h) => h.roomId === room.roomId && (!h.member || h.member === community.personaDid))?.epoch,
      () => undefined
    )
  }

  /**
   * Writes the member's own name in this room (`rooms/_shared/0.3` `MemberProfileRecord`): a new version of the name
   * record they already have, or a first one, create-only, so a retry after a lost answer leaves one record. An empty
   * name removes it (an empty `title`). The name's members: `kind: memberProfile`, `writtenAt` from the first version,
   * and `editedAt` on a change, each only where the room's profile lists it. On a sealed room it carries no `body`; on
   * an open one `body` is empty, as the spec says.
   *
   * `again`: the same name sent again by Keyring on its own (see {@link keepNameCurrent}), with the members its last
   * version had and no new `editedAt`.
   */
  private async writeName(roomId: string, name: string, again?: OwnName): Promise<{ key: string; version: number }> {
    if (!isRoomNameWritingOn())
      throw new RoomsRefused('write', 'namesOff', false, 'sending a name in a room is not switched on')
    const room = await this.requireInRoom(roomId, 'write')
    if (room.tier === 'open' ? !ROOM_NAMES_IN_OPEN_ROOMS : room.tier !== 'attributed')
      throw new RoomsRefused('write', 'tierNotYet', false, `names are not sent in a ${room.tier} room`)
    const { community, host } = this.hostOf(room, 'write')
    const features = await this.recordFeaturesIn(roomId)
    if (!listsMemberNames(features)) throw new RecordMembersNotPermitted([MEMBER_PROFILE_KIND], features)
    const title = name.trim() === '' ? '' : memberNameOf(name)
    if (title === undefined) throw new RoomsRefused('write', 'notAName', false, 'not a name a reader would show')
    const now = this.now()
    const prior = again ?? (await this.ownName(room, community))
    const key = prior?.key ?? this.backend.newId()
    const expectedVersion = prior?.version ?? 0
    const listed = features.listed
    const members: WrittenMembers = again
      ? {
          kind: MEMBER_PROFILE_KIND,
          ...(again.writtenAt ? { writtenAt: again.writtenAt } : {}),
          ...(again.editedAt ? { editedAt: again.editedAt } : {}),
        }
      : prior
        ? {
            kind: MEMBER_PROFILE_KIND,
            ...(prior.writtenAt ? { writtenAt: prior.writtenAt } : {}),
            ...(listed.includes('editedAt') ? { editedAt: recordTime(now) } : {}),
          }
        : { kind: MEMBER_PROFILE_KIND, ...(listed.includes('writtenAt') ? { writtenAt: recordTime(now) } : {}) }
    const written =
      room.tier === 'open'
        ? await this.putOpenRecord(
            room,
            community,
            host,
            features,
            key,
            expectedVersion,
            false,
            { body: '', title },
            members
          )
        : (requirePermitted(members, features),
          await this.writeSealed(room, community, host, key, expectedVersion, { title, members }, false, {
            titleAlways: true,
          }))
    const epoch = room.tier === 'open' ? undefined : await this.heldEpoch(room, community)
    this.ownNames.set(`${roomId}\n${community.personaDid}`, {
      key,
      version: written.version,
      title,
      ...(epoch !== undefined ? { epoch } : {}),
      ...(members.writtenAt ? { writtenAt: members.writtenAt } : {}),
      ...(members.editedAt ? { editedAt: members.editedAt } : {}),
    })
    return written
  }

  /**
   * After one of the member's own writes lands at `version`, their name is sent again where the spec says a writer
   * SHOULD (trust-tasks-tf `rooms/_shared/0.3` `MemberProfileRecord`, "Under a new epoch" and "Near the room's head"):
   * the room's epoch moved past the one the name was sealed under, or the write is more than
   * {@link ROOM_NAME_RESEND_DISTANCE} versions after the name record. Only with {@link ROOM_NAME_RESENDS_ON_ITS_OWN},
   * only a name the member has (none, or one they removed, is never sent), and only where names may be sent. A failure
   * is logged and never fails the write it followed.
   */
  private async keepNameCurrent(roomId: string, version: number): Promise<void> {
    if (!ROOM_NAME_RESENDS_ON_ITS_OWN || !isRoomNameWritingOn()) return
    try {
      const room = await this.requireInRoom(roomId, 'write')
      if (room.tier === 'open' ? !ROOM_NAMES_IN_OPEN_ROOMS : room.tier !== 'attributed') return
      if (!listsMemberNames(await this.recordFeaturesIn(roomId))) return
      const { community } = this.hostOf(room, 'write')
      const own = await this.ownName(room, community)
      if (!own || !memberNameOf(own.title)) return
      const far = version - own.version > ROOM_NAME_RESEND_DISTANCE
      const held = room.tier === 'open' || own.epoch === undefined ? undefined : await this.heldEpoch(room, community)
      const newEpoch = held !== undefined && own.epoch !== undefined && held > own.epoch
      if (!far && !newEpoch) return
      await this.writeName(roomId, own.title, own)
      this.backend.warn(`rooms: ${logRef(roomId)} name sent again (${newEpoch ? 'new epoch' : 'far from the head'})`)
    } catch (e) {
      // Looked up afresh next time: what was kept may be what went wrong.
      for (const k of [...this.ownNames.keys()]) if (k.startsWith(`${roomId}\n`)) this.ownNames.delete(k)
      this.backend.warn(`rooms: ${logRef(roomId)} name not sent again (${e instanceof Error ? e.name : 'error'})`)
    }
  }

  /**
   * The `rooms/keys/read` a batch goes out as: the newest the agent serves that takes one. Nothing below 0.2 does, so
   * with none of them, or once this session has had a batch refused, there is no batch. A hold the agent met in the
   * last day (consentHolds.ts) is asked in startBatch, which can wait for storage: it stops the batch too.
   *
   * @versionLadder rooms/keys/read
   */
  private batchReadType(): string | undefined {
    if (this.batchRefused) return undefined
    const served = this.served?.types ?? []
    return [ROOMS_TASK.keysRead02].find((t) => served.includes(t))
  }

  private startBatch(type: string, roomId: string, keys: string[]): void {
    const answers = this.requireInRoom(roomId, 'readNote').then(async (room) =>
      (await this.heldRecently(type)) ? this.readEach(room, roomId, keys) : this.readBatches(type, room, roomId, keys)
    )
    for (const key of keys) {
      const k = listedKey(roomId, key)
      const asked = answers
        .then((settled) => {
          const answer = settled.get(key)
          if (answer instanceof Error) throw answer
          if (!answer) throw new Error(`the agent's answer for note ${key} could not be read`)
          return answer
        })
        .finally(() => {
          if (this.readsInFlight.get(k) === asked) this.readsInFlight.delete(k)
        })
      // The readNote this is for may refuse first (requireInRoom) and never come to wait on it.
      asked.catch(() => undefined)
      this.readsInFlight.set(k, asked)
    }
    holdingOpened.add(this)
  }

  /** Each of `keys` read on its own, at 0.1, every answer its own: what a batch that can't go out does instead. */
  private async readEach(room: KnownRoom, roomId: string, keys: string[]): Promise<Map<string, OpenedRecord | Error>> {
    const settled = new Map<string, OpenedRecord | Error>()
    await Promise.all(
      keys.map((key) =>
        this.readRecord(room, roomId, key).then(
          (opened) => settled.set(key, opened),
          (alone: unknown) => settled.set(key, alone instanceof Error ? alone : new Error(String(alone)))
        )
      )
    )
    return settled
  }

  /**
   * Did the agent hold `type` for consent in the last day? Asked as the task is about to go out, against the clock then
   * (no timer: consentHolds.ts). Storage that can't be read answers yes: the batch is an optimisation, an approval
   * request is not its to raise.
   */
  private async heldRecently(type: string): Promise<boolean> {
    const holds = this.backend.consentHolds
    if (!holds) return false
    const held = await holds.heldRecently(type, this.now()).catch(() => true)
    if (held) this.backend.warn(`rooms: ${type} held for consent by this agent in the last day: read one at a time`)
    return held
  }

  /**
   * Reads `keys` in batches (`rooms/keys/read/0.2`), each key's answer its own. Only what the agent did not come to is
   * asked again (`notAttempted`), so this reads what is new and is never a poll; a batch that came to nothing stops.
   *
   * Read 0.2 is declared `mutating` where 0.1 is declared `none`, for the same repair (one reader serves both: vta-service
   * room_read.rs), and that class is what an agent's policy sees. So a rule set on it holds a batch where it never held a
   * single read, and a person opening a room must not wait for an approval they were never asked for: a held batch is
   * refused at once, and like any batch refused whole, what is left is read one at a time at 0.1, as before, and this
   * session asks no more batches. A refusal for the room itself comes back the same way, from each read.
   */
  private async readBatches(
    type: string,
    room: KnownRoom,
    roomId: string,
    keys: string[]
  ): Promise<Map<string, OpenedRecord | Error>> {
    const drops = this.drops
    const settled = new Map<string, OpenedRecord | Error>()
    let left = keys
    while (left.length > 0) {
      const asked = left.slice(0, READ_BATCH_MAX)
      // A line per batch, so a report shows which read went out: nothing else on the agent path names a task's type.
      this.backend.warn(`rooms: ${logRef(roomId)} read ${asked.length} keys in one ${type}`)
      let answers: ReturnType<typeof parseReadBatch>
      try {
        answers = parseReadBatch(
          await this.agentTask(
            type,
            { roomId, host: room.host, keys: asked },
            { timeoutMs: READ_BATCH_TIMEOUT_MS, waitForConsent: false }
          ),
          (s) => this.backend.decodeBase64Url(s)
        )
      } catch (e) {
        if (refusalCode(e) === undefined) {
          // No answer, not a refusal: as a read with no answer, these wait for the next try.
          for (const key of left) settled.set(key, e instanceof Error ? e : new Error(String(e)))
          return settled
        }
        // Not being a member of this room says nothing about the next room's batch.
        if (refusalCode(e) !== 'notAMember') this.batchRefused = true
        // Held: the agent has already asked its approvers. Kept, so neither this session nor the next asks again today.
        // Best effort: a write that fails leaves this session stopped (batchRefused) but the next launch unwarned, which
        // is still better than failing the reads the person is waiting on. The kept row is what protects the approver.
        const held = consentPendingOf(e) !== undefined
        if (held) await this.backend.consentHolds?.noteHeld(type, this.now()).catch(() => undefined)
        this.backend.warn(
          `rooms: ${logRef(roomId)} ${type} refused (${failureCategory(e)}): ${left.length} keys read one at a time${
            held && this.backend.consentHolds
              ? ', and no more batches to this agent for a day'
              : this.batchRefused
                ? ', and no more batches this session'
                : ''
          }`
        )
        for (const [key, answer] of await this.readEach(room, roomId, left)) settled.set(key, answer)
        return settled
      }
      // An answer with no `results` reads as no answer for any key, so say so, as every other branch here does: the
      // keys' own failures ("could not be read") would otherwise be all a report shows.
      if (!answers)
        this.backend.warn(`rooms: ${logRef(roomId)} ${type} answered with no results: ${asked.length} keys not read`)
      const notReached: string[] = []
      await Promise.all(
        asked.map(async (key) => {
          const answer = answers?.get(key)
          // Left unsettled: startBatch fails this key's read ("could not be read"), as for a key the answer leaves out.
          if (!answer) return
          if (!('code' in answer)) {
            settled.set(key, await this.kept(roomId, answer, drops))
            return
          }
          const refusal = new VtiRefusal(
            answer.code,
            answer.message ?? `the read of ${key} was refused`,
            answer.details
          )
          if (refusalCode(refusal) === 'notAttempted') notReached.push(key)
          else settled.set(key, refusal)
        })
      )
      if (notReached.length === asked.length) {
        for (const key of asked) settled.set(key, new Error(`the agent came to none of a batch that held ${key}`))
        left = left.slice(asked.length)
        continue
      }
      left = [...notReached, ...left.slice(asked.length)]
    }
    return settled
  }

  private async readRecord(room: KnownRoom, roomId: string, key: string): Promise<OpenedRecord> {
    const drops = this.drops
    const opened = parseRead(
      // version-pinned: one record, as ever; 0.2 is sent only for a batch (readBatches says why)
      await this.agentTask(ROOMS_TASK.keysRead, { roomId, host: room.host, key }),
      (s) => this.backend.decodeBase64Url(s)
    )
    if (!opened) throw new Error(`the agent's answer for note ${key} could not be read`)
    return this.kept(roomId, opened, drops)
  }

  /** What every read does with its answer: checks who shared a file, and keeps the record unless a lock came first. */
  private async kept(roomId: string, opened: OpenedRecord, drops: number): Promise<OpenedRecord> {
    await this.noteSender(roomId, opened)
    // An answer that arrives after the lock answers its caller, but is not kept: the lock forgot what was read.
    if (drops !== this.drops) return opened
    this.keepOpened(roomId, opened)
    // A read can find a newer version than the listing named (an edit since): that copy is the one to reuse. Only a
    // version a listing already named moves; a read never starts one, so with no listing a read always asks.
    const k = listedKey(roomId, opened.key)
    const named = this.listed.get(k)
    if (named !== undefined && opened.version > named) this.listed.set(k, opened.version)
    return opened
  }

  private noteOf(opened: OpenedRecord): Note {
    const body = toInertText(opened.body)
    return {
      key: opened.key,
      version: opened.version,
      title: opened.title !== undefined ? toInertText(opened.title) : undefined,
      author: opened.author ? { did: opened.author } : undefined,
      updatedAt: opened.updatedAt,
      ...hostTimesOf(opened),
      status: opened.status,
      pinned: false,
      body,
      flags: inertFlags(body),
      check: opened.check,
      ...(opened.file ? { files: [roomFileOf(opened.file, opened)] } : {}),
      ...(opened.kind ? { kind: opened.kind } : {}),
      ...(opened.inReplyTo ? { inReplyTo: opened.inReplyTo } : {}),
      ...(opened.writtenAt ? { writtenAt: opened.writtenAt } : {}),
      ...(opened.editedAt ? { editedAt: opened.editedAt } : {}),
      ...(opened.kind === 'reaction' && reactionValueOfBody(opened.body) === undefined
        ? { reactionRefused: true as const }
        : {}),
      ...(opened.notShown ? { notShown: true as const } : {}),
    }
  }

  /**
   * Checks who shared a file record (`files/sender.ts`) and notes the outcome on it. The body must have been signed
   * where it was read: at the version the agent opened it at, never past the record's own (as upstream refuses).
   * A record with no file changes nothing here: it is only counted, in the background (`files/textSenderCount.ts`).
   */
  private async noteSender(roomId: string, opened: OpenedRecord): Promise<void> {
    if (!opened.file) return this.countTextSender(roomId, opened)
    if (opened.sender) return
    const version = opened.sealedAt ?? opened.version
    const outcome =
      !opened.signed || version > opened.version
        ? { check: 'refused' as const, why: `opened at version ${version}, past the record's ${opened.version}` }
        : await checkSender(
            opened.signed,
            { roomId, key: opened.key, version, ...(opened.author ? { hostAuthor: opened.author } : {}) },
            this.backend.resolveSender
          )
    opened.sender = outcome.check
    if (outcome.check !== 'confirmed')
      this.backend.warn(`rooms: who shared ${opened.key} in ${roomId} is ${outcome.check}: ${outcome.why}`)
  }

  /** Hands a sealed text record's body to the count and keeps no copy of it; never waits, and the read is unchanged. */
  private countTextSender(roomId: string, opened: OpenedRecord): void {
    const { signedText } = opened
    delete opened.signedText
    const { resolveSender } = this.backend
    if (signedText === undefined || !resolveSender) return
    this.textSenders ??= new TextSenderCount(resolveSender, (line) => this.backend.warn(line))
    this.textSenders.add(
      signedText,
      {
        roomId,
        key: opened.key,
        version: opened.sealedAt ?? opened.version,
        ...(opened.author ? { hostAuthor: opened.author } : {}),
      },
      opened.version
    )
  }

  /** The opened copy of the version the room's last listing names, if there is one (and it is now the newest used). */
  private openedNow(roomId: string, key: string): OpenedRecord | undefined {
    const version = this.listed.get(listedKey(roomId, key))
    return version === undefined ? undefined : this.openedAt(roomId, key, version)
  }

  /** The opened copy of one version, made the newest used: a reuse from the files tab counts as much as the chat's. */
  private openedAt(roomId: string, key: string, version: number): OpenedRecord | undefined {
    const k = openedKey(roomId, key, version)
    const held = this.opened.get(k)
    if (held) {
      this.opened.delete(k)
      this.opened.set(k, held)
    }
    return held
  }

  /** Keep an opened record as the newest used, dropping the least recently used past MAX_OPENED_RECORDS. */
  private keepOpened(roomId: string, record: OpenedRecord): void {
    const k = openedKey(roomId, record.key, record.version)
    this.opened.delete(k)
    this.opened.set(k, record)
    for (const oldest of this.opened.keys()) {
      if (this.opened.size <= MAX_OPENED_RECORDS) break
      this.opened.delete(oldest)
    }
    holdingOpened.add(this)
  }

  /** Drop every opened record and listed version (the wallet locked, or the person logged out). */
  public watchRoom(roomId: string, sinceVersion: number, options?: { live?: boolean }): void {
    const room = this.rooms.get(roomId)
    if (!room?.community || !room.host || room.standing !== 'member') return
    this.watches.want(roomId, room.community.personaDid, room.host, sinceVersion, options)
  }

  public postKeyFor(idempotencyKey: string): string {
    return postKey(idempotencyKey)
  }

  public renewRoomWatch(roomId: string): void {
    this.watches.renew(roomId)
  }

  public roomWatched(roomId: string): boolean {
    return this.watches.watched(roomId)
  }

  /** The member this phone holds `roomId` as, where it is a member of it. */
  private memberOf(roomId: string): string | undefined {
    const room = this.rooms.get(roomId)
    return room?.community && room.standing === 'member' ? room.community.personaDid : undefined
  }

  public markRoomRead(roomId: string, marker: RoomReadMarker): void {
    const member = this.memberOf(roomId)
    if (member) this.readMarkers.read(roomId, member, marker)
  }

  public roomEntered(roomId: string): void {
    this.readMarkers.entered(roomId)
  }

  public roomMarkedUnread(roomId: string): boolean {
    const member = this.memberOf(roomId)
    return member !== undefined && this.readMarkers.markedUnread(roomId, member)
  }

  public roomReadMarker(roomId: string): RoomReadMarker | undefined {
    const member = this.memberOf(roomId)
    return member ? this.readMarkers.held(roomId, member) : undefined
  }

  public onRoomReadMarker(
    listener: (roomId: string, marker: RoomReadMarker, how: 'further' | 'moved') => void
  ): () => void {
    this.readMarkerListeners.add(listener)
    if (!this.stopReadMarkers) {
      // A marker is told for the identity the room is held as on this phone: a room held as two is counted as that one.
      const stopHeard = this.readMarkers.onHeard((roomId, member, marker, how) => {
        if (this.memberOf(roomId) !== member) return
        for (const heard of [...this.readMarkerListeners]) heard(roomId, marker, how)
      })
      // The agent's notice that a marker moved on another device, heard while someone listens.
      const stopMoved = this.backend.onRoomReadMarkerMoved?.((payload) => this.readMarkers.moved(payload))
      this.stopReadMarkers = () => {
        stopHeard()
        stopMoved?.()
      }
    }
    return () => {
      this.readMarkerListeners.delete(listener)
      if (this.readMarkerListeners.size === 0) {
        this.stopReadMarkers?.()
        this.stopReadMarkers = undefined
      }
    }
  }

  public onRoomChanged(listener: (roomId: string) => void): () => void {
    this.changedListeners.add(listener)
    // Signals are heard while someone listens: each one is a room to read, and with no screen there is none.
    if (!this.stopSignals && this.backend.onRoomSignal)
      this.stopSignals = this.backend.onRoomSignal((payload) => {
        const roomId = this.watches.signal(payload)
        if (!roomId) return
        this.backend.warn(`rooms: ${logRef(roomId)} changed, its watch says: read it`)
        for (const heard of [...this.changedListeners]) heard(roomId)
      })
    // A renewed session: the watches held are asked again, and count as not watched until answered (4ATE-SXGE).
    if (!this.stopRenewals && this.backend.onAgentSessionRenewed)
      this.stopRenewals = this.backend.onAgentSessionRenewed(() => this.watches.sessionRenewed())
    return () => {
      this.changedListeners.delete(listener)
      if (this.changedListeners.size === 0) {
        this.stopSignals?.()
        this.stopSignals = undefined
        this.stopRenewals?.()
        this.stopRenewals = undefined
      }
    }
  }

  public dropOpenedRecords(): void {
    this.lateLists.clear()
    // A wait from before the lock does not hold a listing after it as still loading: it is asked afresh.
    this.lateWaits.clear()
    this.watches.forget()
    this.readMarkers.forget()
    this.heads.clear()
    this.heldLast = undefined
    this.opened.clear()
    this.listed.clear()
    // A read asked before the lock is not joined after it, nor kept when it answers.
    this.readsInFlight.clear()
    this.recordMembers.clear()
    this.recordsDroppedSaid.clear()
    this.drops++
    this.textSenders?.lock()
  }

  private dropRoomReads(roomId: string): void {
    const prefix = `${roomId}\n`
    for (const k of [...this.opened.keys()]) if (k.startsWith(prefix)) this.opened.delete(k)
    for (const k of [...this.listed.keys()]) if (k.startsWith(prefix)) this.listed.delete(k)
    for (const k of [...this.readsInFlight.keys()]) if (k.startsWith(prefix)) this.readsInFlight.delete(k)
    for (const k of [...this.recordMembers.keys()]) if (k.startsWith(prefix)) this.recordMembers.delete(k) // tier-exempt(deletes stored records): an in-memory Map of room profiles read this run, not stored records
    // A read of the room still out answers its caller but is not kept, as at a lock (readRecord).
    this.drops++
  }

  public async leaveViaCommunity(communityDid: string): Promise<void> {
    await this.require('leaveViaCommunity')
    await this.backend.leaveCommunity(communityDid)
    this.leftCommunity(communityDid)
  }

  public leftCommunity(communityDid: string): void {
    this.roomsChanged++
    this.roomsInFlight = undefined
    for (const [id, room] of this.rooms)
      if (room.communityDid === communityDid) {
        this.rooms.delete(id)
        this.dropRoomReads(id)
        this.watches.cancel(id)
      }
  }

  /**
   * The offers this member can act on, community by community: open ones, and accepted ones on a sealed room the
   * agent does not hold yet, which accepting again finishes (`vtc/rooms/memberships/list/0.1`, "One record,
   * every surface"). Hidden ones are left out. One community that cannot answer leaves out only its own, unless
   * it is the one asked for. The renewals a listing carries are stored on the way.
   */
  public async listOffers(communityDid?: string): Promise<RoomOffer[]> {
    await this.require('listOffers')
    const communities = (await this.backend.communities()).filter((c) => !communityDid || c.did === communityDid)
    const hidden = new Set(await this.backend.hiddenOffers())
    // Asked of the agent only when an accepted sealed offer needs it: this is the offers badge's poll. Undefined when
    // the agent did not answer: whether such an offer was joined is then unknown, and it is left out of this listing.
    // Read as "holds none", an offer accepted and joined long ago came back as new, and its notice said so after an
    // unlock, while the agent's session reopened (276.9).
    let held: Promise<HeldRoom[] | undefined> | undefined
    const heldNow = () =>
      (held ??= this.heldRooms().catch((e): undefined => {
        // Why by kind alone, in every rooms line (roomsLogWords): an error's words can name an identity.
        this.backend.warn(`rooms: the agent did not list the rooms it holds: ${failureCategory(e)}`)
        return undefined
      }))
    const out: RoomOffer[] = []
    for (const community of communities) {
      let listing: { items: OfferRecord[]; renewals: RenewalRecord[] }
      try {
        listing = await this.offersReadOnce(community)
      } catch (e) {
        // A kept session is not the community failing, even the one asked for: its offers come with the read again.
        if (!this.sessionKept(community, e) && communityDid) throw e
        this.backend.warn(`rooms: ${logRef(community.did)} did not list its offers: ${failureCategory(e)}`)
        continue
      }
      for (const [id, entry] of this.offers) if (entry.community.did === community.did) this.offers.delete(id)
      for (const offer of listing.items) {
        // A community offers its own rooms, and the accept goes to it.
        if (offer.host !== community.did) {
          this.backend.warn(`rooms: ${community.did} offered ${offer.roomId} hosted by ${offer.host}; left out`)
          continue
        }
        if (offer.state === 'accepted' && isSealed(offer.tier)) {
          const rooms = await heldNow()
          if (!rooms) {
            this.backend.warn(`rooms: whether ${offer.roomId} was joined is unknown; left out of this listing`)
            continue
          }
          if (rooms.some((h) => holdsAs(h, offer.roomId, community.personaDid))) continue
        } else if (offer.state === 'accepted') continue
        const offerId = offerIdOf(community.did, offer.roomId)
        this.offers.set(offerId, { community, offer, readAt: this.now() })
        if (!hidden.has(offerId)) out.push(this.toRoomOffer(community, offer, offerId))
      }
    }
    return out
  }

  /**
   * A community's offers, with the renewals they carry stored, read once however many ask while it is out: the offers
   * poll and a rooms list opening at the same moment asked the same listing twice in one millisecond on a cold start
   * (12-05 report), and two listings at once could store one renewal twice, since a renewal counts as stored only once
   * its store has answered. An ask after it has answered, or failed, reads again.
   */
  private offersReadOnce(community: RoomsCommunity): Promise<{ items: OfferRecord[]; renewals: RenewalRecord[] }> {
    const key = `${community.did}|${community.personaDid}`
    const out = this.offersReading.get(key)
    if (out) return out
    const read = (async () => {
      const listing = await this.offersOf(community)
      await this.takeRenewals(community, listing.renewals)
      return listing
    })().finally(() => {
      if (this.offersReading.get(key) === read) this.offersReading.delete(key)
    })
    this.offersReading.set(key, read)
    return read
  }

  /** Every page of a community's offers to this member, and the renewals the first page carries. */
  private async offersOf(community: RoomsCommunity): Promise<{ items: OfferRecord[]; renewals: RenewalRecord[] }> {
    // The version the community last answered first, then the others newest first: a community older than renewals
    // is read at 0.2, which carries none, and one that moved on to 0.4 alone (VTC 0.16) is still read.
    const known = this.offersType.get(community.did)
    const types: string[] = known ? [known, ...OFFERS_LIST_TYPES.filter((t) => t !== known)] : [...OFFERS_LIST_TYPES]
    let type = types[0]
    let first: unknown
    for (let i = 0; ; i++) {
      type = types[i]
      try {
        first = await this.backend.communityTask(community.did, type, {})
        break
      } catch (e) {
        const code = refusalCode(e)
        if (i === types.length - 1 || (code !== 'unsupportedVersion' && code !== 'unsupportedType')) throw e
      }
    }
    this.offersType.set(community.did, type)
    const page = parseOffers(first)
    const items = [...page.items]
    let cursor = page.nextCursor
    for (let n = 1; cursor && n < MAX_MEMBERSHIP_PAGES; n++) {
      const next = parseOffers(await this.backend.communityTask(community.did, type, { cursor }))
      items.push(...next.items)
      cursor = next.nextCursor
    }
    return { items, renewals: page.renewals }
  }

  /**
   * Stores each renewal's credentials in the agent's vault in place of the ones they renew, never beside them: a
   * key holder holding two authorities from one room cannot choose between them (`vtc/rooms/offers/list` 0.3/0.4).
   * Storing one already stored is success, so whichever surface collects it first wins.
   *
   * @versionLadder vault/credentials/get
   */
  private async takeRenewals(community: RoomsCommunity, renewals: RenewalRecord[]): Promise<void> {
    const pending = renewals.filter((r) => !this.renewed.has(`${r.roomId}|${r.issuedAt}`))
    if (pending.length === 0) return
    const served = this.served?.types ?? []
    const get = [ROOMS_TASK.vaultGet02, ROOMS_TASK.vaultGet01].find((t) => served.includes(t))
    if (!get || !served.includes(ROOMS_TASK.vaultQuery) || !served.includes(ROOMS_TASK.vaultReceive)) {
      const needed = [ROOMS_TASK.vaultQuery, ROOMS_TASK.vaultGet02, ROOMS_TASK.vaultReceive]
      this.backend.warn(
        `rooms: ${pending.length} renewal(s) left uncollected: the agent does not serve ${needed.join(', ')}`
      )
      return
    }
    for (const renewal of pending) {
      try {
        for (const [what, tag] of RENEWED) {
          const replaces = await this.heldCredential(get, renewal.roomId, community.personaDid, tag)
          await this.agentTask(ROOMS_TASK.vaultReceive, {
            credential: credentialOf(renewal.credentials[what], what),
            ...(replaces ? { id: replaces } : {}),
          })
        }
        this.renewed.add(`${renewal.roomId}|${renewal.issuedAt}`)
      } catch (e) {
        this.backend.warn(`rooms: the renewal of ${logRef(renewal.roomId)} was not stored: ${failureCategory(e)}`)
      }
    }
  }

  /** The vault's handle of the one credential of `tag` the room issued `member`, if it holds one. */
  private async heldCredential(get: string, roomId: string, member: string, tag: string): Promise<string | undefined> {
    const found = parseVaultQuery(await this.agentTask(ROOMS_TASK.vaultQuery, { type: tag, issuerDid: roomId }))
    const mine: string[] = []
    for (const { id } of found) if (vaultCredentialSubject(await this.agentTask(get, { id })) === member) mine.push(id)
    if (mine.length > 1)
      throw new Error(
        `the agent holds ${mine.length} ${tag}s ${roomId} issued ${member}, and acts with none until one is left`
      )
    return mine[0]
  }

  private toRoomOffer(community: RoomsCommunity, offer: OfferRecord, offerId: string): RoomOffer {
    return {
      offerId,
      roomId: offer.roomId,
      roomName: toInertText(offer.label || roomRef(offer.roomId)),
      ...(offer.label ? {} : { roomNameFrom: 'roomId' as const }),
      description: offer.description !== undefined ? toInertText(offer.description) : undefined,
      communityDid: community.did,
      communityName: community.name !== undefined ? toInertText(community.name) : undefined,
      tier: offer.tier,
      verbs: offer.actions,
      validUntil: offer.validUntil,
    }
  }

  /** A sealed room is joined by the agent: it must serve the KeyPackage and Welcome tasks. */
  private requireSealedSupport(offer: OfferRecord): void {
    if (!isSealed(offer.tier)) return
    const served = this.served?.types ?? []
    const missing: string[] = [ROOMS_TASK.keysKeyPackage, ROOMS_TASK.keysWelcome].filter((t) => !served.includes(t))
    // The acceptance carries the agent's KeyPackage, so the agent completes it (`rooms/keys/act`, recipient item 10).
    if (!this.actType()) missing.push(KEYS_ACT_TYPES[0])
    if (missing.length > 0)
      throw new RoomsUnavailable('acceptOffer', 'agentDoesNotServe', `a ${offer.tier} room needs ${missing.join(', ')}`)
  }

  public async previewOffer(offerId: string): Promise<OfferPreview> {
    await this.require('acceptOffer')
    const ref = parseOfferId(offerId)
    if (!ref) throw new RoomsRefused('acceptOffer', 'notFound', false, 'not an offer')
    if (!this.offers.has(offerId)) await this.listOffers(ref.communityDid)
    const entry = this.offers.get(offerId)
    if (!entry)
      throw new RoomsRefused('acceptOffer', 'notFound', false, `${ref.communityDid} lists no offer of ${ref.roomId}`)
    this.requireSealedSupport(entry.offer)
    const token = `o${this.nextToken++}`
    this.previews.set(token, { offerId, at: this.now() })
    return {
      token,
      offer: this.toRoomOffer(entry.community, entry.offer, offerId),
      actingAs: { did: entry.community.personaDid, identityWords: entry.community.identityWords },
    }
  }

  /**
   * Accepts what the preview showed, step for step as every other surface does (`pnm rooms offers accept`), so
   * any surface finishes what another began: each step answers a repeat with its first answer. The offer is read
   * again first, since it may have been withdrawn or accepted elsewhere since the preview, unless it was read at most
   * ACCEPT_FROM_PREVIEW_MAX_AGE_MS ago and the switch is on (acceptFromPreviewSwitch): then it is accepted as shown,
   * and a withdrawn one is refused by the community's accept step, after the two cards are stored.
   */
  public async acceptOffer(token: string): Promise<{ roomId: string }> {
    const pending = this.previews.get(token)
    this.previews.delete(token)
    if (!pending || this.now() - pending.at > PREVIEW_TOKEN_TTL_MS) throw new RoomsPreviewExpired(token)
    await this.require('acceptOffer')
    const entry = this.offers.get(pending.offerId)
    if (!entry) throw new RoomsPreviewExpired(token)
    const { community } = entry
    const roomId = entry.offer.roomId
    // How long each step took, said once the room is joined: an accept was felt slow (11-16) and nothing timed it.
    const steps: string[] = []
    const started = this.now()
    let mark = started
    const timed = (name: string) => {
      const at = this.now()
      steps.push(`${name} ${at - mark} ms`)
      mark = at
    }
    // The offer on screen when it was read moments ago, else read again as before: that read waits for the community
    // session, and waited 21.6 s of a 31 s accept while the session signed in again (YDXH-SH9W, 11-17).
    const previewed = isAcceptFromPreviewOn() && this.now() - entry.readAt <= ACCEPT_FROM_PREVIEW_MAX_AGE_MS
    const offer = previewed
      ? entry.offer
      : (await this.offersOf(community)).items.find((o) => o.roomId === roomId && o.host === community.did)
    timed(previewed ? 'offer as previewed' : 'offers read')
    if (!offer) throw new RoomsRefused('acceptOffer', 'notFound', false, `${community.did} no longer lists ${roomId}`)
    this.requireSealedSupport(offer)
    const sealed = isSealed(offer.tier)
    const done = () => {
      this.offers.delete(pending.offerId)
      // The room joined is known at once from its offer, so the room screen opened next reads it without a listing
      // of every community first (3-13 s on testers' phones, 11-16): emptying the rooms here sent getRoom to one.
      // The rooms already listed stay. The next listing replaces them all with what the communities say.
      const rooms = new Map(this.rooms)
      rooms.set(roomId, this.joinedFrom(community, offer))
      this.rooms = rooms
      // The agent now holds a sealed room as this identity too: one held before as another is then held as two, and the
      // backfill below already names this one (agentTask).
      const heldAs = this.heldBy.get(roomId)
      if (sealed && heldAs) heldAs.add(community.personaDid)
      this.heldInFlight = undefined // nor joins a key list asked before the room was held
      this.heldLast = undefined // nor answers a write's epoch from one
      this.roomsChanged++ // nor does a listing asked before the accept replace the room joined, when it answers
      this.roomsInFlight = undefined
      this.backend.warn(`rooms: ${logRef(roomId)} accepted in ${this.now() - started} ms (${steps.join(', ')})`)
      return { roomId }
    }

    // Joined already: from another surface, or an earlier run whose answer was lost.
    if (offer.state === 'accepted' && (!sealed || (await this.holds(roomId, community.personaDid)))) {
      timed('already joined')
      return done()
    }

    for (const what of ['membership', 'authority'] as const) {
      await this.agentStep('acceptOffer', `store the ${what} credential`, ROOMS_TASK.vaultReceive, {
        credential: credentialOf(offer.credentials[what], what),
      })
    }
    timed('credentials stored')
    // The agent's own KeyPackage: the community completes an admission only with one the member's key holder
    // minted, and the agent answers a repeat with the one it already gave.
    let keyPackage: string | undefined
    if (sealed) {
      keyPackage = parseKeyPackage(
        await this.agentStep('acceptOffer', 'give a key package', ROOMS_TASK.keysKeyPackage, {
          roomId,
          invitation: offer.credentials.invitation,
        })
      )?.keyPackage
      if (!keyPackage) throw new Error('the agent answered without a key package')
      timed('key package')
    }

    let accepted: NonNullable<ReturnType<typeof parseAccept>>
    try {
      accepted = await this.sendAccept(community, roomId, keyPackage)
    } catch (e) {
      // Accepted with this KeyPackage too long ago to be answered again, but joined: that is done.
      if (e instanceof RoomsRefused && e.code === 'alreadyAccepted' && sealed) {
        if (await this.holds(roomId, community.personaDid).catch(() => false)) {
          timed('accepted already')
          return done()
        }
      }
      throw e
    }
    timed('accept')
    if (!sealed) return done()
    if (!accepted.welcome)
      throw new RoomsRefused(
        'acceptOffer',
        'welcomeMissing',
        true,
        `${community.did} admitted the member but sent no Welcome`
      )

    try {
      // Joining from the Welcome is the accept's last step the person waits on, so it goes ahead as the others do.
      await this.agentTask(
        ROOMS_TASK.keysWelcome,
        {
          roomId,
          welcome: accepted.welcome,
          invitation: offer.credentials.invitation,
          ...(accepted.ratchetTree ? { ratchetTree: accepted.ratchetTree } : {}),
        },
        { personStarted: true }
      )
      this.backend.warn(`rooms: ${logRef(roomId)} Welcome: joined`)
    } catch (e) {
      // Another surface handed the same Welcome over first or, by the agent's source, it still holds the group from
      // before a removal: both answer the same. Said apart from a real join, by kind alone (roomsLogWords).
      if (refusalCode(e) !== 'alreadyJoined')
        throw new RoomsRefused(
          'acceptOffer',
          'joinFailed',
          true,
          `the agent did not join from the Welcome: ${message(e)}`
        )
      this.backend.warn(`rooms: ${logRef(roomId)} Welcome: not used, the agent already holds a group for this room`)
    }
    timed('Welcome')
    const joined = done()
    // The epoch keys the member may read. Asked now and not waited for: the room is shown first, and its reads go to
    // the agent after this one. That order is not incidental: rooms/keys/backfill is not in vtaReadLane.ts's
    // VTA_READ_LANE_TYPES, so VtaClient runs it alone and starts nothing behind it until it is answered (mayStart,
    // pump; backfillRunsAlone.test.ts guards it). A failure here leaves reads to repair it.
    if ((this.served?.types ?? []).includes(ROOMS_TASK.keysBackfill)) {
      const asked = this.now()
      void this.agentTask(ROOMS_TASK.keysBackfill, { roomId, host: offer.host })
        .then(() => this.backend.warn(`rooms: ${logRef(roomId)} backfill after joining: ${this.now() - asked} ms`))
        .catch((e) =>
          this.backend.warn(`rooms: backfill of ${logRef(roomId)} after joining failed: ${failureCategory(e)}`)
        )
    }
    return joined
  }

  /**
   * A room just joined, from the offer accepted: what its membership will say, until a listing reads it. A sealed room
   * is joined only once the agent holds it, so it is never `joined: false` here.
   */
  private joinedFrom(community: RoomsCommunity, offer: OfferRecord): KnownRoom {
    const { joined: _joined, ...room } = this.fromMembership(community, {
      roomId: offer.roomId,
      host: offer.host,
      label: offer.label,
      description: offer.description,
      tier: offer.tier,
      actions: offer.actions,
      validUntil: offer.validUntil,
      state: 'admitted',
    })
    return room
  }

  /**
   * An agent task on an operation's path, its refusal reported as the operation's. A step of an operation the person
   * started and is watching ({@link PERSON_STARTED}) is asked as such, so it may go ahead of the agent's queue.
   */
  private async agentStep(
    operation: RoomsOperation,
    what: string,
    type: string,
    payload: Record<string, unknown>
  ): Promise<unknown> {
    try {
      return await (PERSON_STARTED.has(operation)
        ? this.agentTask(type, payload, { personStarted: true })
        : this.agentTask(type, payload))
    } catch (e) {
      const code = refusalCode(e)
      if (code) throw new RoomsRefused(operation, code, false, `the agent would not ${what}: ${message(e)}`, e)
      throw e
    }
  }

  /**
   * The newest `rooms/keys/browse` the agent serves, for a listing of the whole room. 0.3 asks the same and answers
   * the same, plus the room's `lastPrune`, which `listNotes` passes on; 0.4 adds what a host stamps on each row, which
   * nothing reads yet. 0.5 and 0.6, asked with none of their own members, list the whole room as 0.4 does: the agent
   * steps its host listing down exactly as 0.4's (records/list 0.7, 0.6, 0.5), and reads to the end. They are asked
   * only under rooms/newestFirstSwitch; off, the ladder starts at 0.4, as before. An agent that lists none of them is
   * asked 0.1, as before 0.3.
   *
   * @versionLadder rooms/keys/browse
   */
  private browseType(): string {
    const served = this.served?.types ?? []
    const ladder = [
      ROOMS_TASK.keysBrowse06,
      ROOMS_TASK.keysBrowse05,
      ROOMS_TASK.keysBrowse04,
      ROOMS_TASK.keysBrowse03,
      ROOMS_TASK.keysBrowse,
    ]
    const from = isRoomsNewestFirstOn() ? ladder : ladder.slice(2)
    return from.find((t) => served.includes(t)) ?? ROOMS_TASK.keysBrowse
  }

  /**
   * The browse a window is asked with, newest first: 0.6 for either kind, 0.5 for a `head` (it has no
   * `beforeVersion`). None when the switch is off or the agent serves neither: the window is cut from the whole room.
   *
   * @versionLadder rooms/keys/browse
   */
  private windowType(kind: 'head' | 'older'): string | undefined {
    if (!isRoomsNewestFirstOn()) return undefined
    const served = this.served?.types ?? []
    const ladder = kind === 'head' ? [ROOMS_TASK.keysBrowse06, ROOMS_TASK.keysBrowse05] : [ROOMS_TASK.keysBrowse06]
    return ladder.find((t) => served.includes(t))
  }

  /** The newest `rooms/keys/act` the agent serves, if any. */
  private actType(): string | undefined {
    const served = this.served?.types ?? []
    return KEYS_ACT_TYPES.find((t) => served.includes(t))
  }

  /** Whether this agent can complete an open room's record: the act ladder reaches 0.11, and it has not refused one. */
  private takesOpenRecords(): boolean {
    return !this.agentRefusedOpenReplies && this.putsRecords05()
  }

  /**
   * A record in an open room (`rooms/records/put/0.5`), completed as the member by the agent at act 0.11, its members in
   * `cleartext`: a reply, a reaction, or a new version of the member's own reaction (another value, or empty to take it
   * back). Only what the room's profile lists (the writer's rule). Edits and withdrawals of messages stay off here. A
   * host or an agent that does not take that put is not asked again this run, and the write is said as not permitted,
   * so the screen stops offering it. Never sent as a plain post instead.
   */
  private async sendOpenRecord(room: KnownRoom, write: RecordWrite): Promise<{ key: string; version: number }> {
    const { community, host } = this.hostOf(room, 'write')
    const features = await this.recordFeaturesIn(room.roomId)
    const now = this.now()
    let key: string
    let expectedVersion = 0
    let ownKey = false
    let body: string
    let members: WrittenMembers
    if (write.type === 'message') {
      if (!write.inReplyTo || (write.mentions?.length ?? 0) > 0)
        throw new RoomsRefused(
          'write',
          'tierNotYet',
          false,
          'an open room takes replies and reactions only, as records'
        )
      key = write.idempotencyKey ? postKey(write.idempotencyKey) : this.backend.newId()
      ownKey = !!write.idempotencyKey
      body = write.body
      // As an attributed room's message: `kind` and `writtenAt` too where the room lists them.
      members = messageMembers(write.inReplyTo, features, now, markerOf(write))
    } else if (write.type === 'reaction') {
      requireReactionValue(write.value)
      key = this.backend.newId()
      body = write.value
      members = { kind: 'reaction', inReplyTo: write.target, writtenAt: recordTime(now) }
    } else if (write.type === 'changeReaction' || write.type === 'withdraw') {
      const prior = await this.ownRecord(room, community, write.key)
      if (prior.kind !== 'reaction')
        throw new RoomsRefused(
          'write',
          'notThatKind',
          false,
          'only a reaction is changed or taken back in an open room'
        )
      if (write.type === 'changeReaction') requireReactionValue(write.value)
      key = write.key
      expectedVersion = prior.version
      body = write.type === 'changeReaction' ? write.value : ''
      members = keptMembers(prior, features, now)
    } else if (write.type === 'agentNotice') {
      // Room reads (R5): only with its switch on, and only where the profile lists `kind` and this kind.
      if (!isRoomReadsEnabled()) throw new RoomsRefused('write', 'tierNotYet', false, 'agent notices are not on')
      if (!listsAgentNotice(features, write.kind)) throw new RecordMembersNotPermitted([write.kind], features)
      key = this.backend.newId()
      body = write.body
      const listed = Object.entries(write.members ?? {}).filter(([m]) => features.listed.includes(m))
      members = {
        kind: write.kind,
        ...(features.listed.includes('writtenAt') ? { writtenAt: recordTime(now) } : {}),
        ...Object.fromEntries(listed),
      } as WrittenMembers
    } else if (write.type === 'agentContextOptOut') {
      // Room reads (R6): the member's own opt-out, a new record each time, only where the profile lists all it needs.
      if (!isRoomReadsEnabled()) throw new RoomsRefused('write', 'tierNotYet', false, 'agent opt-outs are not on')
      if (!listsOptOut(features.listed))
        throw new RecordMembersNotPermitted(
          [OPT_OUT_KIND, AGENT_CONTEXT_MEMBER].filter((m) => !features.listed.includes(m)),
          features
        )
      key = this.backend.newId()
      body = write.body
      members = {
        ...optOutMembers(write.exclude),
        ...(features.listed.includes('writtenAt') ? { writtenAt: recordTime(now) } : {}),
      } as WrittenMembers
    } else {
      throw new RoomsRefused('write', 'tierNotYet', false, 'an open room takes replies and reactions only, as records')
    }
    return this.putOpenRecord(room, community, host, features, key, expectedVersion, ownKey, { body }, members)
  }

  /**
   * Puts one record in an open room (`rooms/records/put/0.5`), its members in `cleartext` beside `text` (its `body`,
   * and a `title` where it has one), by the writer's rule. Refusals are said as `sendOpenRecord` says them.
   */
  private async putOpenRecord(
    room: KnownRoom,
    community: RoomsCommunity,
    host: string,
    features: RecordFeatures,
    key: string,
    expectedVersion: number,
    ownKey: boolean,
    text: { body: string; title?: string },
    members: WrittenMembers
  ): Promise<{ key: string; version: number }> {
    requirePermitted(members, features)
    const governed = governedMembersIn(members)
    if (!this.takesOpenRecords()) throw new RecordMembersNotPermitted(governed, { ...features, canSeal: false })
    const payload = { roomId: room.roomId, key, expectedVersion, cleartext: { ...text, ...members } }
    let answer: unknown
    try {
      // version-pinned: only put 0.5 carries `inReplyTo` in an open room's cleartext; a reply never steps down to a plain post
      answer = await this.actAndSend('write', community, host, ROOMS_TASK.recordsPut05, payload)
    } catch (e) {
      // The agent's own refusals arrive already as RoomsRefused (agentStep); anything else is from the host's leg.
      const fromAgent = e instanceof RoomsRefused
      if (fromAgent && e.code === 'typeNotActable') {
        this.agentRefusedOpenReplies = true
        throw new RecordMembersNotPermitted(governed, { ...features, canSeal: false })
      }
      const code = fromAgent ? undefined : refusalCode(e)
      if (code === 'unsupportedVersion' || code === 'unsupportedType') {
        this.hostsWithoutReplies.add(host)
        throw new RecordMembersNotPermitted(governed, { ...features, canSeal: false, hostTakesNone: true })
      }
      const refused = await this.hostRefusal('write', room, key, expectedVersion, e)
      // Sent again after its answer was lost: the key is this reply's own, so the record already there is this reply.
      if (ownKey && refused instanceof RoomsConflict) return { key, version: refused.currentVersion }
      // The host's own refusal: the screen says the room did not accept it.
      if (!fromAgent && refused instanceof RoomsRefused)
        throw new RoomsHostRefused(refused.operation, refused.code, refused.retryable, undefined, e)
      throw refused
    }
    const put = parsePut(answer)
    if (!put || put.key !== key) throw new Error(`the host answered the write of ${key} with something else`)
    return put
  }

  /** Whether this agent completes `rooms/records/put/0.3`, which it does from act 0.8. */
  private putsFileRecords(): boolean {
    const act = this.actType()
    return (
      act === ROOMS_TASK.keysAct11 ||
      act === ROOMS_TASK.keysAct10 ||
      act === ROOMS_TASK.keysAct09 ||
      act === ROOMS_TASK.keysAct08
    )
  }

  /** Whether this agent completes `rooms/records/put/0.5`, which it does from act 0.11. */
  private putsRecords05(): boolean {
    return this.actType() === ROOMS_TASK.keysAct11
  }

  /**
   * A record put to `host`, completed as the member by the agent. From act 0.8 the agent completes put 0.3 as well as
   * 0.1, and which one the host takes is the host's own: VTC 0.16 serves only 0.3, VTC 0.15 both, VTC 0.12 (the lab)
   * only 0.1 and 0.2. So the version the host last took is sent first (else 0.3), and the other when the host does not
   * serve it; 0.3 is 0.1 with optional members this client does not send. Before act 0.8 the agent completes only
   * 0.1. From act 0.11 the agent completes 0.5 too, which is 0.3 with members this ladder does not send, and goes
   * first (a host serving 0.5 SHOULD take 0.4 to 0.1 as well). A refused document did nothing, and the one sent again
   * is new (`actAndSend`).
   *
   * @versionLadder rooms/records/put
   */
  private async put(community: RoomsCommunity, host: string, payload: Record<string, unknown>): Promise<unknown> {
    const newer = this.putsFileRecords()
    const newest = this.putsRecords05()
    const file = !!payload.blobs
    // 0.5 from act 0.11; 0.3 from act 0.8, and always for a record naming a blob; 0.1 never for one, since 0.1 has no
    // `blobs` and would store the post without its file.
    const types: string[] = [ROOMS_TASK.recordsPut05, ROOMS_TASK.recordsPut03, ROOMS_TASK.recordsPut].filter((type) =>
      type === ROOMS_TASK.recordsPut05 ? newest : type === ROOMS_TASK.recordsPut03 ? newer || file : !file
    )
    const took = this.putTypeOf.get(host)
    if (took && types.includes(took)) types.sort((a, b) => Number(b === took) - Number(a === took))
    for (let i = 0; ; i++) {
      try {
        const answer = await this.actAndSend('write', community, host, types[i], payload)
        this.putTypeOf.set(host, types[i])
        return answer
      } catch (e) {
        const code = refusalCode(e)
        if (i === types.length - 1 || (code !== 'unsupportedVersion' && code !== 'unsupportedType')) throw e
      }
    }
  }

  /**
   * One request to `recipient`, completed as the member by the agent (`rooms/keys/act`) and sent by the phone
   * unchanged, over the session to the member's community. The document is new each time: its id is single-use
   * at the host, so a request is never sent twice. Resolves with the recipient's answer; its refusals pass through.
   */
  private async actAndSend(
    operation: RoomsOperation,
    community: RoomsCommunity,
    recipient: string,
    type: string,
    payload: Record<string, unknown>
  ): Promise<unknown> {
    const act = this.actType()
    if (!act)
      throw new RoomsUnavailable(
        operation,
        'agentDoesNotServe',
        `the agent serves none of ${KEYS_ACT_TYPES.join(', ')}`
      )
    const document = {
      id: `urn:uuid:${this.backend.newId()}`,
      type,
      issuer: community.personaDid,
      recipient,
      issuedAt: new Date(this.now()).toISOString(),
      payload,
    }
    const acted = parseActed(await this.agentStep(operation, 'complete the request as the member', act, { document }))
    if (!acted || acted.principal !== community.personaDid || acted.document.type !== type)
      throw new Error(`the agent did not complete ${type} as ${community.personaDid}`)
    return this.backend.sendCompleted(community.did, recipient, acted.document)
  }

  /**
   * Sends the accept; an `admissionPending` answer is sent again, identically, a few times first. An accept
   * carrying the agent's KeyPackage is completed by the agent, the only party that can vouch for the package
   * (`rooms/keys/act`, recipient item 10); one without is signed on the phone as the persona.
   */
  private async sendAccept(community: RoomsCommunity, roomId: string, keyPackage?: string) {
    const payload = { roomId, ...(keyPackage ? { keyPackage } : {}) }
    for (let attempt = 0; ; attempt++) {
      let answer: unknown
      try {
        answer = keyPackage
          ? await this.actAndSend('acceptOffer', community, community.did, ROOMS_TASK.offersAccept, payload)
          : await this.backend.communityTask(community.did, ROOMS_TASK.offersAccept, payload)
      } catch (e) {
        const code = refusalCode(e)
        if (!code) throw e
        if (code === 'admissionPending' && attempt < ADMISSION_PENDING_WAITS_MS.length) {
          await this.sleep(ADMISSION_PENDING_WAITS_MS[attempt])
          continue
        }
        throw new RoomsRefused('acceptOffer', code, RETRYABLE.has(code), message(e), e)
      }
      const accepted = parseAccept(answer)
      if (!accepted || accepted.roomId !== roomId)
        throw new Error(`${community.did} answered the acceptance of ${roomId} with something else`)
      return accepted
    }
  }

  private async holds(roomId: string, member: string): Promise<boolean> {
    // Asked fresh, never joined to a read in flight: after a Welcome, one that left before it would say no.
    return (await this.readHeldRooms()).some((h) => holdsAs(h, roomId, member))
  }

  public async hideOffer(offerId: string): Promise<void> {
    await this.require('hideOffer')
    await this.backend.hideOffer(offerId)
  }

  // Later phases. Each reports its status, so a screen never reaches these while they are not built.
  private notYet(operation: RoomsOperation): Promise<never> {
    return this.require(operation).then(() => {
      throw new RoomsUnavailable(operation, 'clientNotBuilt', 'not built in this version of Keyring')
    })
  }

  /**
   * What `confirmWrite` will send, for the confirmation sheet. A note is replaced only at the version read here:
   * if it changes before the confirmation, the host refuses and `confirmWrite` reports `RoomsConflict`.
   */
  public async prepareWrite(roomId: string, draft: WriteDraft): Promise<WritePreview> {
    try {
      return await this.prepareWriteHere(roomId, draft)
    } catch (e) {
      // Before anything was sent, by kind alone (roomsLogWords): refused for good here, or not prepared this time.
      const outcome = permanentRefusal(e) ? 'was refused on this phone' : 'could not be prepared'
      this.backend.warn(`rooms: a write to ${logRef(roomId)} ${outcome}: ${failureCategory(e)}`)
      throw e
    }
  }

  private async prepareWriteHere(roomId: string, draft: WriteDraft): Promise<WritePreview> {
    const room = await this.requireInRoom(roomId, 'write')
    // A post's file is refused here, never sent without it, where the room or its host cannot take it.
    if (draft.attachment) await this.requireUpload(room, draft.attachment.size)
    if (draft.body.trim().length === 0 && !draft.attachment)
      throw new RoomsRefused('write', 'empty', false, 'the note has no text')
    // A post's limit is its words, not the keyring.chat/1 message around them, whose escaping (quotes, line breaks)
    // would refuse a post the composer allowed, on every retry.
    const words = chatMessageText(draft.body, this.now()) ?? draft.body
    if (words.length > NOTE_BODY_MAX || draft.title.length > NOTE_TITLE_MAX)
      throw new RoomsRefused('write', 'tooLong', false, `a note holds ${NOTE_BODY_MAX} characters`)
    let replacedVersion: number | undefined
    if (draft.replaceKey) {
      replacedVersion = await this.versionOf(room, draft.replaceKey)
      if (replacedVersion === undefined)
        throw new RoomsRefused('write', 'notFound', false, `no note ${draft.replaceKey} in this room`)
    }
    const token = `w${this.nextToken++}`
    this.writes.set(token, { roomId, draft, at: this.now(), replacedVersion })
    return {
      token,
      roomId,
      roomName: room.name,
      communityName: room.communityName,
      tier: room.tier,
      actingAs: room.actingAs,
      // A sealed room's host holds only ciphertext.
      visibleTo: room.tier === 'open' ? 'membersAndHost' : 'members',
      authorShown: true,
      title: toInertText(draft.title),
      body: toInertText(draft.body),
      validUntil: room.validUntil,
    }
  }

  /**
   * Writes the previewed note (`rooms/records/put/0.1`): on an open room the host reads `cleartext`, on an attributed
   * one it stores what the agent sealed (`writeSealed`). A new note is create-only under a fresh random key; a
   * replacement must still be at the version the preview read.
   */
  public async confirmWrite(token: string, options?: RoomsTransferOptions): Promise<{ key: string; version: number }> {
    const roomId = this.writes.get(token)?.roomId
    try {
      return await this.confirmWriteNow(token, options)
    } catch (e) {
      // A preview gone stale is prepared again by the sender (useRoomSend): not a write that failed.
      if (e instanceof RoomsPreviewExpired) throw e
      // By kind alone; the agent refusing for two of the room's authority credentials is named, since no retry passes it.
      const twoAuthorities = e instanceof Error && holdsTwoAuthorities(e.message) ? ', two authority credentials' : ''
      this.backend.warn(`rooms: a write to ${logRef(roomId)} was not written: ${failureCategory(e)}${twoAuthorities}`)
      throw e
    }
  }

  private async confirmWriteNow(
    token: string,
    options?: RoomsTransferOptions
  ): Promise<{ key: string; version: number }> {
    const pending = this.writes.get(token)
    this.writes.delete(token)
    if (!pending || this.now() - pending.at > PREVIEW_TOKEN_TTL_MS) throw new RoomsPreviewExpired(token)
    const room = await this.requireInRoom(pending.roomId, 'write')
    const { community, host } = this.hostOf(room, 'write')
    const { title, body, replaceKey, idempotencyKey } = pending.draft
    const key = replaceKey ?? (idempotencyKey ? postKey(idempotencyKey) : this.backend.newId())
    const expectedVersion = pending.replacedVersion ?? 0
    if (pending.draft.attachment) {
      const uploaded = await this.upload(room, community, host, pending.draft.attachment, options)
      return this.writeSealed(
        room,
        community,
        host,
        key,
        expectedVersion,
        { title, ...(body.trim() ? { body } : {}), file: uploaded.file },
        !replaceKey && !!idempotencyKey,
        { blobs: [uploaded.blobRef] }
      )
    }
    if (room.tier === 'attributed')
      return this.writeSealed(
        room,
        community,
        host,
        key,
        expectedVersion,
        { title, body },
        !replaceKey && !!idempotencyKey
      )
    let answer: unknown
    try {
      answer = await this.put(community, host, {
        roomId: room.roomId,
        key,
        expectedVersion,
        cleartext: { ...(title.trim() ? { title } : {}), body },
      })
    } catch (e) {
      const refused = await this.hostRefusal('write', room, key, expectedVersion, e)
      // Sent again after its answer was lost: the key is this post's own, so the record already there is this post.
      if (!replaceKey && idempotencyKey && refused instanceof RoomsConflict)
        return { key, version: refused.currentVersion }
      throw refused
    }
    const put = parsePut(answer)
    if (!put || put.key !== key) throw new Error(`the host answered the write of ${key} with something else`)
    return put
  }

  /**
   * The `rooms/keys/seal` this agent takes for a body. A body using a governed member goes at 0.3 or not at all, since
   * 0.2 refuses those members. Any other body goes at 0.2 or not at all, exactly as on main before the writer's rule:
   * an agent serving no 0.2 is refused, with the version named, rather than written to at 0.3 unwatched (Alberto,
   * 11-08: "Keep posts on 0.2"). Moving plain posts to 0.3 is a decision for a watched run, not a fallback.
   *
   * @versionLadder rooms/keys/seal
   */
  private sealType(usesGoverned: boolean): string | undefined {
    const served = this.served?.types ?? []
    const types = usesGoverned ? [ROOMS_TASK.keysSeal03] : [ROOMS_TASK.keysSeal02]
    return types.find((t) => served.includes(t))
  }

  /** Whether `sendRecord` is on: `RoomsBackend.recordSending`, which the real backend reads from the release's switch on each ask. */
  public recordSendingOn(): boolean {
    return this.backend.recordSending === true
  }

  /**
   * What this room lets its member write: its profile's `recordMembers`, read at most once per room epoch ("A writer
   * MAY rely on a profile it resolved within the room's current epoch"), and whether the agent seals them. A profile
   * that can't be read, or isn't found, permits none, and isn't kept, so the next ask tries again.
   */
  public async recordFeaturesIn(roomId: string): Promise<RecordFeatures> {
    const room = await this.requireInRoom(roomId, 'write')
    const { community, host } = this.hostOf(room, 'write')
    const served = this.served?.types ?? []
    // An open room seals nothing: there the agent must complete `rooms/records/put/0.5`, which its host must take.
    const canSeal =
      room.tier === 'open'
        ? this.takesOpenRecords() && !this.hostsWithoutReplies.has(host)
        : this.sealType(true) !== undefined
    const hostTakesNone = room.tier === 'open' && this.takesOpenRecords() && this.hostsWithoutReplies.has(host)
    // One line per decision, so a report says which part of the rule a refusal came from: the profile not read, read
    // and listing nothing, or the agent not sealing. Governed members by name (the spec's words), any others counted.
    const said = (how: string, read: RecordFeatures): RecordFeatures => {
      const features: RecordFeatures = hostTakesNone ? { ...read, hostTakesNone: true } : read
      // The members Keyring writes, and a member's name record (`memberProfile`), each by name; the rest counted. So a
      // tester's log says which rooms let members give themselves a name.
      const named = features.listed.filter((m) => LOGGED_RECORD_MEMBERS.includes(m))
      const others = features.listed.length - named.length
      this.backend.warn(
        `rooms: ${logRef(room.roomId)} record members ${how}: lists ${named.length ? named.join(',') : 'none'}${
          others ? ` (+${others} other)` : ''
        }; agent seals ${features.canSeal ? 'yes' : 'no'}`
      )
      return features
    }
    if (!served.includes(ROOMS_TASK.keysProfileRead))
      return said('not asked (the agent reads no profile)', { listed: [], canSeal, unresolved: false })
    const k = `${room.roomId}\n${host}\n${community.personaDid}`
    // A key list read in the last few minutes answers this; a write does not ask the agent again for it (HELD_FRESH_MS).
    const recent = this.heldLast && this.now() - this.heldLast.at < HELD_FRESH_MS ? this.heldLast.rooms : undefined
    const epoch = await (recent ? Promise.resolve(recent) : this.heldRooms()).then(
      (held) => held.find((h) => h.roomId === room.roomId && (!h.member || h.member === community.personaDid))?.epoch,
      () => undefined
    )
    const member = community.personaDid
    const kept = this.recordMembers.get(k)
    if (kept && epoch !== undefined && kept.epoch === epoch)
      return said(
        'kept from this epoch',
        await this.noticeRecordsOn(room.roomId, member, epoch, kept, {
          listed: kept.listed,
          canSeal,
          unresolved: false,
        })
      )
    try {
      const profile = parseProfileRead(await this.agentTask(ROOMS_TASK.keysProfileRead, { roomId: room.roomId, host }))
      const { listed } = profile
      const current = profile.status === 'found' && !profile.stale
      // Only a profile found is kept: one written after this read, at the same epoch, is read at the next ask, and is
      // never held as listing none until the epoch moves.
      if (epoch !== undefined && profile.status === 'found') {
        this.recordMembers.set(k, { epoch, listed, current })
        holdingOpened.add(this)
      }
      return said(
        'read',
        await this.noticeRecordsOn(room.roomId, member, epoch, { current }, { listed, canSeal, unresolved: false })
      )
    } catch (e) {
      return said(`not read (${failureCategory(e)})`, { listed: [], canSeal, unresolved: true })
    }
  }

  /**
   * Notes a room whose replies or reactions this phone saw on and that no longer takes them (`recordsWereOn`). A
   * profile that permits them (only a `found` one can: it lists members) keeps that they're on. One read at the room's
   * current epoch that permits neither, while the agent still seals, says they were on: never a stale profile, none at
   * all, one that can't be read, or an agent that stops sealing, which keep today's "not on yet". It changes only the
   * words: what may be sent is decided from the same features either way.
   */
  private async noticeRecordsOn(
    roomId: string,
    member: string,
    epoch: number | undefined,
    profile: { current: boolean },
    features: RecordFeatures
  ): Promise<RecordFeatures> {
    if (takesRepliesOrReactions(features)) {
      await keepRecordsOn(roomId, member, epoch).catch(() => undefined)
      return features
    }
    if (!profile.current || !features.canSeal) return features
    const at = await recordsWereOnAt(roomId, member).catch(() => undefined)
    if (at === undefined) return features
    const said = `${roomId}\n${member}`
    if (!this.recordsDroppedSaid.has(said)) {
      this.recordsDroppedSaid.add(said)
      this.backend.warn(
        `rooms: ${logRef(roomId)} record members dropped since ${at === null ? 'an earlier epoch' : `epoch ${at}`}`
      )
    }
    return { ...features, wereOn: at === null ? {} : { epoch: at } }
  }

  /**
   * A record write, and on any failure what it may have taken on trust is forgotten, as for a sealed write: a refusal
   * decided here from the room's record members (`requirePermitted`, a reply's or an edit's members) can come from a
   * key list held across an epoch move, so the next write asks one afresh (review of #1029).
   */
  public async sendRecord(roomId: string, write: RecordWrite): Promise<{ key: string; version: number }> {
    try {
      const written = await this.sendRecordOnce(roomId, write)
      // Any other write of the member's own may call for their name to be sent again; never waited for.
      if (write.type !== 'memberName') void this.keepNameCurrent(roomId, written.version)
      return written
    } catch (e) {
      this.heldLast = undefined
      this.heads.delete(roomId)
      throw e
    }
  }

  /**
   * Writes a message, a reply or a reaction to an attributed room, by the writer's rule (`recordWrites.ts`). Off until
   * `RoomsBackend.recordSending` says so: the real backend reads the release's switch (`recordSendingSwitch`) on every send.
   */
  private async sendRecordOnce(roomId: string, write: RecordWrite): Promise<{ key: string; version: number }> {
    if (!this.backend.recordSending) throw new RecordSendingOff()
    // The member's own name: its own rules (writeName), on the same sending switch as replies and reactions.
    if (write.type === 'memberName') return this.writeName(roomId, write.name)
    // A message's words are held to a post's own rules: an empty one would read as withdrawn, a long one as no post did.
    if (write.type === 'message' || write.type === 'edit') {
      if (write.body.trim().length === 0) throw new RoomsRefused('write', 'empty', false, 'the message has no text')
      if (write.body.length > NOTE_BODY_MAX)
        throw new RoomsRefused('write', 'tooLong', false, `a message holds ${NOTE_BODY_MAX} characters`)
    }
    const room = await this.requireInRoom(roomId, 'write')
    if (room.tier === 'open') return this.sendOpenRecord(room, write)
    if (write.type === 'agentNotice')
      throw new RoomsRefused('write', 'tierNotYet', false, 'agent notices are written to open rooms only')
    if (write.type === 'agentContextOptOut')
      throw new RoomsRefused('write', 'tierNotYet', false, 'agent opt-outs are written to open rooms only')
    if (room.tier !== 'attributed')
      throw new RoomsRefused('write', 'tierNotYet', false, `sending records in a ${room.tier} room is not built`)
    const { community, host } = this.hostOf(room, 'write')
    const features = await this.recordFeaturesIn(roomId)
    const now = this.now()

    let key: string
    let expectedVersion = 0
    let ownKey = false
    let body: string
    let members: WrittenMembers
    if (write.type === 'message') {
      key = write.idempotencyKey ? postKey(write.idempotencyKey) : this.backend.newId()
      ownKey = !!write.idempotencyKey
      body = write.body
      // The mentioned agents only where the profile lists `mentions` (fb-P1d): otherwise the body is as before.
      members = {
        ...messageMembers(write.inReplyTo, features, now, markerOf(write)),
        ...mentionsMember(write.mentions ?? [], features),
      }
    } else if (write.type === 'reaction') {
      requireReactionValue(write.value)
      key = this.backend.newId()
      body = write.value
      members = { kind: 'reaction', inReplyTo: write.target, writtenAt: recordTime(now) }
    } else {
      const prior = await this.ownRecord(room, community, write.key)
      key = write.key
      expectedVersion = prior.version
      if (write.type === 'changeReaction') {
        if (prior.kind !== 'reaction') throw new RoomsRefused('write', 'notThatKind', false, 'not a reaction')
        requireReactionValue(write.value)
        body = write.value
      } else if (write.type === 'edit') {
        if (prior.kind !== 'message') throw new RoomsRefused('write', 'notThatKind', false, 'not a message')
        // An edit's new version is words alone (`{ title: '', body, members }` below): a post that carries a file
        // would lose it. Its author can withdraw it instead.
        if (prior.file) throw new RoomsRefused('write', 'notThatKind', false, 'a post with a file is not edited')
        body = write.body
      } else {
        if (prior.kind !== 'message' && prior.kind !== 'reaction')
          throw new RoomsRefused('write', 'notThatKind', false, 'only a message or a reaction is withdrawn')
        body = ''
      }
      members = keptMembers(prior, features, now)
    }
    requirePermitted(members, features)
    return this.writeSealed(room, community, host, key, expectedVersion, { title: '', body, members }, ownKey)
  }

  /** The current version of a record this member wrote: a new version comes only from its author, and keeps what it must. */
  private async ownRecord(room: KnownRoom, community: RoomsCommunity, key: string): Promise<OpenedRecord> {
    const prior = await this.readRecord(room, room.roomId, key)
    if (prior.status === 'retracted') throw new RoomsRefused('write', 'retracted', false, 'that record was removed')
    if (prior.author !== community.personaDid)
      throw new RoomsRefused('write', 'notYours', false, 'someone else wrote it')
    return prior
  }

  /**
   * A sealed write, and on any failure the two things it may have taken on trust are forgotten: the key list's epoch
   * (HELD_FRESH_MS) and the room's head (HEAD_FRESH_MS). The next write asks both afresh, so a stale one costs one
   * failed write, never every write until it ages out (review of #1029).
   */
  private async writeSealed(
    ...args: Parameters<AgentRoomsService['writeSealedOnce']>
  ): Promise<{ key: string; version: number }> {
    try {
      return await this.writeSealedOnce(...args)
    } catch (e) {
      this.heldLast = undefined
      this.heads.delete(args[0].roomId)
      throw e
    }
  }

  /**
   * Writes a note to an attributed room, as `pnm rooms put` does (VTA 0.67). The phone builds the record's body
   * naming the member as its author, without a proof; the agent signs it as the member and seals it
   * (`rooms/keys/seal/0.2`, `signAsPrincipal`), and the sealed form is put as the member like any write.
   *
   * The seal binds the version, and the host assigns versions from a room-wide counter, so the version is predicted
   * as the room's newest plus one. When another write took it, the note is stored but sealed for another version (which
   * an agent since vta-service 0.75.0 opens anyway, and an older one cannot, {@link HEAD_FRESH_MS}): it is sealed again
   * for the next version and written over exactly what landed, a few times.
   * `ownKey`: the key is this post's own, so a record already there at the first try is this post, sent again
   * after its answer was lost; one this phone left under a seal for another version (`wrongSeals`) is sealed again.
   */
  private async writeSealedOnce(
    room: KnownRoom,
    community: RoomsCommunity,
    host: string,
    key: string,
    expectedVersion: number,
    note: { title: string; body?: string; file?: FileManifest; members?: WrittenMembers },
    ownKey: boolean,
    // `titleAlways`: the title is written even when empty. A name record needs one: an empty title removes the name.
    options: { blobs?: string[]; titleAlways?: boolean } = {}
  ): Promise<{ key: string; version: number }> {
    // The room's head as a listing found it, while the room is watched and that listing is recent: a change since would
    // have been signalled and read. Else the whole room is listed for it, as before. A wrong guess is a race, below.
    const head = this.heads.get(room.roomId)
    const known =
      head && this.now() - head.at < HEAD_FRESH_MS && this.watches.watched(room.roomId) ? head.version : undefined
    let intended = (known ?? (await this.headVersion(room))) + 1
    let expected = expectedVersion
    const sealedKey = listedKey(room.roomId, key)
    // This post sent again, after this phone left it under a seal for another version (a race, then a failure before
    // it was sealed again): it is not there to be taken as sent, but to be sealed again and written over where it is.
    const wrong = ownKey ? this.wrongSeals.get(sealedKey) : undefined
    if (wrong !== undefined) {
      expected = wrong
      intended = Math.max(intended, wrong + 1)
    }
    let landed = 0
    for (let attempt = 0; attempt < SEALED_WRITE_ATTEMPTS; attempt++) {
      const unsigned = {
        roomId: room.roomId,
        key,
        version: intended,
        author: community.personaDid,
        ...(note.title.trim() || options.titleAlways ? { title: note.title } : {}),
        ...(note.body !== undefined ? { body: note.body } : {}),
        ...(note.file ? { file: note.file } : {}),
        ...note.members,
      }
      const sealType = this.sealType(!!note.members && governedMembersIn(note.members).length > 0)
      if (!sealType) throw new RoomsUnavailable('write', 'agentDoesNotServe', 'the agent can not seal this record')
      const sealed = parseSealed(
        await this.agentStep('write', 'sign and seal the note as the member', sealType, {
          roomId: room.roomId,
          key,
          version: intended,
          plaintext: this.backend.encodeBase64Url(JSON.stringify(unsigned)),
          signAsPrincipal: true,
        })
      )
      if (!sealed) throw new Error(`the agent answered the seal of ${key} with something else`)
      let answer: unknown
      try {
        answer = await this.put(community, host, {
          roomId: room.roomId,
          key,
          expectedVersion: expected,
          sealed,
          ...(options.blobs ? { blobs: options.blobs } : {}),
        })
      } catch (e) {
        const refused = await this.hostRefusal('write', room, key, expected, e)
        if (attempt === 0 && ownKey && wrong === undefined && refused instanceof RoomsConflict)
          return { key, version: refused.currentVersion }
        throw refused
      }
      const put = parsePut(answer)
      if (!put || put.key !== key) throw new Error(`the host answered the write of ${key} with something else`)
      if (put.version === intended) {
        this.wrongSeals.delete(sealedKey)
        this.noteHead(room.roomId, [put])
        return put
      }
      this.wrongSeals.set(sealedKey, put.version)
      landed = put.version
      expected = landed
      intended = landed + 1
    }
    throw new RoomsRefused(
      'write',
      'roomKeptMoving',
      true,
      `${key} is stored at version ${landed} but sealed for another version (an agent before 0.75.0 cannot open it): the room kept moving`
    )
  }

  /**
   * Refuses a file this room cannot take: posting files must be available here, and the file within what the room's
   * host takes. A host before VTC 0.15 holds the upload's chunks to its anonymous limit, so it takes small files only.
   */
  private async requireUpload(room: KnownRoom, size: number): Promise<{ base: string; version?: string }> {
    const status = (await this.capabilitiesIn(room)).uploadFile
    if (status.status !== 'available') throw new RoomsUnavailable('uploadFile', status.reason, status.detail)
    const door = await this.hostDoor(room)
    const limit = uploadLimitFor(door.version)
    if (size > limit)
      throw new RoomsRefused('write', 'fileTooLarge', false, `this community's host takes files up to ${limit} bytes`)
    return door
  }

  /** What `requireUpload` will allow here, for the composer to say before a file is picked; the lower limit when unsure. */
  public async fileLimit(roomId: string): Promise<number> {
    try {
      return uploadLimitFor((await this.hostDoor(await this.known(roomId))).version)
    } catch {
      return SLOW_HOST_FILE_BYTES
    }
  }

  private async hostDoor(room: KnownRoom): Promise<{ base: string; version?: string }> {
    const { host } = this.hostOf(room, 'uploadFile')
    const uploads = this.backend.uploads
    if (!uploads) throw new RoomsUnavailable('uploadFile', 'clientNotBuilt', 'uploading is not built on this phone')
    try {
      return await uploads.hostDoor(host)
    } catch (e) {
      throw new RoomsUnavailable(
        'uploadFile',
        'communityUnreachable',
        `the room's host could not be reached: ${message(e)}`
      )
    }
  }

  /** Seals, uploads and commits a post's file (`files/upload.ts`); the record naming it is the caller's. */
  private async upload(
    room: KnownRoom,
    community: RoomsCommunity,
    host: string,
    attachment: NonNullable<WriteDraft['attachment']>,
    options: RoomsTransferOptions = {}
  ): Promise<{ file: FileManifest; blobRef: string }> {
    const uploads = this.backend.uploads
    if (!uploads) throw new RoomsUnavailable('uploadFile', 'clientNotBuilt', 'uploading is not built on this phone')
    const { base, version } = await this.requireUpload(room, attachment.size)
    let bytes: Uint8Array | undefined
    try {
      bytes = await uploads.readFile(attachment.uri)
      const plain = bytes
      return await uploadFile(
        {
          fileKey: (payload) => this.agentStep('write', 'give a key for the file', UPLOAD_TASK.fileKey, payload),
          begin: (payload) => this.actAndSend('write', community, host, UPLOAD_TASK.begin, payload),
          read: async (position, length) => plain.subarray(position, position + length),
          post: (document, signal): Promise<DoorAnswer> => uploads.postToDoor(base, document, signal),
          newKey: () => newThrowawayKey(),
          newId: () => this.backend.newId(),
          now: () => this.now(),
          sleep: (ms) => this.sleep(ms),
        },
        {
          roomId: room.roomId,
          host,
          name: attachment.name,
          mediaType: attachment.mimeType,
          size: attachment.size,
          segmentSize: uploadSegmentFor(version),
        },
        options
      )
    } catch (e) {
      const code = refusalCode(e)
      if (code && !(e instanceof RoomsRefused))
        throw new RoomsRefused('write', code, code === 'rateLimited', message(e), e)
      throw e
    } finally {
      // The file in the clear does not stay in memory either.
      bytes?.fill(0)
    }
  }

  /** The newest version among the room's records, as the agent lists them; 0 for an empty room. */
  private async headVersion(room: KnownRoom): Promise<number> {
    const listing = parseBrowse(
      await this.agentStep('write', 'list the room', this.browseType(), { roomId: room.roomId, host: room.host })
    )
    if (listing.complete) this.noteHead(room.roomId, listing.records)
    return listing.records.reduce((head, r) => Math.max(head, r.version), 0)
  }

  /** Pins, unpins or retracts a note (`rooms/records/curate/0.1`). Any tier: the host sees only the key. */
  public async curate(roomId: string, key: string, action: 'pin' | 'unpin' | 'retract'): Promise<void> {
    const room = await this.requireInRoom(roomId, 'curate')
    const { community, host } = this.hostOf(room, 'curate')
    let answer: unknown
    try {
      answer = await this.actAndSend('curate', community, host, ROOMS_TASK.recordsCurate, {
        roomId,
        key,
        ...(action === 'retract' ? { status: 'retracted' } : { pinned: action === 'pin' }),
      })
    } catch (e) {
      throw await this.hostRefusal('curate', room, key, undefined, e)
    }
    if (!parseCurate(answer)) throw new Error(`the host answered the curation of ${key} with something else`)
  }

  /** The room's host, and the community whose session reaches it. A room only custody knows of has neither. */
  private hostOf(room: KnownRoom, operation: RoomsOperation): { community: RoomsCommunity; host: string } {
    if (!room.community || !room.host)
      throw new RoomsUnavailable(
        operation,
        'detailsNotLoaded',
        'the community’s record of this room has not been loaded'
      )
    return { community: room.community, host: room.host }
  }

  /** A note's current version, read through the agent; undefined when the host has no such note. */
  private async versionOf(room: KnownRoom, key: string): Promise<number | undefined> {
    try {
      return parseRead(
        // version-pinned: one record's version, as ever; 0.2 is sent only for a batch (readBatches says why)
        await this.agentTask(ROOMS_TASK.keysRead, { roomId: room.roomId, host: room.host, key }),
        (s) => this.backend.decodeBase64Url(s)
      )?.version
    } catch (e) {
      if (refusalCode(e) === 'notFound') return undefined
      throw e
    }
  }

  /**
   * A host's refusal as the screen reads it. The note having moved past `expectedVersion` is a conflict, whatever
   * code the host words it with (a VTC refuses a stale precondition as `taskFailed`, reason `conflict`), so the note is read
   * again to tell. Anything that is not a refusal passes through.
   */
  private async hostRefusal(
    operation: RoomsOperation,
    room: KnownRoom,
    key: string,
    expectedVersion: number | undefined,
    e: unknown
  ): Promise<unknown> {
    const code = refusalCode(e)
    if (!code) return e
    if (expectedVersion !== undefined) {
      const current = await this.versionOf(room, key).catch(() => undefined)
      if (current !== undefined && current !== expectedVersion) return new RoomsConflict(key, current)
    }
    return new RoomsRefused(operation, code, false, message(e), e)
  }
  /**
   * The room's files. No task lists them: a file is described in its record's sealed body, so the room is browsed
   * and each live record opened in turn, keeping what was opened by key and version so a second look reads only
   * what changed. This loop awaits each read, so it does not use the client's read lane (up to VTA_READ_LANE_SIZE
   * reads at once, see trust-tasks/module/vtaReadLane.ts). Because a second look reuses what was opened, the
   * one-after-another cost falls on a first open; a warm open hides it. A record that can't be opened is left out;
   * if none could be and there were some to open, that failure is the answer rather than "no files".
   */
  public async listFiles(roomId: string): Promise<RoomFile[]> {
    const room = await this.requireInRoom(roomId, 'listFiles')
    return (await this.readFiles(room, roomId)).map(({ file, record }) => roomFileOf(file, record))
  }

  private async readFiles(room: KnownRoom, roomId: string): Promise<{ file: FileManifest; record: OpenedRecord }[]> {
    const listing = parseBrowse(await this.agentTask(this.browseType(), { roomId, host: room.host }))
    const files: { file: FileManifest; record: OpenedRecord }[] = []
    let opened = 0
    let failure: unknown
    for (const record of listing.records) {
      if (record.status === 'retracted') continue
      let read = this.openedAt(roomId, record.key, record.version)
      if (!read) {
        try {
          read = parseRead(
            // version-pinned: one record, as ever; 0.2 is sent only for a batch (readBatches says why)
            await this.agentTask(ROOMS_TASK.keysRead, { roomId, host: room.host, key: record.key }),
            (s) => this.backend.decodeBase64Url(s)
          )
        } catch (e) {
          failure = e
          continue
        }
        if (!read) continue
        await this.noteSender(roomId, read)
        this.keepOpened(roomId, read)
      }
      opened++
      if (read.file) files.push({ file: read.file, record: read })
    }
    if (opened === 0 && failure !== undefined) throw failure
    return files
  }

  /**
   * Fetches a file through the host, opens it here and leaves a local copy, for as long as the sheet shows it. The
   * record is read again first, so a retracted file is not opened, and its sealed manifest is what everything the
   * host sends is checked against (`files/open.ts`). The download is always proxied. The key comes from the person's
   * agent and opens this one file; it is not kept (upstream: it never expires).
   */
  public async openFile(roomId: string, fileId: string, options: RoomsTransferOptions = {}): Promise<OpenedFile> {
    const room = await this.requireInRoom(roomId, 'openFile')
    const { community, host } = this.hostOf(room, 'openFile')
    const copies = this.backend.fileCopies
    if (!copies) throw new RoomsUnavailable('openFile', 'clientNotBuilt', 'this build keeps no local copies')
    const found = (await this.readFiles(room, roomId)).find((f) => f.file.fileId === fileId)
    if (!found) throw new RoomsRefused('openFile', 'notFound', false, 'the room has no such file')
    // As upstream: a body whose signature does not hold is refused, never opened with a warning.
    if (found.record.sender === 'refused')
      throw new RoomsRefused('openFile', 'senderRefused', false, "the file's record is not signed by who it names")
    const file = found.file
    if (file.size > OPEN_FILE_BYTES) throw new RoomsRefused('openFile', 'tooLarge', false, 'too large to open here')
    const opening = new AbortController()
    const cancelled = () => opening.abort()
    options.signal?.addEventListener('abort', cancelled, { once: true })
    if (options.signal?.aborted) opening.abort()
    const letGo = holdRoomFileTransfer(opening)
    try {
      const { localUri, head } = await openRoomFile(
        {
          getBlob: async (blobRef) => {
            const download = parseBlobDownload(
              await this.actAndSend('openFile', community, host, ROOMS_TASK.blobsGet, { roomId, blobRef })
            )
            if (!download) throw new Error('the host did not open a proxied download')
            return download
          },
          getChunk: (downloadId, index) => this.fileChunk(community, host, downloadId, index),
          fileKey: async ({ fileId: id, epoch }) => {
            const key = parseFileKey(
              await this.agentStep('openFile', "release the file's key", ROOMS_TASK.keysFileKey, {
                roomId,
                fileId: id,
                purpose: 'open',
                epoch,
              }),
              epoch
            )
            if (!key) throw new Error("the agent's answer gave no key for this file")
            return TypedArrayEncoder.fromBase64Url(key)
          },
          newCopy: ({ name }) => copies.create(name),
        },
        roomId,
        file,
        { signal: opening.signal, onProgress: options.onProgress }
      )
      return {
        localUri,
        ...(file.mediaType ? { mediaType: file.mediaType } : {}),
        size: file.size,
        ...(isShowableImage(head) ? { image: true } : {}),
      }
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') this.backend.warn(`opening a room file failed: ${failureCategory(e)}`)
      throw e
    } finally {
      letGo()
      options.signal?.removeEventListener('abort', cancelled)
    }
  }

  /** One chunk's bytes, asked again when no answer came: a chunk may be fetched any number of times. A refusal stands. */
  private async fileChunk(
    community: RoomsCommunity,
    host: string,
    downloadId: string,
    index: number
  ): Promise<Uint8Array> {
    for (let attempt = 1; ; attempt++) {
      try {
        const data = parseBlobChunk(
          await this.actAndSend('openFile', community, host, ROOMS_TASK.blobsChunk, { downloadId, index }),
          index
        )
        if (data === undefined) throw new Error(`the host's answer for chunk ${index} did not read`)
        return TypedArrayEncoder.fromBase64Url(data)
      } catch (e) {
        if (attempt >= FILE_CHUNK_ATTEMPTS || refusalCode(e)) throw e
      }
    }
  }

  public async releaseFile(localUri: string): Promise<void> {
    await this.backend.fileCopies?.release(localUri)
  }
  public listCommunityMembers(): Promise<CommunityRoomMember[]> {
    return this.notYet('listCommunityMembers')
  }
  public listAgentAccess(): Promise<AgentGrant[]> {
    return this.notYet('agentAccess')
  }
  public grantAgentAccess(): Promise<AgentGrant> {
    return this.notYet('agentAccess')
  }
  public withdrawAgentAccess(): Promise<void> {
    return this.notYet('agentAccess')
  }
}
