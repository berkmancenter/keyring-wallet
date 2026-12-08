/**
 * The agent chat's control messages and the VDC acceptance (plan §3.4, §3.9, §7.9; backlog 2, fb-C3).
 *
 * The six control types of the vectors (`connected-agents/vectors/control-messages.json`, version 1), and the mention
 * report of its own vector (`vectors/mention-report.json`, backlog 3 B2), each signed and checked as an envelope
 * (`./envelope.ts`, fb-C2) and carried by the chat carrier (`./carrier.ts`, fb-C1):
 *
 * | Type | Direction | What Keyring does |
 * |---|---|---|
 * | `keyring/agent/settings/1.0` | to the agent | {@link AgentControl.sendSettings}, on a change of `answersOthers` or the memories; intent first; newest wins |
 * | `keyring/agent/room-offer/1.2` | to the agent | {@link AgentControl.sendRoomOffer}, from a room add (P1, fb-P1c); 1.1 adds the optional `roomName` (WO-67), 1.2 the optional `recordMembers` |
 * | `keyring/agent/revoked/1.0` | to the agent | {@link AgentControl.tellAgent}, `revokeAgentConnection`'s `tellAgent`; intent first |
 * | `keyring/agent/vdc-grant/1.0` | to the agent | {@link AgentControl.sendVdcGrant}, the stored `vdcGrant`; intent first |
 * | `keyring/agent/vdc-acceptance/1.0` | from the agent | checked with `verifyVdcPair`; on `ok` stored as `vdcAcceptance` |
 * | `keyring/agent/heartbeat/1.0`, `/1.1` | from the agent | records `lastHeartbeatAt`; 1.1's `host` is stored, cleaned, as `hostClaim` |
 * | `keyring/agent/mention-report/1.0` | from the agent | `parseMentionReport`; on `ok` to `onMentionReport` |
 * | `keyring/agent/suggest-note/1.0` | from the agent | `parseSuggestNote`; on `ok` to `onSuggestNote` (plugin #110) |
 * | `keyring/agent/hcp-binding/1.0` | from the agent | `readHcpBinding`; on `ok` stored as the record's `hcpBinding` (plugin #98) |
 * | `keyring/agent/room-read-report/1.0` | from the agent | room reads switch on only: `parseRoomReadReport`; on `ok` kept in `roomReads` (R6) |
 * | `keyring/chat/1.0`, Keyring's own line | to the agent | {@link AgentControl.sendCredentialRemoved} (7.23 K23-d); intent first |
 *
 * **On the wire.** One DIDComm v2 plaintext per envelope: its `type` is the envelope's `type`, its `id` the envelope's
 * `id` (so a resend keeps both), and its `body` the signed envelope itself. The receiver checks the envelope, never
 * the DIDComm members around it (decided here; the plugin reads the same, recorded in the PR).
 *
 * **Intent before the send.** The revoked message and the grant cannot be taken back, so each is written as an intent
 * record (one per agent and type, in keyed records) before it is signed and handed to the carrier, and marked sent
 * after the carrier answers `sent`. A crash between the two leaves an intent not marked sent, which
 * {@link AgentControl.resendPending} sends again with the same envelope `id`; a copy the agent already had is
 * `repeated` there and does nothing. A re-issued grant is a new document with a new `id`; a resend of one grant keeps
 * its `id`. The room offer (fb-P1b) and the settings (fb-P1e) have an intent too: an offer for room A is never replaced
 * by one for room B, and an Off may have no next to replace it.
 *
 * **Newest wins.** For the two state types the receiver refuses a document not newer than the last it applied, and an
 * envelope's `issuedAt` is in whole seconds. So two settings sent within one second would make the second
 * `olderState`: each state send is stamped at least one second after the last of its type sent to that agent.
 *
 * **Receiving.** {@link AgentControl.start} listens on the carrier. Each inbound message's `body` goes through
 * `receiveEnvelope` with the record's `chatDid` as receiver and its `agentDid` as issuer, so its id is recorded before
 * anything acts. An act that throws releases the id and the carrier withholds the acknowledgement, leaving the message
 * at the mediator for the next drain; a refusal returns and keeps it spent.
 *
 * - **The acceptance** (step 7.9, the release gate's condition): `verifyVdcPair({ grant, acceptance, ownerPersonaDid,
 *   agentDid, entryExpiresAt, verify })` against the stored grant. On `ok` the acceptance is stored with
 *   `store.update`, only while the record still holds that same grant. **Decided in the brief:** a refused acceptance is
 *   recorded as its reason ({@link AgentControl.lastAcceptanceRefusal}) and leaves the record as it was.
 * - **Liveness:** a heartbeat records `lastHeartbeatAt`; a chat reply, and an acceptance that is stored, record
 *   `lastReplyAt` (a refused acceptance writes nothing on the record). Each is the document's `issuedAt`, never later than the receiver's now and never
 *   moved back, so a heartbeat drained late from the mediator's queue does not read as fresh. {@link connectionState}
 *   is `notConnected` when neither came within 20 minutes (the plugin beats every 10).
 * - **The mention report** (backlog 3 B2 = (a); `./mentionReport.ts`): its payload is read by `parseMentionReport`. A
 *   refused one is a `mentionReportRefused` receipt, spent like a refused acceptance: nothing is handed on, stored or
 *   drawn, and the record is left as it was. A report read `ok` goes to the listeners of
 *   {@link AgentControl.onMentionReport} (the chat service, which keeps it) and counts as a reply. With none listening
 *   it throws, so it stays queued, as chat does. It is never handed to the chat listeners: it is not a chat event.
 * - **The suggested note** (plugin #110, `./suggestNote.ts`): read by `parseSuggestNote` and handled as the mention
 *   report is: refused, a `suggestNoteRefused` receipt and nothing else; read `ok`, to the listeners of
 *   {@link AgentControl.onSuggestNote} (the chat service, which keeps it as a card), and it counts as a reply. Nothing
 *   is written to the profile here: only the person's "Add" on the card does that.
 * - **Chat** (`keyring/chat/1.0`) is handed to the listeners of {@link AgentControl.onChat} (fb-C4's hook). With none
 *   listening it throws, so the message stays queued, as the carrier does with no handler.
 * - **The HCP binding** (plan §11 Q11; plugin #98, `./hcpBinding.ts`): read by `readHcpBinding` against the envelope's
 *   issuer (the record's `agentDid`, already checked as the envelope's signer), its `issuedAt`, and the record's VTA,
 *   with the HCP key's proof verified as that key. Read `ok`, it is stored on the record as `hcpBinding` (the HCP
 *   `did:key` and when it was bound), with `store.update`, only while the record is `active` under that same key and
 *   VTA; a newer binding replaces it, an older one never does. A refused one is an `hcpBindingRefused` receipt and
 *   writes nothing. The AI agents list joins it with the HCP connection of that client (`../linked/rows.ts`).
 * - A type Keyring only sends (settings, room offer, revoked, grant) arriving here is `notForKeyring`, and nothing acts.
 *
 * `lastHeartbeatAt` and `lastReplyAt` are written onto the agent's record beside §3.11's members ({@link ChatLiveness});
 * `types.ts` is not this part's to edit, so they are declared here, and every other writer spreads the record and keeps
 * them.
 *
 * **Who calls it (not wired here; fb-C3 writes no existing file).** One `AgentControl` per app, built beside the
 * carrier and started with the connected-agents services (fb-W1's `ConnectedAgentsRoot` / `connectedAgentsServices`),
 * stopped with them:
 * - `tellAgent` is `useRevokeDeps()`'s `tellAgent` (fb-W1's hook, in `ConnectedAgentsProvider.tsx`);
 * - `sendVdcGrant(id)` must run after the driver stores a connection's grant (`driver.ts`) and after each re-issue
 *   (`reissueDueGrants`, `vdcReissue.ts`, for every id in its `reissued`);
 * - `sendSettings(id)` after each change of `answersOthers` (`setAnswersOthers`, fb-P1e) and on an app-language change
 *   (`useSettingsLocale`);
 * - `resendPending()`, the repair: `services.reconcile`, as its own step, after `reconcileAgents` (fb-P1e);
 * - `sendRoomOffer`: `addAgentToRoom` (fb-P1c); its intents are resent by `resendPending` like the others.
 * - `sendCredentialRemoved`: the credential reconcile (`credentials/reconcile.ts`, 7.23 K23-d), through
 *   `services.reconcile`; its intents are resent by `resendPending` like the others.
 *
 * @module connected-agents/chat/control
 */
import type { Agent } from '@credo-ts/core'
import { taskDigestMultibase } from '@bifold/trust-tasks'

import { CHAT_PROFILE } from '../../chat/chatEvent'
import { getChatEventRepository } from '../../chat/ChatModule'
import { newEventId } from '../../chat/eventId'
import { ChatEventRecord } from '../../chat/records/ChatEventRecord'
import { verifyDocumentProof } from '../../trust-tasks/documentProof'
import { deleteKeyed, getKeyed, listKeyed, putKeyed, withKeyLock } from '../../trust-tasks/module/keyedRecords'
import { isAgentRoomsEnabled } from '../agentRoomsFlag'
import { isAgentMemoryId, isOwnMemory } from '../memories'
import type { AgentConnectionStore } from '../store'
import type { AgentConnection } from '../types'
import { type VdcProblem, type VdcProofVerifier, verifyVdcPair } from '../vdc'
import { readHostClaim } from '../hostClaim'
import { isRoomReadsEnabled } from '../roomReadsFlag'
import type { RoomReadGrant } from '../rooms/readGrant'
import { parseRoomReadReport, type RoomReadLogStore, type RoomReadReportRefusal } from '../rooms/roomReadLog'
import { agentLabel } from './agentLabel'
import { readCapabilities } from './capabilities'
import type { AgentChatCarrier, AgentChatInbound, CarrierResult } from './carrier'
import { agentChatConnectionId, type ChatIdentityKms, ensureChatIdentity } from './chatIdentity'
import { isDrawableName, type MentionReport, type MentionReportRefusal, parseMentionReport } from './mentionReport'
import { parseSuggestNote, type SuggestedNote, type SuggestNoteRefusal } from './suggestNote'
import { type HcpBindingRefusal, readHcpBinding } from './hcpBinding'
import {
  buildEnvelope,
  ENVELOPE_TYPE,
  envelopeBaseType,
  type EnvelopeRefusal,
  type EnvelopeType,
  newEnvelopeId,
  receiveEnvelope,
  type SignedEnvelope,
  signEnvelope,
  type UnsignedEnvelope,
} from './envelope'
import { errorName } from './errorName'
import {
  confirmedKey,
  introduce,
  type IntroduceInput,
  type IntroduceResult,
  introductionSent,
  keyConfirmed,
} from './introduce'
import type { SeenIdStore } from './seenIds'
import { isSettingsLocale, type SettingsLocale } from './settingsLocale'

export const LOG_PREFIX = '[ConnectedAgents:ChatControl]'

/** "Not connected right now" after this long with neither a heartbeat nor a reply (the plugin beats every 10 min). */
export const LIVENESS_WINDOW_MS = 20 * 60 * 1000

/** How far apart two state documents of one type to one agent are stamped: the envelope's `issuedAt` resolution. */
const STATE_STEP_MS = 1000

const RECORD_TYPE = 'keyring/agent-control'
const INTENT = 'intent'
const LAST_SENT = 'last-sent'
const ACCEPTANCE_REFUSAL = 'acceptance-refusal'

/**
 * The acceptance's type, spelled out: the release gate (`__tests__/releaseGate.test.ts`) counts step 7.9 as wired only
 * in a file whose code (not its comments) names this type and calls `verifyVdcPair`. A test holds it equal to
 * `ENVELOPE_TYPE.vdcAcceptance`.
 */
export const VDC_ACCEPTANCE_TYPE = 'keyring/agent/vdc-acceptance/1.0'

export { isSettingsLocale, SETTINGS_LOCALES, type SettingsLocale, settingsLocaleOf } from './settingsLocale'

/**
 * The tag a chat event Keyring itself sent carries (7.23 ruling 5's interim, frame 47); its value is the line's kind.
 * `messageRows.ts` reads it (`isKeyringLine`), so the line is drawn as Keyring's, not as the owner's bubble.
 */
export const KEYRING_LINE_TAG = 'agentKeyringLine'
export type KeyringLineKind = 'credentialRemoved'

/**
 * Whether a chat event is a line Keyring sent itself ({@link AgentControl.sendCredentialRemoved}, tagged
 * {@link KEYRING_LINE_TAG}): drawn with the Keyring mark, never as the owner's bubble (7.23 U23-c). Here, beside the tag,
 * so `messageRows.ts` and `useAgentChat.ts` read one definition: each imports this file, and `messageRows.ts` imports
 * `useAgentChat.ts`, so the hook importing it back would make a cycle.
 */
export function isKeyringLine(event: Pick<ChatEventRecord, 'role' | 'getTag'>): boolean {
  return event.role === 'sent' && typeof event.getTag(KEYRING_LINE_TAG) === 'string'
}

/** The intent's own part for a credential-removed line: one per memory item, so two removals never replace each other. */
const CREDENTIAL_REMOVED = 'credential-removed'

/** Where Keyring's own lines are kept on the phone: the chat module's events (`ChatEventRepository`), a fake in tests. */
export interface KeyringLineEvents {
  list(connectionId: string): Promise<ChatEventRecord[]>
  save(record: ChatEventRecord): Promise<void>
}

/** The base type (without its version) of each control type, as `envelopeBaseType` gives it. */
const BASE = {
  chat: envelopeBaseType(ENVELOPE_TYPE.chat),
  settings: envelopeBaseType(ENVELOPE_TYPE.settings),
  roomOffer: envelopeBaseType(ENVELOPE_TYPE.roomOffer),
  revoked: envelopeBaseType(ENVELOPE_TYPE.revoked),
  vdcGrant: envelopeBaseType(ENVELOPE_TYPE.vdcGrant),
  vdcAcceptance: envelopeBaseType(VDC_ACCEPTANCE_TYPE),
  heartbeat: envelopeBaseType(ENVELOPE_TYPE.heartbeat),
  mentionReport: envelopeBaseType(ENVELOPE_TYPE.mentionReport),
  suggestNote: envelopeBaseType(ENVELOPE_TYPE.suggestNote),
  hcpBinding: envelopeBaseType(ENVELOPE_TYPE.hcpBinding),
  roomReadReport: envelopeBaseType(ENVELOPE_TYPE.roomReadReport),
} as const

/**
 * The settings' `memories` (1.0, an optional member; the plugin's recall): the memories the record holds, its own and
 * any granted later, in the record's order. The plugin recalls from a context only when it is both here and in the
 * VTA's answer of what the agent may read, so a context that is not a memory is never listed, whatever the record or
 * the entry holds: not the persona context or its children, nor the VTA's default, and never a room's persona
 * context by name, since a persona's context can be whatever context the VTA lists first (`VtaClient`).
 */
export const settingsMemories = (record: Pick<AgentConnection, 'memoryContexts' | 'rooms'>): string[] => {
  const roomPersonas = new Set((record.rooms ?? []).map((r) => r.personaContext))
  return record.memoryContexts.filter((c) => isAgentMemoryId(c) && !roomPersonas.has(c))
}

/** What the chat adds to an agent's record (§3.11 has `lastSeenAt`; the brief names these two). ISO instants. */
export type ChatLiveness = {
  /** The `issuedAt` of the newest heartbeat accepted, capped at its receipt. */
  lastHeartbeatAt?: string
  /** The `issuedAt` of the newest other document accepted from the agent (a chat reply, the acceptance), capped. */
  lastReplyAt?: string
}

export type LiveAgentConnection = AgentConnection & ChatLiveness

/** Whether the agent has been heard from lately: §6's "Not connected right now" is `notConnected`. */
export type ChatConnectionState = 'connected' | 'notConnected'

/**
 * `connected` when a heartbeat or a reply came within the last 20 minutes at `now`, else `notConnected` (also when
 * neither ever came). A time ahead of `now` counts as now.
 */
export function connectionState(record: LiveAgentConnection, now: number | Date): ChatConnectionState {
  const at = typeof now === 'number' ? now : now.getTime()
  const heard = Math.max(instant(record.lastHeartbeatAt), instant(record.lastReplyAt))
  return heard !== -Infinity && at - Math.min(heard, at) <= LIVENESS_WINDOW_MS ? 'connected' : 'notConnected'
}

const instant = (iso: string | undefined): number => {
  const ms = iso === undefined ? NaN : Date.parse(iso)
  return Number.isFinite(ms) ? ms : -Infinity
}

/** What this part needs of the carrier: {@link AgentChatCarrier} in the app, a fake in tests. */
export type ControlCarrier = Pick<AgentChatCarrier, 'send' | 'onMessage'>

export interface AgentControlDeps {
  /** Signs as `chatDid` and resolves the agent's `did:key`. */
  agent: Agent
  store: AgentConnectionStore
  kms: ChatIdentityKms
  carrier: ControlCarrier
  /** Keyring's seen ids and applied state, as receiver (`KeyedSeenIdStore` in the app). */
  seen: SeenIdStore
  /** The VDC proofs' check. Default: `verifyDocumentProof` for `assertionMethod` by the expected controller. */
  verifyVdc?: VdcProofVerifier
  now?: () => number
  /** Where Keyring's own chat lines are kept. Default: the chat module's repository on `agent`. */
  lines?: KeyringLineEvents
  /** Room reads R6: where the agent's room read reports are kept (`KeyedRoomReadLogStore` in the app). */
  roomReads?: RoomReadLogStore
}

/** A send's outcome: the carrier's result, and the envelope id it carried. */
export type ControlSendResult = CarrierResult & { envelopeId: string }

/**
 * Why a send was not attempted: no record, (for the grant) no grant stored or the agent not `active`, or the agent's
 * key not confirmed (`notConfirmed`: {@link confirmedKey}; an intent stays, and goes once the key is confirmed again).
 * `notPairingKey`: the revoke notice of an agent no longer under the key its pairing confirmed; never sent, and its
 * intent is dropped.
 */
export type ControlSendSkipped =
  | { result: 'noRecord' }
  | { result: 'noGrant' }
  | { result: 'notActive' }
  | { result: 'notConfirmed' }
  | { result: 'notPairingKey' }

/** A room offer's members (the vectors' `room-offer`, at 1.1): P1 rooms. */
export type RoomOffer = {
  roomId: string
  hostDid: string
  tier: string
  handleToMention?: string
  contexts?: string[]
  /**
   * 1.1: the room's name as the room shows it to its members, for the plugin's mention report (RM4b). Absent when
   * Keyring does not know it; never an empty string (see {@link buildRoomOffer}).
   */
  roomName?: string
  /**
   * 1.2: the room profile's `recordMembers` as this phone read it (the owner's VTA holds `roomOpen`; the agent, with
   * `room-present` only, is refused the profile read). The plugin's name record and its writer's member rule use it
   * instead of reading the profile. Absent when this phone could not read the profile: the agent then reads it itself.
   */
  recordMembers?: string[]
  /**
   * 1.4 (room reads, `rooms/roomReadSwitch.ts`): the owner's grant to read recent posts here. Sent only with
   * `recentPosts: true`, only with the room reads switch on and only to an agent that announced `roomReadGrant/1`.
   */
  readGrant?: RoomReadGrant
  recentPosts?: true
  /** 1.4: the DIDs of the members who opted out of agents' context in this room (R6). */
  optedOut?: string[]
  /**
   * 1.4: the host `createdAt` of the room's offer notice (kind `agentOffered`, section 5.4), the start of the agent's
   * private-chat search of the room (plugin #145 `offerNoticeAt`). Sent only to an agent that announced
   * `roomReadGrant/1`, as every 1.4 member is.
   */
  offerNoticeAt?: string
}

/** Whether an offer carries a 1.4 member: it is then sent as `room-offer/1.4`, else at 1.2 as before. */
export const isRoomOffer14 = (offer: RoomOffer): boolean =>
  offer.readGrant !== undefined ||
  offer.recentPosts !== undefined ||
  offer.optedOut !== undefined ||
  offer.offerNoticeAt !== undefined

/** Why an acceptance was refused: `verifyVdcPair`'s reason, or the record's state. */
export type AcceptanceRefusalReason =
  | VdcProblem
  /** The record holds no grant to accept. */
  | 'noGrant'
  /** The record is not `active` (revoking, revoked, expired, or still pairing). */
  | 'notActive'
  /** The record's grant changed (a re-issue) while the acceptance was checked: it accepts the grant before. */
  | 'grantMoved'

/** A refused acceptance as recorded: its reason, the envelope that carried it, and when. */
export type AcceptanceRefusal = { agentId: string; envelopeId: string; reason: AcceptanceRefusalReason; at: string }

/** What one inbound message came to. */
export type ControlReceipt =
  | { result: 'noRecord'; chatDid: string }
  /** The record's agent key changed without Keyring seeing it (`keyChanged`): chat from it waits until the person decides. */
  | { result: 'keyChanged'; agentId: string }
  | { result: 'refused'; agentId: string; refusal: EnvelopeRefusal; detail: string }
  | { result: 'heartbeat'; agentId: string; at: string }
  /** Not a message: this phone's introduction to the agent was sent ({@link AgentControl.sendIntroduction}). */
  | { result: 'introductionSent'; agentId: string }
  | { result: 'accepted'; agentId: string }
  | { result: 'acceptanceRefused'; agentId: string; reason: AcceptanceRefusalReason }
  | { result: 'chat'; agentId: string }
  | { result: 'mentionReport'; agentId: string }
  | { result: 'mentionReportRefused'; agentId: string; reason: MentionReportRefusal }
  | { result: 'suggestNote'; agentId: string }
  | { result: 'suggestNoteRefused'; agentId: string; reason: SuggestNoteRefusal }
  /** The agent's HCP binding was stored on its record (`hcpBinding`). */
  | { result: 'hcpBinding'; agentId: string }
  /**
   * Not stored: the vector's reason; `notActive` when the record is not `active` under that key and VTA now; `older`
   * when it already holds a newer binding.
   */
  | { result: 'hcpBindingRefused'; agentId: string; reason: HcpBindingRefusal | 'notActive' | 'older' }
  /** Room reads R6: the agent's report of the room posts it was shown, kept (`rooms/roomReadLog.ts`). */
  | { result: 'roomReadReport'; agentId: string }
  | { result: 'roomReadReportRefused'; agentId: string; reason: RoomReadReportRefusal }
  | { result: 'notForKeyring'; agentId: string; type: string }

/** A `keyring/chat/1.0` envelope from an agent, checked; for fb-C4. */
export type AgentChatEnvelope = { agentId: string; record: LiveAgentConnection; envelope: SignedEnvelope }
export type AgentChatListener = (message: AgentChatEnvelope) => void | Promise<void>
export type ControlListener = (receipt: ControlReceipt) => void
/** A mention report from an agent, its envelope checked and its payload read (`parseMentionReport`). */
export type AgentMentionReport = { agentId: string; envelope: SignedEnvelope; report: MentionReport }
export type MentionReportListener = (message: AgentMentionReport) => void | Promise<void>
/** A suggested note from an agent, its envelope checked and its payload read (`parseSuggestNote`). */
export type AgentSuggestedNote = { agentId: string; envelope: SignedEnvelope; note: SuggestedNote }
export type SuggestNoteListener = (message: AgentSuggestedNote) => void | Promise<void>

/** An intent: what Keyring is about to send, written before the send. One per agent and type. */
interface ControlIntent extends Record<string, unknown> {
  agentId: string
  type: EnvelopeType
  id: string
  payload: Record<string, unknown>
  /** For the grant: the digest of the grant this intent carries, so a re-issue is a new document. */
  grantDigest?: string
  /** For a room offer: the room, so each room's offer is its own intent (fb-P1b). */
  roomId?: string
  /** For Keyring's credential-removed line: `credential-removed|<memoryId>|<item key>`, one intent per item (K23-d). */
  lineKey?: string
  writtenAt: string
  sentAt?: string
  /**
   * When the carrier refused it (`refused`, or `closedMediator`): a refusal spends the intent as a send does, so the
   * repair never sends it again. Only an intent the carrier did not take (unreachable, paced, a crash) is resent.
   */
  refusedAt?: string
  /** What refused it, as the carrier answered: given back, unsent, to any later send of the same document. */
  refusal?: Extract<CarrierResult, { result: 'refused' | 'closedMediator' }>
}

interface LastSent extends Record<string, unknown> {
  at: number
}

const intentKey = (agentId: string, base: string, roomId?: string) =>
  roomId === undefined ? `${agentId} ${base}` : `${agentId} ${base}|${roomId}`

/** A payload as a stable string: the same offer, whatever the order its members were written in. */
const canonicalOf = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : v
  )

/**
 * The room offer for `record`'s agent and `room` (fb-P1b): the room, its host and tier, the handle to mention, and the
 * agent's memories (informational, §3.6 step 5), and since 1.1 the room's name as the room shows it to its members
 * (`room.name`, the name Keyring holds for the room; WO-67, A1). A room whose name Keyring does not know (absent, empty
 * or only white space) gives no `roomName` key: never an empty string. So does a name the plugin could not name the
 * room by in its mention report: `roomName` is sent only when it is a name by the report's `names` rule
 * ({@link isDrawableName}), and then unchanged, never trimmed or altered.
 */
export function buildRoomOffer(
  record: Pick<AgentConnection, 'handle' | 'memoryContexts'>,
  room: { roomId: string; hostDid: string; tier: string; name?: string; recordMembers?: readonly string[] }
): RoomOffer {
  return withKnownRoomName({
    roomId: room.roomId,
    hostDid: room.hostDid,
    tier: room.tier,
    ...(record.handle ? { handleToMention: record.handle } : {}),
    contexts: [...record.memoryContexts],
    ...(room.recordMembers ? { recordMembers: [...room.recordMembers] } : {}),
    roomName: room.name,
  })
}

/**
 * `offer` with its `roomName`, unchanged, only when it is a name by the mention report's `names` rule
 * ({@link isDrawableName}). Any other (absent, empty, only white space, white space at either end, a line or direction
 * control, more than 200 code points) drops the key, the same as an unknown name: the plugin names the room in its
 * mention report by this value, and Keyring would refuse every such report as `room`.
 */
function withKnownRoomName(offer: RoomOffer): RoomOffer {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { roomName, ...rest } = offer
  return isDrawableName(roomName) ? { ...rest, roomName } : rest
}
const iso = (ms: number) => new Date(ms).toISOString()

/**
 * The control messages for every connected agent on this phone: the sends, the intents and their repair, and the
 * receiving side for the carrier.
 */
export class AgentControl {
  private readonly chatListeners = new Set<AgentChatListener>()
  private readonly reportListeners = new Set<MentionReportListener>()
  private readonly suggestionListeners = new Set<SuggestNoteListener>()
  private readonly listeners = new Set<ControlListener>()
  private unsubscribe?: () => void

  public constructor(private readonly deps: AgentControlDeps) {}

  private get now(): number {
    return (this.deps.now ?? Date.now)()
  }

  // ---- receiving -------------------------------------------------------------------------------------------------

  /** Listen on the carrier. Idempotent; {@link stop} ends it. */
  public start(): void {
    if (this.unsubscribe) return
    this.unsubscribe = this.deps.carrier.onMessage((inbound) => this.receive(inbound).then(() => undefined))
  }

  public stop(): void {
    this.unsubscribe?.()
    this.unsubscribe = undefined
  }

  /** Hand every checked chat envelope to `listener` (fb-C4). Returns the unsubscribe. */
  public onChat(listener: AgentChatListener): () => void {
    this.chatListeners.add(listener)
    return () => {
      this.chatListeners.delete(listener)
    }
  }

  /** Hand every mention report read `ok` to `listener` (the chat service keeps them). Returns the unsubscribe. */
  public onMentionReport(listener: MentionReportListener): () => void {
    this.reportListeners.add(listener)
    return () => {
      this.reportListeners.delete(listener)
    }
  }

  /** Hand every suggested note read `ok` to `listener` (the chat service keeps it as a card). Returns the unsubscribe. */
  public onSuggestNote(listener: SuggestNoteListener): () => void {
    this.suggestionListeners.add(listener)
    return () => {
      this.suggestionListeners.delete(listener)
    }
  }

  /** Every inbound message's {@link ControlReceipt}, refusals included (fb-C4 reads `versionMismatch` here). */
  public onReceipt(listener: ControlListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * One inbound message: checked as an envelope from the record's agent to its `chatDid`, then acted on by type.
   * Throws only when the act throws (a store failure, or chat with no listener), which releases the id and leaves the
   * message queued.
   */
  public async receive(inbound: AgentChatInbound): Promise<ControlReceipt> {
    const record = inbound.record
    if (!record || record.chatDid !== inbound.chatDid) {
      // Nobody here to verify it against: dropped (and acknowledged), never acted on.
      return this.emit({ result: 'noRecord', chatDid: inbound.chatDid })
    }
    if (record.keyChanged) {
      // Reconcile moved `agentDid` to a key Keyring did not witness. Until the person decides (Revoke, or reconnect),
      // nothing from that key is acted on or shown.
      return this.emit({ result: 'keyChanged', agentId: record.id })
    }
    const nowMs = this.now
    const { check, acted } = await receiveEnvelope(
      this.deps.agent,
      inbound.plaintext.body,
      { receiver: inbound.chatDid, issuer: record.agentDid, seen: this.deps.seen, now: new Date(nowMs) },
      (envelope) => this.act(record, envelope, nowMs)
    )
    if (check.result !== 'ok') {
      this.deps.agent.config.logger.info(
        `${LOG_PREFIX} refused a document from ${agentLabel(record.id)}: ${check.result}`
      )
      return this.emit({ result: 'refused', agentId: record.id, refusal: check.result, detail: check.detail })
    }
    return this.emit(acted as ControlReceipt)
  }

  private emit(receipt: ControlReceipt): ControlReceipt {
    for (const listener of [...this.listeners]) {
      try {
        listener(receipt)
      } catch {
        // A listener's failure is its own; the message was handled.
      }
    }
    return receipt
  }

  private async act(record: AgentConnection, envelope: SignedEnvelope, nowMs: number): Promise<ControlReceipt> {
    const base = envelopeBaseType(envelope.type)
    const heardAt = iso(Math.min(Date.parse(envelope.issuedAt), nowMs))
    if (base === BASE.heartbeat) {
      await this.heartbeat(record.id, heardAt, envelope.payload, envelope.type)
      return { result: 'heartbeat', agentId: record.id, at: heardAt }
    }
    if (base === BASE.vdcAcceptance) {
      const receipt = await this.acceptance(record, envelope)
      // A refused acceptance leaves the record as it was (decided in the brief), its liveness included.
      if (receipt.result === 'accepted') await this.heard(record.id, 'lastReplyAt', heardAt)
      return receipt
    }
    if (base === BASE.chat) {
      if (this.chatListeners.size === 0) throw new Error(`${LOG_PREFIX} no chat listener`)
      const current = ((await this.deps.store.get(record.id)) ?? record) as LiveAgentConnection
      for (const listener of [...this.chatListeners]) {
        await listener({ agentId: record.id, record: current, envelope })
      }
      await this.heard(record.id, 'lastReplyAt', heardAt)
      return { result: 'chat', agentId: record.id }
    }
    if (base === BASE.mentionReport) {
      const parsed = parseMentionReport(envelope.payload)
      if (!parsed.ok) {
        // Spent, as a refused acceptance is: a resend of the same document is `repeated`, and nothing is drawn.
        this.deps.agent.config.logger.info(
          `${LOG_PREFIX} a mention report from ${agentLabel(record.id)} was refused: ${parsed.reason}`
        )
        return { result: 'mentionReportRefused', agentId: record.id, reason: parsed.reason }
      }
      if (this.reportListeners.size === 0) throw new Error(`${LOG_PREFIX} no mention report listener`)
      for (const listener of [...this.reportListeners]) {
        await listener({ agentId: record.id, envelope, report: parsed.report })
      }
      await this.heard(record.id, 'lastReplyAt', heardAt)
      return { result: 'mentionReport', agentId: record.id }
    }
    if (base === BASE.suggestNote) {
      const parsed = parseSuggestNote(envelope.payload)
      if (!parsed.ok) {
        // Spent, as a refused mention report is: nothing is kept or drawn, and nothing is sent back.
        this.deps.agent.config.logger.info(
          `${LOG_PREFIX} a suggested note from ${agentLabel(record.id)} was refused: ${parsed.reason}`
        )
        return { result: 'suggestNoteRefused', agentId: record.id, reason: parsed.reason }
      }
      if (this.suggestionListeners.size === 0) throw new Error(`${LOG_PREFIX} no suggested note listener`)
      for (const listener of [...this.suggestionListeners]) {
        await listener({ agentId: record.id, envelope, note: parsed.note })
      }
      await this.heard(record.id, 'lastReplyAt', heardAt)
      return { result: 'suggestNote', agentId: record.id }
    }
    if (base === BASE.hcpBinding) return this.hcpBinding(record, envelope, nowMs)
    if (base === BASE.roomReadReport && isRoomReadsEnabled()) {
      // Room reads R6: what the agent was shown of a room, keys, authors and times only. Refused, it is spent as a
      // refused mention report is; with no store it throws and stays queued. A second copy of one batch carries the
      // same envelope id, which `receiveEnvelope` already counts as `repeated`; the store keeps it once besides.
      const parsed = parseRoomReadReport(envelope.payload)
      if (!parsed.ok) {
        this.deps.agent.config.logger.info(
          `${LOG_PREFIX} a room read report from ${agentLabel(record.id)} was refused: ${parsed.reason}`
        )
        return { result: 'roomReadReportRefused', agentId: record.id, reason: parsed.reason }
      }
      if (!this.deps.roomReads) throw new Error(`${LOG_PREFIX} no room read log`)
      await this.deps.roomReads.add({
        agentId: record.id,
        envelopeId: envelope.id,
        at: iso(nowMs),
        entries: parsed.entries,
      })
      await this.heard(record.id, 'lastReplyAt', heardAt)
      return { result: 'roomReadReport', agentId: record.id }
    }
    // The rest are the types Keyring only sends (`receiveEnvelope` refuses one it does not know, `unknownType`).
    return { result: 'notForKeyring', agentId: record.id, type: envelope.type }
  }

  /** Move a liveness time forward, never back. */
  private async heard(id: string, member: keyof ChatLiveness, at: string): Promise<void> {
    await this.deps.store.update(id, (r) => {
      const live = r as LiveAgentConnection
      if (instant(live[member]) >= Date.parse(at)) return r
      const next: LiveAgentConnection = { ...live, [member]: at }
      return next
    })
  }

  /**
   * A heartbeat: liveness as {@link heard}, and the agent's `host` claim on the record's `hostClaim`. The claim is the
   * agent's own words, display only: nothing here or elsewhere decides on it. It is stored cleaned (`readHostClaim`,
   * the same cleaning that draws it), never raw. Only a heartbeat newer than the last one counts, so one drained late
   * neither sets nor clears it. A newer heartbeat without a usable claim clears the stored one: a 1.0 heartbeat (the
   * plugin sends 1.0 when it has nothing to report, or reporting is off), a 1.1 without `host`, or a `host` that cleans
   * to nothing. A claim counts only when both the envelope type and the payload version say 1.1.
   */
  private async heartbeat(id: string, at: string, payload: Record<string, unknown>, type: string): Promise<void> {
    // With the room reads switch on, a heartbeat at 1.2 also says what the agent enforces (`capabilities`) and keeps
    // 1.1's `host`. Without it, 1.2 reads as before: no claim, no capabilities.
    const at12 = isRoomReadsEnabled() && type === ENVELOPE_TYPE.heartbeat12 && payload.version === '1.2'
    const reports = (type === ENVELOPE_TYPE.heartbeat11 && payload.version === '1.1') || at12
    const host = reports ? readHostClaim(payload.host) : undefined
    const capabilities = at12 ? readCapabilities(payload.capabilities) : undefined
    await this.deps.store.update(id, (r) => {
      const live = r as LiveAgentConnection
      if (instant(live.lastHeartbeatAt) >= Date.parse(at)) return r
      const next: LiveAgentConnection = { ...live, lastHeartbeatAt: at }
      if (host) next.hostClaim = host
      else delete next.hostClaim
      if (isRoomReadsEnabled()) {
        if (capabilities && capabilities.length > 0) next.announces = capabilities
        else delete next.announces
      }
      return next
    })
  }

  /** The acceptance (step 7.9): verified as a pair with the stored grant; stored on `ok`, else recorded as refused. */
  private async acceptance(record: AgentConnection, envelope: SignedEnvelope): Promise<ControlReceipt> {
    const refuse = async (reason: AcceptanceRefusalReason): Promise<ControlReceipt> => {
      const refusal: AcceptanceRefusal = { agentId: record.id, envelopeId: envelope.id, reason, at: iso(this.now) }
      await putKeyed(this.deps.agent, RECORD_TYPE, ACCEPTANCE_REFUSAL, record.id, refusal)
      this.deps.agent.config.logger.info(
        `${LOG_PREFIX} the VDC acceptance from ${agentLabel(record.id)} was refused: ${reason}`
      )
      return { result: 'acceptanceRefused', agentId: record.id, reason }
    }
    // The record as it stands now, not as the carrier read it on delivery.
    const current = (await this.deps.store.get(record.id)) ?? record
    if (current.state !== 'active') return refuse('notActive')
    const grant = current.vdcGrant
    if (!grant) return refuse('noGrant')
    const acceptance = envelope.payload.vdc
    const check = await verifyVdcPair({
      grant,
      acceptance,
      ownerPersonaDid: current.ownerPersonaDid,
      agentDid: current.agentDid,
      entryExpiresAt: current.expiresAt,
      verify: this.deps.verifyVdc ?? this.defaultVdcVerifier,
    })
    if (!check.ok) return refuse(check.reason)
    const digest = taskDigestMultibase(grant)
    let stored = false
    await this.deps.store.update(current.id, (r) => {
      if (r.state !== 'active' || !r.vdcGrant || taskDigestMultibase(r.vdcGrant) !== digest) return r
      stored = true
      return { ...r, vdcAcceptance: acceptance as Record<string, unknown> }
    })
    if (!stored) return refuse('grantMoved')
    await deleteKeyed(this.deps.agent, RECORD_TYPE, ACCEPTANCE_REFUSAL, record.id).catch(() => undefined)
    return { result: 'accepted', agentId: record.id }
  }

  /**
   * The HCP binding (plan §11 Q11): read against the envelope's issuer and `issuedAt` and the record's VTA, the HCP key's
   * proof verified as that key; on `ok`, stored on the record unless the record already holds a newer one.
   */
  private async hcpBinding(record: AgentConnection, envelope: SignedEnvelope, nowMs: number): Promise<ControlReceipt> {
    const current = (await this.deps.store.get(record.id)) ?? record
    const read = await readHcpBinding(
      envelope.payload,
      { agent: envelope.issuer, vta: current.vtaDid, issuedAt: envelope.issuedAt },
      (document, controller) =>
        verifyDocumentProof(this.deps.agent, document, controller, { proofPurpose: 'assertionMethod' })
    )
    const refused = (reason: HcpBindingRefusal | 'notActive' | 'older'): ControlReceipt => {
      this.deps.agent.config.logger.info(
        `${LOG_PREFIX} an HCP binding from ${agentLabel(record.id)} was refused: ${reason}`
      )
      return { result: 'hcpBindingRefused', agentId: record.id, reason }
    }
    if (!read.ok) return refused(read.reason)
    const { binding } = read
    // When it was made, never later than its receipt.
    const boundAt = iso(Math.min(Date.parse(binding.issuedAt), nowMs))
    let kept: 'notActive' | 'older' | undefined = 'notActive'
    await this.deps.store.update(record.id, (r) => {
      if (r.state !== 'active' || r.agentDid !== binding.agent || r.vtaDid !== binding.vta) return r
      kept = 'older'
      if (r.hcpBinding && Date.parse(r.hcpBinding.boundAt) > Date.parse(boundAt)) return r
      kept = undefined
      return { ...r, hcpBinding: { hcpDid: binding.hcpClient, boundAt } }
    })
    if (kept) return refused(kept)
    return { result: 'hcpBinding', agentId: record.id }
  }

  private readonly defaultVdcVerifier: VdcProofVerifier = (credential, controller) =>
    verifyDocumentProof(this.deps.agent, credential, controller, { proofPurpose: 'assertionMethod' })

  /** The last refused acceptance from agent `id` since the last one stored, if any. */
  public lastAcceptanceRefusal(id: string): Promise<AcceptanceRefusal | undefined> {
    return getKeyed<AcceptanceRefusal>(this.deps.agent, RECORD_TYPE, ACCEPTANCE_REFUSAL, id)
  }

  // ---- sending ---------------------------------------------------------------------------------------------------

  /**
   * Sign an envelope of `type` from the record's `chatDid` (made if absent, never announced) to its `agentDid`, and
   * hand it to the carrier. `id` is kept on a resend. Used by the sends below and by fb-C4's chat.
   * `ownersMessage`: the owner's own chat message, which only the chat sends (`AgentChatService`): it goes once the
   * introduction is sent.
   */
  public async sendEnvelope(
    record: AgentConnection,
    type: EnvelopeType,
    payload: Record<string, unknown>,
    options: { id?: string; at?: number; ownersMessage?: boolean } = {}
  ): Promise<ControlSendResult | { result: 'notConfirmed' }> {
    const { chatDid } = await ensureChatIdentity(this.deps.store, record, this.deps.kms)
    const stored = await this.deps.store.get(record.id)
    // Removed meanwhile: nothing is sent to it but the notice of its revoke.
    if (!stored && envelopeBaseType(type) !== BASE.revoked) return { result: 'notConfirmed' }
    const current = stored ?? { ...record, chatDid }
    // Every send goes to the agent's confirmed key, and only there: the one check introduce uses for `answered`
    // (confirmedKey). Nothing is signed or sent otherwise; an intent stays and goes once the key is confirmed again.
    // The revoke notice is the one send that goes to an agent no longer connected. It goes only to the pairing key
    // (`keyConfirmed`): asked here, on the record this send reads. Otherwise its intent stays, and the repair drops it
    // (`notPairingKey`).
    // The owner's message also goes once the introduction is sent (`introductionSent`); everything else, Keyring's own
    // chat line too, waits for its answer.
    const base = envelopeBaseType(type)
    const sendable =
      base === BASE.revoked
        ? keyConfirmed(current)
        : confirmedKey(current, this.now, chatDid) ||
          (base === BASE.chat && options.ownersMessage === true && introductionSent(current, this.now, chatDid))
    if (!sendable) return { result: 'notConfirmed' }
    const unsigned: UnsignedEnvelope = buildEnvelope({
      type,
      recipient: current.agentDid,
      payload,
      id: options.id,
      now: new Date(options.at ?? this.now),
    })
    const signed = await signEnvelope(this.deps.agent, unsigned, chatDid)
    const result = await this.deps.carrier.send(current, { id: signed.id, type: signed.type, body: { ...signed } })
    return { ...result, envelopeId: signed.id }
  }

  /**
   * `keyring/agent/settings/1.0` (fb-P1e): the whole state, never a delta. Every send carries `answersOthers` and the
   * handle as the record holds them now, and `locale`, always: the one given, else the one last intended, else `en`.
   * After each change of the setting, and on an app-language change.
   *
   * **Decided in the brief: settings get an intent.** "A lost one is replaced by the next" fails for an Off, which may
   * have no next: the intent (one per agent) holds the newest payload, is written before the send and kept until the
   * carrier takes it, and {@link resendPending} sends it again. A new payload is a new document (a new `id`); the same
   * payload keeps its `id`. Each send is stamped by the state rule, so a resend is newer than the last the agent applied.
   */
  public async sendSettings(
    id: string,
    options: { locale?: SettingsLocale } = {}
  ): Promise<ControlSendResult | ControlSendSkipped> {
    return this.sendWithIntent(
      id,
      ENVELOPE_TYPE.settings,
      (record, existing) => {
        // Never to an agent being revoked, revoked or expired: the repair then drops a settings intent left from before.
        if (record.state !== 'active') return { result: 'notActive' }
        const kept = existing?.payload.locale
        const locale = options.locale ?? (isSettingsLocale(kept) ? kept : 'en')
        // `defaultMemory` (settings 1.0, plugin #107): the agent's own memory, where its saves go. An agent paired
        // before own memories has none listed as a memory, and the plugin keeps its own rule ("General", else the first).
        const own = record.memoryContexts.find(isOwnMemory)
        const payload = {
          answersOthers: record.answersOthers,
          locale,
          handle: record.handle,
          ...(own ? { defaultMemory: own } : {}),
          // Every memory it holds, for the plugin's recall (an optional 1.x member; an older plugin ignores it).
          memories: settingsMemories(record),
        }
        return {
          id: existing && canonicalOf(existing.payload) === canonicalOf(payload) ? existing.id : newEnvelopeId(),
          payload,
        }
      },
      { stamped: true }
    )
  }

  /**
   * `keyring/agent/room-offer/1.2` (P1 rooms; fb-P1b; 1.1 adds `roomName`, WO-67; 1.2 adds `recordMembers`), one per room. A `roomName` is
   * sent unchanged when it is a name by the mention report's `names` rule ({@link isDrawableName}), and not at all
   * otherwise (absent, empty, only white space, or not drawable): the payload then has no `roomName` key. An offer
   * for room A is never replaced by one for room B: each is its own intent (agent, type and room), written before the
   * send and kept until the carrier takes it, then sent again by {@link resendPending}. It keeps its first envelope
   * `id` while it offers the same room the same way, and every send of it, first or again, is stamped by the state
   * rule (at least one second after the last room offer sent to that agent), so a resent offer is newer than the last
   * one the agent applied. A refusal settles the intent, as for every type, and is returned: the room row records it
   * (fb-P1c). Unreachable keeps it.
   */
  public async sendRoomOffer(id: string, given: RoomOffer): Promise<ControlSendResult | ControlSendSkipped> {
    const offer = withKnownRoomName(given)
    // 1.4 only with the room reads switch on: without it no 1.4 member is ever sent (`readGrant`, `recentPosts`,
    // `optedOut`, `offerNoticeAt` are dropped), so the offer is the 1.2 one of every build before.
    const at14 = isRoomReadsEnabled() && isRoomOffer14(offer)
    if (!at14) {
      delete offer.readGrant
      delete offer.recentPosts
      delete offer.optedOut
      delete offer.offerNoticeAt
    }
    return this.sendWithIntent(
      id,
      at14 ? ENVELOPE_TYPE.roomOffer14 : ENVELOPE_TYPE.roomOffer,
      (_record, existing) => ({
        id: existing && canonicalOf(existing.payload) === canonicalOf(offer) ? existing.id : newEnvelopeId(),
        payload: { ...offer },
        roomId: offer.roomId,
      }),
      { roomId: offer.roomId, stamped: true }
    )
  }

  /**
   * A state type to the agent, stamped at least one second after the last of its type sent to it, so the agent's
   * "newest wins" never takes it for older. One at a time per agent and type.
   *
   * No caller since fb-P1e: both state types now go through an intent ({@link sendWithIntent} with `stamped`). Left
   * for a separate tidy-up.
   */
  private sendState(
    id: string,
    type: EnvelopeType,
    payloadOf: (record: AgentConnection) => Record<string, unknown>
  ): Promise<ControlSendResult | ControlSendSkipped> {
    return this.stamped(id, type, async (at) => {
      const record = await this.deps.store.get(id)
      if (!record) return { result: 'noRecord' as const }
      return this.sendEnvelope(record, type, payloadOf(record), { at })
    })
  }

  /**
   * Run `send` with the state rule's stamp: at least one second after the last of `type` sent to agent `id`, under
   * one lock per agent and type, so the agent's "newest wins" never takes the next one for older. The stamp is kept
   * before the send: a send that fails still used this second, and the next is later.
   */
  private stamped<T>(id: string, type: EnvelopeType, send: (at: number) => Promise<T>): Promise<T> {
    const key = intentKey(id, envelopeBaseType(type))
    return withKeyLock(`${RECORD_TYPE}|${LAST_SENT}-send|${key}`, async () => {
      const last = await getKeyed<LastSent>(this.deps.agent, RECORD_TYPE, LAST_SENT, key)
      const at = Math.max(Math.floor(this.now / STATE_STEP_MS) * STATE_STEP_MS, (last?.at ?? -Infinity) + STATE_STEP_MS)
      await putKeyed(this.deps.agent, RECORD_TYPE, LAST_SENT, key, { at } satisfies LastSent)
      return send(at)
    })
  }

  /**
   * `keyring/agent/revoked/1.0`, for `revokeAgentConnection`'s deps: the intent is written before the send. A second
   * call for the same agent (a retried revoke, the repair) sends the same document again, with its `id`.
   * `revokeAgentConnection` treats it as best effort; the repair sends an intent the carrier did not take.
   */
  public readonly tellAgent = async (record: { id: string }): Promise<void> => {
    await this.sendRevoked(record.id)
  }

  public async sendRevoked(id: string): Promise<ControlSendResult | ControlSendSkipped> {
    return this.sendWithIntent(id, ENVELOPE_TYPE.revoked, (record, existing) =>
      // Only to the key the pairing confirmed (the record's id, its first key): an agent under any other key is not
      // told, and an intent written before its key changed is dropped.
      !keyConfirmed(record)
        ? { result: 'notPairingKey' }
        : { id: existing?.id ?? newEnvelopeId(), payload: existing?.payload ?? { revokedAt: iso(this.now) } }
    )
  }

  /**
   * `keyring/agent/vdc-grant/1.0` with the record's stored `vdcGrant`: after connect and after each re-issue, to an
   * `active` agent only. The intent is written first. A grant already sent or intended keeps its envelope `id`; a re-issued grant (another
   * digest) is a new document with a new `id`.
   */
  public async sendVdcGrant(id: string): Promise<ControlSendResult | ControlSendSkipped> {
    return this.sendWithIntent(id, ENVELOPE_TYPE.vdcGrant, (record, existing) => {
      // Never to an agent being revoked, revoked or expired: a grant intent left from before is dropped by the repair.
      if (record.state !== 'active') return { result: 'notActive' }
      if (!record.vdcGrant) return { result: 'noGrant' }
      const grantDigest = taskDigestMultibase(record.vdcGrant)
      return {
        id: existing && existing.grantDigest === grantDigest ? existing.id : newEnvelopeId(),
        payload: { vdc: record.vdcGrant },
        grantDigest,
      }
    })
  }

  /**
   * Keyring's own chat line telling the agent a credential it was given is gone (7.23 K23-d, ruling 5's interim): an
   * ordinary `keyring/chat/1.0` message carrying `text`, so the agent's side needs no change. One intent per memory
   * item (`memoryId` and `itemKey`), written before the send and resent by {@link resendPending}. After the intent and
   * before each send, the line is kept once in the agent's chat on the phone, tagged {@link KEYRING_LINE_TAG}. A second
   * call for the same item sends the same document again (its envelope `id` and event id), whatever `text` it passes.
   * To an `active` agent only: a revoked one is never told.
   *
   * The line is not a message the owner wrote, so it carries no delivery tag: it is not counted toward the chat's stop
   * at 20, and the chat's own resend never sends it. This intent is its delivery.
   */
  public async sendCredentialRemoved(
    id: string,
    text: string,
    item: { memoryId: string; itemKey: string }
  ): Promise<ControlSendResult | ControlSendSkipped> {
    const lineKey = `${CREDENTIAL_REMOVED}|${item.memoryId}|${item.itemKey}`
    return this.sendWithIntent(
      id,
      ENVELOPE_TYPE.chat,
      (record, existing) => {
        if (record.state !== 'active') return { result: 'notActive' }
        if (existing) return { id: existing.id, payload: existing.payload, lineKey }
        const event = {
          profile: CHAT_PROFILE,
          eventId: newEventId(),
          type: 'message',
          clientTs: iso(this.now),
          content: { format: 'text/plain', text },
        }
        return { id: newEnvelopeId(), payload: event, lineKey }
      },
      { subKey: lineKey, beforeSend: (record, intent) => this.keepLine(record, intent, 'credentialRemoved') }
    )
  }

  /** Keep Keyring's line in the agent's chat on the phone, once per event id. */
  private async keepLine(record: AgentConnection, intent: ControlIntent, kind: KeyringLineKind): Promise<void> {
    const lines = this.deps.lines ?? this.defaultLines()
    const connectionId = record.chatConnectionId ?? agentChatConnectionId(record.id)
    const event = intent.payload as { eventId: string; clientTs: string; content: ChatEventRecord['content'] }
    if ((await lines.list(connectionId)).some((e) => e.eventId === event.eventId)) return
    await lines.save(
      new ChatEventRecord({
        connectionId,
        role: 'sent',
        eventId: event.eventId,
        eventType: 'message',
        clientTs: event.clientTs,
        sentTime: new Date(event.clientTs),
        content: event.content,
        tags: { [KEYRING_LINE_TAG]: kind },
      })
    )
  }

  private defaultLines(): KeyringLineEvents {
    const { agent } = this.deps
    const repository = getChatEventRepository(agent)
    return {
      list: (connectionId) => repository.findByConnection(agent.context, connectionId),
      save: (record) => repository.save(agent.context, record),
    }
  }

  /**
   * Write the intent (under one lock per agent and type), then sign and send it, then mark it sent. The send runs
   * outside the intent's lock: the record is written before it, so a crash in the send leaves an intent to repair.
   */
  private async sendWithIntent(
    id: string,
    type: EnvelopeType,
    plan: (
      record: AgentConnection,
      existing: ControlIntent | undefined
    ) => Pick<ControlIntent, 'id' | 'payload' | 'grantDigest' | 'roomId' | 'lineKey'> | ControlSendSkipped,
    /**
     * `roomId`: one intent per room (a room offer). `subKey`: one intent per that key (Keyring's line, per item).
     * `stamped`: each send is stamped by the state rule. `beforeSend`: run after the intent is written and before each
     * send of it; a throw leaves the intent unsent, for the repair.
     */
    options: {
      roomId?: string
      subKey?: string
      stamped?: boolean
      beforeSend?: (record: AgentConnection, intent: ControlIntent) => Promise<void>
    } = {}
  ): Promise<ControlSendResult | ControlSendSkipped> {
    const key = intentKey(id, envelopeBaseType(type), options.roomId ?? options.subKey)
    type Prepared =
      | ControlSendSkipped
      | { refusedBefore: ControlSendResult }
      | { record: AgentConnection; intent: ControlIntent }
    const prepared = await withKeyLock<Prepared>(`${RECORD_TYPE}|${INTENT}-write|${key}`, async () => {
      const record = await this.deps.store.get(id)
      if (!record) return { result: 'noRecord' as const }
      const existing = await getKeyed<ControlIntent>(this.deps.agent, RECORD_TYPE, INTENT, key)
      const planned = plan(record, existing)
      if ('result' in planned) return planned
      const kept = existing !== undefined && existing.id === planned.id
      // The same document, already refused: a refusal spends it for every caller, not only for the repair. A retried
      // revoke's tellAgent or a room row's repeated offer gets the stored refusal back, unsent, and the intent stays
      // settled. A new document (a re-issued grant, a changed offer) has a new id and is sent.
      if (kept && existing.refusedAt && existing.refusal)
        return { refusedBefore: { ...existing.refusal, envelopeId: existing.id } }
      const intent: ControlIntent = {
        agentId: id,
        type,
        id: planned.id,
        payload: planned.payload,
        ...(planned.grantDigest ? { grantDigest: planned.grantDigest } : {}),
        ...(planned.roomId ? { roomId: planned.roomId } : {}),
        ...(planned.lineKey ? { lineKey: planned.lineKey } : {}),
        writtenAt: kept ? existing.writtenAt : iso(this.now),
        // A new document is not sent yet; the same one already sent stays sent until this send answers.
        ...(kept && existing.sentAt ? { sentAt: existing.sentAt } : {}),
      }
      await putKeyed(this.deps.agent, RECORD_TYPE, INTENT, key, intent)
      return { record, intent }
    })
    if ('result' in prepared) return prepared
    if ('refusedBefore' in prepared) {
      this.deps.agent.config.logger.info(
        `${LOG_PREFIX} ${type} to ${agentLabel(id)} was refused before; not sent again`
      )
      return prepared.refusedBefore
    }
    const { record, intent } = prepared
    if (options.beforeSend) await options.beforeSend(record, intent)
    const result = options.stamped
      ? await this.stamped(id, type, (at) => this.sendEnvelope(record, type, intent.payload, { id: intent.id, at }))
      : await this.sendEnvelope(record, type, intent.payload, { id: intent.id })
    if (result.result === 'closedMediator' || result.result === 'refused') {
      // A refusal spends the intent: settled, never sent again by the repair. Kept, so a view can say it was refused.
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { envelopeId: _envelopeId, ...refusal } = result
      await withKeyLock(`${RECORD_TYPE}|${INTENT}-write|${key}`, async () => {
        const now = await getKeyed<ControlIntent>(this.deps.agent, RECORD_TYPE, INTENT, key)
        if (now?.id === intent.id)
          await putKeyed(this.deps.agent, RECORD_TYPE, INTENT, key, { ...now, refusedAt: iso(this.now), refusal })
      })
      this.deps.agent.config.logger.info(
        `${LOG_PREFIX} ${type} to ${agentLabel(id)} refused (${result.result}); settled`
      )
      return result
    }
    if (result.result === 'sent') {
      await withKeyLock(`${RECORD_TYPE}|${INTENT}-write|${key}`, async () => {
        const now = await getKeyed<ControlIntent>(this.deps.agent, RECORD_TYPE, INTENT, key)
        // Only the intent this send carried: a re-issue written meanwhile stays unsent.
        if (now?.id === intent.id)
          await putKeyed(this.deps.agent, RECORD_TYPE, INTENT, key, { ...now, sentAt: iso(this.now) })
      })
    } else {
      this.deps.agent.config.logger.info(
        `${LOG_PREFIX} ${type} to ${agentLabel(id)} not sent (${result.result}); kept to resend`
      )
    }
    return result
  }

  /**
   * The repair: send again every intent the carrier has not taken (a crash between the intent and the send, or a send
   * answered unreachable or paced). A refused intent is settled and never resent: a refusal spends it. A grant intent
   * whose grant was re-issued since sends the current grant instead. An intent whose record is gone is dropped. Must
   * run at app start (`services.reconcile`, after `reconcileAgents`).
   */
  public async resendPending(): Promise<{ sent: string[]; pending: string[]; dropped: string[] }> {
    const outcome = { sent: [] as string[], pending: [] as string[], dropped: [] as string[] }
    const intents = await listKeyed<ControlIntent>(this.deps.agent, RECORD_TYPE, INTENT)
    for (const intent of intents) {
      if (intent.sentAt || intent.refusedAt) continue
      const label = `${intent.agentId} ${intent.type}`
      const base = envelopeBaseType(intent.type)
      let result: ControlSendResult | ControlSendSkipped
      try {
        if (base === BASE.vdcGrant) result = await this.sendVdcGrant(intent.agentId)
        // Settings go again as the record holds them now (the newest state), in the locale last intended.
        else if (base === BASE.settings) result = await this.sendSettings(intent.agentId)
        else if (base === BASE.revoked) result = await this.sendRevoked(intent.agentId)
        // A room offer goes again as it was intended: the same offer, so the same envelope id, stamped afresh.
        else if (base === BASE.roomOffer && intent.roomId)
          result = await this.sendRoomOffer(intent.agentId, intent.payload as RoomOffer)
        // Keyring's line goes again as it was intended: the same document, the same event id. P1's (7.23), so only
        // with its switch on; off, the intent is left as it is for a later repair.
        else if (base === BASE.chat && intent.lineKey) {
          if (!isAgentRoomsEnabled()) continue
          result = await this.resendLine(intent)
        } else continue
      } catch (error) {
        this.deps.agent.config.logger.info(
          `${LOG_PREFIX} resending ${intent.type} to ${agentLabel(intent.agentId)} failed: ${errorName(error)}`
        )
        outcome.pending.push(label)
        continue
      }
      if (
        result.result === 'noRecord' ||
        result.result === 'noGrant' ||
        result.result === 'notActive' ||
        result.result === 'notPairingKey'
      ) {
        const sub = intent.roomId ?? intent.lineKey
        await deleteKeyed(this.deps.agent, RECORD_TYPE, INTENT, intentKey(intent.agentId, base, sub))
        outcome.dropped.push(label)
      } else if (result.result === 'closedMediator' || result.result === 'refused') {
        // Refused on this resend: settled, so it leaves the repair (the room row records a refused offer, fb-P1c).
        outcome.dropped.push(label)
      } else if (result.result === 'sent') outcome.sent.push(label)
      else outcome.pending.push(label)
    }
    return outcome
  }

  /** A credential-removed line's intent sent again (its `lineKey` is `credential-removed|<memoryId>|<item key>`). */
  private resendLine(intent: ControlIntent): Promise<ControlSendResult | ControlSendSkipped> {
    const [, memoryId, ...itemKey] = (intent.lineKey as string).split('|')
    const text = (intent.payload as { content?: { text?: string } }).content?.text ?? ''
    return this.sendCredentialRemoved(intent.agentId, text, { memoryId, itemKey: itemKey.join('|') })
  }

  /**
   * The introduction to agent `id`, if it is due (`introduce.ts`): the first document, without which the agent takes
   * nothing else. Not an envelope of `chatDid`'s: it is signed by the entry's granter, and it has its own state, so
   * it is not among the intents {@link resendPending} sends again. Its callers ask again until the agent answers.
   */
  public async sendIntroduction(id: string, input: IntroduceInput): Promise<IntroduceResult> {
    const result = await introduce(
      {
        agent: this.deps.agent,
        store: this.deps.store,
        kms: this.deps.kms,
        carrier: this.deps.carrier,
        now: () => this.now,
      },
      id,
      input
    )
    // Said to the listeners: what waited for it (a first chat message) goes now.
    if (result.result === 'sent') this.emit({ result: 'introductionSent', agentId: id })
    return result
  }

  /** The intent for agent `id` and `type`, if any: for the views' "not told yet" and for tests. */
  public intentFor(id: string, type: EnvelopeType, roomId?: string): Promise<ControlIntent | undefined> {
    return getKeyed<ControlIntent>(this.deps.agent, RECORD_TYPE, INTENT, intentKey(id, envelopeBaseType(type), roomId))
  }
}

export type { ControlIntent }
