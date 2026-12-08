/**
 * The rooms Trust Tasks the real service sends, and parsers for what comes back. Every shape is read from
 * the Trust Task specs (dtgwg-trust-tasks-tf, as `@openvtc/trust-tasks` 0.27 ships them:
 * `rooms/keys/{list,browse,read,key-package,welcome,backfill,act,seal}`, `vtc/rooms/{memberships,offers}/*`,
 * `vault/credentials/{receive,query,get}`, `rooms/records/{put,curate}`, `rooms/blobs/{get,chunk}`).
 * The parsers accept only what the specs define and drop anything else, so a malformed or hostile
 * answer can at worst lose a row, never inject one.
 */
import {
  MEMBER_PROFILE_KIND,
  RECORD_UNOPENED_REASONS,
  type HostCheck,
  type RecordPrune,
  type RecordUnopenedReason,
  type RoomReadMarker,
  type RoomTier,
  type RoomVerb,
} from '../types'

import { CHAT_PROFILE } from '../../chat/chatEvent'
import { OPT_OUT_KIND } from '../../connected-agents/rooms/roomOptOut'

import type { SenderCheck } from './files/sender'
import type { BlobManifest } from './files/stream'

const SPEC = 'https://trusttasks.org/spec/'

export const ROOMS_TASK = {
  keysList01: `${SPEC}rooms/keys/list/0.1`,
  keysList02: `${SPEC}rooms/keys/list/0.2`,
  // 0.3: `includePersonal` also brings each room's read marker, where the member has one (VTA 0.84; readMarkers.ts).
  keysList03: `${SPEC}rooms/keys/list/0.3`,
  // Where the member has read a room to, kept by their agent for every one of their devices (trust-tasks-tf #1086,
  // VTA 0.84). Forward only; the answer is the marker in force.
  keysReadMarkerSet01: `${SPEC}rooms/keys/read-marker/set/0.1`,
  // 0.5 adds `order` (newestFirst), `maxPages` and a cursor (VTI #2668, VTA 0.81); 0.6 adds `beforeVersion`, to page
  // back from the lowest version held (VTI #2727, VTA 0.83), each over the host's records/list 0.7/0.8. Asked only
  // under rooms/newestFirstSwitch.
  keysBrowse06: `${SPEC}rooms/keys/browse/0.6`,
  keysBrowse05: `${SPEC}rooms/keys/browse/0.5`,
  // Agents from vta-service 0.67's nightly (upstream e6380bf1) serve browse at 0.3 only; older ones at 0.1.
  keysBrowse04: `${SPEC}rooms/keys/browse/0.4`,
  keysBrowse03: `${SPEC}rooms/keys/browse/0.3`,
  keysBrowse: `${SPEC}rooms/keys/browse/0.1`,
  keysRead02: `${SPEC}rooms/keys/read/0.2`,
  // A watch on rooms at one host, as the member: the agent arms `rooms/watch` there and passes the host's one signal on
  // as `rooms/keys/changed/0.1` (VTI #2457/#2461/#2463, trust-tasks-tf #1036/#1040; VTA 0.77, VTC 0.24). Declared
  // `Mutating`, as read 0.2 is: a hold of it is kept for a day (consentHolds.ts).
  keysWatch01: `${SPEC}rooms/keys/watch/0.1`,
  // 0.1, and `live: true`: the agent arms `rooms/watch/0.2` live at the host and passes on every signal, not just the
  // first, while the client renews it (the host leases one for at most 120 s). Only where the room's signal delay is
  // `none`: elsewhere the host's refusal comes back as `hostRefused` with `hostCode` `rooms/watch:liveNotPermitted`, and
  // the agent arms nothing in its place (VTI #2671, trust-tasks-tf #1087; VTA 0.83, VTC 0.30). Sent for a live watch
  // only: a one-shot watch still goes at 0.1.
  keysWatch02: `${SPEC}rooms/keys/watch/0.2`,
  keysRead: `${SPEC}rooms/keys/read/0.1`,
  membershipsList: `${SPEC}vtc/rooms/memberships/list/0.1`,
  // 0.4 renames a renewal's `renews` to `renewsAt` (VTC 0.16 serves only 0.4; 0.15 serves 0.2 and 0.4); 0.3 adds the
  // renewals of rooms the member is already in; 0.2 is asked of a community without them.
  offersList04: `${SPEC}vtc/rooms/offers/list/0.4`,
  offersList03: `${SPEC}vtc/rooms/offers/list/0.3`,
  offersList02: `${SPEC}vtc/rooms/offers/list/0.2`,
  offersAccept: `${SPEC}vtc/rooms/offers/accept/0.1`,
  keysKeyPackage: `${SPEC}rooms/keys/key-package/0.2`,
  keysWelcome: `${SPEC}rooms/keys/welcome/0.1`,
  keysBackfill: `${SPEC}rooms/keys/backfill/0.2`,
  vaultReceive: `${SPEC}vault/credentials/receive/0.1`,
  vaultQuery: `${SPEC}vault/credentials/query/0.1`,
  // The spec's 0.2 is asked where served. VTAs up to 0.66 serve only 0.1: the same request, and an answer whose
  // `credential` is the one a room's credentials (JSON objects) come back in under 0.2 as well.
  vaultGet02: `${SPEC}vault/credentials/get/0.2`,
  vaultGet01: `${SPEC}vault/credentials/get/0.1`,
  // The same request and answer at every version; each completes a wider table. 0.9 adds `rooms/records/put/0.4`;
  // 0.8 adds what 0.7 did (`vtc/rooms/offers/list/0.4`, `rooms/records/put/0.3`, …) and pruning; 0.6 adds
  // `vtc/rooms/offers/list/0.3` to 0.5. VTAs from 0.68 serve only 0.8 (main adds 0.9); the lab's pin serves 0.5/0.6.
  // 0.10 and 0.11 only widen the table (trust-tasks-tf specs/rooms/keys/act/0.11, "Changes from 0.10" and "from 0.9"):
  // 0.10 adds vtc/rooms/memberships/list/0.2; 0.11 adds rooms/records/put/0.5 (and records/list 0.6, records/get 0.3).
  keysAct11: `${SPEC}rooms/keys/act/0.11`,
  keysAct10: `${SPEC}rooms/keys/act/0.10`,
  keysAct09: `${SPEC}rooms/keys/act/0.9`,
  keysAct08: `${SPEC}rooms/keys/act/0.8`,
  keysAct06: `${SPEC}rooms/keys/act/0.6`,
  keysAct05: `${SPEC}rooms/keys/act/0.5`,
  // 0.2 signs the body as the member before sealing it (`signAsPrincipal`); 0.1 cannot write as the member.
  keysSeal02: `${SPEC}rooms/keys/seal/0.2`,
  // 0.2, also accepting a record's `kind`, `inReplyTo`, `writtenAt` and `editedAt` (trust-tasks-tf #1027).
  keysSeal03: `${SPEC}rooms/keys/seal/0.3`,
  keysProfileRead: `${SPEC}rooms/keys/profile/read/0.1`,
  recordsPut: `${SPEC}rooms/records/put/0.1`,
  // 0.1 with optional members: `blobs`, on a file's record, and an open room's provenance, which Keyring does not send. Completed only by
  // `rooms/keys/act` from 0.8 (0.7's table added it); hosts from VTA 0.68 serve only 0.3, the lab's pin 0.1 and 0.3.
  recordsPut03: `${SPEC}rooms/records/put/0.3`,
  // 0.4 (an open room's file) and four optional cleartext members for an open room. The sealed path is 0.3's. Completed
  // only from act 0.11. A host serving 0.5 SHOULD accept 0.4 to 0.1 too.
  recordsPut05: `${SPEC}rooms/records/put/0.5`,
  recordsCurate: `${SPEC}rooms/records/curate/0.1`,
  blobsGet: `${SPEC}rooms/blobs/get/0.2`,
  blobsChunk: `${SPEC}rooms/blobs/chunk/0.1`,
  keysFileKey: `${SPEC}rooms/keys/file-key/0.2`,
} as const

/**
 * The `rooms/keys/list` versions this client speaks, newest first: the agent is asked at the newest it serves
 * (agentRoomsService `readHeldRooms`, which says when 0.3 is passed over).
 *
 * @versionLadder rooms/keys/list
 */
export const KEYS_LIST_TYPES: readonly string[] = [ROOMS_TASK.keysList03, ROOMS_TASK.keysList02, ROOMS_TASK.keysList01]

/**
 * The `rooms/keys/act` versions this client speaks, newest first: the agent is asked at the newest it serves.
 *
 * @versionLadder rooms/keys/act
 */
export const KEYS_ACT_TYPES = [
  ROOMS_TASK.keysAct11,
  ROOMS_TASK.keysAct10,
  ROOMS_TASK.keysAct09,
  ROOMS_TASK.keysAct08,
  ROOMS_TASK.keysAct06,
  ROOMS_TASK.keysAct05,
] as const

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined)
const int = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) ? v : undefined)
const obj = (v: unknown): Record<string, unknown> | undefined =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

const TIERS: readonly RoomTier[] = ['open', 'attributed', 'private']
const VERBS: readonly RoomVerb[] = ['read', 'write', 'curate', 'admin']

/**
 * Where a member has seen one room's conversation up to, as their key holder keeps it (`rooms/keys/read-marker/set/0.1`
 * `ReadMarker`): the room version, and the host's `createdAt` of the newest message seen, for a reader that keeps no
 * copy of the room. `version` 0 is none of it.
 */
export type ReadMarker = RoomReadMarker

const readMarkerOf = (raw: unknown): ReadMarker | undefined => {
  const m = obj(raw)
  const version = m?.version
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) return undefined
  const createdAt = str(m?.createdAt)
  return { version, ...(createdAt && Number.isFinite(Date.parse(createdAt)) ? { createdAt } : {}) }
}

/**
 * The answer to a set (`rooms/keys/read-marker/set/0.1#response`): the marker now in force, and whether this request
 * moved it. Undefined when the answer carries no marker.
 */
export function parseReadMarkerSet(payload: unknown): { readMarker: ReadMarker; moved: boolean } | undefined {
  const p = obj(payload)
  const readMarker = readMarkerOf(p?.readMarker)
  return readMarker ? { readMarker, moved: p?.moved === true } : undefined
}

/**
 * The agent's notice that a member's marker for a room moved on another of their devices
 * (`rooms/keys/read-marker/moved/0.1`), or undefined when the payload is not one.
 */
export function parseReadMarkerMoved(
  payload: unknown
): { roomId: string; member: string; readMarker: ReadMarker } | undefined {
  const p = obj(payload)
  const roomId = str(p?.roomId)
  const member = str(p?.member)
  const readMarker = readMarkerOf(p?.readMarker)
  return roomId && member && readMarker ? { roomId, member, readMarker } : undefined
}

/** One room the key holder can open (`rooms/keys/list`, 0.1 to 0.3). Custody only: no name, tier or host. */
export interface HeldRoom {
  roomId: string
  epoch: number
  earliestReadableEpoch: number
  /** 0.2: the member the keys are held as. */
  member?: string
  /** 0.2: the member's own label for the room, asked for with `includePersonal`. */
  personalLabel?: string
  /** 0.3: where the member has read the room to, asked for with `includePersonal`; absent where they have none. */
  readMarker?: ReadMarker
}

export function parseKeysList(payload: unknown): HeldRoom[] {
  return arr(obj(payload)?.rooms).flatMap((raw) => {
    const r = obj(raw)
    const roomId = str(r?.roomId)
    const epoch = int(r?.epoch)
    const earliest = int(r?.earliestReadableEpoch)
    if (!r || !roomId || epoch === undefined || earliest === undefined) return []
    const personal = obj(r.personal)
    const readMarker = readMarkerOf(r.readMarker)
    return [
      {
        roomId,
        epoch,
        earliestReadableEpoch: earliest,
        member: str(r.member),
        personalLabel: str(personal?.label),
        ...(readMarker ? { readMarker } : {}),
      },
    ]
  })
}

/** One room in the community's record of the member (`vtc/_shared` `RoomMembership`). */
export interface RoomMembershipRecord {
  roomId: string
  host: string
  label?: string
  description?: string
  tier: RoomTier
  actions: RoomVerb[]
  validUntil?: string
  state: 'offered' | 'admitted' | 'removed' | 'other'
}

export function parseMemberships(payload: unknown): { items: RoomMembershipRecord[]; nextCursor?: string } {
  const p = obj(payload)
  const items = arr(p?.items).flatMap((raw): RoomMembershipRecord[] => {
    const m = obj(raw)
    const roomId = str(m?.roomId)
    const host = str(m?.host)
    const visibility = str(m?.visibility)
    if (!m || !roomId || !host || !visibility || !TIERS.includes(visibility as RoomTier)) return []
    const state = str(m.state)
    return [
      {
        roomId,
        host,
        label: str(m.label),
        description: str(m.description),
        tier: visibility as RoomTier,
        actions: arr(m.actions).filter((a): a is RoomVerb => VERBS.includes(a as RoomVerb)),
        validUntil: str(m.validUntil),
        state: state === 'offered' || state === 'admitted' || state === 'removed' ? state : 'other',
      },
    ]
  })
  return { items, nextCursor: str(p?.nextCursor) }
}

/**
 * One offer of a room the community owns (`vtc/rooms/offers/list` 0.2–0.4 `OfferV2`). The credentials are the
 * community's JSON text, stored in the member's agent on accept and never shown.
 */
export interface OfferRecord {
  roomId: string
  host: string
  label: string
  description?: string
  tier: RoomTier
  actions: RoomVerb[]
  validUntil?: string
  /** `accepted`: kept listed while a repeated accept can still be answered. */
  state: 'open' | 'accepted'
  credentials: { invitation: string; membership: string; authority: string }
}

/** A renewal of an admission the member holds (`vtc/rooms/offers/list` 0.3 and 0.4 `renewals`). */
export interface RenewalRecord {
  roomId: string
  host: string
  validUntil: string
  /** When the authority it replaces expires. */
  renews: string
  issuedAt: string
  credentials: { membership: string; authority: string }
}

const credentialsOf = <K extends string>(v: unknown, keys: readonly K[]): Record<K, string> | undefined => {
  const c = obj(v)
  if (!c) return undefined
  const out = {} as Record<K, string>
  for (const k of keys) {
    const value = str(c[k])
    if (!value) return undefined
    out[k] = value
  }
  return out
}

/**
 * The `vtc/rooms/offers/list` versions this client speaks, newest first.
 *
 * @versionLadder vtc/rooms/offers/list
 */
export const OFFERS_LIST_TYPES = [ROOMS_TASK.offersList04, ROOMS_TASK.offersList03, ROOMS_TASK.offersList02] as const

export function parseOffers(payload: unknown): {
  items: OfferRecord[]
  renewals: RenewalRecord[]
  nextCursor?: string
} {
  const p = obj(payload)
  const items = arr(p?.items).flatMap((raw): OfferRecord[] => {
    const o = obj(raw)
    const roomId = str(o?.roomId)
    const host = str(o?.host)
    const visibility = str(o?.visibility)
    const state = str(o?.state)
    const credentials = credentialsOf(o?.credentials, ['invitation', 'membership', 'authority'] as const)
    if (!o || !roomId || !host || !TIERS.includes(visibility as RoomTier) || !credentials) return []
    if (state !== 'open' && state !== 'accepted') return []
    return [
      {
        roomId,
        host,
        label: str(o.label) ?? '',
        description: str(o.description),
        tier: visibility as RoomTier,
        actions: arr(o.actions).filter((a): a is RoomVerb => VERBS.includes(a as RoomVerb)),
        validUntil: str(o.validUntil),
        state,
        credentials,
      },
    ]
  })
  const renewals = arr(p?.renewals).flatMap((raw): RenewalRecord[] => {
    const r = obj(raw)
    const roomId = str(r?.roomId)
    const host = str(r?.host)
    const validUntil = str(r?.validUntil)
    // 0.4 names it `renewsAt`, 0.3 `renews`; the same instant.
    const renews = str(r?.renewsAt) ?? str(r?.renews)
    const issuedAt = str(r?.issuedAt)
    const credentials = credentialsOf(r?.credentials, ['membership', 'authority'] as const)
    if (!roomId || !host || !validUntil || !renews || !issuedAt || !credentials) return []
    return [{ roomId, host, validUntil, renews, issuedAt, credentials }]
  })
  return { items, renewals, nextCursor: str(p?.nextCursor) }
}

/** The community's answer to an accept (`vtc/rooms/offers/accept/0.1`). Undefined unless it says `admitted`. */
export function parseAccept(
  payload: unknown
): { roomId: string; epoch?: number; welcome?: string; ratchetTree?: string } | undefined {
  const p = obj(payload)
  const roomId = str(p?.roomId)
  if (!p || !roomId || p.state !== 'admitted') return undefined
  return { roomId, epoch: int(p.epoch), welcome: str(p.welcome), ratchetTree: str(p.ratchetTree) }
}

/** The agent's KeyPackage for an offer's invitation (`rooms/keys/key-package/0.2`). */
export function parseKeyPackage(payload: unknown): { keyPackage: string; alreadyMinted: boolean } | undefined {
  const p = obj(payload)
  const keyPackage = str(p?.keyPackage)
  if (!keyPackage || typeof p?.alreadyMinted !== 'boolean') return undefined
  return { keyPackage, alreadyMinted: p.alreadyMinted }
}

/** The handles a vault query answered with, and the validity the vault computed for each (`vault/credentials/query/0.1`). */
export function parseVaultQuery(payload: unknown): { id: string; validUntil?: string }[] {
  return arr(obj(payload)?.credentials).flatMap((raw) => {
    const d = obj(raw)
    const id = str(d?.id)
    return id ? [{ id, validUntil: str(d?.validUntil) }] : []
  })
}

/** The subject of a stored credential (`vault/credentials/get/0.2`): who it was issued to. */
export function vaultCredentialSubject(payload: unknown): string | undefined {
  return str(obj(obj(obj(payload)?.credential)?.credentialSubject)?.id)
}

/**
 * A room request the agent completed as the member (`rooms/keys/act`): the member it signed as, and the
 * document to send to its recipient unaltered. Undefined unless the document is signed and names that member.
 */
export function parseActed(payload: unknown): { principal: string; document: Record<string, unknown> } | undefined {
  const p = obj(payload)
  const principal = str(p?.principal)
  const document = obj(p?.document)
  if (!principal || !document || document.issuer !== principal || !obj(document.proof)) return undefined
  return { principal, document }
}

/** The host's answer to a write (`rooms/records/put/0.1`): the record's key and the version it was given. */
export function parsePut(payload: unknown): { key: string; version: number } | undefined {
  const p = obj(payload)
  const key = str(p?.key)
  const version = int(p?.version)
  return key && version !== undefined && version >= 1 ? { key, version } : undefined
}

/** One record sealed by the agent (`rooms/keys/seal/0.2`), as `rooms/records/put` takes it: ciphertext only. */
export interface SealedRecord {
  ciphertext: string
  nonce: string
  epoch: number
}

/**
 * The agent's sealed form of a record, as a put sends it: ciphertext, nonce and epoch, and no `version`. With no
 * `version` stored, a reader's agent since vta-service 0.75.0 (VTI #2452) opens the record at its own version and then
 * at each earlier one (`rooms/keys/read`, `Search::Earlier`), so a post a version race stored past the version it was
 * sealed for still opens there (agentRoomsService `HEAD_FRESH_MS`). A put that sent `version` would have to send the
 * version the body was sealed for, never the record's own: the agent then opens it at exactly that one. Read at
 * source (VTI 0.75.0 through main, `rooms/_shared` `SealedRecord.version`), not measured on a phone.
 */
export function parseSealed(payload: unknown): SealedRecord | undefined {
  const s = obj(obj(payload)?.sealed)
  const ciphertext = str(s?.ciphertext)
  const nonce = str(s?.nonce)
  const epoch = int(s?.epoch)
  return ciphertext && nonce && epoch !== undefined && epoch >= 0 ? { ciphertext, nonce, epoch } : undefined
}

/** The host's answer to a curation (`rooms/records/curate/0.1`). */
export function parseCurate(
  payload: unknown
): { key: string; version: number; status: RecordMeta['status'] } | undefined {
  const p = obj(payload)
  const key = str(p?.key)
  const version = int(p?.version)
  if (!key || version === undefined || !STATUSES.includes(p?.status as RecordMeta['status'])) return undefined
  return { key, version, status: p?.status as RecordMeta['status'] }
}

/**
 * The code a refusal carried, without its task prefix: a task's own code where the refusal names one in its
 * `details`, else the framework's. Undefined for anything that is not a refusal (no answer, a dropped
 * connection), which a caller passes on unchanged. Both legs refuse with a `VtiRefusal`.
 */
export function refusalCode(error: unknown): string | undefined {
  if (!(error instanceof Error) || error.name !== 'VtiRefusal') return undefined
  const e = error as Error & { code?: unknown; details?: unknown }
  const named = str(obj(e.details)?.code) ?? str(e.code)
  return named?.slice(named.lastIndexOf(':') + 1)
}

/**
 * The reason an agent gives for a record it could not open, when it is one Keyring knows.
 *
 * A record read (`rooms/keys/read` 0.1 and 0.2, and each key of a batch) refuses one with `cannotOpen` and the reason
 * in `details.reason` (vta-service `room_read.rs`, since VTI #2231). `unknownEpoch` is `rooms/keys/open`'s and
 * `rooms/keys/file-key`'s code for the same reasons. Until IN-758 only `unknownEpoch` was read, so every record a read
 * could not open was logged as `other` and drawn as "couldn't be read" (First Room: up to 15 on every read).
 */
export function recordUnopenedReason(error: unknown): RecordUnopenedReason | undefined {
  const code = refusalCode(error)
  if (code !== 'cannotOpen' && code !== 'unknownEpoch') return undefined
  const reason = str(obj((error as { details?: unknown }).details)?.reason)
  return RECORD_UNOPENED_REASONS.find((r) => r === reason)
}

/** One record's metadata in a listing (`rooms/_shared` `RecordMetadata`). */
export interface RecordMeta {
  key: string
  version: number
  status: 'active' | 'deprecated' | 'retracted'
  updatedAt?: string
  title?: string
  author?: string
  /** The epoch the record's current version was sealed under, where the listing says (sealed rooms). */
  epoch?: number
  /**
   * Only a member's name record: an open room's listing names each record's `kind` (browse 0.4, `RecordMetadataV3`),
   * and only {@link MEMBER_PROFILE_KIND} is kept, so such a record is never drawn as a note before it is read. A read
   * record (`OpenedRecord`) carries its own kind here.
   */
  kind?: string
  /**
   * A member's opt-out of agents' context (room reads R6, kind `agentContextOptOut`), as an open room's listing names
   * it (browse 0.4). Kept apart from `kind`, so the record is placed as before; only the opt-out reader uses it.
   */
  optOut?: true
  /**
   * The host's own times and writer, passed through exactly as served (browse 0.4, read 0.2; the host's
   * `rooms/records/list/0.6` and `get/0.3`). `createdAt`: when the host first stored the record, which no edit or
   * curation moves. `createdBy`: who wrote its first version, never on a private room. `bodyStoredAt`: when the host
   * stored the body now held. Absent where the agent or host predates them.
   */
  createdAt?: string
  createdBy?: string
  bodyStoredAt?: string
}

/** The host's times and writer on a listing's row or a read's record, each only where it is the type it must be. */
const hostMeta = (r: Record<string, unknown>): Pick<RecordMeta, 'createdAt' | 'createdBy' | 'bodyStoredAt'> => {
  const createdAt = str(r.createdAt)
  const createdBy = str(r.createdBy)
  const bodyStoredAt = str(r.bodyStoredAt)
  return {
    ...(createdAt ? { createdAt } : {}),
    ...(createdBy?.startsWith('did:') ? { createdBy } : {}),
    ...(bodyStoredAt ? { bodyStoredAt } : {}),
  }
}

const STATUSES = ['active', 'deprecated', 'retracted'] as const
const statusOf = (v: unknown): RecordMeta['status'] =>
  STATUSES.includes(v as RecordMeta['status']) ? (v as RecordMeta['status']) : 'active'

/**
 * A listing's `lastPrune`, as the agent passes on the host's mark: `prunedAt` from `rooms/_shared/0.2`, `at` from a
 * host still on 0.1 (vti-rooms `RecordPrune::to_wire` before it was renamed). Undefined without a whole `version`,
 * the one member a reader acts on.
 */
function parsePrune(v: unknown): RecordPrune | undefined {
  const p = obj(v)
  const version = int(p?.version)
  if (version === undefined) return undefined
  return { version, prunedAt: str(p?.prunedAt) ?? str(p?.at) ?? '', removed: int(p?.removed) ?? 0 }
}

export function parseBrowse(payload: unknown): {
  records: RecordMeta[]
  complete: boolean
  check: HostCheck
  lastPrune?: RecordPrune
} {
  const p = obj(payload)
  const records = arr(p?.records).flatMap((raw) => {
    const r = obj(raw)
    const key = str(r?.key)
    const version = int(r?.version)
    if (!r || !key || version === undefined) return []
    return [
      {
        key,
        version,
        status: statusOf(r.status),
        updatedAt: str(r.updatedAt),
        title: str(r.title),
        author: str(r.author),
        ...(r.kind === MEMBER_PROFILE_KIND ? { kind: MEMBER_PROFILE_KIND } : {}),
        ...(r.kind === OPT_OUT_KIND ? { optOut: true as const } : {}),
        ...(int(r.epoch) !== undefined ? { epoch: int(r.epoch) } : {}),
        ...hostMeta(r),
      },
    ]
  })
  const lastPrune = parsePrune(p?.lastPrune)
  return {
    records,
    complete: p?.complete !== false,
    check: hostCheckOf(p?.verification),
    ...(lastPrune ? { lastPrune } : {}),
  }
}

/**
 * A sealed record's file: what its author signed about it, sealed with the record (`FileManifest`,
 * `rooms/_shared/0.1/blobs.schema.json`; vti-rooms `files.rs` @ vta-service-v0.67.0). No host task carries it: only a
 * member who opened the record has it. `name` is untrusted text.
 */
export interface FileManifest {
  /** 32 random bytes, base64url without padding. */
  fileId: string
  name: string
  mediaType?: string
  /** Plaintext bytes, before padding. */
  size: number
  /** Digest of the plaintext. */
  digest: string
  epoch: number
  segmentSize: number
  padding?: 'none' | 'padme'
  blobRef: string
  /** The image's size in pixels, as the uploader read it (trust-tasks-tf #1027). Advisory, and nothing shows it yet. */
  width?: number
  height?: number
  /** A small raster image standing in for the file. Nothing shows it yet. */
  preview?: FilePreview
}

export interface FilePreview {
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp'
  /** Base64url without padding, at most 8192 bytes decoded. */
  data: string
}

const FILE_MANIFEST_FIELDS = new Set([
  'fileId',
  'name',
  'mediaType',
  'size',
  'digest',
  'epoch',
  'segmentSize',
  'padding',
  'blobRef',
  'width',
  'height',
  'preview',
])
/** A manifest's `width` and `height`, as the schema bounds them. */
const FILE_PIXELS_MAX = 1048576
const FILE_PREVIEW_DATA_MAX = 10923
const FILE_PREVIEW_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const pixelsOk = (v: unknown): boolean =>
  v === undefined || (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= FILE_PIXELS_MAX)

function filePreviewOf(v: unknown): FilePreview | undefined {
  const m = obj(v)
  if (!m || Object.keys(m).some((k) => k !== 'mediaType' && k !== 'data')) return undefined
  const data = str(m.data)
  if (typeof m.mediaType !== 'string' || !FILE_PREVIEW_TYPES.has(m.mediaType)) return undefined
  if (!data || data.length > FILE_PREVIEW_DATA_MAX || !/^[A-Za-z0-9_-]+$/.test(data)) return undefined
  return { mediaType: m.mediaType as FilePreview['mediaType'], data }
}

const FILE_ID = /^[A-Za-z0-9_-]{43}$/

/** A body's `file`, or undefined when it is missing or not a manifest: as upstream, an unknown member is refused. */
export function parseFileManifest(v: unknown): FileManifest | undefined {
  const m = obj(v)
  if (!m || Object.keys(m).some((k) => !FILE_MANIFEST_FIELDS.has(k))) return undefined
  const fileId = str(m.fileId)
  const name = typeof m.name === 'string' ? m.name : undefined
  const size = int(m.size)
  const digest = str(m.digest)
  const epoch = int(m.epoch)
  const segmentSize = int(m.segmentSize)
  const blobRef = str(m.blobRef)
  if (!fileId || !FILE_ID.test(fileId) || name === undefined || size === undefined || size < 0) return undefined
  if (!digest || epoch === undefined || segmentSize === undefined || segmentSize <= 0 || !blobRef) return undefined
  if (m.mediaType !== undefined && typeof m.mediaType !== 'string') return undefined
  if (m.padding !== undefined && m.padding !== 'none' && m.padding !== 'padme') return undefined
  if (!pixelsOk(m.width) || !pixelsOk(m.height)) return undefined
  const preview = m.preview === undefined ? undefined : filePreviewOf(m.preview)
  if (m.preview !== undefined && !preview) return undefined
  return {
    fileId,
    name,
    ...(typeof m.mediaType === 'string' ? { mediaType: m.mediaType } : {}),
    size,
    digest,
    epoch,
    segmentSize,
    ...(m.padding !== undefined ? { padding: m.padding as 'none' | 'padme' } : {}),
    blobRef,
    ...(m.width !== undefined ? { width: m.width as number } : {}),
    ...(m.height !== undefined ? { height: m.height as number } : {}),
    ...(preview ? { preview } : {}),
  }
}

const BLOB_MANIFEST_FIELDS = new Set(['size', 'chunks', 'digest'])
const CHUNK_MANIFEST_FIELDS = new Set(['chunkSize', 'chunkCount', 'chunkDigests'])

/** A host's `BlobManifest`, or undefined when it does not read; as upstream, an unknown member is refused. */
export function parseBlobManifest(v: unknown): BlobManifest | undefined {
  const m = obj(v)
  const chunks = obj(m?.chunks)
  if (!m || !chunks) return undefined
  if (Object.keys(m).some((k) => !BLOB_MANIFEST_FIELDS.has(k))) return undefined
  if (Object.keys(chunks).some((k) => !CHUNK_MANIFEST_FIELDS.has(k))) return undefined
  const size = int(m.size)
  const digest = str(m.digest)
  const chunkSize = int(chunks.chunkSize)
  const chunkCount = int(chunks.chunkCount)
  const chunkDigests = Array.isArray(chunks.chunkDigests) ? chunks.chunkDigests : undefined
  if (size === undefined || !digest || chunkSize === undefined || chunkCount === undefined || !chunkDigests)
    return undefined
  if (chunkDigests.some((d) => !str(d))) return undefined
  return { size, chunks: { chunkSize, chunkCount, chunkDigests: chunkDigests as string[] }, digest }
}

/**
 * `rooms/blobs/get`'s answer, when it is the proxied download this client asks for. A storage URL is not used even if
 * a host offers one: fetching it would show that storage the phone.
 */
export function parseBlobDownload(v: unknown): { blob: BlobManifest; downloadId: string } | undefined {
  const m = obj(v)
  const blob = parseBlobManifest(m?.manifest)
  const downloadId = str(m?.downloadId)
  return blob && downloadId && m?.mode === 'proxied' ? { blob, downloadId } : undefined
}

/**
 * `rooms/blobs/chunk`'s base64url `data` for chunk `index`. Its `digestMultibase` only restates the manifest, so it is not
 * read: the bytes are checked against the manifest the sealed record names (`files/open.ts`).
 */
export function parseBlobChunk(v: unknown, index: number): string | undefined {
  const m = obj(v)
  return m?.index === index && typeof m.data === 'string' ? m.data : undefined
}

/** `rooms/keys/file-key`'s base64url key, for the epoch asked. */
export function parseFileKey(v: unknown, epoch: number): string | undefined {
  const m = obj(v)
  return m?.epoch === epoch ? str(m.key) : undefined
}

/** What a record says it is and answers, from its body (trust-tasks-tf #1027). Each present only when it reads. */
export interface RecordMembers {
  /** An open set: a kind this client doesn't know reads as a note (`placeOf`). */
  kind?: string
  inReplyTo?: { key: string; version?: number }
  /** The author's claim, not an attested time. */
  writtenAt?: string
  editedAt?: string
}

// The record kind of a member's name in a room: defined beside the room types, and exported here as before.
export { MEMBER_PROFILE_KIND }

const RECORD_KIND = /^[a-z][A-Za-z0-9]*$/
const RECORD_KIND_MAX = 64
const RECORD_KEY_MAX = 512
const RECORD_TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,9})?Z$/

function recordReferenceOf(v: unknown): RecordMembers['inReplyTo'] {
  const m = obj(v)
  if (!m || Object.keys(m).some((k) => k !== 'key' && k !== 'version')) return undefined
  const key = str(m.key)
  if (!key || key.length > RECORD_KEY_MAX) return undefined
  if (m.version === undefined) return { key }
  const version = int(m.version)
  return version !== undefined && version >= 1 ? { key, version } : undefined
}

const recordTimeOf = (v: unknown): string | undefined =>
  typeof v === 'string' && RECORD_TIME.test(v) && !Number.isNaN(new Date(v).getTime()) ? v : undefined

/** A body's `kind`, `inReplyTo`, `writtenAt` and `editedAt`: type-checked, and one that doesn't read is dropped alone. */
export function recordMembersOf(body: Record<string, unknown> | undefined): RecordMembers {
  if (!body) return {}
  const kind =
    typeof body.kind === 'string' && body.kind.length <= RECORD_KIND_MAX && RECORD_KIND.test(body.kind)
      ? body.kind
      : undefined
  const inReplyTo = recordReferenceOf(body.inReplyTo)
  const writtenAt = recordTimeOf(body.writtenAt)
  const editedAt = recordTimeOf(body.editedAt)
  return {
    ...(kind ? { kind } : {}),
    ...(inReplyTo ? { inReplyTo } : {}),
    ...(writtenAt ? { writtenAt } : {}),
    ...(editedAt ? { editedAt } : {}),
  }
}

/**
 * What a room's profile lists in `recordMembers` (`rooms/keys/profile/read/0.1`). None for a room with no profile, a
 * cleared one, one that lists none, or an answer that doesn't read: each means nothing may be written.
 */
export function parseProfileRecordMembers(payload: unknown): string[] {
  return parseProfileRead(payload).listed
}

/**
 * A `rooms/keys/profile/read/0.1` answer: what the room's profile lists, and whether it is the profile of the room's
 * current epoch. `stale` is the agent's own word: the profile it returned was found below the epoch the reader is at
 * (VTI `room_profile.rs` `Resolution`). An answer that names no status the spec does reads as `unreadable`.
 *
 * A `recordMembers` that is not a list, or a list with any entry that is not a string, lists nothing: the whole listing
 * is void, as the agent-connect plugin reads the same listing in a room offer (`connected-agents/vectors/
 * room-offer-1.2.json`), so the two never act on different listings of one room. Not only its strings.
 */
export interface ProfileRead {
  status: 'found' | 'cleared' | 'absent' | 'unreadable'
  stale: boolean
  listed: string[]
}

export function parseProfileRead(payload: unknown): ProfileRead {
  const p = obj(payload)
  const status = p?.status === 'found' || p?.status === 'cleared' || p?.status === 'absent' ? p.status : 'unreadable'
  if (status !== 'found') return { status, stale: false, listed: [] }
  const listed = obj(p?.profile)?.recordMembers
  return {
    status,
    stale: p?.stale === true,
    listed: Array.isArray(listed) && listed.every((m): m is string => typeof m === 'string') ? [...listed] : [],
  }
}

/** One opened record (`rooms/keys/read`). The body is decoded text, or the open room's cleartext as JSON text. */
export interface OpenedRecord extends RecordMeta, RecordMembers {
  body: string
  check: HostCheck
  /** The file a sealed record carries, from its body's `file`. */
  file?: FileManifest
  /** The version the body was sealed at, where the agent says it is not the record's own (`org.openvtc.rooms`). */
  sealedAt?: number
  /** A file record's body as its author signed it, proof and all: what `files/sender.ts` checks. */
  signed?: Record<string, unknown>
  /**
   * A sealed text record's body as its author signed it, or null if it is no JSON object, for the log-only count
   * (`files/textSenderCount.ts`). The service takes it off the record before keeping the record.
   */
  signedText?: Record<string, unknown> | null
  /**
   * The body is a JSON object that holds nothing this client can show (see `parseRecord`): `body` is empty, and a
   * screen says so in one line.
   */
  notShown?: true
  /** Whether that signature was checked and holds (`files/sender.ts`); set by the service once checked. */
  sender?: SenderCheck
  /**
   * A record of kind {@link MEMBER_PROFILE_KIND}: its whole body as read, every member kept (its `delegation` among
   * them, plan §3.16), for the service's `memberProfileOf`. Absent on any other record, and on a retracted one.
   */
  profileBody?: Record<string, unknown>
  /** A record of kind `agentContextOptOut` (room reads R6): its whole body as read. Absent otherwise, and when retracted. */
  optOutBody?: Record<string, unknown>
}

/** What a read says beside its record, under this member name (`org.openvtc.rooms`): one value, or in a batch one per key. */
const ourExt = (payload: unknown) => obj(obj(obj(payload)?.ext)?.['org.openvtc.rooms'])

export function parseRead(payload: unknown, decodeBase64Url: (s: string) => string): OpenedRecord | undefined {
  return parseRecord(payload, int(ourExt(payload)?.sealedAt), decodeBase64Url)
}

/** Why one key of a batch was not answered with a record: what it would have been refused with alone. */
export interface KeyRefusal {
  code: string
  message?: string
  details?: unknown
}

/**
 * A batch read's `results` (`rooms/keys/read/0.2`), by key, or undefined for an answer with no `results`. Each entry is
 * the record or the refusal that key would have had alone. An entry that is neither is left out, and so is one with no
 * key. A batch's `ReadResult` has no `ext`, so what a single read says in its own the batch says once, by key.
 */
export function parseReadBatch(
  payload: unknown,
  decodeBase64Url: (s: string) => string
): Map<string, OpenedRecord | KeyRefusal> | undefined {
  const results = obj(payload)?.results
  if (!Array.isArray(results)) return undefined
  const sealedAt = obj(ourExt(payload)?.sealedAt)
  const answers = new Map<string, OpenedRecord | KeyRefusal>()
  for (const raw of results) {
    const entry = obj(raw)
    const key = str(entry?.key)
    if (!entry || !key) continue
    const error = obj(entry.error)
    const code = str(error?.code)
    if (error && code) {
      answers.set(key, { code, message: str(error.message), details: error.details })
      continue
    }
    const opened = parseRecord(entry, int(sealedAt?.[key]), decodeBase64Url)
    if (opened) answers.set(key, opened)
  }
  return answers
}

function parseRecord(
  payload: unknown,
  sealedAt: number | undefined,
  decodeBase64Url: (s: string) => string
): OpenedRecord | undefined {
  const p = obj(payload)
  const key = str(p?.key)
  const version = int(p?.version)
  if (!p || !key || version === undefined) return undefined
  const status = statusOf(p.status)
  const plaintext = str(p.plaintext)
  const cleartext = obj(p.cleartext)
  const raw =
    status === 'retracted' ? '' : plaintext ? decodeBase64Url(plaintext) : cleartext ? JSON.stringify(cleartext) : ''
  // A record body is application-defined. Keyring's notes are `{ title, body }` JSON, and a sealed room's body is a
  // signed SealedRecordBody with the same members. A file record has no `body`: its words are none, and its file is
  // the body's `file`, never the JSON shown as text (the 276 display bug).
  //
  // Nor has a note written with a title and no text: `SealedRecordBody` requires only `roomId`, `key`, `version`,
  // `author` and `proof` (trust-tasks-tf `rooms/_shared` 0.2), so `body` may be absent. Read as "anything else", such a
  // note was drawn whole, proof and all, as a chat bubble (IN-725). A title alone now makes it a record.
  //
  // What is left is text that is not JSON, shown as written, and JSON that is no record this client knows: an object
  // with none of those members. That one is never shown as text. It is marked `notShown`, with no words, and a screen
  // says one line in its place. This client's own chat event, where a body is one whole, is left to `postOf`.
  let title: string | undefined
  let body = raw
  let file: FileManifest | undefined
  let signed: Record<string, unknown> | undefined
  let parsedBody: Record<string, unknown> | undefined
  let members: RecordMembers = {}
  let notShown = false
  try {
    const parsed = obj(JSON.parse(raw))
    parsedBody = parsed
    file = parseFileManifest(parsed?.file)
    if (file) signed = parsed
    members = recordMembersOf(parsed)
    // A record that says what it is is a record, not JSON to show, even with no words: a withdrawn message has none.
    if (parsed && (typeof parsed.body === 'string' || file || members.kind || str(parsed.title))) {
      body = typeof parsed.body === 'string' ? parsed.body : ''
      title = str(parsed.title)
    } else if (parsed && parsed.profile !== CHAT_PROFILE) {
      body = ''
      notShown = true
    }
  } catch {
    // Not JSON: shown as it is.
  }
  return {
    key,
    version,
    status,
    updatedAt: str(p.updatedAt),
    author: str(p.author),
    ...hostMeta(p),
    title,
    body,
    check: hostCheckOf(p.verification),
    ...(file ? { file } : {}),
    ...(sealedAt !== undefined ? { sealedAt } : {}),
    ...(signed ? { signed } : {}),
    ...(plaintext && !file && status !== 'retracted' ? { signedText: parsedBody ?? null } : {}),
    ...(notShown ? { notShown: true as const } : {}),
    ...(members.kind === MEMBER_PROFILE_KIND && parsedBody && status !== 'retracted'
      ? { profileBody: parsedBody }
      : {}),
    ...(members.kind === OPT_OUT_KIND && parsedBody && status !== 'retracted' ? { optOutBody: parsedBody } : {}),
    ...members,
  }
}

/**
 * The agent's verdict on the host's answer (`ReadVerification`), reduced to one word for a screen.
 * Any check that failed is a conflict. All that ran agreeing, with at least one that ran, is
 * consistent. Anything else, checks that could not be made, is unverified.
 */
export function hostCheckOf(verification: unknown): HostCheck {
  const v = obj(verification)
  if (!v) return { verdict: 'unverified', detail: 'the agent reported no verification' }
  const failed = [
    v.priorRoots === 'conflict' && 'the host contradicts what it served before',
    v.anchor === 'conflict' && "the host contradicts the room's witnessed anchor",
    v.anchor === 'behind' && "the host is behind the room's witnessed anchor (a possible rollback)",
    v.trace === 'failed' && "a record does not match the host's commitment",
    v.count === 'short' && 'the host returned fewer records than it committed to',
  ].filter((d): d is string => typeof d === 'string')
  if (failed.length > 0) return { verdict: 'conflict', detail: failed.join('; ') }
  const agreed = [v.priorRoots === 'agree', v.anchor === 'agrees', v.trace === 'verified', v.count === 'agrees']
  const unknown = [
    v.priorRoots === 'noneHeld' || v.priorRoots === 'notChecked',
    v.anchor === 'none' || v.anchor === 'notChecked' || v.anchor === 'ahead',
  ]
  if (agreed.some(Boolean) && !unknown.some(Boolean))
    return { verdict: 'consistent', detail: 'every check made agreed' }
  return { verdict: 'unverified', detail: 'some checks could not be made (a first read, or no anchor published)' }
}

/** What became of one room's watch (`rooms/keys/watch/0.1` `RoomWatchOutcome`). */
export interface RoomWatchOutcome {
  roomId: string
  armed: boolean
  /** When an armed watch lapses if it has not fired. */
  expiresAt?: string
  /** Why it was not armed: `notAMember`, `actionNotHeld`, `limitReached`, `hostUnreachable`, `hostRefused`, … */
  refused?: string
  /** The host's own code, when `refused` is `hostRefused`. */
  hostCode?: string
  /** `rooms/keys/watch/0.2`: true only when the host armed the watch live. Absent on a one-shot watch, at either version. */
  live?: true
}

/** The host's code for a live watch asked on a room whose signal delay is not `none` (`rooms/watch/0.2`). */
export const LIVE_NOT_PERMITTED = 'rooms/watch:liveNotPermitted'

/** A `rooms/keys/watch/0.1` or `0.2` answer: one outcome per room asked, in order. Throws on anything else. */
export function parseWatch(answer: unknown): { member: string; host: string; watches: RoomWatchOutcome[] } {
  const a = obj(answer)
  const member = str(a?.member)
  const host = str(a?.host)
  const watches = a?.watches
  if (!member || !host || !Array.isArray(watches)) throw new Error('rooms: the agent answered a watch with no outcomes')
  return {
    member,
    host,
    watches: watches.map((w) => {
      const o = obj(w)
      const roomId = str(o?.roomId)
      if (!roomId || typeof o?.armed !== 'boolean') throw new Error('rooms: a watch outcome names no room or no state')
      return {
        roomId,
        armed: o.armed,
        ...(str(o.expiresAt) ? { expiresAt: str(o.expiresAt) } : {}),
        ...(str(o.refused) ? { refused: str(o.refused) } : {}),
        ...(str(o.hostCode) ? { hostCode: str(o.hostCode) } : {}),
        // Only the literal `true` of an armed watch counts: anything else is a one-shot watch.
        ...(o.armed && o.live === true ? { live: true as const } : {}),
      }
    }),
  }
}

/**
 * A room's change signal (`rooms/keys/changed/0.1`, VtaClient VTA_TASK.roomsKeysChanged, where its type is matched), or
 * undefined when the payload is not one.
 */
export function parseChanged(
  payload: unknown
): { roomId: string; member: string; host: string; latestVersion: number } | undefined {
  const p = obj(payload)
  const roomId = str(p?.roomId)
  const member = str(p?.member)
  const host = str(p?.host)
  const latestVersion = p?.latestVersion
  if (!roomId || !member || !host || typeof latestVersion !== 'number' || !Number.isInteger(latestVersion))
    return undefined
  return { roomId, member, host, latestVersion }
}
