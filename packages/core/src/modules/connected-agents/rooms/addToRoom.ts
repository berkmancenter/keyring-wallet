/**
 * Adding an agent to a room (plan §3.6, step 7.13; backlog 3, fb-P1c).
 *
 * The access is persona-wide (Section A ruling 1, decided by Alberto 11-28): the add puts the context of the persona
 * the owner acts as in the room into the agent's `act`, so the agent can use every room the owner is in as that
 * persona. Each room the agent is added to is a row on its record and a room offer to it, which tells it to watch
 * that room. In order:
 *
 * 1. **Checks, no network:** the record is `active` (`notOffered`), the room is `open` (`tierNotSupported`: agents
 *    work only in open rooms), the agent is not in it (`alreadyInRoom`), the owner acts in it as the agent's
 *    `ownerPersonaDid` and no room on the record is under another persona (`otherPersona`, ruling 4/B9's interim), the
 *    community said yes (`communityNo`, `communityNotStated`; no `communityDid` is `communityNotStated`), and the
 *    phone knows the persona's context (`noPersonaContext`).
 * 2. **The kind, read back on every add (ruling 1, Rule B):** the entry's device, by its `deviceId`, must read back
 *    as an AI agent ({@link requireAiAgentKind}); anything else, absent or unreadable included, and an entry with no
 *    device registered, is `notAiAgent`: no intent, no VTA write, no grant, no offer. An entry whose keys are already
 *    listed with another key is `otherPersona` too.
 * 3. **The write:** the intent first ({@link RoomAddIntentStore}), then one `narrowOrWidenCapabilities` with only the
 *    members that change: `act` gains the persona's context, the capabilities stay `{ scope: listed }` and gain only
 *    `room-present` (never the role's own set, never `room-open`, Rule A), and the keys are listed as exactly the
 *    persona's signing key. A second room of the same persona writes nothing to the VTA.
 * 4. **The read-back:** `act` exactly the bound memories and the contexts the record allows with this one; the
 *    capabilities listed, exactly those held before plus `room-present`, with no `room-open`; the keys listed as
 *    exactly the persona's signing key. Anything else is `notApplied`, the intent is dropped, and Restore shows the
 *    drift.
 * 5. **The record:** one `update` adds the room row, the context and `room-present`; then the intent is removed.
 * 6. **The first room's grant:** a new VDC grant with `vdcScopeOf(record)` (now with `keyring.agent.room-present`),
 *    stored, then `sendVdcGrant`. A failure is `vdc`, with the room kept: `reissueDueGrants` re-issues a grant whose
 *    scope is not the record's, from the services' reconcile.
 * 7. **The offer:** `sendRoomOffer(buildRoomOffer(...))`, with the room's community label as its `roomName` when the
 *    add had one that is a name by the mention report's `names` rule (`isDrawableName`), unchanged (kept on the
 *    intent; room-offer 1.1, WO-67): `sent`, or `pending` (the control's intent resends it). A
 *    refused offer is spent (fb-P1b): it is recorded on the row as `offerRefused` and answered `offer: 'refused'`,
 *    its own outcome, never a retry.
 *
 * **Differs from the brief's `AddToRoomResult`:** `offer` can also be `'refused'`, so a refused offer has its own
 * line (the work order: "map it to its own line, never a retry").
 *
 * **The keys (WO-30, as #1174 describes):** the write carries `keys: [keyId]`, the persona's signing key as its VTA
 * names it (`signingKeyIdOf`: the persona record's `vtaKeyIds.signing`, e.g. `m/26'/2'/2'/1'`), #1174's
 * `AgentAccessChange.keys`, the WHOLE set of key ids wanted (never a delta), which `vtaPorts` passes to
 * `VtaClient.narrowOrWidenCapabilities`: one `acl/update` 0.3 with `keys: { scope: 'listed', keys: [...] }`, beside
 * the `act` widening and the capabilities. It is sent whenever the entry's keys are not already exactly that set, so
 * an entry paired with keys `none` gains them on its first room; a second room of the same persona sends no keys. The
 * read-back requires `keyScopeAllows(entry.keys, keyId)` AND an exact match (`keyScopeListsExactly`, a set compare:
 * the VTA reads a listed scope back sorted), so a listed set naming the key beside another, `all`, or a malformed
 * listed scope is `notApplied`. This replaces #1167's stop (a port that did not declare `writesListedKeys` answered
 * `notApplied` before any write): every `AgentAccessPort` writes the keys now. With ruling 7's interim (no community
 * states the setting) every real add is still refused at step 1.
 *
 * **Listed is not live (#1194):** an entry read back past its own `expiresAt` is `entryExpired` before the intent
 * (nothing written, no grant, no offer); the read-back and {@link settleRoomAdds} hold to the same rule.
 *
 * **One persona per agent (ruling 4/B9's interim):** the keys are written wholesale, so an add under a second persona
 * would replace the first persona's signing key with its own and cut the first persona's rooms off. Rooms are offered
 * only where the owner acts as `ownerPersonaDid`, so a second persona should not arise; the add makes it a refusal of
 * its own (`otherPersona`, the view's `notAddable`, never a retry) rather than a replacement.
 *
 * **Before the write**, the entry must hold exactly what the record allows (plus, at most, this persona's context):
 * an entry that has drifted is not widened (`notApplied`, nothing written).
 *
 * **Repair:** {@link settleRoomAdds}, called by `connectedAgentsServices`' reconcile, right after `reconcileAgents`.
 *
 * @module connected-agents/rooms/addToRoom
 */
import type { RoomReadLogRow } from './roomReadLog'
import type { RoomSummary } from '../../rooms/types'
import { keyScopeAllows, keyScopeListsExactly } from '../../trust-tasks/module/VtaClient'
import type { ActionRecords } from '../actions'
import { allowedBesideMemories, heldContexts } from '../actions'
import type { AccessEntry, AgentAccessPort } from '../carriage'
import { keyConfirmed } from '../chat/introduce'
import { type AgentControl, buildRoomOffer } from '../chat/control'
import type { RecordFeatures } from '../../rooms/types'
import {
  announcesRoomReadGrant,
  type OptOutWords,
  type RoomReadEnd,
  type RoomReadNoticeWords,
  type TurnOffOutcome,
  type TurnOnOutcome,
} from './roomReadSwitch'
import type { RoomAgentReadsCeiling } from './roomReads'
import { isDrawableName } from '../chat/mentionReport'
import { personaSigningKeyId, type SigningKeyIdOf } from '../driver'
import { entryLive } from '../entryRead'
import { AI_AGENT_KIND } from '../pairing'
import { belongsToOtherVta } from '../revoke'
import { roomContextsOf, statusOf } from '../status'
import type { AgentConnection, AgentRoom } from '../types'
import { buildVdcGrant, issueVdc, vdcScopeOf, vtaVdcSigner, type VdcProofVerifier, type VdcSignPort } from '../vdc'
import { type CommunityAgentsSetting, communityAgentsSetting } from './communitySetting'
import type { RoomAddIntent, RoomAddIntentStore } from './roomIntent'
import { offeredRoomIds, roomListHeld, type RoomListPorts, syncRoomList } from './roomList'

export type { CommunityAgentsSetting }

/** The room capability an agent is given (wire `room-present`, `vta-sdk/src/acl.rs:305`, VTI clone `97fda9813`). */
export const ROOM_PRESENT = 'room-present'

/**
 * Whether an entry's device reads back as an AI agent (ruling 1, Rule B): true only for that kind. An absent kind (no
 * device registered, or one the listing could not read) is false.
 */
export function requireAiAgentKind(match: { kind?: string }): boolean {
  return match.kind === AI_AGENT_KIND
}

export type AddToRoomFailure =
  | 'noRecord'
  | 'notOffered'
  | 'alreadyInRoom'
  | 'tierNotSupported'
  | 'communityNo'
  | 'communityNotStated'
  | 'otherPersona'
  | 'noPersonaContext'
  | 'notAiAgent'
  | 'notListed'
  | 'entryExpired'
  | 'refused'
  | 'unreachable'
  | 'notApplied'
  | 'vdc'

export type AddToRoomResult =
  | { ok: true; offer: 'sent' | 'pending' | 'refused' }
  | { ok: false; code: AddToRoomFailure }

export type RoomAddPorts = {
  clock: () => number
  access: AgentAccessPort
  connections: Pick<ActionRecords, 'get' | 'update'>
  vdcSign: VdcSignPort
  /** The persona's VTA keyId (`driver.ts`' {@link SigningKeyIdOf}); `personaSigningKeyId` when absent. */
  signingKeyIdOf?: SigningKeyIdOf
  intents: RoomAddIntentStore
  control: Pick<AgentControl, 'sendRoomOffer' | 'sendVdcGrant'>
  communitySetting(communityDid: string, roomId: string): Promise<CommunityAgentsSetting>
  personaContextOf(personaDid: string): Promise<string | undefined>
  /** The VTA `access` asks (the one linked now). A record with a `vtaDid` that differs is not asked about here. */
  vtaDid?: string
  /**
   * The room profile's `recordMembers` as this phone reads it (its VTA holds `roomOpen`), for the offer (room-offer
   * 1.2): the agent, with `room-present` only, is refused the profile read, so its name record and its writer's member
   * rule take the list from the offer. Undefined when the profile was not read, or could not be: the offer then carries
   * none, and the agent reads it itself. An empty list is sent as none. Absent: none is ever sent.
   */
  recordMembersOf?(roomId: string): Promise<readonly string[] | undefined>
  /**
   * Keep the agent entry's room list equal to the offered rooms (step R5a, `roomList.ts`): before step 5, the list with
   * this room, read back, so the offer goes only once the VTA holds the room. True only with `isRoomReadsEnabled()`;
   * absent, no list is written and the add is as before.
   */
  writeRoomList?: boolean
  /** With `writeRoomList`: keeps what the entry held for the labels (`roomList.ts` {@link RoomListPorts.remember}). */
  remember?: RoomListPorts['remember']
  /**
   * Room reads R5's offer notice (`roomReadSwitch.ts` {@link writeOfferNotice}): written once the room is on the
   * record, before the offer, which then carries its read-back time as `offerNoticeAt` (to an agent that announced
   * `roomReadGrant/1`). A notice not written does not stop the add: the start-up pass writes it. Present only with the
   * room reads switch on.
   */
  offerNotice?(record: AgentConnection, row: AgentRoom): Promise<{ key: string; at?: string } | undefined>
}

/**
 * The room as the add needs it: `name` is its label now, for the record's row (inert text), and `nameFrom` which label
 * it is. Only a `community` label is the room's name as the room shows it to its members, so only that one is offered
 * to the agent as `roomName` (room-offer 1.1, WO-67).
 */
export type RoomToAdd = Pick<RoomSummary, 'roomId' | 'tier' | 'host' | 'communityDid'> & {
  name?: string
  nameFrom?: RoomSummary['nameFrom']
  /**
   * The owner is an admin or a curator of the room (its verbs): where the room's community has not said whether agents
   * are allowed, such a member may add their agent (Alberto, 283.11). A community that says no still refuses, and a
   * room with no community stays refused.
   */
  curates?: boolean
}

/**
 * What `useAgentIdentity`'s `verified` reads (fb-P1f, plan §3.16 layer 2; backlog 6, DLG-P): an optional part of the
 * services' rooms port, which `connectedAgentsServices` gives. Absent, `useAgentIdentity` never answers `verified`.
 */
export interface MemberDelegationPort {
  /**
   * The author's `memberProfile` record body in this room, and whether the room's profile lists `delegation` in
   * `recordMembers` (`recordFeaturesIn(roomId).listed`). Undefined: no record was read.
   */
  memberDelegation?(
    roomId: string,
    authorDid: string
  ): Promise<{ profileBody: Record<string, unknown>; roomListsDelegation: boolean } | undefined>
  /**
   * Every author's `memberProfile` record body in this room, for the member list's Agents section (backlog 6, DLG-L),
   * and whether the room's profile lists `delegation`. Where it does not, no record is read and `profiles` is empty.
   * Undefined: nothing was read.
   */
  memberDelegations?(roomId: string): Promise<
    | {
        roomListsDelegation: boolean
        profiles: { authorDid: string; profileBody: Record<string, unknown> }[]
      }
    | undefined
  >
  /** Checks a credential's proof against its controller (the agent's `verifyDocumentProof`, as the chat's control). */
  verifyVdc?: VdcProofVerifier
  /**
   * The verified agent name a `did:webvh` author's DID document claims (§3.16 layer 3; `verifiedAgentName`: a name in
   * `alsoKnownAs` that resolves forward to the same DID), or undefined. A DID of another method is never resolved, and
   * nothing is fetched for it (backlog 6, DLG-N).
   */
  verifiedName?(did: string): Promise<string | undefined>
}

/** What the services give P1's room hooks (`connectedAgentsServices`' `rooms`; `rooms/hooks.ts`). */
export interface RoomAgentsPort extends MemberDelegationPort {
  /** {@link addAgentToRoom} over the services' ports; `unreachable`, with nothing written, while no chat is bound. */
  add(input: { agentId: string; room: RoomToAdd; actingAs: string }): Promise<AddToRoomResult>
  communitySetting(communityDid: string, roomId: string): Promise<CommunityAgentsSetting>
  personaContextOf(personaDid: string): Promise<string | undefined>
  /**
   * Room reads R5 (`roomReadSwitch.ts`): the owner's switch for one agent in one room. Present only with the room reads
   * switch on and a rooms service that writes records; `noticeText` is the screen's words in the owner's language.
   */
  reads?: () =>
    | {
        turnOn(input: {
          agentId: string
          roomId: string
          end: RoomReadEnd
          owner: string
          noticeText: (words: RoomReadNoticeWords) => string
        }): Promise<TurnOnOutcome>
        turnOff(input: {
          agentId: string
          roomId: string
          owner: string
          noticeText: (words: RoomReadNoticeWords) => string
        }): Promise<TurnOffOutcome>
        /** The room profile's listing, as the switch's availability reads it; undefined when it can't be read. */
        features(roomId: string): Promise<Pick<RecordFeatures, 'listed' | 'unresolved'> | undefined>
        /** The owner's answer to "Does anyone under 18 post in this room?", kept on this phone; undefined: not asked. */
        classRoom(roomId: string): Promise<'minors' | 'notMinors' | undefined>
        setClassRoom(roomId: string, answer: 'minors' | 'notMinors'): Promise<void>
        /** R6: the room record's members as read (its ceiling and class-room mark); absent where none can be read. */
        roomRecord?(roomId: string): Promise<Record<string, unknown> | undefined>
        /** R6: the room's governance sets its ceiling; absent where the room record cannot be written. */
        setCeiling?(roomId: string, ceiling: RoomAgentReadsCeiling): Promise<void>
        /** R6: whether the member's opt-out toggle is drawn in this room, and whether `memberDid` is opted out now. */
        optOut?(roomId: string, memberDid: string): Promise<{ show: boolean; on?: boolean }>
        /** R6: writes the member's choice and sends this phone's offers for the room again. */
        setOptOut?(input: {
          roomId: string
          exclude: boolean
          member: string
          words: OptOutWords
        }): Promise<{ ok: true; key: string } | { ok: false; code: 'notListed' | 'notWritten' }>
        /** R6 "Posts it was shown here": the posts `agentId` reported it was shown in `roomId`, newest first. No text. */
        readLog?(agentId: string, roomId: string): Promise<RoomReadLogRow[]>
      }
    | undefined
}

const iso = (ms: number) => new Date(ms).toISOString()
const fail = (code: AddToRoomFailure): AddToRoomResult => ({ ok: false, code })
const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === new Set(b).size && new Set(a).size === a.length && a.every((x) => b.includes(x))
/**
 * A room capability other than the wire's `room-present` (room-open among them, and the camelCase `roomPresent`,
 * which no VTA writes): never granted to an agent, and an entry holding one is not widened (ruling 1, Rule A). Read
 * by shape, so no code names room-open (the release gate's condition 3).
 */
const otherRoomCapability = (c: string) => c !== ROOM_PRESENT && /^room(?:-|[A-Z])/.test(c)

type Match = Awaited<ReturnType<AgentAccessPort['findAgentEntries']>>['matches'][number]

/**
 * The record's entry and the device it was found by: by the record's `deviceId` when it has one (the entry under
 * whatever key it swapped to), else by its key. `device` is undefined when the record names a device the listing does
 * not show, so the kind cannot be read from it.
 */
async function readEntry(
  access: AgentAccessPort,
  record: AgentConnection
): Promise<{ kind: 'listed'; match: Match; device?: Match } | { kind: 'notListed' } | { kind: 'partial' }> {
  const found = await access.findAgentEntries({
    ...(record.deviceId ? { deviceId: record.deviceId } : {}),
    subject: record.agentDid,
  })
  const device = record.deviceId ? found.matches.find((m) => m.deviceId === record.deviceId) : undefined
  const match = device ?? found.matches.find((m) => m.entry.subject === record.agentDid)
  if (match) return { kind: 'listed', match, ...(record.deviceId ? (device ? { device } : {}) : { device: match }) }
  return found.complete ? { kind: 'notListed' } : { kind: 'partial' }
}

/** The capabilities an entry lists, or undefined when its scope is anything but `listed` or `none`. */
function listedCapabilities(entry: AccessEntry): string[] | undefined {
  if (entry.capabilityScope?.stated === 'listed') return [...entry.capabilityScope.capabilities]
  if (entry.capabilityScope?.stated === 'none') return []
  return undefined
}

/**
 * Whether the entry's keys are listed as exactly `keyId` (the brief's add rules: "keys as listed with exactly that
 * persona's signing key"): #1174's {@link keyScopeAllows} lets the key through, and {@link keyScopeListsExactly} (a
 * set compare) says nothing else is listed beside it. `keyScopeAllows` alone would pass `all` and a list naming
 * another key too. The exact match is the binding check (it implies `keyScopeAllows`); the work order names both, and
 * `keyScopeAllows` keeps the VTA's own reading of the scope in the condition should the exact compare ever change.
 */
const keysListedAs = (entry: AccessEntry, keyId: string) =>
  keyScopeAllows(entry.keys, keyId) && keyScopeListsExactly(entry.keys, [keyId])

/** Whether the entry's keys are listed with a key id other than `keyId`. */
const listsAnotherKey = (entry: AccessEntry, keyId: string) =>
  entry.keys?.scope === 'listed' && (entry.keys.keys ?? []).some((k) => k !== keyId)

/**
 * Add the agent `agentId` to `room`, where the owner acts as `actingAs`. Each answer is a fact for the view to word;
 * see the module's steps.
 */
export async function addAgentToRoom(
  ports: RoomAddPorts,
  input: { agentId: string; room: RoomToAdd; actingAs: string }
): Promise<AddToRoomResult> {
  const { room, actingAs } = input
  // 1. The checks, no network.
  const record = await ports.connections.get(input.agentId)
  if (!record) return fail('noRecord')
  if (record.state !== 'active' || statusOf(record, ports.clock()) === 'expired') return fail('notOffered')
  // A record made through another VTA than the one asked is not asked about: nothing is read or written.
  if (belongsToOtherVta(record, ports.vtaDid)) return fail('notOffered')
  // Only an agent under the key its pairing confirmed: nothing is written, to the VTA or the record, for any other.
  if (!keyConfirmed(record)) return fail('notOffered')
  if (room.tier !== 'open' || !room.host) return fail('tierNotSupported')
  if ((record.rooms ?? []).some((r) => r.roomId === room.roomId)) return fail('alreadyInRoom')
  // One persona per agent (ruling 4/B9's interim). The add lists the keys wholesale (step 3), so an add under a second
  // persona would replace the first persona's key: an add under any persona but `ownerPersonaDid`, or onto a record
  // with a room under another persona, is `otherPersona`, before any write, and never retried.
  if (actingAs !== record.ownerPersonaDid) return fail('otherPersona')
  if ((record.rooms ?? []).some((r) => r.personaDid !== actingAs)) return fail('otherPersona')
  if (!room.communityDid) return fail('communityNotStated')
  let setting: CommunityAgentsSetting
  let personaContext: string | undefined
  try {
    setting = communityAgentsSetting(await ports.communitySetting(room.communityDid, room.roomId))
    if (setting === 'notAllowed') return fail('communityNo')
    if (setting !== 'allowed' && !(setting === 'notStated' && room.curates === true)) return fail('communityNotStated')
    personaContext = await ports.personaContextOf(actingAs)
  } catch {
    return fail('unreachable')
  }
  // A persona whose context the phone does not know cannot key the access to it.
  if (!personaContext) return fail('noPersonaContext')
  // The persona's signing key as the VTA names it (its keyId, never a DID fragment assumed here): `rooms/keys/present`
  // signs only with a key the agent's entry lists exactly (VTI 3a1abb27, keys/gates.rs `require_key_in_caller_scope`).
  let keyId: string
  try {
    keyId = await (ports.signingKeyIdOf ?? personaSigningKeyId)(actingAs)
  } catch {
    return fail('unreachable')
  }

  // 2. The kind, read back from the entry's device on every add (Rule B).
  let read: Awaited<ReturnType<typeof readEntry>>
  try {
    read = await readEntry(ports.access, record)
  } catch {
    return fail('unreachable')
  }
  if (read.kind === 'partial') return fail('unreachable')
  if (read.kind === 'notListed') return fail('notListed')
  // Listed is not live (`entryLive`, #1194): at VTA 0.87.2 an entry past its own expiry stays listed, and is no
  // connection to widen. Nothing is written, no intent, no grant, no offer.
  if (!entryLive(read.match.entry, ports.clock())) return fail('entryExpired')
  if (!requireAiAgentKind(read.device ?? {})) return fail('notAiAgent')
  const entry = read.match.entry
  // The same rule on the entry: keys already listed with another key (another persona's) are not replaced by this one.
  if (listsAnotherKey(entry, keyId)) return fail('otherPersona')
  const capsBefore = listedCapabilities(entry)
  // An entry not stated as listed (the role's own set), or already holding room-open, cannot be kept `listed` and
  // without room-open by appending: nothing is written, and Restore shows the drift.
  if (!capsBefore || capsBefore.some(otherRoomCapability)) return fail('notApplied')
  // What `act` must hold after the add: the bound memories and every context the record allows, with this one.
  const bound = record.memoryContexts.filter((c) => !record.pendingContexts.includes(c))
  const expectedAct = [
    ...new Set([...bound, ...allowedBesideMemories(record, [...roomContextsOf(record), personaContext])]),
  ]
  const held = heldContexts(entry)
  // An entry that has drifted already (a context the record does not allow, or a bound memory lost) is not widened:
  // nothing is written, and Restore shows the drift.
  if (!sameSet([...new Set([...held, personaContext])], expectedAct)) return fail('notApplied')
  // The keys are written, as the whole set, unless the entry lists exactly the persona's signing key already.
  const keysNeeded = !keysListedAs(entry, keyId)

  // 3. The intent, then the write: only the members that change.
  const row: RoomAddIntent['room'] = {
    roomId: room.roomId,
    hostDid: room.host,
    ...(room.communityDid ? { communityDid: room.communityDid } : {}),
    name: room.name ?? '',
    tier: 'open',
    personaDid: actingAs,
    personaContext,
  }
  const intent: RoomAddIntent = {
    agentId: record.id,
    roomId: room.roomId,
    personaContext,
    at: iso(ports.clock()),
    room: row,
    ...(room.nameFrom === 'community' && isDrawableName(room.name) ? { roomName: room.name } : {}),
  }
  await ports.intents.put(intent)
  const change: Parameters<AgentAccessPort['narrowOrWidenCapabilities']>[0] = {
    subject: entry.subject,
    ...(held.includes(personaContext) ? {} : { act: { from: held, to: [...held, personaContext] } }),
    ...(capsBefore.includes(ROOM_PRESENT) ? {} : { capabilities: [...capsBefore, ROOM_PRESENT] }),
    ...(keysNeeded ? { keys: [keyId] } : {}),
  }
  if (change.act || change.capabilities || change.keys) {
    try {
      await ports.access.narrowOrWidenCapabilities(change)
    } catch (error) {
      if (error instanceof Error && error.name === 'VtiRefusal') {
        await ports.intents.remove(record.id, room.roomId)
        return fail('refused')
      }
      // The write may have landed: the intent stays for `settleRoomAdds` to settle from the entry.
      return fail('unreachable')
    }
  }

  // 4. The read-back: exactly what the add should leave, never containment.
  let after: Awaited<ReturnType<typeof readEntry>>
  try {
    after = await readEntry(ports.access, record)
  } catch {
    return fail('unreachable')
  }
  if (after.kind === 'partial') return fail('unreachable')
  const applied =
    after.kind === 'listed' &&
    entryLive(after.match.entry, ports.clock()) &&
    sameSet(heldContexts(after.match.entry), expectedAct) &&
    after.match.entry.capabilityScope?.stated === 'listed' &&
    sameSet(after.match.entry.capabilityScope.capabilities, [...new Set([...capsBefore, ROOM_PRESENT])]) &&
    !after.match.entry.capabilityScope.capabilities.some(otherRoomCapability) &&
    keysListedAs(after.match.entry, keyId)
  if (!applied) {
    await ports.intents.remove(record.id, room.roomId)
    return fail('notApplied')
  }

  // 5 to 7.
  return recordRoom(ports, intent)
}

/**
 * Steps 5 to 7, from an intent whose entry shows the room's access: the row on the record (then the intent removed),
 * the first room's new grant, the offer.
 */
async function recordRoom(ports: RoomAddPorts, intent: RoomAddIntent): Promise<AddToRoomResult> {
  // R5a: the room list first, read back, then the record and the offer. A list the VTA refused, or that does not read
  // back, stops the offer with nothing recorded, and the owner can add again; one the VTA did not answer keeps the intent
  // for `settleRoomAdds`, as a write that may have landed does in step 3.
  if (ports.writeRoomList) {
    const current = await ports.connections.get(intent.agentId)
    if (!current) {
      await ports.intents.remove(intent.agentId, intent.roomId)
      return fail('noRecord')
    }
    const list = await syncRoomList(ports, current, [...offeredRoomIds(current), intent.roomId])
    if (!roomListHeld(list)) {
      if (list === 'unreachable') return fail('unreachable')
      await ports.intents.remove(intent.agentId, intent.roomId)
      return fail(list === 'refused' ? 'refused' : 'notApplied')
    }
  }
  const addedAt = iso(ports.clock())
  let first = false
  const updated = await ports.connections.update(intent.agentId, (r) => {
    const rooms = r.rooms ?? []
    // A revoke that started meanwhile wins: no room is recorded on a record no longer active.
    if (r.state !== 'active' || rooms.some((x) => x.roomId === intent.roomId)) return r
    first = rooms.length === 0
    return {
      ...r,
      rooms: [...rooms, { ...intent.room, addedAt }],
      contexts: r.contexts.includes(intent.personaContext) ? r.contexts : [...r.contexts, intent.personaContext],
      capabilities: r.capabilities.includes(ROOM_PRESENT) ? r.capabilities : [...r.capabilities, ROOM_PRESENT],
    }
  })
  await ports.intents.remove(intent.agentId, intent.roomId)
  if (!updated) return fail('noRecord')
  if (updated.state !== 'active' || !(updated.rooms ?? []).some((x) => x.roomId === intent.roomId))
    return fail('notOffered')

  // 6. The first room's grant: its scope now names room-present.
  let vdcFailed = false
  // A grant names the agent's key: none is issued for a key its pairing did not confirm (`vdc`, repaired by the
  // reconcile's re-issue once the key is confirmed again).
  if (first && !keyConfirmed(updated)) vdcFailed = true
  else if (first) {
    try {
      const keyId = await (ports.signingKeyIdOf ?? personaSigningKeyId)(updated.ownerPersonaDid)
      const unsigned = buildVdcGrant({
        personaDid: updated.ownerPersonaDid,
        agentDid: updated.agentDid,
        scope: vdcScopeOf(updated),
        now: ports.clock(),
        ...(updated.grantType === 'temporary' && updated.expiresAt ? { entryExpiresAt: updated.expiresAt } : {}),
      })
      const grant = (await issueVdc(unsigned, vtaVdcSigner(ports.vdcSign, keyId))) as unknown as Record<string, unknown>
      const stored = await ports.connections.update(intent.agentId, (r) =>
        r.state === 'active' ? { ...r, vdcGrant: grant } : r
      )
      // Stored, the grant's delivery is the control's: an unreachable send is resent by its repair, and a refused one is
      // spent there (fb-P1b), which no re-issue would change, so neither is `vdc`.
      if (stored?.vdcGrant !== grant) vdcFailed = true
      else await ports.control.sendVdcGrant(intent.agentId)
    } catch {
      vdcFailed = true
    }
  }

  // R5: the offer notice to the room, read back, before the offer that carries its time.
  let offerNoticeAt: string | undefined
  const row = (updated.rooms ?? []).find((x) => x.roomId === intent.roomId)
  const notice = row && ports.offerNotice ? await ports.offerNotice(updated, row).catch(() => undefined) : undefined
  if (notice) {
    await ports.connections.update(intent.agentId, (r) => ({
      ...r,
      rooms: (r.rooms ?? []).map(
        (x): AgentRoom =>
          x.roomId === intent.roomId
            ? { ...x, offerNoticeKey: notice.key, ...(notice.at ? { offerNoticeAt: notice.at } : {}) }
            : x
      ),
    }))
    if (notice.at && announcesRoomReadGrant(updated)) offerNoticeAt = notice.at
  }

  // 7. The offer. A refusal is spent: recorded on the row, never sent again. It is answered before a `vdc` failure,
  // which the reconcile repairs on its own, so the refusal's line is not lost.
  let offer: 'sent' | 'pending' | 'refused'
  // What the room's profile lists, for the agent (room-offer 1.2). A read that fails sends none: never a guess. An empty
  // list sends none too: a profile that lists members lists at least one (`recordMembers` has `minItems: 1`), so an
  // empty read carries nothing, and the offer then leaves the agent to read the profile itself.
  const read = await ports.recordMembersOf?.(intent.roomId).catch(() => undefined)
  const recordMembers = read?.length ? read : undefined
  try {
    const offered = buildRoomOffer(updated, {
      roomId: intent.roomId,
      hostDid: intent.room.hostDid,
      tier: intent.room.tier,
      name: intent.roomName,
      recordMembers,
    })
    const sent = await ports.control.sendRoomOffer(
      intent.agentId,
      offerNoticeAt ? { ...offered, offerNoticeAt } : offered
    )
    // Skipped (the record gone or not active since): nothing was or will be sent.
    if (sent.result === 'noRecord' || sent.result === 'notActive' || sent.result === 'noGrant')
      return fail('notOffered')
    offer =
      sent.result === 'sent'
        ? 'sent'
        : sent.result === 'refused' || sent.result === 'closedMediator'
          ? 'refused'
          : 'pending'
  } catch {
    // The control's intent, if it was written, is resent by its repair.
    offer = 'pending'
  }
  if (offer === 'refused') {
    await ports.connections.update(intent.agentId, (r) => ({
      ...r,
      rooms: (r.rooms ?? []).map((x): AgentRoom => (x.roomId === intent.roomId ? { ...x, offerRefused: true } : x)),
    }))
    return { ok: true, offer }
  }
  if (vdcFailed) return fail('vdc')
  return { ok: true, offer }
}

/**
 * The repair for an add a crash cut short (fb-P1c): for each intent, the entry is read; when it holds the persona's
 * context and `room-present`, with no `room-open` and its keys listed as the persona's signing key, steps 5 to 7 run;
 * otherwise the intent is dropped. An entry that cannot be read keeps the intent for the next run. An intent younger
 * than {@link ROOM_ADD_SETTLE_AFTER_MS} is left alone: its add may still be writing. One intent failing does not stop
 * the rest. Its caller is `connectedAgentsServices`' reconcile, as its own step right after `reconcileAgents`.
 */
export async function settleRoomAdds(ports: RoomAddPorts): Promise<{ settled: string[]; dropped: string[] }> {
  const outcome = { settled: [] as string[], dropped: [] as string[] }
  for (const intent of await ports.intents.list()) {
    if (ports.clock() - Date.parse(intent.at) < ROOM_ADD_SETTLE_AFTER_MS) continue
    try {
      await settleOne(ports, intent, outcome)
    } catch {
      // Kept for the next reconcile.
    }
  }
  return outcome
}

/** An add's intent is settled only once it is this old: longer than any add's own write and read-back. */
export const ROOM_ADD_SETTLE_AFTER_MS = 2 * 60 * 1000

async function settleOne(
  ports: RoomAddPorts,
  intent: RoomAddIntent,
  outcome: { settled: string[]; dropped: string[] }
): Promise<void> {
  const label = `${intent.agentId}|${intent.roomId}`
  const record = await ports.connections.get(intent.agentId)
  if (!record || record.state !== 'active') {
    await ports.intents.remove(intent.agentId, intent.roomId)
    outcome.dropped.push(label)
    return
  }
  // A record made through another VTA than the one asked is not asked about: the intent stays as it is.
  if (belongsToOtherVta(record, ports.vtaDid)) return
  // A throw (the VTA not answering) keeps the intent: `settleRoomAdds` catches it.
  const read = await readEntry(ports.access, record)
  if (read.kind === 'partial') return
  const keyId = await (ports.signingKeyIdOf ?? personaSigningKeyId)(intent.room.personaDid)
  const entry = read.kind === 'listed' ? read.match.entry : undefined
  const widened =
    entry !== undefined &&
    // An entry past its own expiry is no connection to record a room on (`entryLive`): the intent is dropped.
    entryLive(entry, ports.clock()) &&
    heldContexts(entry).includes(intent.personaContext) &&
    entry.capabilityScope?.stated === 'listed' &&
    entry.capabilityScope.capabilities.includes(ROOM_PRESENT) &&
    !entry.capabilityScope.capabilities.some(otherRoomCapability) &&
    keysListedAs(entry, keyId)
  if (!widened) {
    await ports.intents.remove(intent.agentId, intent.roomId)
    outcome.dropped.push(label)
    return
  }
  await recordRoom(ports, intent)
  outcome.settled.push(label)
}
