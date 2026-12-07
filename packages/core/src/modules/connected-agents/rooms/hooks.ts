/**
 * P1's room hooks (backlog 3, "The seam with eb"; Section B's types, with fb's "Differs" lines). Every one answers
 * empty, `false` or `'none'` with `isAgentRoomsEnabled()` false, outside a `ConnectedAgentsProvider` (the rooms screens
 * may sit outside `ConnectedAgentsRoot`), or with no rooms service.
 *
 * - `useRoomAgents(roomId)` and `useAddAgentToRoom(roomId)`: fb-P1c (step 7.13).
 * - `useRoomMentionables(roomId)`, `useMemberListAgents(roomId)` and `useAgentIdentity(roomId, did)`: fb-P1d (7.14).
 *   They read only the phone's own records: no network call, except the reads of delegations by `useAgentIdentity`
 *   and `useMemberListAgents().others` through the optional {@link MemberDelegationPort}, where a service gives it.
 *
 * The result types are Section B's, declared here because the views that will own them (`AgentRoomSection.tsx`,
 * `AgentRoomSheet.tsx`, T1) are not on the branch yet; when they land they import these, or declare the same.
 *
 * **Differs from eb's proposal** (fb's lines, which win):
 * - `setting` is never `'yes'` for a room no community hosts: no field marks a room as the person's own.
 * - `addable` leaves out an agent whose `ownerPersonaDid` is not the persona the owner acts as in the room (ruling 4).
 * - `AddRoomOutcome` gains `'notConfirmed'`: the owner did not confirm on the phone, and nothing was read, written or
 *   sent (`useAddAgentToRoom`). The flow leaves the sheet as it was.
 * - `AddRoomOutcome` gains `'notAddable'` (an agent that left `addable` between the list and the press, and Rule B's
 *   kind) and `'offerRefused'`: the room is recorded, and the agent's chat refused its offer, which is spent and never
 *   sent again (fb-P1b). Its own line, never a retry.
 * - `inRoom` rows carry `offerRefused: true` for that room, so the section can say so after the sheet closes.
 * - `inRoom` rows carry `owner`, the name of the persona the agent belongs to, for the row's "Belongs to <owner>"
 *   (plan §6, D55: the row no longer names the agent's memories).
 * - `useRoomAgents` also answers `refresh`, for the view to call after an add.
 * - `RoomMentionable` also carries `agentDid`, which `useRoomSend` puts in `mentions`: the agent's current key, which
 *   is not its record id after a key swap.
 * - `useAgentIdentity` answers `verified` only when fb-P1f's `verifyDelegationRecord` answers `ok` for the author's
 *   `memberProfile` record in this room, and the owner's DID resolves to a name the way Keyring resolves any member
 *   (one of this phone's personas, else the member's own name for them or the name on their directory card; never
 *   the DID). The record and the room's `recordMembers` listing are read through the rooms port's optional
 *   {@link MemberDelegationPort}, which `connectedAgentsServices` gives (backlog 6, DLG-P) over the registered rooms
 *   service's `memberProfileOf` and `recordFeaturesIn`. No room's profile lists `delegation` yet (VTI-Q38), so in the
 *   app it still never does. A genuine pair whose owner has no name is `unverified`. A `verified` `did:webvh` author
 *   carries `verifiedName`, from the port's `verifiedName` (backlog 6, DLG-N); a `did:key` asks nothing and has none.
 *   `unverified` never carries one: `AgentIdentityBody` draws the name only for `verified`.
 * - `useMemberListAgents().others` lists only other members' agents whose profile record carries a verified
 *   delegation, read through the rooms port's `memberDelegations` (backlog 6, DLG-L), with a name for the owner, a
 *   `title` and a handle; never one of the owner's own agents. No room's profile lists `delegation` yet (VTI-Q38), so
 *   in the app it is still empty.
 * - `useAgentIdentity` takes a third, optional argument `{ byAgent?, calledName? }`: whether the post was by an agent.
 *   Without it, and without a verified delegation, Keyring cannot tell another party's agent (`unverified`) from a
 *   person (`none`).
 * - `useAgentIdentity` answers `{ kind: 'own', …, revoked: true }` for a revoked own agent (the brief's own line).
 * - `useAgentIdentity`'s `own` names the owner from the stored grant's `issuer` ({@link ownAgentOwner}, backlog 7,
 *   OWN-VDC), and from the record's `ownerPersonaDid` only where the grant names none of this phone's personas.
 * - `useAgentIdentity` answers `{ kind: 'loading' }` (backlog 5, IDN-L) until its read for what was asked settles, so
 *   a sheet never draws a person for a moment before it learns the author is an agent. It is never `'loading'` where
 *   nothing is read (the switch off, or outside a provider): that is `'none'` at once.
 *
 * @module connected-agents/rooms/hooks
 */
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { useMemberWords } from '../../rooms/components/memberWords'
import { memberText } from '../../rooms/components/roomWords'
import { useRoomsService } from '../../rooms/useRoomsService'
import type { Room } from '../../rooms/types'
import { isAgentRoomsEnabled } from '../agentRoomsFlag'
import {
  type ConnectedAgentsServices,
  KEEP_LOADED,
  useLoaded,
  useOptionalConnectedAgentsServices,
} from '../ConnectedAgentsProvider'
import { deriveHandle } from '../handle'
import { displayMemoryNames } from '../memoryName'
import { statusOf } from '../status'
import type { AgentConnection, AgentConnectionState } from '../types'
import type { VdcProofVerifier } from '../vdc'
import type { AddToRoomResult, MemberDelegationPort, RoomAgentsPort } from './addToRoom'
import { verifyDelegationRecord, WEBVH_PREFIX } from './delegationRecord'

// ---- Section B's types (T1) --------------------------------------------------------------------------------------

export type RoomAgentsSetting = 'yes' | 'no' | 'notStated'
export type RoomAgentsTier = 'open' | 'attributed'
export interface RoomAgentInRoom {
  agentId: string
  name: string
  memoryNames: string[]
  /** The name of the persona the agent belongs to (its `ownerPersonaDid`), or '' when the personas can't be read. */
  owner: string
  /** That persona by its DID, so a view can name it for the person (283.9; Brendan's OK, Notes 00:54Z). */
  ownerPersonaDid?: string
  /** fb's addition: this room's offer was refused by the agent's chat, and is not sent again. */
  offerRefused?: true
  /**
   * The persona's context, by its name, that adding the agent to a room of that persona put in its VTA access: present
   * only for an agent of the persona the owner acts as here. Never a memory it answers rooms with (D55/D56).
   */
  roomContext?: string
}
export interface RoomAgentAddable {
  agentId: string
  name: string
  memoryNames: string[]
  /** Null exactly when its record lists a room of this persona; else the persona's context, by its name. */
  widens: { context: string } | null
}
export interface RoomAgents {
  /** False: the section, the "+" sheet's agent row and the mentions are all absent. */
  offered: boolean
  /**
   * The owner's own role in the room, from the room's verbs (`roleForAgents`): an admin or a curator may add their agent
   * where the community has not said whether agents are allowed (Alberto, 283.11). Absent for any other member.
   */
  role?: RoomRoleForAgents
  setting: RoomAgentsSetting
  /** The persona the owner acts as in this room, by its name. */
  persona: string
  /** Meaningful only when offered. */
  tier: RoomAgentsTier
  inRoom: RoomAgentInRoom[]
  addable: RoomAgentAddable[]
  /** The persona the owner acts as in this room, by its DID: what "Connect an agent for <persona>" connects for. */
  personaDid?: string
  /**
   * The owner's active agents that belong to OTHER personas, which ruling 4 keeps out of this room (283.7: an agent of
   * another persona, with nothing saying why). Present only when there are some: `personaNames` holds each persona's
   * name once ('' for one with no name), `agents` how many agents.
   */
  elsewhere?: {
    personaNames: string[]
    /** Each of those personas by its DID, in the same order, so a view can name it for the person (283.9). */
    personaDids?: string[]
    agents: number
  }
  /** Whether the owner can post in this room: still a member, with `write`. */
  canPost?: boolean
}
export type AddRoomOutcome =
  | 'added'
  | 'refused'
  | 'unreachable'
  | 'accessChanged'
  | 'settingNo'
  | 'settingNotStated'
  | 'notAddable'
  | 'offerRefused'
  | 'notConfirmed'

export const NO_ROOM_AGENTS: RoomAgents = {
  offered: false,
  setting: 'notStated',
  persona: '',
  tier: 'open',
  inRoom: [],
  addable: [],
}

/** The states whose agent is shown as in a room: it may still have access (a `revoking` agent may). */
export const IN_ROOM_STATES: readonly AgentConnectionState[] = ['active', 'expired', 'revoking']

/**
 * The last answer per room, per services (a wallet and its VTA), so a room info opened again draws it at once while
 * the read runs behind it. In memory only. An add ends every kept answer (`roomAgentsChanged`), since one add changes
 * what other rooms of the persona can add.
 */
const lastRoomAgents = new WeakMap<ConnectedAgentsServices, Map<string, { agents: RoomAgents; epoch: number }>>()
let roomAgentsEpoch = 0

const keptRoomAgents = (services: ConnectedAgentsServices | undefined, roomId: string): RoomAgents | undefined => {
  const kept = services ? lastRoomAgents.get(services)?.get(roomId) : undefined
  return kept && kept.epoch === roomAgentsEpoch ? kept.agents : undefined
}

const keepRoomAgents = (services: ConnectedAgentsServices, roomId: string, agents: RoomAgents): void => {
  let byRoom = lastRoomAgents.get(services)
  if (!byRoom) lastRoomAgents.set(services, (byRoom = new Map()))
  byRoom.set(roomId, { agents, epoch: roomAgentsEpoch })
}

/** The room hooks loaded on screen, told when an add has changed a record's rooms (fb-P1d review). */
const roomAgentsListeners = new Set<() => void>()

/** An add recorded a room: every room hook on screen loads again, so a mention just after it finds the agent. */
export function roomAgentsChanged(): void {
  // Every room's kept answer ends with it (`useRoomAgents`): one add changes what other rooms of the persona can add.
  roomAgentsEpoch += 1
  for (const listener of [...roomAgentsListeners]) listener()
}

function useReloadOnRoomAgentsChanged(refresh: () => Promise<void>): void {
  useEffect(() => {
    const listener = () => void refresh()
    roomAgentsListeners.add(listener)
    return () => {
      roomAgentsListeners.delete(listener)
    }
  }, [refresh])
}

const roomRow = (record: AgentConnection, roomId: string) => (record.rooms ?? []).find((r) => r.roomId === roomId)

/**
 * The services when every gate is open: the switch, a provider whose services have the rooms port. Undefined
 * otherwise. Read at each render, so a switch turned off shuts the hooks at the next one.
 */
function useP1Services(): (ConnectedAgentsServices & { rooms: RoomAgentsPort }) | undefined {
  const services = useOptionalConnectedAgentsServices()
  const on = isAgentRoomsEnabled()
  return on && services?.rooms ? (services as ConnectedAgentsServices & { rooms: RoomAgentsPort }) : undefined
}

/** The owner's role in a room, as agents need it: an admin, a curator, or neither (Alberto, 283.11). */
export type RoomRoleForAgents = 'admin' | 'curator'

/**
 * From the room's own verbs, as the members tab words them (`roleText`): `admin`, else `curate`. Only while still a
 * member: a room left or ended gives none. No call is made; it is what `getRoom` already answered.
 */
export const roleForAgents = (room: Partial<Pick<Room, 'standing' | 'verbs'>>): RoomRoleForAgents | undefined => {
  if (room.standing !== undefined && room.standing !== 'member') return undefined
  const verbs = room.verbs ?? []
  if (verbs.includes('admin')) return 'admin'
  if (verbs.includes('curate')) return 'curator'
  return undefined
}

/**
 * The room's agents as the room info draws them (fb-P1c). Exported for tests; the hook is {@link useRoomAgents}.
 * `room` is the rooms service's `getRoom`, whose `actingAs` is the persona the owner acts as there.
 */
export async function roomAgentsFor(
  services: ConnectedAgentsServices,
  rooms: NonNullable<ConnectedAgentsServices['rooms']>,
  room: Pick<Room, 'roomId' | 'tier' | 'communityDid' | 'actingAs'> & Partial<Pick<Room, 'standing' | 'verbs'>>
): Promise<RoomAgents> {
  if (room.tier !== 'open' && room.tier !== 'attributed') return NO_ROOM_AGENTS
  const actingAs = room.actingAs.did
  const [records, names, personas, setting, personaContext] = await Promise.all([
    services.listConnections(),
    services
      .memoryNames()
      .then(displayMemoryNames)
      .catch(() => ({}) as Record<string, string>),
    services.personas().catch(() => [] as { did: string; name: string }[]),
    room.communityDid
      ? rooms.communitySetting(room.communityDid, room.roomId).catch(() => 'notStated' as const)
      : Promise.resolve('notStated' as const),
    rooms.personaContextOf(actingAs).catch(() => undefined),
  ])
  const persona = personas.find((p) => p.did === actingAs)?.name ?? ''
  const memoryNamesOf = (r: AgentConnection) =>
    r.memoryContexts.map((c) => names[c]).filter((n): n is string => typeof n === 'string' && n.length > 0)
  const now = services.clock()
  // The persona's context by its name; a context with no name is drawn as the persona it belongs to.
  const contextName = (personaContext && names[personaContext]) || persona
  const inRoom = records
    .filter((r) => IN_ROOM_STATES.includes(r.state) && roomRow(r, room.roomId) !== undefined)
    .map(
      (r): RoomAgentInRoom => ({
        agentId: r.id,
        name: r.name,
        memoryNames: memoryNamesOf(r),
        owner: personas.find((p) => p.did === r.ownerPersonaDid)?.name ?? '',
        ownerPersonaDid: r.ownerPersonaDid,
        ...(roomRow(r, room.roomId)?.offerRefused ? { offerRefused: true as const } : {}),
        ...(r.ownerPersonaDid === actingAs ? { roomContext: contextName } : {}),
      })
    )
  const addable = records
    .filter(
      (r) =>
        r.state === 'active' &&
        statusOf(r, now) !== 'expired' &&
        roomRow(r, room.roomId) === undefined &&
        r.ownerPersonaDid === actingAs
    )
    .map(
      (r): RoomAgentAddable => ({
        agentId: r.id,
        name: r.name,
        memoryNames: memoryNamesOf(r),
        // From the record's rooms, never from what `act` happens to hold.
        widens: (r.rooms ?? []).some((x) => x.personaDid === actingAs) ? null : { context: contextName },
      })
    )
  // Ruling 4 is unchanged: an agent of another persona is never addable here. Only said, so the room explains itself.
  const others = records.filter(
    (r) =>
      r.state === 'active' &&
      statusOf(r, now) !== 'expired' &&
      roomRow(r, room.roomId) === undefined &&
      r.ownerPersonaDid !== actingAs
  )
  const otherPersonas = [...new Set(others.map((r) => r.ownerPersonaDid))]
  return {
    offered: true,
    setting: setting === 'allowed' ? 'yes' : setting === 'notAllowed' ? 'no' : 'notStated',
    persona,
    tier: room.tier === 'attributed' ? 'attributed' : 'open',
    inRoom,
    addable,
    personaDid: actingAs,
    canPost: room.standing === 'member' && (room.verbs ?? []).includes('write'),
    ...(roleForAgents(room) ? { role: roleForAgents(room) } : {}),
    ...(others.length > 0
      ? {
          elsewhere: {
            personaNames: otherPersonas.map((did) => personas.find((p) => p.did === did)?.name ?? ''),
            personaDids: otherPersonas,
            agents: others.length,
          },
        }
      : {}),
  }
}

/** fb-P1c's mapping of the add's result onto the view's outcome. */
export function addRoomOutcomeOf(result: AddToRoomResult): AddRoomOutcome {
  if (result.ok) return result.offer === 'refused' ? 'offerRefused' : 'added'
  switch (result.code) {
    // The room is recorded; the reconcile re-issues the grant (`reissueDueGrants`).
    case 'vdc':
      return 'added'
    case 'refused':
      return 'refused'
    case 'unreachable':
      return 'unreachable'
    case 'notApplied':
    case 'notListed':
      return 'accessChanged'
    case 'communityNo':
      return 'settingNo'
    case 'communityNotStated':
      return 'settingNotStated'
    case 'noRecord':
    case 'notOffered':
    case 'alreadyInRoom':
    case 'tierNotSupported':
    case 'otherPersona':
    case 'noPersonaContext':
    case 'notAiAgent':
    case 'entryExpired':
      return 'notAddable'
  }
}

/**
 * Whether `useRoomAgents` has an answer yet: `'loading'` until its first answer (or while a retry after a failure
 * runs), `'failed'` when no answer could be read and none was shown before, `'loaded'` otherwise (also with any gate
 * shut, which is an answer). A caller that builds the result by hand may leave it out: absent reads as `'loaded'`.
 */
export type RoomAgentsStatus = 'loading' | 'loaded' | 'failed'

/** The room as `roomAgentsFor` reads it: what a caller already holding the room (room info) may hand the hook. */
export type RoomAgentsRoom = Parameters<typeof roomAgentsFor>[2]

/** A room no agent can be in (neither open nor attributed): `roomAgentsFor` answers {@link NO_ROOM_AGENTS} for it. */
const agentsNeverIn = (room: Pick<Room, 'tier'>): boolean => room.tier !== 'open' && room.tier !== 'attributed'

interface RoomAgentsRead {
  agents: RoomAgents
  status: RoomAgentsStatus
}

/**
 * The agents in a room and those that can be added (T1, step 7.13). {@link NO_ROOM_AGENTS} with any gate shut.
 *
 * `room`, when the caller already holds it (room info's own `getRoom`), is read instead of asking the rooms service
 * again: that ask lists every room when the room is not in memory, which took seconds on a cold start. Only its
 * fields `roomAgentsFor` reads count, so a new object with the same fields does not load again.
 *
 * The answer last read for the room, if any, is drawn at once while this read runs. A read that fails keeps an answer
 * already drawn; with none drawn, `status` is `'failed'` and `refresh` reads again.
 */
export function useRoomAgents(
  roomId: string,
  room?: RoomAgentsRoom
): RoomAgents & { refresh: () => Promise<void>; status?: RoomAgentsStatus } {
  const services = useP1Services()
  const roomsService = useRoomsService()
  // The room held, by the fields `roomAgentsFor` reads: a new object with the same fields is the same room here.
  const heldKey =
    room && room.roomId === roomId
      ? JSON.stringify({
          roomId: room.roomId,
          tier: room.tier,
          communityDid: room.communityDid,
          actingAs: { did: room.actingAs.did },
          standing: room.standing,
          verbs: room.verbs,
        })
      : undefined
  const held = useMemo(() => (heldKey ? (JSON.parse(heldKey) as RoomAgentsRoom) : undefined), [heldKey])
  // Whether an answer is drawn now: a failed read then keeps it rather than drawing the failure.
  const shown = useRef<RoomAgentsStatus>('loading')
  const load = useCallback(async (): Promise<RoomAgentsRead | typeof KEEP_LOADED> => {
    if (!services || !roomsService) return { agents: NO_ROOM_AGENTS, status: 'loaded' }
    try {
      const agents = await roomAgentsFor(services, services.rooms, held ?? (await roomsService.getRoom(roomId)))
      keepRoomAgents(services, roomId, agents)
      return { agents, status: 'loaded' }
    } catch {
      return shown.current === 'loaded' ? KEEP_LOADED : { agents: NO_ROOM_AGENTS, status: 'failed' }
    }
  }, [services, roomsService, roomId, held])
  const kept = keptRoomAgents(services, roomId)
  const first: RoomAgentsRead = kept
    ? { agents: kept, status: 'loaded' }
    : held && agentsNeverIn(held)
      ? // Known from the room held: nothing to wait for, and nothing to draw.
        { agents: NO_ROOM_AGENTS, status: 'loaded' }
      : { agents: NO_ROOM_AGENTS, status: 'loading' }
  const { value, loading, refresh } = useLoaded(load, first)
  shown.current = value.status
  useReloadOnRoomAgentsChanged(refresh)
  // A gate shut since the last load answers empty at once, not the last load's answer.
  if (!services || !roomsService) return { ...NO_ROOM_AGENTS, refresh, status: 'loaded' }
  return { ...value.agents, refresh, status: value.status === 'failed' && loading ? 'loading' : value.status }
}

/**
 * The add (T1, step 7.13). The room and the community's setting are read again at the press, so a setting changed
 * since the list is `'settingNo'` or `'settingNotStated'`, and an agent that left `addable` is `'notAddable'`.
 *
 * **The owner confirms on the phone first.** `confirm` is required, and it is asked before anything else: before the
 * room is read again, and before `rooms.add`, which is what records the room and sends to the VTA and to the agent.
 * Anything but a confirmation that answers true (false, something that is not `true`, a throw) is `'notConfirmed'`:
 * nothing was read, written or sent, and the sheet is as it was. Every add asks, also one that would write nothing
 * to the VTA (a second room of a persona the agent already acts for): there is no branch here that skips it.
 */
export function useAddAgentToRoom(roomId: string): {
  add(agentId: string, confirm: () => Promise<boolean>): Promise<AddRoomOutcome>
} {
  const services = useP1Services()
  const roomsService = useRoomsService()
  const add = useCallback(
    async (agentId: string, confirm: () => Promise<boolean>): Promise<AddRoomOutcome> => {
      if (!services || !roomsService) return 'notAddable'
      let confirmed: unknown
      try {
        confirmed = await confirm()
      } catch {
        confirmed = false
      }
      if (confirmed !== true) return 'notConfirmed'
      let room: Room
      try {
        room = await roomsService.getRoom(roomId)
      } catch {
        return 'unreachable'
      }
      try {
        const result = await services.rooms.add({
          agentId,
          room: {
            roomId: room.roomId,
            tier: room.tier,
            host: room.host,
            communityDid: room.communityDid,
            name: String(room.name),
            nameFrom: room.nameFrom,
            // The room's own say, as the room screen shows it: an admin or a curator may add where the community has
            // not said (Alberto, 283.11). Read from the room just read, with no other call.
            ...(roleForAgents(room) ? { curates: true } : {}),
          },
          actingAs: room.actingAs.did,
        })
        const outcome = addRoomOutcomeOf(result)
        if (outcome === 'added' || outcome === 'offerRefused') roomAgentsChanged()
        return outcome
      } catch {
        // A store that could not be written, or a control that threw: the view's promise never rejects.
        return 'unreachable'
      }
    },
    [services, roomsService, roomId]
  )
  return { add }
}

// ---- fb-P1d: mentions, the Agents section and the identity sheet (7.14) --------------------------------------------

/** Section B's T2 type, with fb's `agentDid`. */
export interface RoomMentionable {
  agentId: string
  name: string
  handle: string
  /** The agent's current key, as `mentions` carries it. */
  agentDid: string
}

/** Section B's T4 types. */
export interface AgentRow {
  did: string
  name: string
  handle: string
  owner: string
  /** For one of the owner's own agents: its persona by DID, so a view can name it for the person (283.9). */
  ownerPersonaDid?: string
  agentId?: string
}
export type AgentIdentity =
  | { kind: 'none' }
  | { kind: 'own'; agentId: string; name: string; handle: string; owner: string; revoked?: true }
  | { kind: 'verified'; name?: string; owner: string; handle?: string; did: string; verifiedName?: string }
  | { kind: 'unverified'; did: string; calledName?: string }

const NO_MENTIONABLES: RoomMentionable[] = []
const NO_MEMBER_AGENTS: { own: AgentRow[]; others: AgentRow[] } = { own: [], others: [] }
const NONE: AgentIdentity = { kind: 'none' }

/**
 * `useAgentIdentity` before its read for what was asked has settled (IDN-L): neither a person nor an agent yet, so
 * separate from `'none'`. The identity sheet draws neither body for it.
 */
export interface AgentIdentityLoading {
  kind: 'loading'
}
/** What `useAgentIdentity` answers: an identity, or `'loading'` until it has one. */
export type AgentIdentityAnswer = AgentIdentity | AgentIdentityLoading
const LOADING: AgentIdentityLoading = { kind: 'loading' }
/** Whether `useAgentIdentity`'s answer has settled: anything but `'loading'`. */
export const isAgentIdentitySettled = (answer: AgentIdentityAnswer): answer is AgentIdentity =>
  answer.kind !== 'loading'

/** The services with the P1 switch on, or undefined (switch off, or outside a provider). */
function useP1Records(): ConnectedAgentsServices | undefined {
  const services = useOptionalConnectedAgentsServices()
  return isAgentRoomsEnabled() ? services : undefined
}

/**
 * The owner's agents that can be mentioned in this room (T2): `active` ones whose record lists this room. **Decided
 * here:** only `active`, since an agent that is not cannot answer.
 */
export function useRoomMentionables(roomId: string): RoomMentionable[] {
  const services = useP1Records()
  const load = useCallback(async () => {
    if (!services) return NO_MENTIONABLES
    try {
      return (await services.listConnections())
        .filter((r) => r.state === 'active' && roomRow(r, roomId) !== undefined)
        .map((r) => ({ agentId: r.id, name: r.name, handle: r.handle, agentDid: r.agentDid }))
    } catch {
      return NO_MENTIONABLES
    }
  }, [services, roomId])
  const { value, refresh } = useLoaded(load, NO_MENTIONABLES)
  useReloadOnRoomAgentsChanged(refresh)
  return services ? value : NO_MENTIONABLES
}

const ownerNameOf = async (services: ConnectedAgentsServices) => {
  const personas = await services.personas().catch(() => [] as { did: string; name: string }[])
  return (did: string) => personas.find((p) => p.did === did)?.name ?? ''
}

/**
 * The owner of one of the owner's own agents, as the identity sheet names it (backlog 7, OWN-VDC; Plan §6, "read from
 * the VDC's issuer, resolved to the persona's name"): the stored grant's `issuer`, the persona that signed it, by its
 * name. **Decided here:** where the record has no stored grant, its `issuer` is not a string, or the issuer is not one
 * of this phone's personas (no name), today's answer, the record's `ownerPersonaDid`; an issuer that is another of the
 * phone's personas than `ownerPersonaDid` names that persona, since the grant is what that persona signed. Exported
 * for tests.
 */
export function ownAgentOwner(
  record: Pick<AgentConnection, 'ownerPersonaDid' | 'vdcGrant'>,
  ownerName: (did: string) => string
): string {
  const issuer = record.vdcGrant?.issuer
  return (typeof issuer === 'string' && ownerName(issuer)) || ownerName(record.ownerPersonaDid)
}

/**
 * The Agents section of the room's members (T4): `own` is the owner's agents whose record lists this room, in the
 * states that may still have access (`active`, `expired`, `revoking`; **decided here**, not `revoked`), from the
 * records alone, so it does not depend on `listCommunityMembers` (which a member gets as `adminOnly`). `others` is
 * {@link otherAgentsIn}: other members' agents with a verified delegation, read through the rooms port (DLG-L). A
 * failure there leaves `others` empty and `own` as it is.
 */
export function useMemberListAgents(roomId: string): { own: AgentRow[]; others: AgentRow[] } {
  const services = useP1Records()
  const memberName = useMemberName()
  const load = useCallback(async () => {
    if (!services) return NO_MEMBER_AGENTS
    try {
      const [records, ownerName] = await Promise.all([services.listConnections(), ownerNameOf(services)])
      const own = records
        .filter((r) => IN_ROOM_STATES.includes(r.state) && roomRow(r, roomId) !== undefined)
        .map((r) => ({
          did: r.agentDid,
          name: r.name,
          handle: r.handle,
          owner: ownerName(r.ownerPersonaDid),
          ownerPersonaDid: r.ownerPersonaDid,
          agentId: r.id,
        }))
      const others = await otherAgentsIn(
        services,
        roomId,
        records,
        (ownerDid) => ownerName(ownerDid) || memberName(ownerDid)
      ).catch(() => [] as AgentRow[])
      return { own, others }
    } catch {
      return NO_MEMBER_AGENTS
    }
  }, [services, roomId, memberName])
  const { value, refresh } = useLoaded(load, NO_MEMBER_AGENTS)
  useReloadOnRoomAgentsChanged(refresh)
  return services ? value : NO_MEMBER_AGENTS
}

/** The rooms port's optional delegation read (`addToRoom.ts`, which the port type extends). */
export type { MemberDelegationPort }

/**
 * The identity a verified delegation gives the author `did` (§3.16 layer 2), or undefined when there is none: no port,
 * no record, or any refusal of {@link verifyDelegationRecord} (`notListed` among them). `verified` comes only from its
 * `ok`, and only with a name for the owner from `ownerName`; a genuine pair whose owner has no name is `unverified`,
 * since "Belongs to" is never drawn from the DID alone. Exported for tests.
 */
export async function delegatedIdentity(
  services: ConnectedAgentsServices,
  roomId: string,
  did: string,
  ownerName: (ownerDid: string) => string | undefined,
  calledName?: string
): Promise<AgentIdentity | undefined> {
  const port = services.rooms
  if (!roomId || !port?.memberDelegation || !port.verifyVdc) return undefined
  const read = await port.memberDelegation(roomId, did).catch(() => undefined)
  if (!read) return undefined
  const identity = await identityFromRecord(services, port.verifyVdc, did, read, ownerName, calledName)
  if (identity?.kind !== 'verified') return identity
  // §3.16 layer 3 (DLG-N): a `did:webvh` author's verified agent name, through the port; any other DID asks nothing.
  const verifiedName = did.startsWith(WEBVH_PREFIX) ? await port.verifiedName?.(did).catch(() => undefined) : undefined
  return verifiedName ? { ...identity, verifiedName } : identity
}

/**
 * What one author's profile record says of them once checked: undefined for any refusal of
 * {@link verifyDelegationRecord}; on its `ok`, `verified` with a name for the owner from `ownerName`, else
 * `unverified` ("Belongs to" is never drawn from the DID alone). Shared by the identity sheet and the member list.
 */
async function identityFromRecord(
  services: ConnectedAgentsServices,
  verify: VdcProofVerifier,
  did: string,
  read: { profileBody: Record<string, unknown>; roomListsDelegation: boolean },
  ownerName: (ownerDid: string) => string | undefined,
  calledName?: string
): Promise<AgentIdentity | undefined> {
  const check = await verifyDelegationRecord({
    profileBody: read.profileBody,
    authorDid: did,
    roomListsDelegation: read.roomListsDelegation,
    verify,
    now: services.clock(),
  }).catch(() => undefined)
  if (!check?.ok) return undefined
  // The name it wrote in its record (`title`, §3.16): verified now, with its handle derived as anyone derives it.
  const title = typeof read.profileBody.title === 'string' ? read.profileBody.title.trim() : ''
  const owner = ownerName(check.ownerDid)
  if (!owner) {
    const claimed = title || calledName
    return { kind: 'unverified', did, ...(claimed ? { calledName: claimed } : {}) }
  }
  const handle = title ? deriveHandle(title, did, []) : undefined
  return {
    kind: 'verified',
    did,
    owner,
    ...(title ? { name: title } : {}),
    ...(handle?.ok ? { handle: handle.handle } : {}),
  }
}

/**
 * The member list's other agents (backlog 6, DLG-L; Plan :1398, "includes a verified other agent with the second
 * caption and never on a claim alone"): the room's authors' profile records, each checked with
 * {@link verifyDelegationRecord}, and only a verified pair kept, with a name for its owner (`ownerName`), its own
 * name (`title`) and the handle derived from it, since a row draws all three. One of the owner's own agents, by any
 * key its record knows, is never listed here: it is `own` where it is in the room, and nowhere else. Empty with no
 * port, where the room's profile does not list `delegation`, or on any failure. Exported for tests.
 */
export async function otherAgentsIn(
  services: ConnectedAgentsServices,
  roomId: string,
  records: readonly AgentConnection[],
  ownerName: (ownerDid: string) => string | undefined
): Promise<AgentRow[]> {
  const port = services.rooms
  if (!roomId || !port?.memberDelegations || !port.verifyVdc) return []
  const read = await port.memberDelegations(roomId).catch(() => undefined)
  if (!read?.roomListsDelegation) return []
  const ownDids = new Set(records.flatMap((r) => [r.id, r.agentDid]))
  const rows: AgentRow[] = []
  for (const { authorDid, profileBody } of read.profiles) {
    if (ownDids.has(authorDid) || rows.some((r) => r.did === authorDid)) continue
    const identity = await identityFromRecord(
      services,
      port.verifyVdc,
      authorDid,
      { profileBody, roomListsDelegation: true },
      ownerName
    )
    if (identity?.kind === 'verified' && identity.name && identity.handle)
      rows.push({ did: authorDid, name: identity.name, handle: identity.handle, owner: identity.owner })
  }
  return rows
}

/**
 * A member's name the way the rooms screens name any member: the member's own name for them, else the name on their
 * directory card (`PetnamesProvider`'s). Undefined when there is only the DID's stand-in ("Member …saddle").
 */
function useMemberName(): (did: string) => string | undefined {
  const { t } = useTranslation()
  const memberWords = useMemberWords()
  return useCallback(
    (did: string) => {
      const words = memberWords({ did })
      return words === memberText(t, { did }) ? undefined : words
    },
    [memberWords, t]
  )
}

/**
 * Who the author `did` of a post in this room is, for the identity sheet (T4): `own` for one of the owner's agents
 * (with `revoked: true` once revoked: its posts are still marked, `markOwnAgents`), `verified` for an author whose
 * profile record carries a verified delegation ({@link delegatedIdentity}), `unverified` for a post by another party's
 * agent (`byAgent`) without one, and `none` for a person, or with the switch off. `loading` until the read for this
 * room, DID and post settles: a change of any of them is `loading` again, never the answer for the one before.
 */
export function useAgentIdentity(
  roomId: string,
  did: string,
  post: { byAgent?: boolean; calledName?: string } = {}
): AgentIdentityAnswer {
  const services = useP1Records()
  const memberName = useMemberName()
  const { byAgent, calledName } = post
  const asked = `${roomId}\n${did}\n${byAgent ? 1 : 0}\n${calledName ?? ''}`
  const load = useCallback(async (): Promise<{ key: string; identity: AgentIdentity }> => {
    const key = `${roomId}\n${did}\n${byAgent ? 1 : 0}\n${calledName ?? ''}`
    if (!services) return { key, identity: NONE }
    try {
      const [records, ownerName] = await Promise.all([services.listConnections(), ownerNameOf(services)])
      const own = records.find((r) => r.agentDid === did && r.state !== 'pairing' && r.state !== 'notFinished')
      if (own)
        return {
          key,
          identity: {
            kind: 'own',
            agentId: own.id,
            name: own.name,
            handle: own.handle,
            owner: ownAgentOwner(own, ownerName),
            ...(own.state === 'revoked' ? { revoked: true as const } : {}),
          },
        }
      const delegated = await delegatedIdentity(
        services,
        roomId,
        did,
        (ownerDid) => ownerName(ownerDid) || memberName(ownerDid),
        calledName
      )
      if (delegated) return { key, identity: delegated }
      if (byAgent) return { key, identity: { kind: 'unverified', did, ...(calledName ? { calledName } : {}) } }
      return { key, identity: NONE }
    } catch {
      return { key, identity: NONE }
    }
  }, [services, roomId, did, byAgent, calledName, memberName])
  const { value } = useLoaded(load, { key: '', identity: NONE })
  // Keyed by everything asked: an answer for the author shown before is never read as this one's. Nothing is read
  // without services, so that is 'none' at once; with them, it is 'loading' until this read settles.
  if (!services) return NONE
  return value.key === asked ? value.identity : LOADING
}
