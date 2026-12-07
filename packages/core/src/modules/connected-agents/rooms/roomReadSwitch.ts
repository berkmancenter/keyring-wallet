/**
 * The owner's "Read recent messages here" switch for one agent in one room (step R5 of the room reads proposal,
 * docs/plans/agent-connect-plan/2026-12-07-bam.md sections 3, 4.2, 4.5, 5.4 and 8.3).
 *
 * **Turning on** ({@link turnOnRoomReads}), in the plan's order:
 * 1. The agent must have announced `roomReadGrant/1` (heartbeat 1.2, {@link announcesRoomReadGrant}). Any other agent
 *    is never sent `recentPosts`: the owner is told to update it.
 * 2. Keyring writes the room's `agentRecentPosts` notice (a new record, `RecordWrite` `agentNotice`) and reads it back:
 *    the record's host `createdAt` is the grant's `notBefore`, its `version` the `notBeforeVersion`. A room whose
 *    profile does not list `kind` and `agentRecentPosts`, or a notice read back without `createdAt`, gets no grant.
 * 3. The grant ({@link buildRoomReadGrant}) goes to the agent in room offer 1.4 with `recentPosts: true`, and is kept on
 *    the room's row with the notice's key.
 *
 * **Turning off** ({@link turnOffRoomReads}: the owner, or the end time passing, {@link endEndedRoomReads}): a new offer
 * for the room with no grant and no `recentPosts` first, then the `off` notice. The room stays offered, so mentions
 * still arrive. An `off` notice that could not be written is kept as due and written by the next pass.
 *
 * **Where the switch is offered** ({@link roomReadAvailability}): only with the room reads switch on; in P1 only in a
 * room the owner curates (the owner is then the room's governance), unless the room is marked, on the room record or on
 * this phone, as a class room ("Does anyone under 18 post in this room?", asked on the confirm sheet the first time).
 *
 * **Inert by default.** Nothing here runs unless `isRoomReadsEnabled()` is on; no build turns it on.
 *
 * @module connected-agents/rooms/roomReadSwitch
 */
import type { RecordFeatures, RecordWrite } from '../../rooms/types'
import type { AgentControl, ControlSendResult, ControlSendSkipped } from '../chat/control'
import { readCapabilities } from '../chat/capabilities'
import { buildRoomOffer } from '../chat/control'
import type { AgentConnection, AgentRoom } from '../types'
import { buildRoomReadGrant, ROOM_READ_SCOPE, ROOM_READ_WINDOW_MAX, type RoomReadGrant } from './readGrant'
import { roomAgentReadsCeiling, roomRecordAgentReads } from './roomReads'
import { listsOptOut } from './roomOptOut'

export { readCapabilities }

/** What an agent announces when it enforces the room read grant (heartbeat 1.2 `capabilities`). */
export const ROOM_READ_GRANT_CAPABILITY = 'roomReadGrant/1'
/** The notice record's kind. */
export const RECENT_POSTS_NOTICE_KIND = 'agentRecentPosts'
/** The offer notice's kind (section 5.4). */
export const OFFERED_NOTICE_KIND = 'agentOffered'

/** Whether the agent said it enforces the room read grant. */
export const announcesRoomReadGrant = (record: Pick<AgentConnection, 'announces'>): boolean =>
  (record.announces ?? []).includes(ROOM_READ_GRANT_CAPABILITY)

/** The confirm sheet's end choices (section 8.2): 7 days by default. */
export type RoomReadEnd = 'oneDay' | 'sevenDays' | 'untilOff'
export const ROOM_READ_DEFAULT_END: RoomReadEnd = 'sevenDays'

const DAY_MS = 24 * 60 * 60 * 1000

/** The grant's end time for a choice, from `now`; `null` for "Until I turn it off". */
export function endsAtFor(end: RoomReadEnd, now: number): Date | null {
  if (end === 'untilOff') return null
  return new Date(now + (end === 'oneDay' ? 1 : 7) * DAY_MS)
}

/** Whether a profile's listing takes the recent-posts notice: `kind` and `agentRecentPosts`. */
export const listsRecentPostsNotice = (features: Pick<RecordFeatures, 'listed' | 'unresolved'> | undefined): boolean =>
  !!features &&
  !features.unresolved &&
  features.listed.includes('kind') &&
  features.listed.includes(RECENT_POSTS_NOTICE_KIND)

/** What decides whether the switch is drawn for one agent in one room. */
export type RoomReadSituation = {
  /** `isRoomReadsEnabled()`. */
  enabled: boolean
  /** The owner curates this room (their verbs there include `curate`). */
  ownerCurates: boolean
  /** The room record as read (its `agentReads` and `agentReadsAudience`), or undefined when not read. */
  roomRecord?: unknown
  /** This phone marked the room as a class room (the owner answered "yes" to the under-18 question). */
  markedClassRoom: boolean
  /** The room profile's listing, or undefined when it could not be read. */
  features?: Pick<RecordFeatures, 'listed' | 'unresolved'>
  agent: Pick<AgentConnection, 'announces'>
}

/**
 * Whether the switch is offered, and if not, why. `hidden`: nothing is drawn (the switch is off, or the room is not
 * one where it can be offered). Every other reason draws one line saying why there is no switch.
 */
export type RoomReadAvailability =
  | { show: true }
  | { show: false; why: 'hidden' | 'classRoom' | 'noNotice' | 'agentNotUpdated' }

/**
 * The rule (sections 8.3 and 5.4): in a room the owner curates (P1, where the owner is the room's governance), or in a
 * room another person curates whose ceiling is "May read recent messages" (R6); never where the room's governance
 * states another ceiling, never in a room marked as a class room (on the record, unreadably marked, or on this phone),
 * only where the notice can be written, and only for an agent that announced the capability.
 */
export function roomReadAvailability(s: RoomReadSituation): RoomReadAvailability {
  if (!s.enabled) return { show: false, why: 'hidden' }
  const ceiling = roomAgentReadsCeiling(s.roomRecord)
  if (s.ownerCurates ? ceiling !== undefined && ceiling !== 'recentPosts' : ceiling !== 'recentPosts')
    return { show: false, why: 'hidden' }
  const { audience } = roomRecordAgentReads(s.roomRecord)
  if (s.markedClassRoom || audience !== 'notStated') return { show: false, why: 'classRoom' }
  if (!listsRecentPostsNotice(s.features)) return { show: false, why: 'noNotice' }
  if (!announcesRoomReadGrant(s.agent)) return { show: false, why: 'agentNotUpdated' }
  return { show: true }
}

/** What a notice says, filled in by the screen's words ({@link RoomReadPorts.noticeText}). */
export type RoomReadNoticeWords =
  | { state: 'on'; owner: string; maxPosts: number; endsAt: Date | null }
  | { state: 'off'; owner: string }

/** The notice's words for a grant: what members read is drawn from the grant the agent holds. */
export const noticeWordsFor = (grant: RoomReadGrant, owner: string): RoomReadNoticeWords => ({
  state: 'on',
  owner,
  maxPosts: grant.window.maxPosts,
  endsAt: grant.endsAt ? new Date(grant.endsAt) : null,
})

/** The notice record's members, from the same grant (section 3.2): `{ agent, grantId, scope, window, endsAt, state }`. */
export function noticeMembersFor(
  grant: Pick<RoomReadGrant, 'agent' | 'grantId' | 'window' | 'endsAt'>,
  state: 'on' | 'off'
): Record<string, unknown> {
  return {
    agent: grant.agent,
    grantId: grant.grantId,
    scope: ROOM_READ_SCOPE,
    window: { ...grant.window },
    endsAt: grant.endsAt,
    state,
  }
}

export type RoomReadPorts = {
  clock: () => number
  connections: {
    get(id: string): Promise<AgentConnection | undefined>
    update(id: string, change: (record: AgentConnection) => AgentConnection): Promise<unknown>
    list?(): Promise<AgentConnection[]>
  }
  control: Pick<AgentControl, 'sendRoomOffer'>
  /** The room profile's listing as this phone reads it; undefined when it could not be read. */
  features(roomId: string): Promise<RecordFeatures | undefined>
  /** Writes a notice record to the room (`RoomsService.sendRecord`). */
  writeNotice(
    roomId: string,
    write: Extract<RecordWrite, { type: 'agentNotice' }>
  ): Promise<{ key: string; version: number }>
  /** Reads a record back: its host `createdAt` (absent when the host gave none) and its `version`. */
  readBack(roomId: string, key: string): Promise<{ createdAt?: string; version: number }>
  /** A new grant id (UUID v4). */
  newGrantId(): string
  /** The notice's words, in the owner's language. */
  noticeText(words: RoomReadNoticeWords): string
  /** The owner's name as the room shows it, for the notice. */
  ownerName(row: AgentRoom): Promise<string>
  /** The members who opted out of agents' context in this room (R6); none when absent. */
  optedOut?(roomId: string): Promise<string[]>
  /** The offer notice's words in the owner's language ({@link writeOfferNotice}); absent, no offer notice is written. */
  offerNoticeText?(words: { owner: string; agent: string }): string
}

export type TurnOnOutcome =
  | { ok: true; grant: RoomReadGrant }
  | {
      ok: false
      code:
        | 'notInRoom'
        | 'agentNotUpdated'
        | 'noNotice'
        | 'noticeNotWritten'
        | 'noticeNotReadBack'
        | 'notOffered'
        | 'offerRefused'
    }

const offerFailed = (sent: ControlSendResult | ControlSendSkipped): 'refused' | 'skipped' | undefined => {
  if (sent.result === 'sent') return undefined
  if (sent.result === 'refused' || sent.result === 'closedMediator') return 'refused'
  if (sent.result === 'noRecord' || sent.result === 'notActive' || sent.result === 'noGrant') return 'skipped'
  // Unreachable or not confirmed: the control's intent resends it.
  return undefined
}

async function offerFor(
  ports: RoomReadPorts,
  record: AgentConnection,
  row: AgentRoom,
  grant?: RoomReadGrant
): Promise<ControlSendResult | ControlSendSkipped> {
  const features = await ports.features(row.roomId).catch(() => undefined)
  const recordMembers = features && !features.unresolved && features.listed.length > 0 ? features.listed : undefined
  const optedOut = (await ports.optedOut?.(row.roomId).catch(() => undefined)) ?? undefined
  const base = buildRoomOffer(record, {
    roomId: row.roomId,
    hostDid: row.hostDid,
    tier: row.tier,
    name: row.name,
    recordMembers,
  })
  return ports.control.sendRoomOffer(record.id, {
    ...base,
    ...(grant ? { readGrant: grant, recentPosts: true as const } : {}),
    ...(optedOut && (grant || optedOut.length > 0) ? { optedOut: [...optedOut] } : {}),
    ...(row.offerNoticeAt && announcesRoomReadGrant(record) ? { offerNoticeAt: row.offerNoticeAt } : {}),
  })
}

const setRow = (record: AgentConnection, roomId: string, change: (row: AgentRoom) => AgentRoom): AgentConnection => ({
  ...record,
  rooms: (record.rooms ?? []).map((r) => (r.roomId === roomId ? change(r) : r)),
})

/** Turns the switch on for `agentId` in `roomId`, with the end the owner chose. */
export async function turnOnRoomReads(
  ports: RoomReadPorts,
  input: { agentId: string; roomId: string; end: RoomReadEnd }
): Promise<TurnOnOutcome> {
  const record = await ports.connections.get(input.agentId)
  const row = record?.rooms?.find((r) => r.roomId === input.roomId && !r.offerRefused)
  if (!record || !row) return { ok: false, code: 'notInRoom' }
  if (!announcesRoomReadGrant(record)) return { ok: false, code: 'agentNotUpdated' }
  const features = await ports.features(input.roomId).catch(() => undefined)
  if (!listsRecentPostsNotice(features)) return { ok: false, code: 'noNotice' }

  const now = ports.clock()
  const grantId = ports.newGrantId()
  const endsAt = endsAtFor(input.end, now)
  const owner = await ports.ownerName(row)
  const offText = ports.noticeText({ state: 'off', owner })
  const draft = {
    agent: record.agentDid,
    grantId,
    window: { ...ROOM_READ_WINDOW_MAX },
    endsAt: endsAt ? endsAt.toISOString().replace(/\.\d{3}Z$/, 'Z') : null,
  }
  let written: { key: string; version: number }
  try {
    written = await ports.writeNotice(input.roomId, {
      type: 'agentNotice',
      kind: RECENT_POSTS_NOTICE_KIND,
      body: ports.noticeText({ state: 'on', owner, maxPosts: draft.window.maxPosts, endsAt }),
      members: noticeMembersFor(draft, 'on'),
    })
  } catch {
    return { ok: false, code: 'noticeNotWritten' }
  }
  // The notice said "can now read": every way out from here without a grant writes the `off` line after it.
  const withdrawNotice = async () => {
    await writeOffNotice(ports, input.roomId, owner, draft, offText).catch(() => undefined)
  }
  let back: { createdAt?: string; version: number }
  try {
    back = await ports.readBack(input.roomId, written.key)
  } catch {
    await withdrawNotice()
    return { ok: false, code: 'noticeNotReadBack' }
  }
  const createdAt = back.createdAt ? new Date(back.createdAt) : undefined
  if (!createdAt || Number.isNaN(createdAt.getTime())) {
    await withdrawNotice()
    return { ok: false, code: 'noticeNotReadBack' }
  }
  let grant: RoomReadGrant
  try {
    grant = buildRoomReadGrant({
      grantId,
      room: input.roomId,
      agent: record.agentDid,
      grantor: row.personaDid,
      notBefore: createdAt,
      notBeforeVersion: back.version,
      endsAt,
      issuedAt: new Date(now),
    })
  } catch {
    await withdrawNotice()
    return { ok: false, code: 'noticeNotReadBack' }
  }
  let failed: 'refused' | 'skipped' | undefined
  try {
    failed = offerFailed(await offerFor(ports, record, row, grant))
  } catch {
    // The control's intent, if it was written, is resent by its repair: the grant stands.
    failed = undefined
  }
  if (failed) {
    await withdrawNotice()
    return { ok: false, code: failed === 'refused' ? 'offerRefused' : 'notOffered' }
  }
  await ports.connections.update(record.id, (r) =>
    setRow(r, input.roomId, (x) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { readOffNoticeDue, ...rest } = x
      return { ...rest, readGrant: grant, readNoticeKey: written.key, readOffText: offText }
    })
  )
  return { ok: true, grant }
}

async function writeOffNotice(
  ports: RoomReadPorts,
  roomId: string,
  owner: string,
  grant: Pick<RoomReadGrant, 'agent' | 'grantId' | 'window' | 'endsAt'>,
  text?: string
): Promise<void> {
  await ports.writeNotice(roomId, {
    type: 'agentNotice',
    kind: RECENT_POSTS_NOTICE_KIND,
    body: text ?? ports.noticeText({ state: 'off', owner }),
    members: noticeMembersFor(grant, 'off'),
  })
}

export type TurnOffOutcome = { ok: true; noticeWritten: boolean } | { ok: false; code: 'notOn' }

/**
 * Turns the switch off: the offer without a grant first (newest wins at the agent), then the `off` notice. The grant
 * leaves the row whatever the send came to (an unsent offer is resent by its intent); an `off` notice not written is
 * kept as due ({@link endEndedRoomReads} writes it).
 */
export async function turnOffRoomReads(
  ports: RoomReadPorts,
  input: { agentId: string; roomId: string }
): Promise<TurnOffOutcome> {
  const record = await ports.connections.get(input.agentId)
  const row = record?.rooms?.find((r) => r.roomId === input.roomId)
  const grant = row?.readGrant
  if (!record || !row || !grant) return { ok: false, code: 'notOn' }
  await offerFor(ports, record, row).catch(() => undefined)
  await ports.connections.update(record.id, (r) =>
    setRow(r, input.roomId, (x) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { readGrant, readNoticeKey, readOffText, ...rest } = x
      const { agent, grantId, window, endsAt } = grant
      return {
        ...rest,
        readOffNoticeDue: { agent, grantId, window, endsAt, ...(readOffText ? { text: readOffText } : {}) },
      }
    })
  )
  const noticeWritten = await writeDueOffNotice(ports, record.id, row)
  return { ok: true, noticeWritten }
}

async function writeDueOffNotice(ports: RoomReadPorts, agentId: string, row: AgentRoom): Promise<boolean> {
  const current = (await ports.connections.get(agentId))?.rooms?.find((r) => r.roomId === row.roomId)
  const due = current?.readOffNoticeDue
  if (!current || !due) return false
  try {
    await writeOffNotice(ports, row.roomId, await ports.ownerName(current), due, due.text)
  } catch {
    return false
  }
  await ports.connections.update(agentId, (r) =>
    setRow(r, row.roomId, (x) => {
      if (x.readOffNoticeDue?.grantId !== due.grantId) return x
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { readOffNoticeDue, ...rest } = x
      return rest
    })
  )
  return true
}

/**
 * The pass at start and on each reconcile: every grant whose end time has passed is turned off (the plugin already
 * stopped by its own clock; this tells the room), and every `off` notice left due is written. Returns how many grants
 * it ended.
 */
export async function endEndedRoomReads(ports: RoomReadPorts): Promise<number> {
  if (!ports.connections.list) return 0
  const now = ports.clock()
  let ended = 0
  for (const record of await ports.connections.list()) {
    for (const row of record.rooms ?? []) {
      if (row.readGrant && roomReadEnded(row.readGrant, now)) {
        const out = await turnOffRoomReads(ports, { agentId: record.id, roomId: row.roomId }).catch(() => undefined)
        if (out?.ok) ended += 1
      } else if (row.readOffNoticeDue) {
        await writeDueOffNotice(ports, record.id, row).catch(() => undefined)
      }
    }
  }
  return ended
}

/** A lowercase UUID v4 from 16 random bytes (React Native has no `randomUUID`). */
export function uuidV4(bytes: Uint8Array): string {
  const b = Uint8Array.from(bytes.slice(0, 16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Whether a grant's end time has passed at `now` (no grace, as the plugin). */
export const roomReadEnded = (grant: Pick<RoomReadGrant, 'endsAt'>, now: number): boolean =>
  grant.endsAt !== null && Date.parse(grant.endsAt) <= now

/**
 * The header badge and Room info line for one row: `on` with its end, or `ended` when the end passed while the phone
 * was offline and the pass has not run yet (drawn from `endsAt`). Undefined: mentions only.
 */
export function roomReadBadge(
  row: Pick<AgentRoom, 'readGrant'>,
  now: number
): { state: 'on'; endsAt: Date | null } | { state: 'ended' } | undefined {
  const grant = row.readGrant
  if (!grant) return undefined
  if (roomReadEnded(grant, now)) return { state: 'ended' }
  return { state: 'on', endsAt: grant.endsAt ? new Date(grant.endsAt) : null }
}

/**
 * What holds a grant (section 4.5, with 2026-12-07-bam-2.md findings 2 and 4), as the keys of the lines to draw:
 * - the room list not held by the VTA: "The agent follows these limits.";
 * - held: "Your VTA lets it into only the rooms you offered. …", the detail line naming who can change it, and "…within
 *   an hour" only when the entry was read back with the leaf-lifetime cap at an hour or less.
 */
export function roomReadLabelKeys(vta: { listHeld: boolean; lifetimeCapSecs?: number } | undefined): string[] {
  if (!vta?.listHeld) return ['ConnectedAgents.RoomReadLabelAgent']
  const keys = ['ConnectedAgents.RoomReadLabelVta']
  if (vta.lifetimeCapSecs !== undefined && vta.lifetimeCapSecs <= 3600)
    keys.push('ConnectedAgents.RoomReadLabelWithinHour')
  keys.push('ConnectedAgents.RoomReadLabelVtaDetail')
  return keys
}

/** Whether a profile's listing takes the offer notice: `kind` and `agentOffered`. */
export const listsOfferNotice = (features: Pick<RecordFeatures, 'listed' | 'unresolved'> | undefined): boolean =>
  !!features &&
  !features.unresolved &&
  features.listed.includes('kind') &&
  features.listed.includes(OFFERED_NOTICE_KIND)

/** A notice read back: its host `createdAt` when it carried a valid one. */
const readBackAt = async (ports: Pick<RoomReadPorts, 'readBack'>, roomId: string, key: string) => {
  const back = await ports.readBack(roomId, key).catch(() => undefined)
  return back?.createdAt && !Number.isNaN(Date.parse(back.createdAt)) ? back.createdAt : undefined
}

/**
 * The room's offer notice (section 5.4), written when the owner adds an agent: "<owner> added their agent <agent>.
 * <owner> can ask <agent> about this room's posts privately." (the plan's "in a private chat", reworded for the §6 copy
 * rule against "private"), a record of kind `agentOffered` naming the agent's
 * DID, then read back. Its host `createdAt` (`at`) goes to the agent in each room offer as `offerNoticeAt`, the start of
 * its private-chat search of the room. Undefined when nothing was written: no words given, or a room whose profile does
 * not list `kind` and `agentOffered`. **Assumption:** no plain-message form is written in such a room (an open room
 * takes no top-level post as a record; fallback, same tier: the plain sentence once open rooms take one). A notice
 * written but not read back is returned without `at`, so the start-up pass reads it again rather than write a second.
 */
export async function writeOfferNotice(
  ports: Pick<RoomReadPorts, 'features' | 'writeNotice' | 'readBack' | 'ownerName' | 'offerNoticeText'>,
  record: Pick<AgentConnection, 'agentDid' | 'name'>,
  row: AgentRoom
): Promise<{ key: string; at?: string } | undefined> {
  if (!ports.offerNoticeText) return undefined
  if (!listsOfferNotice(await ports.features(row.roomId).catch(() => undefined))) return undefined
  const owner = await ports.ownerName(row)
  const written = await ports.writeNotice(row.roomId, {
    type: 'agentNotice',
    kind: OFFERED_NOTICE_KIND,
    body: ports.offerNoticeText({ owner, agent: record.name }),
    members: { agent: record.agentDid },
  })
  const at = await readBackAt(ports, row.roomId, written.key)
  return at ? { key: written.key, at } : { key: written.key }
}

/**
 * The start-up pass for offer notices: every room offered to an active agent without a notice read back gets one
 * (rooms offered before this step, and adds whose notice was not written), or has its written notice read again. Once a
 * notice's time is known, an agent that announced `roomReadGrant/1` is sent the room's offer again with it (and with
 * the room's grant, where it holds one). Returns how many notices it settled.
 */
export async function writeDueOfferNotices(ports: RoomReadPorts): Promise<number> {
  if (!ports.connections.list || !ports.offerNoticeText) return 0
  let settled = 0
  for (const record of await ports.connections.list()) {
    if (record.state !== 'active') continue
    for (const row of record.rooms ?? []) {
      if (row.offerRefused || row.offerNoticeAt) continue
      const notice = row.offerNoticeKey
        ? { key: row.offerNoticeKey, at: await readBackAt(ports, row.roomId, row.offerNoticeKey) }
        : await writeOfferNotice(ports, record, row).catch(() => undefined)
      if (!notice) continue
      await ports.connections.update(record.id, (r) =>
        setRow(r, row.roomId, (x) => ({
          ...x,
          offerNoticeKey: notice.key,
          ...(notice.at ? { offerNoticeAt: notice.at } : {}),
        }))
      )
      if (!notice.at) continue
      settled += 1
      const now = await ports.connections.get(record.id)
      const current = now?.rooms?.find((r) => r.roomId === row.roomId)
      if (now && current && announcesRoomReadGrant(now))
        await offerFor(ports, now, current, current.readGrant).catch(() => undefined)
    }
  }
  return settled
}

/**
 * R6: after the member's own opt-out changes in `roomId`, every active agent of this phone offered that room is sent
 * the room's offer again, so its `optedOut` is current (and its grant, where it holds one, unchanged). Returns how many
 * offers were sent. Only an agent that announced `roomReadGrant/1` reads `optedOut`; the others are not sent one.
 */
export async function resendOffersForOptOut(ports: RoomReadPorts, roomId: string): Promise<number> {
  if (!ports.connections.list) return 0
  let sent = 0
  for (const record of await ports.connections.list()) {
    if (record.state !== 'active' || !announcesRoomReadGrant(record)) continue
    const row = record.rooms?.find((r) => r.roomId === roomId)
    if (!row || row.offerRefused) continue
    const result = await offerFor(ports, record, row, row.readGrant).catch(() => undefined)
    if (result?.result === 'sent') sent += 1
  }
  return sent
}

/** The words of the member's opt-out record, in their language: the record's visible sentence. */
export type OptOutWords = (state: { exclude: boolean; member: string }) => string

/** What the member's opt-out toggle reads and writes (R6). */
export type OptOutPorts = Pick<RoomReadPorts, 'features' | 'optedOut'> & {
  /** Writes the member's opt-out record (`RoomsService.sendRecord`). */
  writeOptOut(
    roomId: string,
    write: Extract<RecordWrite, { type: 'agentContextOptOut' }>
  ): Promise<{ key: string; version: number }>
  /** Sends offers again after a change ({@link resendOffersForOptOut}). */
  resendOffers?(roomId: string): Promise<number>
}

/**
 * The member's toggle "Keep my messages out of agents' context in this room": whether it is drawn (the room's profile
 * lists the opt-out record) and whether `memberDid` is opted out now. Undefined `on` when the room's records could not
 * be read: the toggle is then drawn off and not acted on until read.
 */
export async function optOutState(
  ports: Pick<OptOutPorts, 'features' | 'optedOut'>,
  roomId: string,
  memberDid: string
): Promise<{ show: boolean; on?: boolean }> {
  const features = await ports.features(roomId).catch(() => undefined)
  if (!features || features.unresolved || !listsOptOut(features.listed) || !ports.optedOut) return { show: false }
  const out = await ports.optedOut(roomId).catch(() => undefined)
  return out ? { show: true, on: out.includes(memberDid) } : { show: true }
}

/** Writes the member's choice, then resends the room's offers so this phone's agents see it at once. */
export async function setOptOut(
  ports: OptOutPorts,
  input: { roomId: string; exclude: boolean; member: string; words: OptOutWords }
): Promise<{ ok: true; key: string } | { ok: false; code: 'notListed' | 'notWritten' }> {
  const features = await ports.features(input.roomId).catch(() => undefined)
  if (!features || !listsOptOut(features.listed)) return { ok: false, code: 'notListed' }
  try {
    const { key } = await ports.writeOptOut(input.roomId, {
      type: 'agentContextOptOut',
      exclude: input.exclude,
      body: input.words({ exclude: input.exclude, member: input.member }),
    })
    await ports.resendOffers?.(input.roomId).catch(() => 0)
    return { ok: true, key }
  } catch {
    return { ok: false, code: 'notWritten' }
  }
}
